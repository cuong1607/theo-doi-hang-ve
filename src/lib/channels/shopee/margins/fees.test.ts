// node --test src/lib/channels/shopee/margins/fees.test.ts
import { readFileSync } from "node:fs";
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";

import { activeFeeSyncTypes } from "../../core/sync-domains.ts";
import { ExecutionBudget } from "../../core/retry-policy.ts";
import type { SyncJobRow } from "../../core/sync-jobs.ts";
import { JobProgress } from "../../core/sync-progress.ts";
import type { SliceInput } from "../../core/sync-runner.ts";
import { ShopeeApiError } from "../errors.ts";
import type { ShopeeFlags } from "../config.ts";
import { feeLinesOf, minimalPayout, minimalPayouts, orderDateOf, parseReleasedOrders, split, type FeeLine, type MinimalPayout } from "./fee-lines.ts";
import { assertFeeReadRequest, FEE_READ_ENDPOINTS, isRefusedRequest, RealFeeReader, type FeeReader } from "./fee-reader.ts";
import { dueFeeSlot, OrderFeesReadRunner, runFeeSchedulerTick } from "./fee-sync.ts";
import { readSaleworkCosts } from "./salework-orders.ts";
import { loadCostCoverage } from "./store.ts";

const sample = (name: string) => {
  const j = JSON.parse(readFileSync(new URL(`../../../../../tests/fixtures/shopee/escrow/realvn_${name}.json`, import.meta.url), "utf8"));
  return j.response ?? j;
};
const RELEASED = Date.UTC(2026, 11, 10) / 1000;
const sum = (rows: FeeLine[], k: "placedValue" | "keptValue" | "netRevenue" | "adTopUp") => rows.reduce((s, r) => s + r[k], 0);

test("a normal payout: totals are kept and the affiliate fee stays with its item", () => {
  const raw = sample("standard");
  const lines = feeLinesOf(minimalPayout(raw)!, RELEASED)!;
  assert.equal(lines.length, 3);
  assert.deepEqual([sum(lines, "placedValue"), sum(lines, "keptValue"), sum(lines, "netRevenue")], [192_099, 192_099, 119_073]);
  assert.equal(lines[0].sku, "tham_long_cuu_40cmx60cm");
});

test("a returned order keeps no value and its loss", () => {
  const lines = feeLinesOf(minimalPayout(sample("returned"))!, RELEASED)!;
  assert.deepEqual([sum(lines, "placedValue"), sum(lines, "keptValue"), sum(lines, "netRevenue")], [358_800, 0, -2_700]);
});

const payout = (sn: string, income: Record<string, unknown> = {}): MinimalPayout => ({ order_sn: sn, order_income: { escrow_amount: 60_000, items: [{ line_item_id: `L${sn}`, item_id: 1, model_id: 11, model_sku: " Ga-1M6 ", quantity_purchased: 1, discounted_price: 100_000 }], ...income } });

test("the shares of a payout: affiliate, voucher, shipping", () => {
  const parts = (name: string) => {
    const l = feeLinesOf(minimalPayout(sample(name))!, RELEASED)!;
    return [l.reduce((s, r) => s + r.affiliateFee, 0), l.reduce((s, r) => s + r.sellerVoucher, 0), l.reduce((s, r) => s + r.shippingCost, 0)];
  };
  // real payouts: shipping is covered by the buyer, by Shopee's rebate or by the return protection
  assert.deepEqual([parts("standard"), parts("buyer_shipping"), parts("returned")], [[5_663, 0, 0], [0, 0, 0], [0, 0, 0]]);
  const [l] = feeLinesOf(payout("1", { voucher_from_seller: 3_000, seller_coin_cash_back: 500, final_shipping_fee: -7_000, buyer_paid_shipping_fee: 5_000 }), RELEASED)!;
  assert.deepEqual([l.sellerVoucher, l.shippingCost], [3_500, 2_000]);
});

test("ads top-ups are put back; the amount after adjustment wins", () => {
  const [l] = feeLinesOf(payout("261101AAA", { ads_escrow_top_up_fee_or_technical_support_fee: 5_000, escrow_amount_after_adjustment: 50_000 }), RELEASED)!;
  assert.deepEqual([l.netRevenue, l.adTopUp, l.sku, l.orderDate], [55_000, 5_000, "ga-1m6", "2026-11-01"]);
});

