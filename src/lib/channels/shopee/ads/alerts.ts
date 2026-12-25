// ============================================================
// ADS-ALERTS-1: campaign alerts from real numbers — pure, unit tested.
//
// READ-ONLY POLICY: an alert says what the numbers show and where to look.
// It never changes a campaign and never claims a cause.
//
// Two scopes:
//   period  the selected range (vs the previous one / vs the ROAS target)
//   today   completed hours of today vs the SAME hours of yesterday
//
// Shopee credits orders to a click for days afterwards, so today's orders are
// always behind yesterday's. Hence: a range that is only today gets no
// "no order" / "below target" period alert, and a same-hour ROAS drop alone
// stays "info" unless it is very large.
//
// Every threshold is in ADS_ALERT_RULES; the minimum bases follow
// PRODUCT_INTELLIGENCE_CONFIG (product signals), so both screens agree on
// what is too small to judge.
// ============================================================
import { PRODUCT_INTELLIGENCE_CONFIG as BASE } from "../../../product-analytics/config.ts";
import { BREAK_EVEN_SAFE_FACTOR } from "../margins/margin.ts";
import { profitAfterAds } from "./campaign-margin.ts";
import { daysBetween } from "../../../analytics/periods.ts";
import { adsDeltaPercent } from "./metrics.ts";
import { formatSeller } from "./performance.ts";
import type { AdsAlert, AdsAlertRule, AdsAlertSeverity, AdsAlertSignal, AdsCampaignRow, AdsFilters, AdsMetricValues, AdsSameHours } from "./view-models.ts";

export const ADS_ALERT_RULES = {
  /** Nothing below this spend / these clicks / views is judged. */
  minSpend: BASE.minAdsSpend,
  minClicks: BASE.minClicks,
  minImpressions: BASE.minImpressions,
  minOrders: BASE.minOrders,
  /** From this spend a problem is a warning (or "danger" when there is no order at all). */
  largeSpend: BASE.scaleLargeSpend,
  /** ROAS vs the target set on Shopee: % below. */
  targetGapMinor: BASE.changePctMinor,
  targetGapMajor: BASE.changePctMajor,
  /** ROAS / CPC vs the previous period, %. */
  ratioChange: BASE.changePctMajor,
  /** Same-hour comparison. */
  todayMinHours: 3,
  todayRoasDrop: BASE.changePctMajor,
  todayRoasDropLarge: 60,
  todayTrafficDrop: BASE.volumePctMajor,
  /** Share of the daily budget already spent, and the hour from which that is normal. */
  budgetShare: 0.9,
  budgetBeforeHour: 21,
  /** "Room to grow": enough days and orders, ROAS comfortably above the target, budget left. */
  growMinDays: 7,
  growMinOrders: 10,
  growAboveTarget: 1.1,
  growMaxBudgetUse: 0.8,
  growTargetStep: 0.9,
} as const;

/** Filter chips of the alert list, in the order they are shown. */
export const ADS_ALERT_LABELS: Record<AdsAlertRule, string> = {
  no_order: "Chưa có đơn",
  below_break_even: "Dưới hòa vốn",
  below_target: "Dưới mục tiêu ROAS",
  roas_down: "ROAS giảm",
  cpc_up: "Giá click tăng",
  today_no_order: "Hôm nay chưa có đơn",
  today_roas_down: "ROAS hôm nay thấp",
  today_traffic_drop: "Lượt xem giảm mạnh",
  today_budget: "Ngân sách ngày",
  room_to_grow: "Còn dư lãi",
};

export const ADS_ALERT_SEVERITY_LABEL: Record<AdsAlertSeverity, string> = { danger: "Cần xem ngay", warning: "Cần chú ý", info: "Theo dõi" };
const RANK: Record<AdsAlertSeverity, number> = { danger: 0, warning: 1, info: 2 };

