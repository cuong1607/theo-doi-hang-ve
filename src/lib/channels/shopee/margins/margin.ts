// ============================================================
// MARGIN-1: margin before ads and break-even ROAS — pure.
//
//   margin %        = (payout before ads − cost) ÷ selling value
//   break-even ROAS = placed value ÷ (payout before ads − cost − other costs)
//   other costs     = a share of the selling value or of the payout (wages, rent… typed in)
//
// Placed value = selling value with lost orders (failed delivery, returns) at
// their usual price: ads revenue counts them although no money comes in. So a
// product that is often returned needs a higher ROAS than its margin suggests.
//
// An ESTIMATE: ads revenue also counts orders cancelled before delivery (not in
// the file) and other products bought in the same visit, so the real break-even
// is somewhat higher. Hence SAFE_FACTOR before anything is called profitable enough.
// ============================================================

/** Below this many orders a product's margin is shown but never judged. */
export const MARGIN_MIN_ORDERS = 20;
/** More than this share of the value without a cost → not judged. */
export const MARGIN_MAX_MISSING_COST = 0.05;
/** Head-room over break-even that advice must keep. */
export const BREAK_EVEN_SAFE_FACTOR = 1.2;

export interface MarginTotals {
  orders: number;
  lostOrders: number;
  grossValue: number;
  placedValue: number;
  netRevenue: number;
  cost: number;
  missingCostValue: number;
}

/** Other costs (wages, rent, packing…) as a share: pct 0.06 = 6 %. value = selling value, revenue = what Shopee pays. */
export interface OtherRate {
  pct: number;
  base: "value" | "revenue";
}

export const OTHER_BASE_LABEL: Record<OtherRate["base"], string> = { value: "giá trị bán", revenue: "doanh thu" };

/** The share as part of the selling value. */
export const otherShare = (other: OtherRate | null | undefined, netRevenue: number, grossValue: number): number => (!other || grossValue <= 0 ? 0 : other.base === "value" ? other.pct : Math.max(0, (other.pct * netRevenue) / grossValue));

export interface Margin {
  orders: number;
  /** Fees, tax and seller vouchers ÷ selling value. */
  feePct: number;
  costPct: number;
  marginPct: number;
  /** Lost orders ÷ orders. */
  lostPct: number;
  /** What is left of 1 ₫ of ads revenue, before the ads spend (lost orders and other costs included). */
  adsMarginPct: number;
  /** null = no margin before ads: no ROAS breaks even. */
  breakEvenRoas: number | null;
  missingCost: boolean;
  /** Enough orders and complete costs: may be used for alerts / advice. */
  reliable: boolean;
}

export function marginOf(parts: MarginTotals[], other: OtherRate | null = null): Margin | null {
  const sum = (k: keyof MarginTotals) => parts.reduce((s, p) => s + p[k], 0);
  const gross = sum("grossValue");
  if (gross <= 0) return null;
  const profit = sum("netRevenue") - sum("cost");
  const adsMarginPct = (profit - otherShare(other, sum("netRevenue"), gross) * gross) / Math.max(gross, sum("placedValue"));
  const missingCost = sum("missingCostValue") / gross > MARGIN_MAX_MISSING_COST;
  const orders = sum("orders");
  return {
    orders,
    feePct: 1 - sum("netRevenue") / gross,
    costPct: sum("cost") / gross,
    marginPct: profit / gross,
    lostPct: orders > 0 ? sum("lostOrders") / orders : 0,
    adsMarginPct,
    breakEvenRoas: adsMarginPct > 0 ? 1 / adsMarginPct : null,
    missingCost,
    reliable: orders >= MARGIN_MIN_ORDERS && !missingCost,
  };
}

const plain = (s: string) => s.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase().replace(/[^a-z0-9]/g, "");

/** The shop a file belongs to, only when exactly one name matches; else the user picks. */
export function matchShop<T extends { name: string }>(fileShop: string, shops: T[]): T | null {
  const f = plain(fileShop);
  if (!f) return null;
  const same = shops.filter((s) => plain(s.name) === f);
  if (same.length) return same.length === 1 ? same[0] : null;
  const near = shops.filter((s) => plain(s.name) && (plain(s.name).includes(f) || f.includes(plain(s.name))));
  return near.length === 1 ? near[0] : null;
}
