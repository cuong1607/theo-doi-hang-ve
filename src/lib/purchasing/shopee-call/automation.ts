import "server-only";
import { randomUUID } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { isPurchasingEnabled } from "@/lib/purchasing/config";
import { advanceCallRun, createCallRun } from "./server";
import { CALL_SCHEDULE, dueCallSlots, vietnamClock } from "./schedule";

const ACTIVE = ["scanning", "verifying", "ready", "sending", "uncertain"];
const client = () => createAdminClient();
function checked(error: { message: string } | null) { if (error) throw new Error("call_schedule_database_error"); }

export async function callAutomationStatus() {
  const db = client();
  const { data, error } = await db.from("purchasing_shopee_call_schedule").select("enabled,enabled_from_date,last_tick_at,last_success_at,last_error").eq("id", true).single(); checked(error);
  if (!data) throw new Error("call_schedule_database_error");
  const slots = await db.from("purchasing_shopee_call_slots").select("call_date,slot_key,status,run_id,failures,next_attempt_at,last_error").order("call_date", { ascending: false }).order("slot_key").limit(8); checked(slots.error);
  return { ...data, timezone: "Asia/Ho_Chi_Minh", schedule: CALL_SCHEDULE.map((s) => ({ time: s.time, skus: s.skus })), slots: slots.data ?? [] };
}

