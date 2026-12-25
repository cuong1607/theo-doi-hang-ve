// node --test src/lib/channels/shopee/ads/performance.test.ts  (pure: no DOM, DB, network)
import { test } from "node:test";
import assert from "node:assert/strict";

import { parseAdsFilters, parseAdsTableQuery, queryCampaigns } from "./filters.ts";
import { buildFixtureDashboard } from "./fixtures.ts";
import { ZERO_TOTALS } from "./metrics.ts";
import { buildAdsIntraday, type AdsShopHourlyRow } from "./hourly.ts";
import { adsScopeSplit, ADS_DEFAULT_SLOTS, ADS_EXTRA_METRICS, ADS_MAIN_METRICS, buildPerformance, formatSeller, todaySnapshot, toggleChartMetric } from "./performance.ts";

const NOW = new Date("2026-10-28T07:30:00Z"); // 14:30 VN
const load = (q: Record<string, string>) => buildFixtureDashboard(parseAdsFilters(q, NOW), { now: NOW });

const hourRow = (day: string, h: number, spend: number): AdsShopHourlyRow => ({
  report_date: day, report_hour: h, expense: spend, impression: 1000, clicks: 50, direct_order: 1, broad_order: 2, direct_gmv: spend * 8, broad_gmv: spend * 10, broad_item_sold: 3, shops_with_data: 1,
});
function intraday(todayHours: number[], yesterdayHours: number[]) {
  return buildAdsIntraday({
    today: "2026-10-28", yesterday: "2026-10-27", currentHour: 14,
    rows: [...todayHours.map((h) => hourRow("2026-10-28", h, 200)), ...yesterdayHours.map((h) => hourRow("2026-10-27", h, 100))],
    shops: { selected: 1, enabled: 1 }, lastSyncedByShop: [NOW.toISOString()], reconciliation: [], now: NOW, freshTargetMinutes: 20, staleMinutes: 40,
  });
}
const ALL = Array.from({ length: 24 }, (_, i) => i);

test("cards: the 8 Seller Center metrics in Shopee's order, no metric twice", () => {
  assert.deepEqual([...ADS_MAIN_METRICS], ["impressions", "clicks", "ctr", "orders", "itemsSold", "revenue", "spend", "roas"]);
  const all = [...ADS_MAIN_METRICS, ...ADS_EXTRA_METRICS];
  assert.equal(new Set(all).size, all.length);
});

test("formatSeller: exact values", () => {
  assert.equal(formatSeller("revenue", 66_294_376), "66.294.376 ₫");
  assert.equal(formatSeller("roas", 12.926), "12,93");
  assert.equal(formatSeller("ctr", 0.044), "4,40%");
  assert.equal(formatSeller("orders", null), "—");
});

test("toggleChartMetric: survivors keep their colour slot; min 1, max 4", () => {
  let s = toggleChartMetric(ADS_DEFAULT_SLOTS, "clicks");
  assert.deepEqual(s, ["revenue", "spend", "clicks", null]);
  s = toggleChartMetric(s, "revenue");
  assert.deepEqual(s, [null, "spend", "clicks", null], "spend / clicks are not repainted");
  s = toggleChartMetric(toggleChartMetric(s, "orders"), "roas");
  assert.deepEqual(s, ["orders", "spend", "clicks", "roas"]);
  assert.equal(toggleChartMetric(s, "ctr"), s, "a 5th metric is refused");
  const single = [null, "spend", null, null] as const;
  assert.equal(toggleChartMetric(single, "spend"), single, "the last metric stays");
});

test("7 days: one point per day, sums match the KPI, compared with the previous period", () => {
  const d = load({ period: "7d" });
  const p = buildPerformance(d);
  assert.equal(p.points.length, d.trend.length);
  for (const k of ["spend", "revenue", "orders", "itemsSold", "impressions"] as const) {
    assert.equal(p.points.reduce((a, x) => a + x.metrics![k], 0), d.overview.current[k], k);
  }
  assert.equal(p.compare?.label, "so với kỳ trước");
  assert.ok(d.overview.current.itemsSold >= d.overview.current.orders);
});

test("today with hourly rows: hourly chart, gap for a missing hour, only completed hours are compared", () => {
  const d = { ...load({ period: "today" }), intraday: intraday(ALL.filter((h) => h <= 14 && h !== 3), ALL) };
  const p = buildPerformance(d);
  assert.equal(p.granularity, "hour");
  assert.equal(p.points.length, 15);
  assert.equal(p.points[3].metrics, null, "missing hour = gap, not 0");
  assert.equal(p.points[14].partial, true);
  assert.equal(p.compare?.current.spend, 13 * 200, "current hour (14h) and the gap are excluded");
  assert.equal(p.compare?.previous.spend, 14 * 100);
  assert.equal(p.compare?.label, "so với 00h–13h59 hôm qua");
  assert.equal(p.compare?.current.itemsSold, 13 * 3);
});

test("today: an incomplete yesterday gives no comparison", () => {
  const d = { ...load({ period: "today" }), intraday: intraday(ALL.filter((h) => h <= 14), [0, 1, 2]) };
  assert.equal(buildPerformance(d).compare, null);
});

test("todaySnapshot: daily fact when the period is today, hourly totals otherwise, null when unknown", () => {
  const today = { ...load({ period: "today" }), intraday: intraday([0, 1], ALL) };
  assert.equal(todaySnapshot(today)?.metrics, today.overview.current);
  const week = { ...load({ period: "7d" }), intraday: intraday([0, 1], ALL) };
  assert.equal(todaySnapshot(week)?.metrics.spend, 400);
  assert.equal(todaySnapshot(load({ period: "7d" })), null);
});

test("campaign table: previous-period metrics per row, sortable by views / clicks / target ROAS (nulls last)", () => {
  const d = load({ period: "7d" });
  assert.ok(d.campaigns.some((c) => (c.previous?.spend ?? 0) > 0));
  const rows = d.campaigns.map((c, i) => ({ ...c, roasTarget: i === 0 ? 0 : i === 1 ? 12 : i === 2 ? 14 : null }));
  const byTarget = queryCampaigns(rows, parseAdsTableQuery({ sort: "roasTarget" })).rows;
  assert.deepEqual(byTarget.slice(0, 2).map((r) => r.roasTarget), [14, 12]);
  const byViews = queryCampaigns(rows, parseAdsTableQuery({ sort: "impressions" })).rows;
  assert.ok(byViews[0].metrics.impressions >= byViews[1].metrics.impressions);
});

test("shop total is split into listed campaigns and the rest", () => {
  const total = { ...ZERO_TOTALS, spend: 1_100, revenue: 10_000 };
  assert.deepEqual(adsScopeSplit(total, { ...ZERO_TOTALS, spend: 100 }), { listed: { spend: 1_000, roas: 10 }, missing: { spend: 100, revenue: 0 } });
  assert.equal(adsScopeSplit(total, null), null);
  assert.equal(adsScopeSplit(total, { ...ZERO_TOTALS, spend: 0 }), null, "nothing outside");
  assert.equal(adsScopeSplit(total, { ...ZERO_TOTALS, spend: -50 }), null, "campaigns read later than the shop total");
  assert.equal(adsScopeSplit(total, { ...ZERO_TOTALS, spend: 50, revenue: -10 }), null);
});
