import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";
import { minimalOrderResponse } from "../order-privacy.ts";
import { ShopeeClient, type ShopeeLogEvent } from "../client.ts";
import { ShopeeApiError } from "../errors.ts";
import { getProductAnalyticsSyncConfig } from "../../../product-analytics/config.ts";
import { JobProgress } from "../../core/sync-progress.ts";
import { ExecutionBudget } from "../../core/retry-policy.ts";
import type { SliceInput } from "../../core/sync-runner.ts";
import { ProductSalesFactsReadRunner, planSalesWindows } from "./sales-sync.ts";
import { FixtureProductSalesReader, PRODUCT_SALES_DETAIL_FIELDS } from "./sales-reader.ts";

const NOW = new Date("2026-12-11T05:00:00Z");
const config = getProductAnalyticsSyncConfig({ PRODUCT_SALES_SYNC_ENABLED: "true" });
const privateData = { buyer_username: "PRIVATE_BUYER", recipient_address: { name: "PRIVATE_NAME", phone: "PRIVATE_PHONE", address: "PRIVATE_ADDRESS" }, message_to_seller: "PRIVATE_MESSAGE" };
const line = { line_item_id: 1, item_id: 2, model_id: 3, item_name: "Thảm", item_sku: "CARPET", model_sku: "CARPET-M", model_name: "M", model_quantity_purchased: 2, model_discounted_price: "125000.50", ...privateData };
const order = (sn: string) => ({ order_sn: sn, order_status: "SHIPPED", create_time: NOW.getTime() / 1000 - 600, update_time: NOW.getTime() / 1000 - 60, currency: "VND", ...privateData, package_list: [{ tracking_number: "PRIVATE_TRACKING" }], item_list: [line] });

test("order allowlist drops customer data at every nesting level, tracking and provider messages", () => {
  assert.equal(PRODUCT_SALES_DETAIL_FIELDS, "item_list");
  const source = { error: "", message: "PRIVATE_MESSAGE", response: { ...privateData, order_list: [order("A")] } };
  const safe = minimalOrderResponse(source);
  assert.ok(!JSON.stringify(safe).includes("PRIVATE_"));
  assert.deepEqual(minimalOrderResponse(safe), safe, "projection is idempotent");
  assert.ok(JSON.stringify(source).includes("PRIVATE_BUYER"), "never mutate input");
  assert.equal(JSON.stringify(minimalOrderResponse({ response: { order_list: [{ order_sn: { ...privateData }, item_list: [{ item_name: privateData }] }] } })).includes("PRIVATE_"), false);
});

test("transport strips PII before returning an order response; failures keep retry category without echoed PII", async () => {
  const logs: ShopeeLogEvent[] = [];
  const client = new ShopeeClient({ partnerId: 1, partnerKey: "test", apiBaseUrl: "https://example.invalid", maxRetries: 0, logger: (e) => logs.push(e), fetch: async () => new Response(JSON.stringify({ error: "", response: { order_list: [order("A")] } }), { status: 200 }) });
  const result = await client.request({ path: "/api/v2/order/get_order_detail", method: "GET" });
  assert.ok(!JSON.stringify(result).includes("PRIVATE_"));
  const failing = new ShopeeClient({ partnerId: 1, partnerKey: "test", apiBaseUrl: "https://example.invalid", maxRetries: 0, logger: (e) => logs.push(e), fetch: async () => new Response(JSON.stringify({ error: "error_rate_limit_PRIVATE_PHONE", message: "PRIVATE_ADDRESS", response: privateData }), { status: 200 }) });
  await assert.rejects(failing.request({ path: "/api/v2/order/get_order_detail", method: "GET" }), (e: unknown) => e instanceof ShopeeApiError && e.category === "rate_limit" && e.retryable && !JSON.stringify(e).includes("PRIVATE_"));
  assert.ok(!JSON.stringify(logs).includes("PRIVATE_"));
});

