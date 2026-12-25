// ============================================================
// ADS-WEEKLY-1: "Việc tuần này" — real campaign numbers + uploaded margins →
// the weekly rules (rules.ts). Pure: no DB, no clock.
//
// READ-ONLY POLICY: the result is a list for a person. Every change is made by
// the owner in Seller Center.
//
// A campaign is judged only when the margin of ALL its products is reliable
// (margins/margin.ts); otherwise it is listed under `skipped` with the reason.
// ============================================================
import { MARGIN_MIN_ORDERS, marginOf, otherShare, type OtherRate } from "../margins/margin.ts";
import type { StoredShopMargins } from "../margins/store.ts";
import { DEFAULT_RULES_CONFIG, evaluateCampaign, type RuleAction, type RuleResult, type RulesConfig } from "./rules.ts";

/**
 * r when it cannot be measured: Shopee-reported ads sales also count orders that
 * are cancelled later, so the money really sold is lower. Agreed default.
 */
export const DEFAULT_VALUE_RATIO = 0.79;
/** A measured r below this is a data problem (e.g. a file that misses orders), not a ratio to use. */
const MIN_VALUE_RATIO = 0.4;

export interface WeeklyCampaign {
  id: string;
  shopId: string;
  shopName: string;
  /** Campaign name on Shopee. */
  campaignName: string;
  /** What the list shows: the product's name when it is known. */
  displayName: string;
  productNames: string[];
  shopLevel: boolean;
  itemIds: string[];
  imageUrl: string | null;
  thumbnailUrl: string | null;
  roasTarget: number | null;
  dailyBudget: number | null;
  spend: number;
  revenue: number;
  orders: number;
  clicks: number;
  /** Days of the week with spend. */
  activeDays: number;
  /** null = the week before is not (fully) stored: no comparison. */
  previous: { orders: number; clicks: number } | null;
  lastConfigChangeAt: Date | null;
}

/** Ads sales per item over the period of the shop's margin file; items sold by a multi-product campaign are not measurable. */
export interface ItemAdsSales {
  revenue: Map<string, number>;
  mixed: Set<string>;
}

export interface WeeklyTask {
  campaign: WeeklyCampaign;
  result: RuleResult;
  /** Estimated profit of the week after every cost, VND; null when it cannot be computed. */
  profit: number | null;
  valueRatio: { value: number; source: "measured" | "default" };
}

export interface WeeklySkipped {
  campaign: WeeklyCampaign;
  reason: string;
}

export interface WeeklyPlan {
  /** Something to do, most spend first. */
  act: WeeklyTask[];
  /** Nothing to do this week (waiting, too little data, on target, seasonal). */
  rest: WeeklyTask[];
  skipped: WeeklySkipped[];
}

const NOTHING_TO_DO = new Set<RuleAction>(["hold_protected", "wait", "watch", "hold"]);

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();
const SEASONAL = /\btet\b|\bnoel\b|giang sinh|christmas|\btan xuan\b/;

/** Tết / Noel campaigns follow their own plan: by the campaign name, or when every product is seasonal. */
export function isSeasonal(c: Pick<WeeklyCampaign, "campaignName" | "productNames" | "shopLevel">): boolean {
  if (c.shopLevel) return false;
  return SEASONAL.test(plain(c.campaignName)) || (c.productNames.length > 0 && c.productNames.every((n) => SEASONAL.test(plain(n))));
}

/**
 * r = selling value ÷ ads sales reported by Shopee, for the campaign's products
 * over the same days. Above 1 − lost orders it contains organic orders and says
 * nothing about the ads → the default (never the more optimistic number).
 */
export function valueRatioOf(itemIds: string[], shop: StoredShopMargins, sales: ItemAdsSales | null): WeeklyTask["valueRatio"] {
  const known = shop.products.filter((p) => itemIds.includes(p.itemId));
  const gross = known.reduce((s, p) => s + p.grossValue, 0);
  const placed = known.reduce((s, p) => s + p.placedValue, 0);
  const cap = placed > 0 ? Math.min(1, gross / placed) : 1;
  if (sales && !itemIds.some((i) => sales.mixed.has(i))) {
    const reported = itemIds.reduce((s, i) => s + (sales.revenue.get(i) ?? 0), 0);
    const r = reported > 0 ? gross / reported : 0;
    if (r >= MIN_VALUE_RATIO && r <= cap) return { value: r, source: "measured" };
  }
  return { value: Math.min(DEFAULT_VALUE_RATIO, cap), source: "default" };
}