test("an answer without a payout or an item is refused, never read as zero", () => {
  assert.equal(feeLinesOf(payout("1", { escrow_amount: undefined }), RELEASED), null);
  assert.equal(feeLinesOf(payout("1", { items: [] }), RELEASED), null);
  assert.equal(feeLinesOf(payout("1", { items: [{ item_id: 1, quantity_purchased: 1 }] }), RELEASED), null);
  assert.equal(minimalPayout({ order_sn: "1" }), null);
});

test("nothing personal passes the reader", () => {
  const raw = { ...sample("standard"), buyer_user_name: "SECRET", order_income: { ...sample("standard").order_income, buyer_payment_method: "SECRET", tax_registration_code: "SECRET" } };
  assert.ok(!JSON.stringify([minimalPayout(raw), minimalPayouts([{ escrow_detail: raw }])]).includes("SECRET"));
  assert.equal(minimalPayouts([{ escrow_detail: raw }]).length, 1);
});

test("released orders, order dates and splitting", () => {
  assert.deepEqual(parseReleasedOrders({ more: true, escrow_list: [{ order_sn: "A", payout_amount: 1, escrow_release_time: 5 }, { order_sn: "B" }] }), { more: true, orders: [{ orderSn: "A", releasedAt: 5 }] });
  assert.equal(orderDateOf("269999XX", RELEASED), "2026-12-03", "not a date → a week before the payout");
  assert.equal(orderDateOf("261231XX", RELEASED), "2026-12-03", "after the payout → not used");
  assert.deepEqual(split(100, [1, 1, 1]).reduce((a, b) => a + b), 100);
  assert.deepEqual(split(-7, [0, 0]).reduce((a, b) => a + b), -7);
});

test("three read paths only, each with its own method", () => {
  const { list, batch, detail } = FEE_READ_ENDPOINTS;
  for (const [m, p] of [["GET", list], ["POST", batch], ["GET", detail]]) assertFeeReadRequest(m, p);
  for (const [m, p] of [["POST", list], ["GET", batch], ["POST", detail], ["GET", "/api/v2/order/get_order_detail"], ["POST", "/api/v2/ads/edit_manual_product_ads"], ["POST", `${batch}/`]]) assert.throws(() => assertFeeReadRequest(m, p), `${m} ${p}`);
});

test("batch read: order list in the body, buyer data dropped", async () => {
  const sent: Array<Record<string, unknown>> = [];
  const entry = { escrow_detail: { order_sn: "A", buyer_user_name: "someone", order_income: { escrow_amount: 1, items: [] } } };
  const client = { request: async (o: Record<string, unknown>) => (sent.push(o), { data: { response: [entry] } }) };
  const reader = new RealFeeReader({ client, connections: { getValidAccessToken: async () => "t", recordApiFailure: async () => {} } } as unknown as ConstructorParameters<typeof RealFeeReader>[0]);
  const got = await reader.payouts({ shopId: "s", externalShopId: "1" }, ["A", "B"]);
  assert.deepEqual([sent[0].method, sent[0].path, sent[0].body, sent[0].query], ["POST", FEE_READ_ENDPOINTS.batch, { order_sn_list: ["A", "B"] }, undefined]);
  assert.equal(got[0].order_sn, "A");
  assert.ok(!JSON.stringify(got).includes("someone"));
});

// ---------------------------------------------------------------- job

const err = (errorCode: string) => new ShopeeApiError({ apiPath: "x", errorCode, message: "x" });
const NOW = new Date("2026-12-20T03:00:00Z");

function world(reader: Partial<FeeReader>, settings: { enabled: boolean; synced_to: string | null } | null = { enabled: true, synced_to: "2026-12-19T22:00:00Z" }) {
  const saved: FeeLine[] = [];
  const rpcs: string[] = [];
  const updates: unknown[] = [];
  const from = (table: string) => {
    const q = {
      select: () => q,
      eq: () => q,
      update: (v: unknown) => (updates.push(v), q),
      maybeSingle: async () => ({ data: table === "shops" ? { id: "s", external_shop_id: "9", channel: "shopee" } : settings, error: null }),
      then: (ok: (v: unknown) => void) => ok({ error: null }),
    };
    return q;
  };
  const rpc = async (name: string, a: { p_rows?: FeeLine[] }) => (rpcs.push(name), saved.push(...(a.p_rows ?? [])), { error: null, data: 1 });
  const db = { from, rpc } as unknown as SupabaseClient;
  const job = { shop_id: "s", metadata: {}, records_fetched: 0, records_created: 0, records_updated: 0, records_failed: 0 } as unknown as SyncJobRow;
  let progress = new JobProgress<unknown>(job);
  const slice = () =>
    new OrderFeesReadRunner({ db, reader: reader as FeeReader }).runSlice({ job, progress, lease: { checkpoint: async () => ({ cancelRequested: false }) }, budget: new ExecutionBudget({ timeMs: 60_000, maxApiCalls: 100 }), now: () => NOW } as unknown as SliceInput);
  /** Runs to the end; the progress goes through JSON between slices, like in the database. */
  const run = async () => {
    for (let n = 1; ; n++) {
      const r = await slice();
      if (r.kind !== "more") return { ...r, slices: n };
      const p = JSON.parse(JSON.stringify(progress.toPatch()));
      Object.assign(job, { metadata: p.metadata, records_fetched: p.records_fetched ?? progress.counters.fetched, records_failed: p.records_failed ?? progress.counters.failed });
      progress = new JobProgress<unknown>(job);
    }
  };
  return { run, saved, rpcs, updates, stats: () => progress };
}
const sns = (n: number, tag = "A") => Array.from({ length: n }, (_, i) => ({ orderSn: `261110${tag}${i}`, releasedAt: RELEASED }));

