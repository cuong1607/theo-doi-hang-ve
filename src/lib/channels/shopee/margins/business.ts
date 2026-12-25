// ============================================================
// FEES-2: "Kết quả kinh doanh" — the same four figures as Salework Finance. Pure.
//
//   Tổng giá trị sản phẩm  sold value after the shop's discount, without
//                          cancelled orders and refunds
//   Doanh thu              what Shopee pays: value − platform fees − affiliate
//                          − shop vouchers − shipping difference
//   Chi phí                cost price + ads + other costs (wages, rent, packing…)
//   Lợi nhuận              Doanh thu − Chi phí
//
// done = paid out by Shopee (real fees); wait = not paid yet (estimated with the
// shop's usual fee shares). Shares of the value are per value; shares of cost and
// profit are per revenue, as in Salework.
// ============================================================

import { split } from "./fee-lines.ts";
import type { OtherRate } from "./margin.ts";

/** One row of shopee_business_days: one shop, one order day. */
export interface BusinessDay {
  shopId: string;
  day: string;
  feeKnown: boolean;
  doneOrders: number;
  doneValue: number;
  refund: number;
  doneNet: number;
  doneAffiliate: number;
  doneVoucher: number;
  doneShipping: number;
  doneCost: number;
  waitOrders: number;
  waitValue: number;
  waitNet: number;
  waitAffiliate: number;
  waitVoucher: number;
  waitShipping: number;
  waitCost: number;
  noCostValue: number;
  cancelledOrders: number;
  cancelled: number;
  ads: number;
}

/** A cost typed in by the user. Months are YYYY-MM. */
export interface OperatingCost {
  id: string;
  name: string;
  kind: "monthly" | "per_order";
  amount: number;
  /** null = all shops together: a monthly amount is shared out by sold value. */
  shopId: string | null;
  fromMonth: string;
  toMonth: string | null;
}

interface ChargedDay extends BusinessDay {
  otherDone?: number;
  otherWait?: number;
}

export interface BusinessTotals {
  value: number;
  platform: number;
  affiliate: number;
  voucher: number;
  shipping: number;
  refund: number;
  cancelled: number;
  revenue: number;
  revenueDone: number;
  revenueWait: number;
  cost: number;
  goods: number;
  ads: number;
  other: number;
  profit: number;
  /** Like Salework: all ads of the period are charged to the paid orders; monthly costs too. */
  profitDone: number;
  profitWait: number;
  ordersDone: number;
  ordersWait: number;
  ordersCancelled: number;
  noCostValue: number;
}

export function businessTotals(rows: readonly ChargedDay[]): BusinessTotals {
  const s = (k: Exclude<keyof BusinessDay, "shopId" | "day" | "feeKnown">) => rows.reduce((a, r) => a + r[k], 0);
  const value = s("doneValue") + s("waitValue");
  const revenueDone = s("doneNet");
  const revenueWait = s("waitNet");
  const affiliate = s("doneAffiliate") + s("waitAffiliate");
  const voucher = s("doneVoucher") + s("waitVoucher");
  const shipping = s("doneShipping") + s("waitShipping");
  const revenue = revenueDone + revenueWait;
  const goods = s("doneCost") + s("waitCost");
  const ads = s("ads");
  const otherDone = Math.round(rows.reduce((a, r) => a + (r.otherDone ?? 0), 0));
  const otherWait = Math.round(rows.reduce((a, r) => a + (r.otherWait ?? 0), 0));
  const other = otherDone + otherWait;
  return {
    value,
    platform: value - revenue - affiliate - voucher - shipping,
    affiliate,
    voucher,
    shipping,
    refund: s("refund"),
    cancelled: s("cancelled"),
    revenue,
    revenueDone,
    revenueWait,
    cost: goods + ads + other,
    goods,
    ads,
    other,
    profit: revenue - goods - ads - other,
    profitDone: revenueDone - s("doneCost") - ads - otherDone,
    profitWait: revenueWait - s("waitCost") - otherWait,
    ordersDone: s("doneOrders"),
    ordersWait: s("waitOrders"),
    ordersCancelled: s("cancelledOrders"),
    noCostValue: s("noCostValue"),
  };
}

