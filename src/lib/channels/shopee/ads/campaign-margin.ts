// MARGIN-1: uploaded product margins → one campaign. Pure.
import { MARGIN_MIN_ORDERS, marginOf, type OtherRate } from "../margins/margin.ts";
import type { StoredShopMargins } from "../margins/store.ts";
import type { AdsCampaignMargin } from "./view-models.ts";

export type AdsMarginIndex = Map<string, { from: string; to: string; other: OtherRate | null; items: Map<string, StoredShopMargins["products"][number]> }>;

/** otherRates: other costs per shop (margins/business.ts). */
export function indexMargins(stored: StoredShopMargins[], otherRates: ReadonlyMap<string, OtherRate> = new Map()): AdsMarginIndex {
  return new Map(stored.map((s) => [s.shopId, { from: s.from, to: s.to, other: otherRates.get(s.shopId) ?? null, items: new Map(s.products.map((p) => [p.itemId, p])) }]));
}

export function campaignMargin(index: AdsMarginIndex, shopId: string, itemIds: string[]): AdsCampaignMargin | null {
  const shop = index.get(shopId);
  if (!shop) return null;
  const known = itemIds.flatMap((i) => shop.items.get(i) ?? []);
  const m = marginOf(known, shop.other);
  if (!m) return null;
  const unknown = itemIds.length - known.length;
  const note = unknown > 0 ? `${unknown} sản phẩm của chiến dịch chưa có số liệu lãi` : m.missingCost ? "Thiếu giá vốn" : m.orders < MARGIN_MIN_ORDERS ? `Mới có ${m.orders} đơn` : null;
  return { marginPct: m.marginPct, lostPct: m.lostPct, other: shop.other, adsMarginPct: m.adsMarginPct, breakEvenRoas: m.breakEvenRoas, orders: m.orders, reliable: m.reliable && unknown === 0, note, from: shop.from, to: shop.to };
}

/** Margin of the attributed revenue minus the ads spend, VND. An estimate (see margins/margin.ts). */
export const profitAfterAds = (m: AdsCampaignMargin, revenue: number, spend: number) => revenue * m.adsMarginPct - spend;
