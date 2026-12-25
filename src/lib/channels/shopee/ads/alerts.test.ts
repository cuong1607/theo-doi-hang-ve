// node --test src/lib/channels/shopee/ads/alerts.test.ts  (pure: no DOM, DB, network)
import { test } from "node:test";
import assert from "node:assert/strict";

import { ADS_ALERT_LABELS, ADS_ALERT_RULES, buildAdsAlerts, countAlerts, rowComparison, sameHoursLabel } from "./alerts.ts";
import { parseAdsFilters } from "./filters.ts";
import { buildFixtureDashboard } from "./fixtures.ts";
import { mapCampaignSameHours, type AdsCampaignSameHoursRow } from "./hourly.ts";
import { deriveMetrics, ZERO_TOTALS } from "./metrics.ts";
import { campaignMargin, indexMargins, profitAfterAds } from "./campaign-margin.ts";
import type { AdsCampaignMargin, AdsCampaignRow, AdsSameHours, AdsTotals } from "./view-models.ts";

const TODAY = "2026-10-28";
const NOW = new Date("2026-10-28T07:30:00Z"); // 14:30 VN
const WEEK = { preset: "7d", from: "2026-10-22", to: TODAY } as const;
const DAY = { preset: "today", from: TODAY, to: TODAY } as const;

const m = (t: Partial<AdsTotals>) => deriveMetrics({ ...ZERO_TOTALS, ...t });
const HEALTHY = { spend: 1_000_000, revenue: 12_000_000, orders: 40, clicks: 600, impressions: 20_000 };
const row = (over: Partial<AdsCampaignRow> = {}): AdsCampaignRow => ({
  id: "c1", name: "Chiến dịch 1", shopId: "s1", shopName: "Shop 1", type: "auto", status: "active",
  roasTarget: 10, dailyBudget: null, periodBudget: null, metrics: m(HEALTHY), previous: m(HEALTHY), trend: [], topProducts: [], ...over,
});
const hours = (today: Partial<AdsTotals>, yesterday: Partial<AdsTotals>, over: Partial<AdsSameHours> = {}): AdsSameHours => ({
  currentHour: 14, todaySpend: today.spend ?? 0, compare: { throughHour: 13, today: m(today), yesterday: m(yesterday) }, ...over,
});
const rules = (r: AdsCampaignRow, f: Parameters<typeof buildAdsAlerts>[1] = WEEK) => buildAdsAlerts([r], f, TODAY).flatMap((a) => a.signals.map((s) => `${s.rule}:${s.severity}`));

test("a healthy campaign raises nothing; paused / ended campaigns are never judged", () => {
  assert.deepEqual(rules(row()), []);
  const bad = m({ spend: 900_000, clicks: 500, impressions: 9000 });
  for (const status of ["paused", "ended", "closed", "unknown"] as const) assert.deepEqual(rules(row({ status, metrics: bad })), [], status);
});

test("no order: needs real spend AND clicks; large spend is the only 'danger'", () => {
  const at = (spend: number, clicks: number) => rules(row({ metrics: m({ spend, clicks, impressions: 9000 }), previous: null }));
  assert.deepEqual(at(ADS_ALERT_RULES.minSpend - 1, 500), []);
  assert.deepEqual(at(400_000, ADS_ALERT_RULES.minClicks - 1), []);
  assert.deepEqual(at(400_000, 200), ["no_order:warning"]);
  assert.deepEqual(at(500_000, 200), ["no_order:danger"]);
});

test("ROAS target: 15 % below = info, 30 % below on large spend = warning; target 0 / null is not a target", () => {
  const at = (roas: number, spend = 1_000_000, roasTarget: number | null = 10) => rules(row({ roasTarget, previous: null, metrics: m({ ...HEALTHY, spend, revenue: spend * roas }) }));
  assert.deepEqual(at(9), []);
  assert.deepEqual(at(8.5), ["below_target:info"]);
  assert.deepEqual(at(7), ["below_target:warning"]);
  assert.deepEqual(at(5, 300_000), ["below_target:info"]);
  assert.deepEqual(at(1, 1_000_000, 0), []);
  assert.deepEqual(at(1, 1_000_000, null), []);
});

