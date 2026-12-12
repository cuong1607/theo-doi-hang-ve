import { after, NextResponse } from "next/server";
import { isAuthorizedInternalRequest } from "@/lib/cron/auth";
import { callAutomationStatus, runAutomaticCalls } from "@/lib/purchasing/shopee-call/automation";
export const dynamic = "force-dynamic";
export const maxDuration = 60;
export async function POST(request: Request) {
  if (!isAuthorizedInternalRequest(request.headers.get("authorization"), process.env)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  let probe = false;
  try { probe = (await request.json())?.probe === true; } catch { /* cron body optional */ }
  if (probe) return NextResponse.json({ ok: true, probe: true, ...await callAutomationStatus() });
  after(async () => {
    try { console.info(JSON.stringify({ source: "purchasing-calls", event: "automatic_tick", ...await runAutomaticCalls() })); }
    catch { console.error(JSON.stringify({ source: "purchasing-calls", event: "automatic_tick_failed" })); }
  });
  return NextResponse.json({ ok: true, queued: true });
}