test("incremental windows use completed watermark with overlap; outages read newest first, cold still reconciles old changes", () => {
  const first = planSalesWindows("hot", NOW, config);
  assert.equal(first.windows[0].from, Date.parse("2026-12-11T00:00:00+07:00") / 1000);
  const next = planSalesWindows("hot", NOW, config, "2026-12-11T04:50:00Z");
  assert.equal(next.windows[0].from, Date.parse("2026-12-11T04:40:00Z") / 1000);
  const outage = planSalesWindows("hot", NOW, config, "2026-12-08T04:50:00Z");
  assert.equal(outage.windows[0].to, NOW.getTime() / 1000);
  assert.equal(outage.windows.at(-1)!.from, Date.parse("2026-12-08T04:40:00Z") / 1000);
  for (let i = 1; i < outage.windows.length; i++) assert.equal(outage.windows[i].to, outage.windows[i - 1].from);
  assert.equal(planSalesWindows("cold", NOW, config).field, "update_time");
  assert.deepEqual(planSalesWindows("hot", NOW, config, "2099-01-01"), first, "future watermark cannot skip today");
});

// In-memory storage exercises the real runner, page checkpoints and fixture API;
// queue SQL has a separate PostgreSQL test harness.
function storage() {
  const state = { watermark: null as string | null, rows: [] as Record<string, unknown>[], writes: 0 };
  const db = {
    from(table: string) {
      const q = { select() { return q; }, eq() { return q; }, async maybeSingle() { return { error: null, data: table === "shops" ? { id: "shop", external_shop_id: "1", channel: "shopee" } : { sales_sync_enabled: true, sales_hot_watermark_at: state.watermark } }; } };
      return q;
    },
    rpc(name: string, args: Record<string, unknown>) {
      if (name === "advance_product_sales_watermark") { state.watermark = args.p_until as string; state.writes++; return { error: null }; }
      state.rows.push(...args.p_rows as Record<string, unknown>[]);
      return { async single() { return { error: null, data: { inserted: 1, updated: 0, skipped_stale: 0, products_created: 1 } }; } };
    },
  } as unknown as SupabaseClient;
  return { db, state };
}

test("multi-page runner yields, resumes frozen upper bound, saves minimal lines and advances only after completion", async () => {
  const { db, state } = storage();
  const reader = new FixtureProductSalesReader({ orders: new Map(["A", "B", "C"].map((sn) => [sn, order(sn)])), pageSize: 1 });
  const runner = new ProductSalesFactsReadRunner({ db, reader, config: { ...config, callsPerSlice: 2 } });
  const job = { shop_id: "shop", mode: "incremental", metadata: { strategy: "hot" }, records_fetched: 0, records_created: 0, records_updated: 0, records_failed: 0 } as SliceInput["job"];
  let completed = false;
  for (let i = 0; i < 10; i++) {
    const progress = new JobProgress(job, () => 0);
    const input = { job, progress, db, config, now: () => new Date(NOW.getTime() + i * 60_000), budget: new ExecutionBudget({ timeMs: 10000, maxApiCalls: 30, clock: () => 0 }), lease: { async checkpoint() { return { cancelRequested: false }; } } } as unknown as SliceInput;
    const result = await runner.runSlice(input);
    if (result.kind === "done") { completed = true; break; }
    assert.equal(state.watermark, null, "unfinished work must never move watermark");
    job.metadata = progress.toPatch().metadata!;
  }
  assert.ok(completed);
  assert.equal(state.watermark, NOW.toISOString());
  assert.equal(state.writes, 1);
  assert.equal(state.rows.length, 3);
  assert.ok(!JSON.stringify(state.rows).includes("PRIVATE_"));
  assert.equal(state.rows[0].model_sku, "CARPET-M");
  assert.equal(state.rows[0].unit_discounted_price, "125000.50");
});

test("missing requested order prevents advancing the successful watermark", async () => {
  const { db, state } = storage();
  const reader = new FixtureProductSalesReader({ orders: new Map([["A", order("A")]]) });
  reader.getOrderDetails = async () => ({ error: "", response: { order_list: [] } });
  const runner = new ProductSalesFactsReadRunner({ db, reader, config });
  const job = { shop_id: "shop", mode: "incremental", metadata: { strategy: "hot" }, records_fetched: 0, records_created: 0, records_updated: 0, records_failed: 0 } as SliceInput["job"];
  const result = await runner.runSlice({ job, progress: new JobProgress(job), config, now: () => NOW, budget: new ExecutionBudget({ timeMs: 10000, maxApiCalls: 30 }), lease: { async checkpoint() { return { cancelRequested: false }; } } } as unknown as SliceInput);
  assert.equal(result.kind, "done");
  if (result.kind === "done") assert.equal(result.logStatus, "partial");
  assert.equal(state.watermark, null);
});
