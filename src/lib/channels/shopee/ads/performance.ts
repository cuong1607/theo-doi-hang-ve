// ============================================================
// "Hiệu quả" panel (Seller Center layout) — pure, unit tested.
//
//   ADS_SELLER_LABELS   the wording sellers know from Dịch vụ Hiển thị Shopee.
//                       The precise definition (Broad / Direct) stays in the
//                       tooltip: Shopee's "Doanh số" = BROAD. broad_order is NOT
//                       Seller Center's "Đơn hàng": see `orders` below.
//   buildPerformance    chart points + the comparison the cards may show.
//
// "Hôm nay": the KPI value stays the DAILY fact; the chart uses the shop
// hourly rows when they exist, and the only fair comparison is the same
// COMPLETED hours of yesterday (never a partial day vs a full one).
// ============================================================
import { deriveMetrics, formatAdsPercent, formatInt, formatVndFull, ADS_EMPTY, ADS_METRIC_DEFS, type AdsMetricKey } from "./metrics.ts";
import type { AdsCampaignRow, AdsDashboardData, AdsMetricValues, AdsTotals } from "./view-models.ts";

/**
 * `orders` (API broad_order) is labelled "Lượt chuyển đổi": Shopee divides by it to
 * get cost_per_conversion, and for one full day it was well above Seller Center's
 * "Đơn hàng" while sales and items sold were identical. Shopee's docs agree:
 * cost per conversion = expense ÷ conversions. The API has no order count.
 */
export const ADS_SELLER_LABELS: Record<AdsMetricKey, string> = {
  impressions: "Số lượt xem",
  clicks: "Số lượt click",
  ctr: "Tỉ lệ click",
  orders: "Lượt chuyển đổi",
  itemsSold: "Sản phẩm đã bán",
  revenue: "Doanh số",
  spend: "Chi phí Dịch vụ Hiển thị",
  roas: "ROAS",
  cpc: "Chi phí mỗi click",
  acos: "ACOS",
  conversionRate: "Tỉ lệ chuyển đổi",
  directRevenue: "Doanh số trực tiếp",
  directOrders: "Lượt chuyển đổi trực tiếp",
  directRoas: "ROAS trực tiếp",
  directAcos: "ACOS trực tiếp",
  directConversionRate: "Tỉ lệ chuyển đổi trực tiếp",
};

/** Same 8 cards, same order as Shopee; the rest sits behind "Thêm chỉ số". */
export const ADS_MAIN_METRICS = ["impressions", "clicks", "ctr", "orders", "itemsSold", "revenue", "spend", "roas"] as const satisfies readonly AdsMetricKey[];
export const ADS_EXTRA_METRICS = ["cpc", "acos", "conversionRate", "directRevenue"] as const satisfies readonly AdsMetricKey[];

/**
 * The shop total covers every ad type; the campaign list only what
 * get_product_level_campaign_id_list returns. The rest is NOT "other ad types":
 * most of it was inside Seller Center's own product tab (checked 24/12/2026),
 * so the wording says "not in the list" and never names a type as fact.
 * null when there is nothing outside, or the two sources do not add up (yet).
 */
export function adsScopeSplit(total: AdsTotals, outside: AdsTotals | null | undefined): { listed: { spend: number; roas: number | null }; missing: { spend: number; revenue: number } } | null {
  if (!outside || outside.spend < 1 || outside.revenue < 0 || outside.spend > total.spend) return null;
  const spend = total.spend - outside.spend;
  return { listed: { spend, roas: spend > 0 ? (total.revenue - outside.revenue) / spend : null }, missing: { spend: outside.spend, revenue: outside.revenue } };
}

/** At most four lines on the chart (four validated colours). */
export const ADS_CHART_SLOTS = 4;

/** Slot i = chart colour i. A metric keeps its slot (colour) while it is selected. */
export type AdsChartSlots = ReadonlyArray<AdsMetricKey | null>;
export const ADS_DEFAULT_SLOTS: AdsChartSlots = ["revenue", "spend", null, null];

