// MARGIN-1: reads / writes of the uploaded margins (service role; callers check the permission).
import type { SupabaseClient } from "@supabase/supabase-js";

import type { ProductMargin, ShopMarginReport } from "./salework-orders.ts";

export interface StoredShopMargins extends ShopMarginReport {
  shopId: string;
  importedAt: string;
}

interface LatestRow {
  shop_id: string;
  file_shop_name: string;
  period_from: string;
  period_to: string;
  orders_done: number;
  orders_lost: number;
  orders_skipped: number;
  ad_top_up: number | string;
  imported_at: string;
  products: ProductMargin[];
}

/** The newest upload of each shop (shops without one are absent). */
export async function loadLatestMargins(db: SupabaseClient, shopIds: string[]): Promise<StoredShopMargins[]> {
  if (!shopIds.length) return [];
  const { data, error } = await db.rpc("shopee_latest_margins", { p_shop_ids: shopIds });
  if (error) throw new Error(`shopee_latest_margins: ${error.message}`);
  return ((data ?? []) as LatestRow[]).map((r) => ({
    shopId: r.shop_id,
    shopName: r.file_shop_name,
    from: r.period_from,
    to: r.period_to,
    ordersDone: r.orders_done,
    ordersLost: r.orders_lost,
    ordersSkipped: r.orders_skipped,
    adTopUp: Number(r.ad_top_up),
    importedAt: r.imported_at,
    products: r.products,
  }));
}

/** How many advertised products of the shop are in the file. `advertised` = 0: nothing to compare with. */
export async function countAdvertisedMatches(db: SupabaseClient, shopId: string, itemIds: string[]): Promise<{ advertised: number; matched: number }> {
  const inFile = new Set(itemIds);
  const PAGE = 1000;
  let advertised = 0;
  let matched = 0;
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await db.from("shopee_ads_products").select("provider_item_id").eq("shop_id", shopId).order("provider_item_id").range(from, from + PAGE - 1);
    if (error) throw new Error(`shopee_ads_products: ${error.message}`);
    const rows = (data ?? []) as Array<{ provider_item_id: string }>;
    advertised += rows.length;
    matched += rows.filter((r) => inFile.has(String(r.provider_item_id))).length;
    if (rows.length < PAGE) return { advertised, matched };
  }
}

export async function saveShopMargins(db: SupabaseClient, shopId: string, report: ShopMarginReport, userId: string): Promise<void> {
  const { products, ...summary } = report;
  const { error } = await db.rpc("save_shopee_margin_import", { p_shop_id: shopId, p_import: summary, p_products: products, p_user_id: userId });
  if (error) throw new Error(`save_shopee_margin_import: ${error.message}`);
}