/** One bounded server burst; pg_cron resumes it next minute, without a browser. */
export async function runAutomaticCalls() {
  const started = Date.now(), db = client(), lease = randomUUID(), now = new Date();
  if (!isPurchasingEnabled()) return { state: "disabled" };
  const claim = await db.from("purchasing_shopee_call_schedule").update({ lease_id: lease, lease_until: new Date(now.getTime() + 90000).toISOString(), last_tick_at: now.toISOString() }).eq("id", true).eq("enabled", true).lte("enabled_from_date", vietnamClock(now).date).or(`lease_until.is.null,lease_until.lt.${now.toISOString()}`).select("*").maybeSingle(); checked(claim.error);
  if (!claim.data) return { state: "not_due_or_busy" };
  const config = claim.data;
  const finish = async (state: string, error: string | null = null) => {
    const result = await db.from("purchasing_shopee_call_schedule").update({ last_error: error, ...(error ? {} : { last_success_at: new Date().toISOString() }), updated_at: new Date().toISOString() }).eq("id", true).eq("lease_id", lease); checked(result.error);
    return { state, ...(error ? { error } : {}) };
  };
  try {
    const profile = await db.from("profiles").select("role,is_active").eq("id", config.owner_user_id).maybeSingle(); checked(profile.error);
    if (!profile.data?.is_active || profile.data.role !== "admin") return await finish("blocked", "schedule_owner_inactive");
    const day = vietnamClock(now).date;
    let active = await db.from("purchasing_shopee_call_runs").select("id,status,source,call_date,schedule_slot,lease_until").in("status", ACTIVE).limit(1).maybeSingle(); checked(active.error);
    // Expire an undelivered draft from a previous calling day, retaining its
    // text/history. Never discard or replay a partially delivered/uncertain run.
    if (active.data && active.data.call_date < day) {
      const messages = await db.from("purchasing_shopee_call_messages").select("part", { count: "exact", head: true }).eq("run_id", active.data.id).in("status", ["sent", "sending", "uncertain"]); checked(messages.error);
      if (messages.count || active.data.status === "uncertain") return await finish("blocked", "previous_day_delivery_needs_review");
      const cancelled = await advanceCallRun(active.data.id, "cancel");
      if (cancelled.status !== "cancelled") return await finish("busy");
      if (active.data.source === "scheduled") {
        const skipped = await db.from("purchasing_shopee_call_slots").update({ status: "skipped", last_error: "expired_undelivered_run", updated_at: new Date().toISOString() }).eq("run_id", active.data.id); checked(skipped.error);
      }
      active = await db.from("purchasing_shopee_call_runs").select("id,status,source,call_date,schedule_slot,lease_until").in("status", ACTIVE).limit(1).maybeSingle(); checked(active.error);
    }
    const due = dueCallSlots(now, config.enabled_from_date);
    if (!due.length) return await finish("not_due");
    const queued = await db.from("purchasing_shopee_call_slots").upsert(due.map((s) => ({ call_date: day, slot_key: s.key })), { onConflict: "call_date,slot_key", ignoreDuplicates: true }); checked(queued.error);
    const slots = await db.from("purchasing_shopee_call_slots").select("*").eq("call_date", day).in("slot_key", due.map((s) => s.key)).not("status", "in", "(completed,skipped)").order("slot_key"); checked(slots.error);
    const slot = slots.data?.[0];
    if (!slot) return await finish("completed");
    const patchSlot = async (patch: Record<string, unknown>) => {
      const result = await db.from("purchasing_shopee_call_slots").update({ ...patch, updated_at: new Date().toISOString() }).eq("call_date", day).eq("slot_key", slot.slot_key); checked(result.error);
    };
    if (active.data?.source === "manual") return await finish("blocked", "manual_run_pending");
    if (active.data?.source === "scheduled" && (active.data.call_date !== day || active.data.schedule_slot !== slot.slot_key)) return await finish("blocked", "another_scheduled_run_active");
    if (slot.run_id) {
      const existing = await db.from("purchasing_shopee_call_runs").select("status").eq("id", slot.run_id).single(); checked(existing.error);
      if (!existing.data) throw new Error("call_run_missing");
      if (["sent", "empty", "cancelled"].includes(existing.data.status)) {
        await patchSlot({ status: existing.data.status === "cancelled" ? "skipped" : "completed", last_error: null });
        return await finish("completed");
      }
    }
    if (slot.status === "blocked") return await finish("blocked", slot.last_error ?? "slot_needs_review");
    if (slot.next_attempt_at && Date.parse(slot.next_attempt_at) > Date.now()) return await finish("retry_wait", slot.last_error);
    try {
      let run = slot.run_id ? null : await createCallRun(config.owner_user_id, { date: day, slot: slot.slot_key });
      if (run && (run.source !== "scheduled" || run.callDate !== day || run.scheduleSlot !== slot.slot_key)) return await finish("blocked", "manual_run_pending");
      const runId = slot.run_id ?? run!.id;
      await patchSlot({ run_id: runId, status: "running" });
      while (Date.now() - started < 35000) {
        if (!run) {
          const current = await db.from("purchasing_shopee_call_runs").select("status").eq("id", runId).single(); checked(current.error);
          if (!current.data) throw new Error("call_run_missing");
          const action = ["ready", "sending", "uncertain"].includes(current.data.status) ? "send" : "step";
          run = await advanceCallRun(runId, action);
        } else {
          const action = ["ready", "sending", "uncertain"].includes(run.status) ? "send" : "step";
          run = await advanceCallRun(runId, action);
        }
        if ("busy" in run && run.busy) return await finish("busy");
        if (run.status === "uncertain") { await patchSlot({ status: "blocked", last_error: "delivery_needs_verification" }); return await finish("blocked", "delivery_needs_verification"); }
        if ("stopped" in run && run.stopped) throw new Error(run.error ?? "call_processing_failed");
        if (["sent", "empty", "cancelled"].includes(run.status)) {
          await patchSlot({ status: run.status === "cancelled" ? "skipped" : "completed", failures: 0, last_error: null, next_attempt_at: null });
          return await finish("completed");
        }
        // Successful steps reset consecutive failures; no busy-loop retry.
        await patchSlot({ failures: 0, last_error: null, next_attempt_at: null });
        slot.failures = 0;
      }
      return await finish("progress");
    } catch (error) {
      const code = error instanceof Error && /^[a-z_]{3,80}$/.test(error.message) ? error.message : "call_schedule_failed";
      const failures = slot.failures + 1;
      const blocked = failures >= 3 || ["call_pattern_review_required", "delivery_needs_verification", "call_scan_limit_reached", "schedule_owner_inactive"].includes(code);
      await patchSlot({ status: blocked ? "blocked" : "running", failures, last_error: code, next_attempt_at: new Date(Date.now() + Math.min(15, 2 ** failures) * 60000).toISOString() });
      return await finish(blocked ? "blocked" : "retry_wait", code);
    }
  } catch {
    return await finish("failed", "call_schedule_failed");
  } finally {
    const released = await db.from("purchasing_shopee_call_schedule").update({ lease_id: null, lease_until: null }).eq("id", true).eq("lease_id", lease); checked(released.error);
  }
}