/** Add / remove a metric: never repaints the others, never empties the chart; a 5th metric is refused (same array returned). */
export function toggleChartMetric(slots: AdsChartSlots, metric: AdsMetricKey): AdsChartSlots {
  const at = slots.indexOf(metric);
  if (at >= 0) return slots.filter(Boolean).length > 1 ? slots.map((m, i) => (i === at ? null : m)) : slots;
  const free = slots.indexOf(null);
  return free < 0 ? slots : slots.map((m, i) => (i === free ? metric : m));
}

/** Exact numbers, like Seller Center: 12,93 (ROAS without "x"), 66.294.376 ₫, 4,40%. */
export function formatSeller(key: AdsMetricKey, v: number | null): string {
  if (v === null || !Number.isFinite(v)) return ADS_EMPTY;
  switch (ADS_METRIC_DEFS[key].format) {
    case "vnd":
      return formatVndFull(v);
    case "int":
      return formatInt(v);
    case "roas":
      return v.toFixed(2).replace(".", ",");
    default:
      return formatAdsPercent(v, 2);
  }
}

export interface AdsPerformancePoint {
  key: string;
  label: string;
  /** null = Shopee returned nothing for this slot (a gap, never 0). */
  metrics: AdsMetricValues | null;
  /** The hour that is still running. */
  partial?: boolean;
}

export interface AdsPerformance {
  points: AdsPerformancePoint[];
  granularity: "hour" | "day" | "week";
  /** What the deltas compare; null = nothing comparable → no delta is shown. */
  compare: { current: AdsMetricValues; previous: AdsMetricValues; label: string } | null;
}

export function buildPerformance(data: AdsDashboardData): AdsPerformance {
  const { current, previous, spark } = data.overview;
  const intraday = data.filters.preset === "today" && data.intraday?.status === "ok" ? data.intraday : null;
  if (intraday) {
    const same = intraday.sameHourYesterday;
    return {
      granularity: "hour",
      points: intraday.hours.map((h) => ({ key: `${intraday.date}T${String(h.hour).padStart(2, "0")}`, label: h.label, metrics: h.metrics, partial: h.state === "current" || undefined })),
      compare: same ? { current: same.today, previous: same.yesterday, label: `so với 00h–${String(same.throughHour).padStart(2, "0")}h59 hôm qua` } : null,
    };
  }
  return {
    granularity: data.granularity,
    points: data.trend.map((p, i) => ({
      key: p.key,
      label: p.label,
      metrics: deriveMetrics({
        spend: spark.spend[i] ?? 0,
        revenue: spark.revenue[i] ?? 0,
        orders: spark.orders[i] ?? 0,
        directRevenue: spark.directRevenue[i] ?? 0,
        directOrders: spark.directOrders[i] ?? 0,
        clicks: spark.clicks[i] ?? 0,
        impressions: spark.impressions[i] ?? 0,
        itemsSold: spark.itemsSold[i] ?? 0,
      }),
    })),
    compare: previous.impressions > 0 || previous.spend > 0 ? { current, previous, label: "so với kỳ trước" } : null,
  };
}

/** The "Hôm nay" card: independent of the selected period whenever hourly rows exist. */
export function todaySnapshot(data: AdsDashboardData): { metrics: AdsMetricValues; compare: AdsPerformance["compare"] } | null {
  // the daily fact wins when the period IS today (same number as the KPI cards)
  if (data.filters.preset === "today") return { metrics: data.overview.current, compare: buildPerformance(data).compare };
  if (data.intraday?.status === "ok") {
    const same = data.intraday.sameHourYesterday;
    return { metrics: data.intraday.totals, compare: same ? { current: same.today, previous: same.yesterday, label: "so với cùng giờ hôm qua" } : null };
  }
  return null;
}

/** Money spent in the period, no attributed order. */
export const spentWithoutOrder = (r: AdsCampaignRow) => r.metrics.spend > 0 && r.metrics.orders === 0;
/** Below the ROAS target set on Shopee (campaigns without a target are not judged). */
export const belowRoasTarget = (r: AdsCampaignRow) => !!r.roasTarget && r.metrics.orders > 0 && r.metrics.roas !== null && r.metrics.roas < r.roasTarget;
/** Below the estimated break-even ROAS (only with reliable margins). */
export const belowBreakEven = (r: AdsCampaignRow) => !!r.margin?.reliable && r.metrics.orders > 0 && r.metrics.roas !== null && (r.margin.breakEvenRoas === null || r.metrics.roas < r.margin.breakEvenRoas);