const vnd = (v: number) => formatSeller("spend", v);
const roas = (v: number | null) => formatSeller("roas", v);
const pct = (v: number) => `${Math.round(Math.abs(v))}%`;
const hh = (h: number) => `${String(h).padStart(2, "0")}h`;
/** 13 → "00h–13h59" */
export const sameHoursLabel = (throughHour: number) => `00h–${hh(throughHour)}59`;

/** A running campaign ("warning" = the fixture's running-but-weak status). Paused / ended ones are never alerted. */
const isRunning = (r: AdsCampaignRow) => r.status === "active" || r.status === "warning";

/**
 * MARGIN-1: an efficient campaign that could trade some ROAS for orders and
 * still earn. Only a number to consider — the owner changes it on Shopee.
 */
function roomToGrow(r: AdsCampaignRow, days: number): AdsAlertSignal | null {
  const R = ADS_ALERT_RULES;
  const m = r.metrics;
  const be = r.margin?.reliable ? r.margin.breakEvenRoas : null;
  if (!be || !r.roasTarget || m.roas === null || days < R.growMinDays || m.orders < R.growMinOrders || m.roas < r.roasTarget * R.growAboveTarget) return null;
  const used = r.periodBudget ? m.spend / r.periodBudget : null;
  if (used !== null && used > R.growMaxBudgetUse) return null; // the budget, not the target, holds it back
  const lower = Math.floor(r.roasTarget * R.growTargetStep * 10) / 10;
  if (lower < be * BREAK_EVEN_SAFE_FACTOR) return null;
  return {
    rule: "room_to_grow",
    scope: "period",
    severity: "info",
    title: "Còn dư lãi để lấy thêm đơn",
    detail: `ROAS ${roas(m.roas)}, mục tiêu ${roas(r.roasTarget)}, hòa vốn ước tính ${roas(be)}${used === null ? "" : `. Ngân sách mới dùng ${pct(used * 100)}`}.`,
    suggestion: `Có thể cân nhắc mục tiêu ROAS khoảng ${roas(lower)} trên Shopee, theo dõi 7 ngày rồi so tổng lãi. Lãi trên mỗi đơn sẽ thấp hơn.`,
  };
}

