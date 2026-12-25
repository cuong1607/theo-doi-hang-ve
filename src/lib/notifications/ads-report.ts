// ADS-WEEKLY-1: sends the Monday report and the "campaign switched off" alert
// through sendNotification(). Off unless ADS_ZALO_ENABLED=true and
// ADS_ZALO_RECIPIENTS names the receivers.
import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";

import { getShopeeFlags } from "@/lib/feature-flags";
import { findSwitchedOffCampaigns } from "@/lib/channels/shopee/ads/switched-off";
import { loadWeeklyReport } from "@/lib/channels/shopee/ads/weekly-source";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatAdsWeeklyMessages, formatCampaignOffMessages } from "./ads-report-message";
import { resolveAdsRecipients } from "./ads-recipients";
import { getActiveNotificationRecipients } from "./recipients";
import { sendNotification, type SendNotificationResult } from "./service";

type Skipped = { skipped: true; reason: string };
const OFF_EVENT = "ADS_CAMPAIGN_OFF";

async function receivers() {
  if (getShopeeFlags().adsDataSource !== "real") return { ok: false as const, reason: "NO_REAL_DATA" };
  if (process.env.ADS_ZALO_ENABLED !== "true") return { ok: false as const, reason: "DISABLED" };
  return resolveAdsRecipients(process.env, await getActiveNotificationRecipients());
}

export async function sendAdsWeeklyReport(date: string): Promise<Skipped | { skipped: false; results: SendNotificationResult[] }> {
  const to = await receivers();
  if (!to.ok) return { skipped: true, reason: to.reason };
  const messages = formatAdsWeeklyMessages(await loadWeeklyReport(createAdminClient()));
  const results: SendNotificationResult[] = [];
  for (let i = 0; i < messages.length; i++) {
    // the part number alone: a retry the same day with fresher numbers must not send a part twice
    results.push(await sendNotification({ eventType: "ADS_WEEKLY_REPORT", message: messages[i], entityType: "ads_weekly_report", entityId: date, dedupeKey: `ADS_WEEKLY_REPORT:${date}:${i + 1}`, recipientIds: to.ids }));
  }
  return { skipped: false, results };
}

/**
 * Called by the scheduler tick; never throws. The newest log row already
 * handled is the entity_id of the last alert, so nothing is announced twice.
 */
export async function runAdsSwitchedOffAlert(db: SupabaseClient, now: Date = new Date()): Promise<{ sent: number } | Skipped | { error: string }> {
  try {
    const to = await receivers();
    if (!to.ok) return { skipped: true, reason: to.reason };
    const { data, error } = await db.from("notification_logs").select("entity_id").eq("event_type", OFF_EVENT).order("created_at", { ascending: false }).limit(1);
    if (error) throw new Error(`notification_logs: ${error.message}`);
    const afterId = Number((data as Array<{ entity_id: string | null }> | null)?.[0]?.entity_id ?? 0) || 0;
    const { lastId, campaigns } = await findSwitchedOffCampaigns(db, { afterId, now });
    if (lastId === null || !campaigns.length) return { sent: 0 };
    let sent = 0;
    const messages = formatCampaignOffMessages(campaigns);
    for (let i = 0; i < messages.length; i++) {
      const r = await sendNotification({ eventType: OFF_EVENT, message: messages[i], entityType: "ads_config_history", entityId: String(lastId), dedupeKey: `${OFF_EVENT}:${lastId}:${i + 1}`, recipientIds: to.ids });
      sent += r.sentCount;
    }
    return { sent };
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 200) : String(err);
    console.error(JSON.stringify({ source: "ads-notifications", event: "switched_off_alert_failed", message }));
    return { error: message };
  }
}
