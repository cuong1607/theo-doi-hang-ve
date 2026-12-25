// ============================================================
// FEES-1: Shopee payout of one order → what each order line earned. Pure.
//
//   placed value = Σ item prices after the seller's discount (the line subtotal)
//   kept value   = placed value − refunds
//   net revenue  = payout incl. adjustments, with the automatic ads top-up put
//                  back (ads spend is counted on its own)
//
// The payout is one amount per order: it is split by line value, except the
// affiliate fee, which Shopee gives per item. Shares are whole đồng and add up.
// Checked on real VN payouts (tests/fixtures/shopee/escrow/realvn_*.json).
// ============================================================

/** Only these fields leave the transport: no buyer name, tax number or payment data. */
const INCOME_FIELDS = [
  "voucher_from_seller",
  "seller_coin_cash_back",
  "final_shipping_fee",
  "buyer_paid_shipping_fee",
  "reverse_shipping_fee",
  "final_return_to_seller_shipping_fee",
  "rsf_seller_protection_fee_claim_amount",
  "escrow_amount", "escrow_amount_after_adjustment", "seller_return_refund", "drc_adjustable_refund", "ads_escrow_top_up_fee_or_technical_support_fee",
] as const;
const ITEM_FIELDS = ["line_item_id", "item_id", "model_id", "model_sku", "item_sku", "quantity_purchased", "discounted_price", "selling_price", "ams_commission_fee"] as const;

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" && !Array.isArray(v) ? (v as Rec) : {});
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const pick = (v: unknown, keys: readonly string[]): Rec => {
  const source = rec(v);
  return Object.fromEntries(keys.filter((k) => typeof source[k] === "string" || typeof source[k] === "number").map((k) => [k, source[k]]));
};

export interface MinimalPayout {
  order_sn: string;
  order_income: Rec & { items: Rec[] };
}

/** One get_escrow_detail response, or one entry of the batch answer → the allowed fields only. */
export function minimalPayout(raw: unknown): MinimalPayout | null {
  const r = rec(raw);
  const income = rec(r.order_income);
  if (!r.order_sn || !r.order_income) return null;
  return { order_sn: String(r.order_sn), order_income: { ...pick(income, INCOME_FIELDS), items: list(income.items).map((i) => pick(i, ITEM_FIELDS)) } };
}

/** The batch answer is a list; each entry holds the detail under `escrow_detail` (or directly). */
export function minimalPayouts(response: unknown): MinimalPayout[] {
  const entries = Array.isArray(response) ? response : list(rec(response).escrow_detail_list ?? rec(response).order_income_list);
  return entries.flatMap((e) => minimalPayout(rec(e).escrow_detail ?? e) ?? []);
}

export interface ReleasedOrder {
  orderSn: string;
  releasedAt: number;
}

export function parseReleasedOrders(response: unknown): { orders: ReleasedOrder[]; more: boolean } {
  const r = rec(response);
  const orders = list(r.escrow_list).flatMap((e) => {
    const { order_sn: sn, escrow_release_time: at } = rec(e);
    return sn && Number(at) > 0 ? [{ orderSn: String(sn), releasedAt: Number(at) }] : [];
  });
  return { orders, more: r.more === true };
}

export interface FeeLine {
  orderId: string;
  lineId: string;
  orderDate: string;
  releasedAt: string;
  itemId: string;
  modelId: string;
  sku: string | null;
  quantity: number;
  placedValue: number;
  keptValue: number;
  netRevenue: number;
  adTopUp: number;
  /** Parts of keptValue − netRevenue; the rest is platform fees and withheld tax. */
  affiliateFee: number;
  sellerVoucher: number;
  shippingCost: number;
}

export const skuKey = (v: unknown): string | null => String(v ?? "").trim().toLowerCase().slice(0, 200) || null;

