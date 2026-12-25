// ADS-WEEKLY-1: weekly plan, change log reads, Zalo texts and receivers.
//   node --test src/lib/channels/shopee/ads/weekly.test.ts      (all figures made up)
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { SupabaseClient } from "@supabase/supabase-js";

import { resolveAdsRecipients } from "../../../notifications/ads-recipients.ts";
import { ADS_MESSAGE_MAX_CHARS, formatAdsWeeklyMessages, formatCampaignOffMessages } from "../../../notifications/ads-report-message.ts";
import type { ProductMargin } from "../margins/salework-orders.ts";
import type { OtherRate } from "../margins/margin.ts";
import type { StoredShopMargins } from "../margins/store.ts";
import { findSwitchedOffCampaigns } from "./switched-off.ts";
import { itemSalesOf } from "./weekly-source.ts";
import { buildWeeklyPlan, DEFAULT_VALUE_RATIO, isSeasonal, valueRatioOf, type WeeklyCampaign } from "./weekly.ts";

const NOW = new Date("2026-12-28T00:30:00Z");
const product = (itemId: string, over: Partial<ProductMargin> = {}): ProductMargin => ({ itemId, name: itemId, orders: 100, lostOrders: 0, units: 100, grossValue: 10_000_000, placedValue: 10_000_000, netRevenue: 6_400_000, cost: 3_300_000, missingCostValue: 0, ...over });
const file = (products: ProductMargin[]): StoredShopMargins => ({ shopId: "s", shopName: "s", from: "2026-12-01", to: "2026-12-20", ordersDone: 1, ordersLost: 0, ordersSkipped: 0, adTopUp: 0, importedAt: "", products });
const campaign = (over: Partial<WeeklyCampaign> = {}): WeeklyCampaign => ({ id: "c", shopId: "s", shopName: "Shop", campaignName: "Chiến dịch", displayName: "Thảm", productNames: ["Thảm"], shopLevel: false, itemIds: ["1"], imageUrl: null, thumbnailUrl: null, roasTarget: 14, dailyBudget: 400_000, spend: 1_400_000, revenue: 16_100_000, orders: 80, clicks: 900, activeDays: 7, previous: { orders: 80, clicks: 900 }, lastConfigChangeAt: null, ...over });
const plan = (campaigns: WeeklyCampaign[], products = [product("1")], sales = new Map()) => buildWeeklyPlan({ campaigns, margins: [file(products)], sales, now: NOW });

test("cost, fees and budget use come from the file and the week; the profit follows the same formula", () => {
  // margin before ads 64 − 33 − 6,6 = 24,4 %; ads = 1,08 / (0,79 × 11,5) = 11,9 %
  const t = plan([campaign()]).rest[0];
  assert.equal(t.result.action, "hold");
  assert.ok(Math.abs(t.result.estimatedMargin! - (0.244 - 1.08 / (0.79 * 11.5))) < 1e-9);
  assert.ok(Math.abs(t.profit! - (0.244 * 0.79 * 16_100_000 - 1.08 * 1_400_000)) < 1);
  // 1,4 tr over 7 days × 220k = 91 % of the budget
  assert.equal(plan([campaign({ dailyBudget: 220_000 })]).act[0].result.action, "raise_budget");
  // the same spend in 2 days only: the budget counts the days with spend
  assert.equal(plan([campaign({ dailyBudget: 770_000, activeDays: 2 })]).act[0].result.action, "raise_budget");
});

test("a campaign without reliable margins is never judged, and says why", () => {
  const cases: Array<[Partial<WeeklyCampaign>, ProductMargin[], RegExp]> = [
    [{ shopId: "other" }, [], /chưa có số liệu phí và giá vốn/],
    [{}, [], /Sản phẩm chưa có số liệu phí/],
    [{ itemIds: ["1", "2"] }, [product("1")], /1\/2 sản phẩm/],
    [{ itemIds: [] }, [product("1")], /Chưa biết sản phẩm/],
    [{}, [product("1", { orders: 5 })], /Mới có 5 đơn/],
    [{}, [product("1", { missingCostValue: 5_000_000 })], /Thiếu giá vốn/],
    [{}, [product("1", { grossValue: 0 })], /Chưa có giá trị bán/],
  ];
  for (const [over, products, why] of cases) {
    const p = plan([campaign(over)], products);
    assert.deepEqual([p.act.length, p.rest.length], [0, 0]);
    assert.match(p.skipped[0].reason, why);
  }
});