function periodSignals(r: AdsCampaignRow, days: number): AdsAlertSignal[] {
  const R = ADS_ALERT_RULES;
  const m = r.metrics;
  if (m.spend < R.minSpend || m.clicks < R.minClicks) return [];
  const large = m.spend >= R.largeSpend;
  if (m.orders === 0) {
    return [{ rule: "no_order", scope: "period", severity: large ? "danger" : "warning", title: "Đã tốn chi phí nhưng chưa có đơn", detail: `Đã chi ${vnd(m.spend)} cho ${formatSeller("clicks", m.clicks)} lượt click, chưa ghi nhận đơn nào.`, suggestion: "Xem lại giá, ảnh, đánh giá và tồn kho của sản phẩm so với đối thủ." }];
  }
  const out: AdsAlertSignal[] = [];
  const g = r.margin?.reliable ? r.margin : null;
  if (g && m.roas !== null && (g.breakEvenRoas === null || m.roas < g.breakEvenRoas)) {
    const loss = vnd(Math.abs(profitAfterAds(g, m.revenue, m.spend)));
    out.push({
      rule: "below_break_even",
      scope: "period",
      severity: large ? "danger" : "warning",
      title: "ROAS dưới mức hòa vốn",
      detail: g.breakEvenRoas === null ? `Sản phẩm không còn lãi trước cả khi trừ quảng cáo. Ước tính lỗ ${loss} trong kỳ.` : `ROAS ${roas(m.roas)}, hòa vốn ước tính ${roas(g.breakEvenRoas)}. Ước tính lỗ ${loss} trong kỳ.`,
      suggestion: "Xem lại giá bán, giá vốn, voucher và mục tiêu ROAS của sản phẩm này.",
    });
  }
  const grow = roomToGrow(r, days);
  if (grow) out.push(grow);
  if (r.roasTarget && m.roas !== null) {
    const gap = (1 - m.roas / r.roasTarget) * 100;
    if (gap >= R.targetGapMinor) {
      out.push({ rule: "below_target", scope: "period", severity: gap >= R.targetGapMajor && large ? "warning" : "info", title: "ROAS dưới mục tiêu đã đặt", detail: `ROAS ${roas(m.roas)}, mục tiêu trên Shopee ${roas(r.roasTarget)} (thấp hơn ${pct(gap)}).`, suggestion: "So tỉ lệ chuyển đổi và giá trị đơn với các chiến dịch đang đạt mục tiêu." });
    }
  }
  const p = r.previous;
  if (p && p.spend >= R.minSpend && p.clicks >= R.minClicks) {
    const roasDelta = adsDeltaPercent(m.roas, p.roas);
    if (roasDelta !== null && roasDelta <= -R.ratioChange) {
      out.push({ rule: "roas_down", scope: "period", severity: large ? "warning" : "info", title: "ROAS giảm mạnh so với kỳ trước", detail: `ROAS ${roas(p.roas)} → ${roas(m.roas)} (giảm ${pct(roasDelta)}).`, suggestion: "Kiểm tra giá bán, khuyến mãi và tồn kho có thay đổi giữa hai kỳ không." });
    }
    const cpcDelta = adsDeltaPercent(m.cpc, p.cpc);
    if (cpcDelta !== null && cpcDelta >= R.ratioChange) {
      out.push({ rule: "cpc_up", scope: "period", severity: "info", title: "Chi phí mỗi click tăng mạnh", detail: `${formatSeller("cpc", p.cpc)} → ${formatSeller("cpc", m.cpc)} mỗi click (tăng ${pct(cpcDelta)}).`, suggestion: "Xem tỉ lệ click và ảnh bìa sản phẩm còn hút người xem không." });
    }
  }
  return out;
}

function todaySignals(r: AdsCampaignRow, s: AdsSameHours): AdsAlertSignal[] {
  const R = ADS_ALERT_RULES;
  const out: AdsAlertSignal[] = [];
  const nearBudget = r.dailyBudget !== null && r.dailyBudget > 0 && s.todaySpend >= r.dailyBudget * R.budgetShare;
  if (nearBudget && s.currentHour < R.budgetBeforeHour) {
    const spent = s.todaySpend >= r.dailyBudget!;
    const stops = spent ? "có thể đã ngừng hiển thị" : "có thể ngừng hiển thị trước cuối ngày";
    const onTarget = !!r.roasTarget && r.metrics.roas !== null && r.metrics.roas >= r.roasTarget;
    out.push({
      rule: "today_budget",
      scope: "today",
      severity: "info",
      title: spent ? "Đã dùng hết ngân sách ngày" : "Sắp hết ngân sách ngày",
      detail: `Lúc ${hh(s.currentHour)} đã dùng ${vnd(s.todaySpend)} / ${vnd(r.dailyBudget!)} (${pct((s.todaySpend / r.dailyBudget!) * 100)}).`,
      suggestion: onTarget ? `Chiến dịch đang đạt mục tiêu ROAS và ${stops}.` : `Chiến dịch ${stops}.`,
    });
  }
  const c = s.compare;
  if (!c || c.throughHour + 1 < R.todayMinHours) return out;
  const { today: t, yesterday: y } = c;
  const at = sameHoursLabel(c.throughHour);
  if (t.spend >= R.minSpend && t.clicks >= R.minClicks) {
    if (t.orders === 0 && y.orders >= R.minOrders) {
      out.push({ rule: "today_no_order", scope: "today", severity: "warning", title: "Hôm nay chưa có đơn", detail: `${at}: đã chi ${vnd(t.spend)}, chưa có đơn; cùng giờ hôm qua có ${formatSeller("orders", y.orders)} đơn.`, suggestion: "Đơn quảng cáo có thể về trễ. Kiểm tra tồn kho và giá sản phẩm trước." });
    } else if (t.orders > 0 && y.spend >= R.minSpend && y.orders >= R.minOrders) {
      const d = adsDeltaPercent(t.roas, y.roas);
      if (d !== null && d <= -R.todayRoasDrop) {
        out.push({ rule: "today_roas_down", scope: "today", severity: d <= -R.todayRoasDropLarge && t.spend >= R.largeSpend ? "warning" : "info", title: "ROAS hôm nay thấp hơn hôm qua", detail: `${at}: ROAS ${roas(t.roas)}, cùng giờ hôm qua ${roas(y.roas)} (giảm ${pct(d)}).`, suggestion: "Đơn quảng cáo có thể về trễ, nên xem lại vào cuối ngày." });
      }
    }
  }
  // a campaign that ran out of budget naturally stops being shown: the budget line already says it
  if (!nearBudget && y.impressions >= R.minImpressions) {
    const d = adsDeltaPercent(t.impressions, y.impressions);
    if (d !== null && d <= -R.todayTrafficDrop) {
      out.push({ rule: "today_traffic_drop", scope: "today", severity: y.spend >= R.largeSpend ? "warning" : "info", title: "Lượt xem giảm mạnh so với hôm qua", detail: `${at}: ${formatSeller("impressions", t.impressions)} lượt xem, cùng giờ hôm qua ${formatSeller("impressions", y.impressions)} (giảm ${pct(d)}).`, suggestion: "Xem sản phẩm còn hàng, còn hiển thị và số dư quảng cáo còn đủ không." });
    }
  }
  return out;
}