test("job: pages, batches of 20, several slices, then margins and the new mark", async () => {
  const sizes: number[] = [];
  const w = world({
    listReleased: async (_c, { page }) => ({ orders: sns(100, `P${page}-`), more: page < 2 }),
    payouts: async (_c, ids) => (sizes.push(ids.length), ids.map((id) => payout(id))),
  });
  const r = await w.run();
  assert.equal(r.kind, "done");
  assert.ok(r.slices > 1);
  assert.deepEqual([sizes.length, Math.max(...sizes), w.saved.length], [10, 20, 200]);
  assert.equal(w.rpcs.at(-1), "refresh_shopee_fee_margins");
  assert.deepEqual(w.updates, [{ synced_to: NOW.toISOString() }]);
});

test("job: batch read refused → one order at a time, nothing lost", async () => {
  let batch = 0;
  const w = world({
    listReleased: async () => ({ orders: sns(30), more: false }),
    payouts: async () => (batch++, Promise.reject(err("error_param"))),
    payout: async (_c, id) => payout(id),
  });
  assert.equal((await w.run()).kind, "done");
  assert.deepEqual([batch, new Set(w.saved.map((l) => l.orderId)).size], [1, 30]);
});

test("job: orders missing from a batch are read on their own", async () => {
  const w = world({ listReleased: async () => ({ orders: sns(20), more: false }), payouts: async (_c, ids) => ids.slice(1).map((id) => payout(id)), payout: async (_c, id) => payout(id) });
  await w.run();
  assert.equal(new Set(w.saved.map((l) => l.orderId)).size, 20);
});

test("job: a batch read that times out or is not allowed never stops the reading", async () => {
  for (const [code, tries] of [["timeout", 3], ["error_permission", 1], ["error_server", 3]] as const) {
    let batch = 0;
    const w = world({ listReleased: async () => ({ orders: sns(100), more: false }), payouts: async () => (batch++, Promise.reject(err(code))), payout: async (_c, id) => payout(id) });
    assert.equal((await w.run()).kind, "done", code);
    assert.deepEqual([batch, new Set(w.saved.map((l) => l.orderId)).size], [tries, 100], code);
  }
});

test("job: login and speed errors stop it; the mark does not move", async () => {
  for (const code of ["error_auth", "too_many_requests"]) {
    const w = world({ listReleased: async () => ({ orders: sns(5), more: false }), payouts: async () => Promise.reject(err(code)), payout: async () => Promise.reject(err(code)) });
    await assert.rejects(w.run());
    assert.deepEqual([w.updates, w.saved], [[], []]);
  }
  assert.ok(isRefusedRequest(err("error_param")) && !isRefusedRequest(err("error_auth")) && !isRefusedRequest(err("network_error")));
});

test("job: many unreadable orders fail the run instead of giving wrong margins", async () => {
  const w = world({ listReleased: async () => ({ orders: sns(10), more: false }), payouts: async (_c, ids) => ids.map((id) => payout(id, { items: [] })) });
  await assert.rejects(w.run(), /10\/10/);
  assert.deepEqual([w.updates, w.rpcs], [[], []]);
});

test("job: a shop switched off reads nothing", async () => {
  const w = world({}, { enabled: false, synced_to: null });
  assert.equal((await w.run()).kind, "done");
  assert.deepEqual([w.rpcs, w.updates], [[], []]);
});

