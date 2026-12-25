// MARGIN-1: reads / writes of the uploaded margins (service role; callers check the permission).
import type { SupabaseClient } from "@supabase/supabase-js";

import { addDays } from "../../../analytics/periods.ts";
import { shopToday } from "../ads/sync.ts";
import { OTHER_COST_DAYS, otherCostRates, type BusinessDay, type OperatingCost, type OtherCostRates } from "./business.ts";
import { FEE_SYNC_TYPE } from "./fee-sync.ts";
import type { ProductMargin, SaleworkCosts, ShopMarginReport } from "./salework-orders.ts";

export type MarginSource = "salework" | "shopee";

export interface StoredShopMargins extends ShopMarginReport {
  shopId: string;
  importedAt: string;
  /** shopee = fees read from Shopee + the cost list; salework = an uploaded file. */
  source: MarginSource;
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
  source?: MarginSource;
}

/** The margins in use for each shop (shops without any are absent); `source` asks for that kind only. */
export async function loadLatestMargins(db: SupabaseClient, shopIds: string[], source?: MarginSource): Promise<StoredShopMargins[]> {
  if (!shopIds.length) return [];
  const { data, error } = await db.rpc("shopee_latest_margins", { p_shop_ids: shopIds, ...(source ? { p_source: source } : {}) });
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
    source: r.source ?? "salework",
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

// ---------------------------------------------------------------- FEES-1

export interface FeeShopStatus {
  enabled: boolean;
  /** Orders paid out before this moment are stored. */
  syncedTo: string | null;
  job: { status: string; orders: number; error: string | null; updatedAt: string | null; nextAttemptAt: string | null; /** Why the fast read (20 orders at a time) is not used. */ slow: string | null } | null;
}

export interface MissingCost {
  sku: string;
  name: string | null;
  orders: number;
  value: number;
}

export interface FeeOverview {
  shops: Map<string, FeeShopStatus>;
  skuCount: number;
  missing: MissingCost[];
}

export async function loadFeeOverview(db: SupabaseClient, shopIds: string[]): Promise<FeeOverview> {
  if (!shopIds.length) return { shops: new Map(), skuCount: 0, missing: [] };
  const settings = await db.from("shopee_fee_sync_settings").select("shop_id, enabled, synced_to").in("shop_id", shopIds);
  if (settings.error) throw new Error(`shopee_fee_sync_settings: ${settings.error.message}`);
  const jobs = await db.from("channel_sync_jobs").select("shop_id, status, records_fetched, error_message, updated_at, next_attempt_at, metadata").eq("sync_type", FEE_SYNC_TYPE).in("shop_id", shopIds).order("created_at", { ascending: false }).limit(50);
  const costs = await db.from("shopee_sku_costs").select("sku", { count: "exact", head: true });
  const missing = await db.rpc("shopee_missing_sku_costs", { p_shop_ids: shopIds });
  const failed = jobs.error ?? costs.error ?? missing.error;
  if (failed) throw new Error(`shopee fees: ${failed.message}`);
  const latest = new Map<string, FeeShopStatus["job"]>();
  for (const j of (jobs.data ?? []) as Array<{ shop_id: string; status: string; records_fetched: number; error_message: string | null; updated_at: string | null; next_attempt_at: string | null; metadata: { skipped?: string; batchError?: string } | null }>) {
    if (!latest.has(j.shop_id) && !j.metadata?.skipped) latest.set(j.shop_id, { status: j.status, orders: j.records_fetched, error: j.error_message, updatedAt: j.updated_at ?? null, nextAttemptAt: j.next_attempt_at ?? null, slow: j.metadata?.batchError ?? null });
  }
  const rows = new Map(((settings.data ?? []) as Array<{ shop_id: string; enabled: boolean; synced_to: string | null }>).map((s) => [s.shop_id, s]));
  return {
    shops: new Map(shopIds.map((id) => [id, { enabled: rows.get(id)?.enabled ?? false, syncedTo: rows.get(id)?.synced_to ?? null, job: latest.get(id) ?? null }])),
    skuCount: costs.count ?? 0,
    missing: ((missing.data ?? []) as MissingCost[]).map((m) => ({ ...m, orders: Number(m.orders), value: Number(m.value) })),
  };
}

/** accounting_base = accounting price of the SKU without its pattern (migration 00095); null = no cost price at all. */
export type CostSource = "accounting" | "accounting_base" | "manual" | "salework" | null;

export interface CostCoverage {
  sources: Array<{ source: CostSource; skus: number; value: number }>;
  /** SKUs whose full code has no accounting price (at most 200): no product with that SKU, two of them, or no receipt / VAT yet. */
  unmatched: Array<MissingCost & { source: CostSource; unitCost: number | null; reason: "not_found" | "duplicate" | "no_price"; baseSku?: string | null }>;
}

/** FEES-3: where the cost prices of the last 30 days' sales come from. Accounting is only read (migration 00094). */
export async function loadCostCoverage(db: SupabaseClient, shopIds: string[]): Promise<CostCoverage> {
  if (!shopIds.length) return { sources: [], unmatched: [] };
  const { data, error } = await db.rpc("shopee_cost_coverage", { p_shop_ids: shopIds });
  if (error) throw new Error(`shopee_cost_coverage: ${error.message}`);
  const c = data as CostCoverage;
  return {
    sources: c.sources.map((s) => ({ source: s.source, skus: Number(s.skus), value: Number(s.value) })),
    unmatched: c.unmatched.map((u) => ({ ...u, orders: Number(u.orders), value: Number(u.value), unitCost: u.unitCost === null ? null : Number(u.unitCost) })),
  };
}

export async function setFeeSync(db: SupabaseClient, shopId: string, enabled: boolean, userId: string): Promise<void> {
  const { error } = await db.from("shopee_fee_sync_settings").upsert({ shop_id: shopId, enabled, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: "shop_id" });
  if (error) throw new Error(`shopee_fee_sync_settings: ${error.message}`);
}

/** Stores cost prices, then recomputes the margins of every shop whose fees are read. */
export async function saveSkuCosts(db: SupabaseClient, input: SaleworkCosts, source: "salework" | "manual", userId: string): Promise<number> {
  const { data, error } = await db.rpc("save_shopee_sku_costs", { p_costs: input.costs, p_models: input.models, p_source: source, p_user_id: userId });
  if (error) throw new Error(`save_shopee_sku_costs: ${error.message}`);
  const { data: shops, error: shopsError } = await db.from("shopee_fee_sync_settings").select("shop_id").not("synced_to", "is", null);
  if (shopsError) throw new Error(`shopee_fee_sync_settings: ${shopsError.message}`);
  for (const s of (shops ?? []) as Array<{ shop_id: string }>) {
    const { error: refreshError } = await db.rpc("refresh_shopee_fee_margins", { p_shop_id: s.shop_id, p_today: shopToday(new Date(), "Asia/Ho_Chi_Minh") });
    if (refreshError) throw new Error(`refresh_shopee_fee_margins: ${refreshError.message}`);
  }
  return Number(data ?? 0);
}

export async function loadBusinessDays(db: SupabaseClient, shopIds: string[], from: string, to: string): Promise<BusinessDay[]> {
  if (!shopIds.length) return [];
  const { data, error } = await db.rpc("shopee_business_days", { p_shop_ids: shopIds, p_from: from, p_to: to });
  if (error) throw new Error(`shopee_business_days: ${error.message}`);
  return (data ?? []) as BusinessDay[];
}

const COST_COLUMNS = "id, name, kind, amount, shop_id, from_month, to_month";

export async function loadOperatingCosts(db: SupabaseClient): Promise<OperatingCost[]> {
  const { data, error } = await db.from("shopee_operating_costs").select(COST_COLUMNS).order("created_at").limit(500);
  if (error) throw new Error(`shopee_operating_costs: ${error.message}`);
  type Row = { id: string; name: string; kind: OperatingCost["kind"]; amount: number | string; shop_id: string | null; from_month: string; to_month: string | null };
  return ((data ?? []) as Row[]).map((r) => ({ id: r.id, name: r.name, kind: r.kind, amount: Number(r.amount), shopId: r.shop_id, fromMonth: r.from_month.slice(0, 7), toMonth: r.to_month?.slice(0, 7) ?? null }));
}

/** Other costs as % of revenue (6 = 6 %); null = the list of costs is used. */
export async function loadOtherCostPct(db: SupabaseClient): Promise<number | null> {
  const { data, error } = await db.from("shopee_other_cost_settings").select("revenue_pct").limit(1);
  if (error) throw new Error(`shopee_other_cost_settings: ${error.message}`);
  const pct = (data as Array<{ revenue_pct: number | string | null }> | null)?.[0]?.revenue_pct ?? null;
  return pct === null ? null : Number(pct);
}

export async function saveOtherCostPct(db: SupabaseClient, pct: number | null, userId: string): Promise<void> {
  const { error } = await db.from("shopee_other_cost_settings").upsert({ id: true, revenue_pct: pct, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: "id" });
  if (error) throw new Error(`shopee_other_cost_settings: ${error.message}`);
}

/** id null = a new cost. */
export async function saveOperatingCost(db: SupabaseClient, c: Omit<OperatingCost, "id"> & { id: string | null }, userId: string): Promise<void> {
  const row = { name: c.name, kind: c.kind, amount: c.amount, shop_id: c.shopId, from_month: `${c.fromMonth}-01`, to_month: c.toMonth ? `${c.toMonth}-01` : null, updated_by: userId, updated_at: new Date().toISOString() };
  const { data, error } = c.id ? await db.from("shopee_operating_costs").update(row).eq("id", c.id).select("id") : await db.from("shopee_operating_costs").insert(row).select("id");
  if (error) throw new Error(`shopee_operating_costs: ${error.message}`);
  if (!data?.length) throw new Error("shopee_operating_costs: not found");
}

export async function deleteOperatingCost(db: SupabaseClient, id: string): Promise<void> {
  const { error } = await db.from("shopee_operating_costs").delete().eq("id", id);
  if (error) throw new Error(`shopee_operating_costs: ${error.message}`);
}

// The sales of finished days hardly move, and the Ads page is opened all day: one
// read per half hour and server. The costs themselves are always read fresh.
const SALES_TTL_MS = 30 * 60_000;
let recentSales: { key: string; at: number; rows: BusinessDay[] } | null = null;

/** Other costs per shop as a share, `shopIds` = every live shop. Never throws: without it the pages work as before. */
export async function loadOtherCostRates(db: SupabaseClient, shopIds: string[], now: Date = new Date()): Promise<OtherCostRates> {
  try {
    const pct = await loadOtherCostPct(db);
    if (pct !== null) return { rates: new Map(shopIds.map((id) => [id, { pct: pct / 100, base: "revenue" as const }])), problem: null, shops: [] };
    const costs = await loadOperatingCosts(db);
    const today = shopToday(now, "Asia/Ho_Chi_Minh");
    const month = today.slice(0, 7);
    if (!costs.length || !shopIds.length) return otherCostRates([], [], month);
    const key = `${today}|${[...shopIds].sort().join()}`;
    if (recentSales?.key !== key || now.getTime() - recentSales.at > SALES_TTL_MS) {
      recentSales = { key, at: now.getTime(), rows: await loadBusinessDays(db, shopIds, addDays(today, -OTHER_COST_DAYS), addDays(today, -1)) };
    }
    return otherCostRates(recentSales.rows, costs, month);
  } catch (err) {
    console.warn(JSON.stringify({ source: "shopee-margins", event: "other_costs_unavailable", message: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200) }));
    return { rates: new Map(), problem: "failed", shops: [] };
  }
}