test("previous period: ROAS −30 % and CPC +30 %, only when both periods carry enough spend and clicks", () => {
  const cur = m({ ...HEALTHY, revenue: 10_000_000, clicks: 400 });
  assert.deepEqual(rules(row({ roasTarget: null, metrics: cur, previous: m({ ...HEALTHY, revenue: 20_000_000 }) })), ["roas_down:warning", "cpc_up:info"]);
  assert.deepEqual(rules(row({ roasTarget: null, metrics: cur, previous: m({ spend: 50_000, revenue: 5_000_000, orders: 5, clicks: 60 }) })), []);
  assert.deepEqual(rules(row({ roasTarget: null, metrics: cur, previous: null })), []);
});

test("a range that is only today gets no order / target alert: Shopee credits orders late", () => {
  const r = row({ metrics: m({ spend: 900_000, clicks: 500, impressions: 9000 }), previous: null });
  assert.deepEqual(rules(r, DAY), []);
  assert.deepEqual(rules(r, { preset: "custom", from: TODAY, to: TODAY }), []);
  assert.deepEqual(rules(r), ["no_order:danger"]);
});

test("same hours: no order today while yesterday had some; a ROAS drop alone stays info unless very large", () => {
  const y = { spend: 600_000, revenue: 6_000_000, orders: 20, clicks: 300, impressions: 10_000 };
  const t = (o: Partial<AdsTotals>) => rules(row({ sameHours: hours({ ...y, ...o }, y) }), DAY);
  assert.deepEqual(t({}), []);
  assert.deepEqual(t({ orders: 0, revenue: 0 }), ["today_no_order:warning"]);
  assert.deepEqual(t({ orders: 10, revenue: 4_000_000 }), ["today_roas_down:info"]);
  assert.deepEqual(t({ orders: 4, revenue: 2_000_000 }), ["today_roas_down:warning"]);
  // yesterday had too few orders to expect one by now
  assert.deepEqual(rules(row({ sameHours: hours({ ...y, orders: 0, revenue: 0 }, { ...y, orders: 2 }) }), DAY), []);
});

test("same hours: a traffic drop is reported once, and not when the budget already explains it", () => {
  const y = { spend: 600_000, revenue: 6_000_000, orders: 20, clicks: 300, impressions: 10_000 };
  const low = { spend: 90_000, revenue: 900_000, orders: 3, clicks: 45, impressions: 4000 };
  assert.deepEqual(rules(row({ sameHours: hours(low, y) }), DAY), ["today_traffic_drop:warning"]);
  assert.deepEqual(rules(row({ dailyBudget: 95_000, sameHours: hours(low, y) }), DAY), ["today_budget:info"]);
  const title = (dailyBudget: number) => buildAdsAlerts([row({ dailyBudget, sameHours: hours(low, y) })], DAY, TODAY)[0].signals[0].title;
  assert.equal(title(95_000), "Sắp hết ngân sách ngày");
  assert.equal(title(80_000), "Đã dùng hết ngân sách ngày");
  assert.deepEqual(rules(row({ dailyBudget: 95_000, sameHours: hours(low, y, { currentHour: 21 }) }), DAY), [], "from 21h a spent budget is normal");
});

test("no comparison = no same-hour alert (missing hours, or fewer than 3 completed hours)", () => {
  const y = { spend: 600_000, revenue: 6_000_000, orders: 20, clicks: 300, impressions: 10_000 };
  assert.deepEqual(rules(row({ sameHours: hours({ spend: 400_000, clicks: 200 }, y, { compare: null }) }), DAY), []);
  assert.deepEqual(rules(row({ sameHours: hours({ spend: 400_000, clicks: 200 }, y, { compare: { throughHour: 1, today: m({ spend: 400_000, clicks: 200 }), yesterday: m(y) } }) }), DAY), []);
  assert.deepEqual(rules(row({ sameHours: null }), DAY), []);
});