/** The part of a monthly amount that falls on this day; a whole month adds up exactly. */
export function dayPart(amount: number, day: string): number {
  const [y, m, d] = day.split("-").map(Number);
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return Math.round((amount * d) / days) - Math.round((amount * (d - 1)) / days);
}

/** Puts the other costs on the rows (one per shop and day): the costs of the list, or `revenuePct` % of revenue instead. */
export function chargeCosts(rows: readonly BusinessDay[], costs: readonly OperatingCost[], revenuePct: number | null = null): ChargedDay[] {
  if (revenuePct !== null) return rows.map((r) => ({ ...r, otherDone: (r.doneNet * revenuePct) / 100, otherWait: (r.waitNet * revenuePct) / 100 }));
  const out: ChargedDay[] = rows.map((r) => ({ ...r, otherDone: 0, otherWait: 0 }));
  const value = new Map<string, number>();
  for (const r of rows) value.set(r.shopId, (value.get(r.shopId) ?? 0) + r.doneValue + r.waitValue);
  const byDay = new Map<string, ChargedDay[]>();
  for (const r of out) byDay.set(r.day, [...(byDay.get(r.day) ?? []), r]);
  for (const [day, all] of byDay) {
    const month = day.slice(0, 7);
    for (const c of costs) {
      if (month < c.fromMonth || (c.toMonth !== null && month > c.toMonth)) continue;
      const list = c.shopId === null ? all : all.filter((r) => r.shopId === c.shopId);
      if (!list.length) continue;
      if (c.kind === "per_order") {
        for (const r of list) {
          r.otherDone! += c.amount * r.doneOrders;
          r.otherWait! += c.amount * r.waitOrders;
        }
        continue;
      }
      // by the value of the whole period, so one quiet day does not move the rent to another shop
      const weights = list.map((r) => value.get(r.shopId) ?? 0);
      const parts = split(dayPart(c.amount, day), weights.some((w) => w > 0) ? weights : list.map(() => 1));
      list.forEach((r, i) => (r.otherDone! += parts[i]));
    }
  }
  return out;
}

export const shareOf = (part: number, whole: number): number | null => (whole > 0 ? part / whole : null);

export interface BusinessReport {
  totals: BusinessTotals;
  days: Array<{ day: string; totals: BusinessTotals }>;
  shops: Array<{ shopId: string; totals: BusinessTotals }>;
  /** Left out: no fee figures yet, so revenue is unknown. */
  noFees: string[];
  /** No order at all in the period. */
  noOrders: string[];
}

/** Sales of this many finished days give the shop's other-cost share. */
export const OTHER_COST_DAYS = 30;
const OTHER_COST_MIN_DAYS = 14;
/** A shop below this share of all sales does not decide which days are complete. */
const MAIN_SHOP_SHARE = 0.05;

export interface OtherCostRates {
  /** Other costs per shop, of the sold value (list) or of revenue (percentage). A shop without a rate has none that can be trusted. */
  rates: Map<string, OtherRate>;
  /** none = nothing typed in for this month; no_sales / short = sales missing, so shared costs cannot be split. */
  problem: "none" | "no_sales" | "short" | "failed" | null;
  /** The shops behind no_sales. */
  shops: string[];
}

/**
 * What wages, rent, packing… take of each ₫ sold: this month's costs against the
 * sales of the last days (`rows` = every shop), for the break-even ROAS. A cost that
 * began this month therefore counts in full.
 */
