// ADS-WEEKLY-1: DB reads for "Việc tuần này" and the Monday report (service role;
// callers check cost:view). DB only: never calls Shopee, never writes.
import type { SupabaseClient } from "@supabase/supabase-js";

import { addDays } from "../../../analytics/periods.ts";
import { mapWithConcurrency } from "../../core/time-windows.ts";
import { loadLatestMargins, loadOtherCostRates, type StoredShopMargins } from "../margins/store.ts";
import type { OtherRate } from "../margins/margin.ts";
import { adsProductThumbnailUrl, mapAdsCampaignStatus } from "./mapper.ts";
import { adsProductPlaceholder, ADS_SHOP_LEVEL_NAME, loadAdsFirstDates, readAdsRpc, type CampaignAggRow } from "./real-source.ts";
import { DEFAULT_RULES_CONFIG } from "./rules.ts";
import { getAdsSyncConfig, shopToday } from "./sync.ts";
import { buildWeeklyPlan, type ItemAdsSales, type WeeklyCampaign, type WeeklyPlan } from "./weekly.ts";

const PAGE = 1000;
const DAY_MS = 86_400_000;
const num = (v: number | string | null | undefined) => (v === null || v === undefined ? 0 : Number(v));

export interface WeeklyReport {
  shops: Array<{ id: string; name: string; margins: { from: string; to: string } | null }>;
  /** Seven completed days, and the seven before. */
  range: { from: string; to: string };
  previousRange: { from: string; to: string };
  plan: WeeklyPlan;
  /** ok = 7+ days of change log; recent = the log is younger than the waiting time; unavailable = migration 00092 not applied. */
  history: "ok" | "recent" | "unavailable";
  marginsUnavailable: boolean;
  /** Other costs used per shop; typed = from the costs entered by the owner. */
  otherCosts: Array<{ shopId: string; rate: OtherRate; typed: boolean }>;
}

async function configChanges(db: SupabaseClient, shopIds: string[], now: Date): Promise<{ state: WeeklyReport["history"]; latest: Map<string, Date> }> {
  const since = new Date(now.getTime() - DEFAULT_RULES_CONFIG.waitDays * DAY_MS).toISOString();
  const latest = new Map<string, Date>();
  try {
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db.from("shopee_ads_campaign_config_history").select("id, campaign_id, changed_at").in("shop_id", shopIds).gte("changed_at", since).order("id", { ascending: false }).range(from, from + PAGE - 1);
      if (error) throw new Error(error.message);
      const rows = (data ?? []) as Array<{ campaign_id: string; changed_at: string }>;
      for (const r of rows) if (!latest.has(r.campaign_id)) latest.set(r.campaign_id, new Date(r.changed_at));
      if (rows.length < PAGE) break;
    }
    const { data, error } = await db.from("shopee_ads_campaign_config_history").select("id").lt("changed_at", since).limit(1);
    if (error) throw new Error(error.message);
    return { state: data?.length ? "ok" : "recent", latest };
  } catch (err) {
    console.warn(JSON.stringify({ source: "ads-weekly", event: "config_history_unavailable", message: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200) }));
    return { state: "unavailable", latest: new Map() };
  }
}

/** Σ ads sales per item over the file's days; only single-product campaigns can be attributed. */
export function itemSalesOf(rows: Array<Pick<CampaignAggRow, "item_ids" | "broad_gmv">>): ItemAdsSales {
  const out: ItemAdsSales = { revenue: new Map(), mixed: new Set() };
  for (const r of rows) {
    const items = r.item_ids ?? [];
    if (num(r.broad_gmv) <= 0) continue;
    if (items.length === 1) out.revenue.set(items[0], (out.revenue.get(items[0]) ?? 0) + num(r.broad_gmv));
    else for (const i of items) out.mixed.add(i);
  }
  return out;
}