/**
 * One alert per running campaign, its most serious signal first. Sorted by
 * severity, then by the money involved.
 */
export function buildAdsAlerts(rows: AdsCampaignRow[], filters: Pick<AdsFilters, "preset" | "from" | "to">, today: string): AdsAlert[] {
  const onlyToday = filters.preset === "today" || filters.from >= today;
  const days = daysBetween(filters.from, filters.to);
  const out: AdsAlert[] = [];
  for (const r of rows) {
    if (!isRunning(r)) continue;
    const signals = [...(onlyToday ? [] : periodSignals(r, days)), ...(r.sameHours ? todaySignals(r, r.sameHours) : [])].sort((a, b) => RANK[a.severity] - RANK[b.severity]);
    if (!signals.length) continue;
    const product = r.topProducts[0];
    out.push({
      campaignId: r.id,
      campaignName: r.name,
      displayName: !r.shopLevel && product?.enrichment === "enriched" ? product.name : r.name,
      shopName: r.shopName,
      imageUrl: r.shopLevel ? null : (product?.imageUrl ?? null),
      thumbnailUrl: r.shopLevel ? null : (product?.thumbnailUrl ?? null),
      severity: signals[0].severity,
      signals,
      spend: r.metrics.spend,
    });
  }
  return out.sort((a, b) => RANK[a.severity] - RANK[b.severity] || b.spend - a.spend || a.campaignId.localeCompare(b.campaignId));
}

export function countAlerts(alerts: AdsAlert[]): Record<AdsAlertSeverity, { campaigns: number; spend: number }> {
  const out = { danger: { campaigns: 0, spend: 0 }, warning: { campaigns: 0, spend: 0 }, info: { campaigns: 0, spend: 0 } };
  for (const a of alerts) {
    out[a.severity].campaigns++;
    out[a.severity].spend += a.spend;
  }
  return out;
}

/** What the table may compare for one row: the previous period, or (only "Hôm nay") the same hours of yesterday. */
export function rowComparison(r: AdsCampaignRow, preset: AdsFilters["preset"]): { current: AdsMetricValues; previous: AdsMetricValues } | null {
  if (preset === "today" && r.sameHours?.compare) return { current: r.sameHours.compare.today, previous: r.sameHours.compare.yesterday };
  return r.previous ? { current: r.metrics, previous: r.previous } : null;
}