test("r: measured only from comparable numbers, otherwise the default; never above the share of orders that were paid", () => {
  const shop = file([product("1"), product("2", { grossValue: 7_000_000 })]);
  const sales = (rows: Array<[string[], number]>) => itemSalesOf(rows.map(([item_ids, broad_gmv]) => ({ item_ids, broad_gmv })));
  assert.deepEqual(valueRatioOf(["1"], shop, null), { value: DEFAULT_VALUE_RATIO, source: "default" });
  assert.deepEqual(valueRatioOf(["1"], shop, sales([[["1"], 10_000_000], [["1"], 6_000_000]])), { value: 0.625, source: "measured" });
  // organic sales in the file: 10 tr sold against 5 tr of ads sales says nothing about the ads
  assert.equal(valueRatioOf(["1"], shop, sales([[["1"], 5_000_000]])).source, "default");
  // sold by a multi-product campaign as well
  assert.equal(valueRatioOf(["1"], shop, sales([[["1"], 16_000_000], [["1", "2"], 1]])).source, "default");
  // a file that misses most orders
  assert.equal(valueRatioOf(["1"], shop, sales([[["1"], 90_000_000]])).source, "default");
  assert.equal(valueRatioOf(["1"], file([product("1", { placedValue: 20_000_000 })]), null).value, 0.5);
});

test("Tết / Noel campaigns keep their own plan; look-alike words do not", () => {
  const s = (campaignName: string, productNames = ["Thảm"], shopLevel = false) => isSeasonal({ campaignName, productNames, shopLevel });
  assert.ok(s("Nhóm Tết 09/12") && s("Thảm NOEL đỏ") && s("quà Giáng Sinh") && s("x", ["Decor Tết", "Bao lì xì Tết"]));
  assert.ok(!s("Thảm chi tiết đẹp") && !s("x", ["Decor Tết", "Thảm"]) && !s("Tết", ["Tết"], true) && !s("x", []));
  const t = plan([campaign({ campaignName: "Nhóm Tết", clicks: 9000 })]).rest[0];
  assert.deepEqual([t.result.action, t.result.checkAfter], ["hold_protected", null]);
});

test("changed 2 days ago → wait; unknown previous week → no false order drop; most spend first", () => {
  assert.equal(plan([campaign({ lastConfigChangeAt: new Date("2026-12-26T00:00:00Z") })]).rest[0].result.action, "wait");
  const drop = { orders: 40, clicks: 800, previous: { orders: 80, clicks: 900 } };
  assert.equal(plan([campaign(drop)]).act[0].result.action, "step_back");
  assert.equal(plan([campaign({ ...drop, previous: null })]).rest[0].result.action, "hold");
  const p = plan([campaign({ id: "a", ...drop }), campaign({ id: "b", ...drop, spend: 1_500_000 })]);
  assert.deepEqual(p.act.map((t) => t.campaign.id), ["b", "a"]);
});

// ---------------------------------------------------------------- Zalo