export async function loadWeeklyReport(db: SupabaseClient, opts: { now?: Date; shop?: string } = {}): Promise<WeeklyReport> {
  const now = opts.now ?? new Date();
  const { data, error } = await db.from("shops").select("id, shop_name").eq("channel", "shopee").eq("data_source", "live").eq("is_active", true).order("shop_name");
  if (error) throw new Error(`shops: ${error.message}`);
  const all = ((data ?? []) as Array<{ id: string; shop_name: string }>).map((s) => ({ id: s.id, name: s.shop_name }));
  const selected = all.some((s) => s.id === opts.shop) ? all.filter((s) => s.id === opts.shop) : all;
  const shopIds = selected.map((s) => s.id);
  const shopName = new Map(all.map((s) => [s.id, s.name]));
  const to = addDays(shopToday(now, "Asia/Ho_Chi_Minh"), -1);
  const range = { from: addDays(to, -6), to };
  const previousRange = { from: addDays(to, -13), to: addDays(to, -7) };

  let margins: StoredShopMargins[] = [];
  let marginsUnavailable = false;
  try {
    margins = await loadLatestMargins(db, all.map((s) => s.id));
  } catch (err) {
    marginsUnavailable = true;
    console.warn(JSON.stringify({ source: "ads-weekly", event: "margins_unavailable", message: err instanceof Error ? err.message.slice(0, 200) : String(err).slice(0, 200) }));
  }
  const other = margins.length ? await loadOtherCostRates(db, all.map((s) => s.id), now) : null;
  const campaignsOf = (ids: string[], r: { from: string; to: string }) => readAdsRpc<CampaignAggRow>(db, "ads_dashboard_campaigns", { p_shop_ids: ids, p_from: r.from, p_to: r.to }, "campaign_id");
  const [cur, prev, refused, changes, firstDates] = (await mapWithConcurrency<() => Promise<unknown>, unknown>(
    [
      () => campaignsOf(shopIds, range),
      () => campaignsOf(shopIds, previousRange),
      async () => {
        const { data, error } = await db.from("shopee_ads_campaigns").select("id").in("shop_id", shopIds).not("performance_unsupported_at", "is", null).limit(PAGE);
        if (error) throw new Error(`shopee_ads_campaigns: ${error.message}`);
        return new Set(((data ?? []) as Array<{ id: string }>).map((r) => r.id));
      },
      () => configChanges(db, shopIds, now),
      () => loadAdsFirstDates(db, shopIds),
    ],
    2,
    (read) => read(),
  )) as [CampaignAggRow[], CampaignAggRow[], Set<string>, Awaited<ReturnType<typeof configChanges>>, Map<string, string>];

  // r is measured only when ads numbers exist for the whole period of the shop's file
  const sales = new Map<string, ItemAdsSales>();
  for (const m of margins.filter((x) => shopIds.includes(x.shopId))) {
    const first = firstDates.get(m.shopId);
    if (first && first <= m.from) sales.set(m.shopId, itemSalesOf(await campaignsOf([m.shopId], m)));
  }

  const prevById = new Map(prev.map((c) => [c.campaign_id, c]));
  const thumbs = getAdsSyncConfig().productThumbnailTnEnabled;
  const campaigns = cur
    .filter((c) => mapAdsCampaignStatus(c.provider_status) === "active" && num(c.expense) > 0)
    .map((c): WeeklyCampaign => {
      const daily = c.daily ?? [];
      const shopLevel = refused.has(c.campaign_id) && daily.length > 0;
      const items = c.item_ids ?? [];
      const products = c.products ?? [];
      const single = items.length === 1 ? products.find((p) => String(p.i) === items[0]) : undefined;
      const campaignName = shopLevel ? ADS_SHOP_LEVEL_NAME : (c.campaign_name ?? (items.length === 1 ? adsProductPlaceholder(items[0]) : `Chiến dịch #${c.provider_campaign_id}`));
      const p = prevById.get(c.campaign_id);
      const first = firstDates.get(c.shop_id);
      return {
        id: c.campaign_id,
        shopId: c.shop_id,
        shopName: shopName.get(c.shop_id) ?? c.shop_id,
        campaignName,
        displayName: single?.n ?? campaignName,
        productNames: products.flatMap((x) => (x.n ? [x.n] : [])),
        shopLevel,
        itemIds: items,
        imageUrl: single?.img ?? null,
        thumbnailUrl: thumbs ? adsProductThumbnailUrl(single?.img) : null,
        roasTarget: num(c.roas_target) || null,
        dailyBudget: num(c.daily_budget) || null,
        spend: num(c.expense),
        revenue: num(c.broad_gmv),
        orders: num(c.broad_order),
        clicks: num(c.clicks),
        activeDays: daily.filter((d) => num(d.e) > 0).length,
        previous: p && first && first <= previousRange.from ? { orders: num(p.broad_order), clicks: num(p.clicks) } : null,
        lastConfigChangeAt: changes.latest.get(c.campaign_id) ?? null,
      };
    });
  const files = new Map(margins.map((m) => [m.shopId, { from: m.from, to: m.to }]));
  return {
    shops: all.map((s) => ({ ...s, margins: files.get(s.id) ?? null })),
    range,
    previousRange,
    plan: buildWeeklyPlan({ campaigns, margins, sales, now, otherRates: other?.rates }),
    history: changes.state,
    marginsUnavailable,
    otherCosts: margins.map((m) => ({ shopId: m.shopId, rate: other?.rates.get(m.shopId) ?? { pct: DEFAULT_RULES_CONFIG.otherCostRatio, base: "value" }, typed: other?.rates.has(m.shopId) ?? false })),
  };
}