test("sorted by severity then spend; one alert per campaign; counts match the list", () => {
  const none = (id: string, spend: number) => row({ id, metrics: m({ spend, clicks: 500, impressions: 9000 }), previous: null });
  const list = buildAdsAlerts([none("small", 200_000), none("big", 900_000), row({ id: "info", metrics: m({ ...HEALTHY, spend: 5_000_000, revenue: 42_000_000 }), previous: null }), none("bigger", 2_000_000)], WEEK, TODAY);
  assert.deepEqual(list.map((a) => a.campaignId), ["bigger", "big", "small", "info"]);
  assert.deepEqual(countAlerts(list), { danger: { campaigns: 2, spend: 2_900_000 }, warning: { campaigns: 1, spend: 200_000 }, info: { campaigns: 1, spend: 5_000_000 } });
});

const sql = (over: Partial<AdsCampaignSameHoursRow> = {}): AdsCampaignSameHoursRow => ({
  campaign_id: "c1", cutoff_hour: 14, today_hours: 14, yesterday_hours: 14, today_expense: "320000.00",
  t_expense: "280000.00", t_impression: 4200, t_clicks: 280, t_direct_order: 1, t_broad_order: 28, t_direct_gmv: "0", t_broad_gmv: "2800000", t_broad_item_sold: 30,
  y_expense: "140000.00", y_impression: 1400, y_clicks: 140, y_direct_order: 1, y_broad_order: 14, y_direct_gmv: "0", y_broad_gmv: "2100000", y_broad_item_sold: 15, ...over,
});

test("SQL row → view model: ratios from sums, compared only when both days have every hour", () => {
  const s = mapCampaignSameHours(sql(), 15);
  assert.equal(s.todaySpend, 320_000);
  assert.equal(s.compare?.throughHour, 13);
  assert.equal(sameHoursLabel(13), "00h–13h59");
  assert.equal(s.compare?.today.roas, 10);
  assert.equal(s.compare?.yesterday.roas, 15);
  assert.equal(s.compare?.today.cpc, 1000);
  assert.equal(mapCampaignSameHours(sql({ yesterday_hours: 13 }), 15).compare, null);
  assert.equal(mapCampaignSameHours(sql({ today_hours: 13 }), 15).compare, null);
  assert.equal(mapCampaignSameHours(sql({ cutoff_hour: 0, today_hours: 0, yesterday_hours: 0 }), 0).compare, null);
});

test("table: 'Hôm nay' compares the same hours, other ranges the previous period", () => {
  const s = mapCampaignSameHours(sql(), 15);
  const r = row({ sameHours: s });
  assert.equal(rowComparison(r, "today")?.current, s.compare?.today);
  assert.equal(rowComparison(r, "7d")?.current, r.metrics);
  assert.equal(rowComparison(row({ previous: null, sameHours: null }), "today"), null);
});

test("sample dashboard: alerts exist, ignore the status filter, and read as short advice (no write wording)", () => {
  const load = (q: Record<string, string>) => buildFixtureDashboard(parseAdsFilters(q, NOW), { now: NOW });
  const d = load({ period: "30d" });
  assert.ok(d.alerts.some((a) => a.campaignName === "Discovery - Combo Test" && a.signals.some((s) => s.rule === "no_order")));
  assert.deepEqual(load({ period: "30d", status: "paused" }).alerts, d.alerts);
  for (const s of d.alerts.flatMap((a) => a.signals)) {
    assert.ok(ADS_ALERT_LABELS[s.rule]);
    assert.ok(s.title.length <= 60 && s.detail.length <= 160 && s.suggestion.length <= 120, s.rule);
    assert.doesNotMatch(`${s.title} ${s.detail} ${s.suggestion}`, /tăng ngân sách|giảm ngân sách|đổi ngân sách|giá thầu|tạm dừng|áp dụng|NaN|undefined|null/i);
  }
});

// ---------- MARGIN-1 ----------
const margin = (breakEvenRoas: number | null, over: Partial<AdsCampaignMargin> = {}): AdsCampaignMargin => ({
  marginPct: breakEvenRoas ? 1 / breakEvenRoas : -0.05, adsMarginPct: breakEvenRoas ? 1 / breakEvenRoas : -0.05, lostPct: 0, other: null, breakEvenRoas, orders: 200, reliable: true, note: null, from: "2026-09-01", to: "2026-09-30", ...over,
});
const withRoas = (roas: number, over: Partial<AdsCampaignRow> = {}) => row({ previous: null, metrics: m({ ...HEALTHY, revenue: HEALTHY.spend * roas }), ...over });