test("schedule: hourly until the first run, then once a day at 05:00", () => {
  const at = (s: string) => new Date(s);
  assert.equal(dueFeeSlot(at("2026-12-20T03:00:00Z"), { synced_to: null, last_slot_at: null }), true);
  assert.equal(dueFeeSlot(at("2026-12-20T03:00:00Z"), { synced_to: null, last_slot_at: "2026-12-20T02:30:00Z" }), false);
  const s = { synced_to: "2026-12-19T22:00:00Z", last_slot_at: "2026-12-19T22:00:05Z" };
  assert.equal(dueFeeSlot(at("2026-12-20T21:59:00Z"), s), false);
  assert.equal(dueFeeSlot(at("2026-12-20T22:00:00Z"), s), true);
});

test("schedule: a missing table is reported, not thrown", async () => {
  const q = { select: () => q, eq: () => q, then: (ok: (v: unknown) => void) => ok({ data: null, error: { message: "relation does not exist" } }) };
  assert.deepEqual(await runFeeSchedulerTick({ from: () => q } as unknown as SupabaseClient), { error: "relation does not exist" });
  assert.deepEqual(activeFeeSyncTypes({ adsEnabled: true, adsDataSource: "real" } as ShopeeFlags, { SHOPEE_FEE_SYNC_ENABLED: "false" }), []);
});

test("cost list: the newest price, SKUs only sold with others, and the variation map", () => {
  const head = ["Mã đơn", "Trạng thái", "Shop", "Ngày tạo", "Mã sản phẩm", "Mã Salework", "Tên sản phẩm", "Mã phân loại", "Số lượng", "Tổng giá trị sản phẩm", "Nạp ví QC / phí hỗ trợ kỹ thuật", "Doanh thu từ Shopee", "Chi phí giá vốn"];
  const one = (id: number, date: string, cost: number, sku = "GA-1", model = 11) => [String(id), "THÀNH CÔNG", "s", date, 1, sku, "n", model, 2, 100_000, 0, 60_000, cost];
  const more = (sku: string, model: unknown) => [null, null, null, null, 2, sku, "n", model, 1];
  const old = Array.from({ length: 9 }, (_, i) => one(i, "10/11/2026", 80_000));
  const recent = Array.from({ length: 5 }, (_, i) => one(100 + i, "05/12/2026", 90_000));
  const { costs, models } = readSaleworkCosts([head, ...old, ...recent, one(200, "06/12/2026", 92_000), more("Coc", null)]);
  assert.deepEqual(costs, [{ sku: "ga-1", unitCost: 45_000 }, { sku: "coc", unitCost: 2_000 }]);
  assert.deepEqual(models, [{ itemId: "1", modelId: "11", sku: "ga-1" }, { itemId: "2", modelId: "0", sku: "coc" }]);
});

test("accounting costs are only read: migrations 00094 and 00095 change nothing outside the Shopee pages", () => {
  const read = (name: string) => readFileSync(new URL(`../../../../../supabase/migrations/${name}.sql`, import.meta.url), "utf8").replace(/--.*$/gm, "");
  const created = (sql: string) => [...sql.matchAll(/CREATE (?:OR REPLACE )?(\w+) public\.(\w+)/g)].map((m) => `${m[1]} ${m[2]}`);
  const costs = read("00094_shopee_accounting_costs");
  const base = read("00095_shopee_base_sku_costs");
  for (const sql of [costs, base]) assert.doesNotMatch(sql, /\b(INSERT|UPDATE|DELETE|TRUNCATE|DROP|TRIGGER|ALTER|LOCK)\b/i);
  assert.deepEqual(created(costs), ["VIEW accounting_product_costs", "VIEW shopee_accounting_costs", "VIEW shopee_costed_fee_lines", "VIEW shopee_costed_sales_lines", "FUNCTION shopee_business_days", "FUNCTION shopee_cost_coverage"]);
  assert.deepEqual(created(base), ["FUNCTION shopee_base_sku", "VIEW shopee_costed_fee_lines", "VIEW shopee_costed_sales_lines", "FUNCTION shopee_cost_coverage"]);
});

test("cost coverage: numbers arrive as numbers, an unknown price stays null", async () => {
  const db = { rpc: async () => ({ data: { sources: [{ source: "accounting", skus: 3, value: "900.00" }, { source: null, skus: 1, value: "100.00" }], unmatched: [{ sku: "x", name: null, orders: 2, value: "100.00", source: null, unitCost: null, reason: "not_found" }] }, error: null }) } as unknown as SupabaseClient;
  const c = await loadCostCoverage(db, ["s"]);
  assert.deepEqual(c.sources.map((s) => s.value), [900, 100]);
  assert.deepEqual([c.unmatched[0].value, c.unmatched[0].unitCost, c.unmatched[0].source], [100, null, null]);
});
