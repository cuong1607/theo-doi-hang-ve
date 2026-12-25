// GET /api/cron/ads-weekly-report: Vercel Cron, Monday 07:30 (Vietnam). Sends the
// "Việc tuần này" list to the receivers in ADS_ZALO_RECIPIENTS; does nothing
// unless ADS_ZALO_ENABLED=true. All logic lives in sendAdsWeeklyReport().
import { NextResponse } from "next/server";

import { isAuthorizedCronSecret } from "@/lib/cron/auth";
import { sendAdsWeeklyReport } from "@/lib/notifications/ads-report";
import { getTodayDateVN } from "@/lib/notifications/date-vn";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (!isAuthorizedCronSecret(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  const date = getTodayDateVN();
  try {
    const outcome = await sendAdsWeeklyReport(date);
    const summary = outcome.skipped ? { skipped: true, reason: outcome.reason } : { skipped: false, parts: outcome.results.length, sent: outcome.results.reduce((n, r) => n + r.sentCount, 0), failed: outcome.results.reduce((n, r) => n + r.failedCount, 0) };
    console.log(`[cron:ads-weekly-report] completed date=${date} ${JSON.stringify(summary)}`);
    return NextResponse.json({ success: true, date, ...summary });
  } catch (err) {
    console.error(`[cron:ads-weekly-report] FAILED date=${date}:`, err instanceof Error ? err.message : err);
    return NextResponse.json({ success: false }, { status: 500 });
  }
}