/** An order number starts with the day it was placed (yymmdd); else a week before the payout. */
export function orderDateOf(orderSn: string, releasedAt: number): string {
  const m = /^(\d{2})(\d{2})(\d{2})/.exec(orderSn);
  const day = m ? `20${m[1]}-${m[2]}-${m[3]}` : "";
  const at = Date.parse(`${day}T00:00:00+07:00`) / 1000;
  const valid = new Date(`${day}T00:00:00Z`).toString() !== "Invalid Date" && new Date(`${day}T00:00:00Z`).toISOString().slice(0, 10) === day;
  if (valid && at <= releasedAt && at > releasedAt - 200 * 86_400) return day;
  return new Date((releasedAt - 7 * 86_400 + 7 * 3600) * 1000).toISOString().slice(0, 10);
}

/** Whole numbers with the given weights that add up to `total`. */
export function split(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const out = weights.map((w) => (sum > 0 ? Math.trunc((total * w) / sum) : 0));
  const largest = weights.indexOf(Math.max(...weights));
  if (largest >= 0) out[largest] += total - out.reduce((a, b) => a + b, 0);
  return out;
}

const vnd = (v: unknown) => (Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0);

/** null = the answer cannot be used (reported by the job, never guessed). */
export function feeLinesOf(p: MinimalPayout, releasedAt: number): FeeLine[] | null {
  const { items, ...income } = p.order_income;
  const payout = income.escrow_amount_after_adjustment ?? income.escrow_amount;
  if (payout === undefined || !Number.isFinite(Number(payout)) || !items.length) return null;
  if (items.some((i) => !/^\d{1,20}$/.test(String(i.item_id ?? "")) || !(Number(i.quantity_purchased) > 0) || !Number.isFinite(Number(i.discounted_price ?? i.selling_price)))) return null;

  const placed = items.map((i) => Math.max(0, vnd(i.discounted_price ?? i.selling_price)));
  const total = placed.reduce((a, b) => a + b, 0);
  const refund = Math.min(total, Math.abs(vnd(income.seller_return_refund)) || Math.abs(vnd(income.drc_adjustable_refund)));
  const topUp = Math.abs(vnd(income.ads_escrow_top_up_fee_or_technical_support_fee));
  const affiliate = items.map((i) => Math.abs(vnd(i.ams_commission_fee)));
  // after a full refund Shopee takes the affiliate fee back: nothing to assign
  const perItem = refund < total ? affiliate : affiliate.map(() => 0);
  const refunds = split(refund, placed);
  const nets = split(vnd(payout) + topUp + perItem.reduce((a, b) => a + b, 0), placed);
  const topUps = split(topUp, placed);
  const vouchers = split(Math.abs(vnd(income.voucher_from_seller)) + Math.abs(vnd(income.seller_coin_cash_back)), placed);
  // final_shipping_fee is signed (−6000 = the seller owes 6000); what the buyer paid covers it
  const shipping = split(
    -(vnd(income.final_shipping_fee) + vnd(income.buyer_paid_shipping_fee)) + Math.abs(vnd(income.reverse_shipping_fee)) + Math.abs(vnd(income.final_return_to_seller_shipping_fee)) - Math.abs(vnd(income.rsf_seller_protection_fee_claim_amount)),
    placed,
  );
  const orderDate = orderDateOf(p.order_sn, releasedAt);
  const seen = new Set<string>();
  return items.map((i, n) => {
    let lineId = String(i.line_item_id ?? "") || `n${n}`;
    if (seen.has(lineId)) lineId = `n${n}`;
    seen.add(lineId);
    return {
      orderId: p.order_sn,
      lineId,
      orderDate,
      releasedAt: new Date(releasedAt * 1000).toISOString(),
      itemId: String(i.item_id),
      modelId: /^\d{1,20}$/.test(String(i.model_id ?? "")) ? String(i.model_id) : "0",
      sku: skuKey(i.model_sku) ?? skuKey(i.item_sku),
      quantity: Math.round(Number(i.quantity_purchased)),
      placedValue: placed[n],
      keptValue: placed[n] - refunds[n],
      netRevenue: nets[n] - perItem[n],
      adTopUp: topUps[n],
      affiliateFee: perItem[n],
      sellerVoucher: vouchers[n],
      shippingCost: shipping[n],
    };
  });
}
