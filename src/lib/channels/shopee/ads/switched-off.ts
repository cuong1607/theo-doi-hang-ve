// ADS-WEEKLY-1: running campaigns that stopped, from the change log (migration
// 00092). DB reads only. The log says when the SYNC noticed it (the campaign
// catalogue is read every ADS_CAMPAIGN_METADATA_INTERVAL_MINUTES), never who did it.
import type { SupabaseClient } from "@supabase/supabase-js";

import { addDays } from "../../../analytics/periods.ts";
import { shopToday } from "./sync.ts";

/** Older changes are not news (e.g. right after the alert is switched on). */
const MAX_AGE_MS = 24 * 3_600_000;
const LIMIT = 100;

export interface SwitchedOffCampaign {
  name: string;
  shopName: string;
  status: string;
  seenAt: string;
  spend: number;
}

/** `lastId` = newest log row looked at (the next call starts after it); null = no new row. */
export async function findSwitchedOffCampaigns(db: SupabaseClient, input: { afterId: number; now: Date }): Promise<{ lastId: number | null; campaigns: SwitchedOffCampaign[] }> {
  const { data, error } = await db
    .from("shopee_ads_campaign_config_history")
    .select("id, campaign_id, new_value, changed_at")
    .eq("field", "provider_status")
    .eq("old_value", "ongoing")
    .gt("id", input.afterId)
    .gte("changed_at", new Date(input.now.getTime() - MAX_AGE_MS).toISOString())
    .order("id", { ascending: true })
    .limit(LIMIT);
  if (error) throw new Error(`shopee_ads_campaign_config_history: ${error.message}`);
  const events = (data ?? []) as Array<{ id: number; campaign_id: string; new_value: string; changed_at: string }>;
  if (!events.length) return { lastId: null, campaigns: [] };
  const latest = new Map(events.map((e) => [e.campaign_id, e]));
  const ids = [...latest.keys()];
  const { data: rows, error: rowsError } = await db.from("shopee_ads_campaigns").select("id, shop_id, provider_campaign_id, campaign_name, provider_status, provider_end_at, shops(shop_name)").in("id", ids);
  if (rowsError) throw new Error(`shopee_ads_campaigns: ${rowsError.message}`);
  const today = shopToday(input.now, "Asia/Ho_Chi_Minh");
  const { data: facts, error: factsError } = await db.from("shopee_ads_campaign_daily_performance").select("campaign_id, expense").in("campaign_id", ids).gte("report_date", addDays(today, -7)).limit(LIMIT * 8);
  if (factsError) throw new Error(`shopee_ads_campaign_daily_performance: ${factsError.message}`);
  const spend = new Map<string, number>();
  for (const f of (facts ?? []) as Array<{ campaign_id: string; expense: number | string }>) spend.set(f.campaign_id, (spend.get(f.campaign_id) ?? 0) + Number(f.expense));

  type Campaign = { id: string; provider_campaign_id: string; campaign_name: string | null; provider_status: string; provider_end_at: string | null; shops: { shop_name: string } | null };
  const campaigns = ((rows ?? []) as unknown as Campaign[])
    // running again meanwhile, or simply reached its planned end date: nothing unexpected
    .filter((c) => c.provider_status !== "ongoing" && !(c.provider_end_at && Date.parse(c.provider_end_at) <= input.now.getTime()))
    .filter((c) => (spend.get(c.id) ?? 0) > 0)
    .map((c) => ({ name: c.campaign_name ?? `Chiến dịch #${c.provider_campaign_id}`, shopName: c.shops?.shop_name ?? "", status: c.provider_status, seenAt: latest.get(c.id)!.changed_at, spend: spend.get(c.id)! }))
    .sort((a, b) => b.spend - a.spend);
  return { lastId: events.at(-1)!.id, campaigns };
}