function skipReason(c: WeeklyCampaign, shop: StoredShopMargins | undefined): string | null {
  if (!shop) return "Shop chưa có số liệu phí và giá vốn";
  const known = shop.products.filter((p) => c.itemIds.includes(p.itemId));
  const missing = c.itemIds.length - known.length;
  if (!c.itemIds.length) return "Chưa biết sản phẩm của chiến dịch";
  if (missing > 0) return c.itemIds.length === 1 ? "Sản phẩm chưa có số liệu phí" : `${missing}/${c.itemIds.length} sản phẩm chưa có số liệu phí`;
  const m = marginOf(known);
  if (!m) return "Chưa có giá trị bán của sản phẩm";
  if (m.missingCost) return "Thiếu giá vốn";
  return m.reliable ? null : `Mới có ${m.orders} đơn (cần ≥ ${MARGIN_MIN_ORDERS})`;
}

export function buildWeeklyPlan(input: { campaigns: WeeklyCampaign[]; margins: StoredShopMargins[]; sales: Map<string, ItemAdsSales>; now: Date; config?: RulesConfig; otherRates?: ReadonlyMap<string, OtherRate> }): WeeklyPlan {
  const base = input.config ?? DEFAULT_RULES_CONFIG;
  const shops = new Map(input.margins.map((m) => [m.shopId, m]));
  const shopSpend = new Map<string, number>();
  for (const c of input.campaigns) shopSpend.set(c.shopId, (shopSpend.get(c.shopId) ?? 0) + c.spend);
  const plan: WeeklyPlan = { act: [], rest: [], skipped: [] };
  for (const c of input.campaigns) {
    const shop = shops.get(c.shopId);
    const reason = skipReason(c, shop);
    if (reason || !shop) {
      plan.skipped.push({ campaign: c, reason: reason ?? "" });
      continue;
    }
    const known = shop.products.filter((p) => c.itemIds.includes(p.itemId));
    const gross = known.reduce((s, p) => s + p.grossValue, 0);
    const net = known.reduce((s, p) => s + p.netRevenue, 0);
    // the costs typed in by the owner replace the default share
    const other = input.otherRates?.get(c.shopId);
    const cfg = other ? { ...base, otherCostRatio: otherShare(other, net, gross) } : base;
    const valueRatio = valueRatioOf(c.itemIds, shop, input.sales.get(c.shopId) ?? null);
    const result = evaluateCampaign(
      {
        campaignId: c.id,
        name: c.displayName,
        roasTarget: c.roasTarget,
        dailyBudget: c.dailyBudget,
        spend: c.spend,
        revenue: c.revenue,
        orders: c.orders,
        clicks: c.clicks,
        prevOrders: c.previous?.orders ?? 0,
        prevClicks: c.previous?.clicks ?? 0,
        budgetUsedShare: c.dailyBudget && c.activeDays > 0 ? c.spend / (c.dailyBudget * c.activeDays) : null,
        lastConfigChangeAt: c.lastConfigChangeAt,
        now: input.now,
        costRatio: known.reduce((s, p) => s + p.cost, 0) / gross,
        netRevenueRatio: net / gross,
        valueRatio: valueRatio.value,
        shopCostShare: shopSpend.get(c.shopId) ? c.spend / shopSpend.get(c.shopId)! : 0,
        protectedCampaign: isSeasonal(c),
      },
      cfg,
    );
    const task: WeeklyTask = { campaign: c, result, valueRatio, profit: result.estimatedMargin === null ? null : result.estimatedMargin * valueRatio.value * c.revenue };
    plan[NOTHING_TO_DO.has(result.action) ? "rest" : "act"].push(task);
  }
  const bySpend = (a: { campaign: WeeklyCampaign }, b: { campaign: WeeklyCampaign }) => b.campaign.spend - a.campaign.spend || a.campaign.id.localeCompare(b.campaign.id);
  plan.act.sort(bySpend);
  plan.rest.sort(bySpend);
  plan.skipped.sort(bySpend);
  return plan;
}