test("weekly message: numbers of the plan, split below Zalo's limit, no product cost", () => {
  const many = Array.from({ length: 30 }, (_, i) => campaign({ id: `c${i}`, displayName: `Thảm trải sàn loại rất dài để kiểm tra phần cắt tên số ${i}`, revenue: 4_000_000 }));
  const report = { range: { from: "2026-12-21", to: "2026-12-27" }, plan: plan(many), history: "recent" as const };
  const m = formatAdsWeeklyMessages(report);
  assert.ok(m.length > 1 && m.every((x) => x.length <= ADS_MESSAGE_MAX_CHARS));
  const all = m.join("\n");
  assert.match(m[0], /số liệu 21\/12–27\/12\) \(1\//);
  assert.match(all, /Cần xử lý 30, chưa cần đổi 0/);
  assert.match(all, /1\. CẮT: .*\n {2}ROAS đặt 14,00 → 15,00\. Chi 1\.400\.000 ₫/);
  assert.match(all, /Còn 15 chiến dịch khác/);
  assert.match(all, /Bỏ qua chiến dịch bạn vừa đổi/);
  assert.doesNotMatch(all, /giá vốn/i);
});

test("receivers: off by default, and only exact, unique names", () => {
  const active = [{ id: "1", name: "Người A" }, { id: "2", name: "Người B" }, { id: "3", name: "Trùng" }, { id: "4", name: "trùng" }];
  const r = (names?: string, on = "true") => resolveAdsRecipients({ ADS_ZALO_ENABLED: on, ADS_ZALO_RECIPIENTS: names }, active);
  assert.deepEqual(resolveAdsRecipients({}, active), { ok: false, reason: "DISABLED" });
  assert.deepEqual(r(), { ok: false, reason: "NO_RECIPIENTS" });
  assert.deepEqual(r("người a "), { ok: true, ids: ["1"] });
  assert.deepEqual(r("Người A, Người C"), { ok: false, reason: "UNKNOWN_RECIPIENT" });
  assert.deepEqual(r("Trùng"), { ok: false, reason: "UNKNOWN_RECIPIENT" });
  const src = readFileSync(new URL("../../../notifications/ads-report.ts", import.meta.url), "utf8");
  assert.equal(src.match(/sendNotification\(\{/g)?.length, src.match(/recipientIds: to\.ids/g)?.length, "never to every active recipient");
});

function db(tables: Record<string, Array<Record<string, unknown>>>) {
  return {
    from: (t: string) => {
      const f: Array<(r: Record<string, unknown>) => boolean> = [];
      const q: Record<string, unknown> = { then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: (tables[t] ?? []).filter((r) => f.every((x) => x(r))), error: null }).then(ok) };
      for (const k of ["select", "order", "limit"]) q[k] = () => q;
      q.eq = (c: string, v: unknown) => (f.push((r) => r[c] === v), q);
      q.gt = (c: string, v: number) => (f.push((r) => (r[c] as number) > v), q);
      q.gte = (c: string, v: string) => (f.push((r) => String(r[c]) >= v), q);
      q.in = (c: string, v: unknown[]) => (f.push((r) => v.includes(r[c])), q);
      return q;
    },
  } as unknown as SupabaseClient;
}

test("switched off: only campaigns that were running, spent money, and did not end as planned", async () => {
  const ev = (id: number, campaign_id: string, over = {}) => ({ id, campaign_id, field: "provider_status", old_value: "ongoing", new_value: "paused", changed_at: "2026-12-27T20:00:00Z", ...over });
  const c = (id: string, over = {}) => ({ id, provider_campaign_id: id, campaign_name: `Tên ${id}`, provider_status: "paused", provider_end_at: null, shops: { shop_name: "Shop" }, ...over });
  const tables = {
    shopee_ads_campaign_config_history: [ev(1, "seen"), ev(2, "off"), ev(3, "back"), ev(4, "planned", { new_value: "ended" }), ev(5, "idle"), ev(6, "old", { changed_at: "2026-12-20T00:00:00Z" }), ev(7, "resumed", { old_value: "paused", new_value: "ongoing" }), ev(8, "budget", { field: "daily_budget" })],
    shopee_ads_campaigns: [c("seen"), c("off"), c("back", { provider_status: "ongoing" }), c("planned", { provider_status: "ended", provider_end_at: "2026-12-27T17:00:00Z" }), c("idle"), c("old"), c("resumed"), c("budget")],
    shopee_ads_campaign_daily_performance: ["seen", "off", "back", "planned", "old"].map((campaign_id) => ({ campaign_id, expense: "250000", report_date: "2026-12-26" })),
  };
  const r = await findSwitchedOffCampaigns(db(tables), { afterId: 1, now: NOW });
  assert.equal(r.lastId, 5);
  assert.deepEqual(r.campaigns.map((x) => x.name), ["Tên off"]);
  assert.deepEqual(await findSwitchedOffCampaigns(db(tables), { afterId: 5, now: NOW }), { lastId: null, campaigns: [] });
  const [text] = formatCampaignOffMessages(r.campaigns);
  assert.match(text, /Tên off \(Shop\)\n {2}Trạng thái: tạm dừng\. Chi 7 ngày qua 250\.000 ₫\. Hệ thống thấy lúc 03:00 28\/12/);
});

test("other costs typed in replace the default share, per shop", () => {
  const week = (otherRates?: Map<string, OtherRate>) => buildWeeklyPlan({ campaigns: [campaign()], margins: [file([product("1")])], sales: new Map(), now: NOW, otherRates }).rest.concat(buildWeeklyPlan({ campaigns: [campaign()], margins: [file([product("1")])], sales: new Map(), now: NOW, otherRates }).act)[0].result.breakevenRoas!;
  assert.ok(Math.abs(week(new Map([["s", { pct: 0.11, base: "value" }]])) - 1.08 / (0.79 * 0.2)) < 1e-9);
  // 6 % of revenue, and revenue is 64 % of the selling value
  assert.ok(Math.abs(week(new Map([["s", { pct: 0.06, base: "revenue" }]])) - 1.08 / (0.79 * (0.31 - 0.06 * 0.64))) < 1e-9);
  assert.equal(week(new Map([["other", { pct: 0.11, base: "value" }]])), week());
});