export function otherCostRates(rows: readonly BusinessDay[], costs: readonly OperatingCost[], month: string): OtherCostRates {
  const active = costs.filter((c) => month >= c.fromMonth && (c.toMonth === null || month <= c.toMonth)).map((c) => ({ ...c, fromMonth: "0000-00", toMonth: null }));
  const fail = (problem: OtherCostRates["problem"], shops: string[] = []): OtherCostRates => ({ rates: new Map(), problem, shops });
  if (!active.length) return fail("none");
  const sold = (r: BusinessDay) => r.doneValue + r.waitValue;
  const shops = new Map<string, { value: number; ads: number; first: string | null }>();
  for (const r of rows) {
    const s = shops.get(r.shopId) ?? { value: 0, ads: 0, first: null };
    s.value += sold(r);
    s.ads += r.ads;
    if (sold(r) > 0 && (s.first === null || r.day < s.first)) s.first = r.day;
    shops.set(r.shopId, s);
  }
  // a shop that advertises but shows no sales would leave its part of the rent to the others
  const blind = [...shops].filter(([, s]) => s.ads > 0 && s.value <= 0).map(([id]) => id);
  if (blind.length && active.some((c) => c.kind === "monthly" && c.shopId === null)) return fail("no_sales", blind);
  const total = [...shops.values()].reduce((a, s) => a + s.value, 0);
  const start = [...shops.values()].reduce((a, s) => (s.first !== null && s.value >= total * MAIN_SHOP_SHARE && s.first > a ? s.first : a), "");
  const used = rows.filter((r) => r.day >= start);
  if (total <= 0 || new Set(used.map((r) => r.day)).size < OTHER_COST_MIN_DAYS) return fail("short");
  const sums = new Map<string, { value: number; other: number }>();
  for (const r of chargeCosts(used, active)) {
    const s = sums.get(r.shopId) ?? { value: 0, other: 0 };
    s.value += sold(r);
    s.other += (r.otherDone ?? 0) + (r.otherWait ?? 0);
    sums.set(r.shopId, s);
  }
  return { rates: new Map([...sums].flatMap(([id, s]) => (s.value > 0 ? [[id, { pct: s.other / s.value, base: "value" as const }] as const] : []))), problem: null, shops: [] };
}

/** `rows` hold every shop, so shared costs are split the same way whichever `shop` is shown. */
export function businessReport(rows: readonly BusinessDay[], costs: readonly OperatingCost[] = [], shop: string | null = null, revenuePct: number | null = null): BusinessReport {
  const by = <K extends string>(key: (r: ChargedDay) => K, list: readonly ChargedDay[]) => {
    const out = new Map<K, ChargedDay[]>();
    for (const r of list) out.set(key(r), [...(out.get(key(r)) ?? []), r]);
    return out;
  };
  const noFees: string[] = [];
  const noOrders: string[] = [];
  const sold: BusinessDay[] = [];
  for (const [shopId, list] of by((r) => r.shopId, rows)) {
    const t = businessTotals(list);
    // with only paid orders in the period nothing has to be estimated
    if (t.ordersDone + t.ordersWait + t.ordersCancelled === 0) noOrders.push(shopId);
    else {
      sold.push(...list);
      if (!list[0].feeKnown && t.ordersWait > 0) noFees.push(shopId);
    }
  }
  const shown = (id: string) => shop === null || id === shop;
  // a shop without fees is left out of the totals but still carries its part of the shared costs
  const used = chargeCosts(sold, costs, revenuePct).filter((r) => shown(r.shopId) && !noFees.includes(r.shopId));
  return {
    totals: businessTotals(used),
    days: [...by((r) => r.day, used)].map(([day, list]) => ({ day, totals: businessTotals(list) })).sort((a, b) => a.day.localeCompare(b.day)),
    shops: [...by((r) => r.shopId, used)].map(([shopId, list]) => ({ shopId, totals: businessTotals(list) })).sort((a, b) => b.totals.value - a.totals.value),
    noFees: noFees.filter(shown),
    noOrders: noOrders.filter(shown),
  };
}