test("below break-even: a loss is reported with its estimate; unreliable or missing margins stay silent", () => {
  const r = withRoas(3, { roasTarget: null, margin: margin(4) });
  assert.deepEqual(rules(r), ["below_break_even:danger"]);
  const s = buildAdsAlerts([r], WEEK, TODAY)[0].signals[0];
  assert.match(s.detail, /ROAS 3,00, hòa vốn ước tính 4,00\. Ước tính lỗ .*250\.000/);
  assert.deepEqual(rules(withRoas(4, { roasTarget: null, margin: margin(4) })), [], "exactly break-even");
  assert.deepEqual(rules(withRoas(3, { roasTarget: null, margin: margin(4, { reliable: false }) })), []);
  assert.deepEqual(rules(withRoas(3, { roasTarget: null })), []);
  assert.deepEqual(rules(r, DAY), [], "today's orders are still coming in");
  assert.deepEqual(rules(withRoas(12, { roasTarget: null, margin: margin(null) })), ["below_break_even:danger"], "sold below cost + fees: no ROAS helps");
});

test("room to grow: only well above target and break-even, over a week, with budget left", () => {
  const ok = { roasTarget: 10, margin: margin(4) } as const;
  assert.deepEqual(rules(withRoas(12, ok)), ["room_to_grow:info"]);
  assert.match(buildAdsAlerts([withRoas(12, ok)], WEEK, TODAY)[0].signals[0].suggestion, /khoảng 9,00/);
  assert.deepEqual(rules(withRoas(10.9, ok)), [], "just on target");
  assert.deepEqual(rules(withRoas(12, { ...ok, margin: margin(7.6) })), [], "9 is less than 20 % above break-even");
  assert.deepEqual(rules(withRoas(12, { ...ok, margin: margin(4, { reliable: false }) })), []);
  assert.deepEqual(rules(withRoas(12, { ...ok, roasTarget: null })), []);
  assert.deepEqual(rules(withRoas(12, { ...ok, periodBudget: 1_100_000 })), [], "the budget is what holds it back");
  assert.deepEqual(rules(withRoas(12, { ...ok, periodBudget: 2_000_000 })), ["room_to_grow:info"]);
  assert.deepEqual(rules(withRoas(12, ok), { preset: "custom", from: "2026-10-26", to: TODAY } as never), [], "3 days say too little");
});

test("campaign margin: weighted over its products; an unknown product or shop is never guessed", () => {
  const p = (itemId: string, grossValue: number, cost: number, orders = 30) => ({ itemId, name: itemId, orders, lostOrders: 0, units: orders, grossValue, placedValue: grossValue, netRevenue: grossValue * 0.6, cost, missingCostValue: 0 });
  const idx = indexMargins([{ shopId: "s1", shopName: "x", from: "2026-09-01", to: "2026-09-30", ordersDone: 1, ordersLost: 0, ordersSkipped: 0, adTopUp: 0, importedAt: "", products: [p("1", 3000, 900), p("2", 1000, 700), p("3", 100, 10, 3)] }]);
  assert.equal(campaignMargin(idx, "s1", ["1"])!.marginPct.toFixed(3), "0.300");
  assert.equal(campaignMargin(idx, "s1", ["1", "2"])!.marginPct.toFixed(3), "0.200");
  assert.deepEqual([campaignMargin(idx, "s1", ["1", "9"])!.reliable, campaignMargin(idx, "s1", ["3"])!.reliable], [false, false]);
  assert.deepEqual([campaignMargin(idx, "s1", ["9"]), campaignMargin(idx, "s2", ["1"]), campaignMargin(idx, "s1", [])], [null, null, null]);
  assert.equal(profitAfterAds(margin(4), 1000, 300), -50);
  // 5 % of wages, rent and packing: 30 % → 25 % for the ads
  const other = campaignMargin(new Map([["s1", { ...idx.get("s1")!, other: { pct: 0.05, base: "value" } }]]), "s1", ["1"])!;
  assert.deepEqual([other.marginPct, other.breakEvenRoas].map((v) => v!.toFixed(2)), ["0.30", "4.00"]);
});
