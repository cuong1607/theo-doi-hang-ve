import "server-only";
import { randomUUID } from "node:crypto";
import { createAdminClient } from "@/lib/supabase/admin";
import { getShopee } from "@/lib/channels/shopee/server";
import { ShopeeClient } from "@/lib/channels/shopee/client";
import { RealProductSalesReader } from "@/lib/channels/shopee/product-analytics/sales-reader";
import { parseSalesOrderListPage } from "@/lib/channels/shopee/product-analytics/sales-sync";
import { getValidZaloAccessToken } from "@/lib/zalo/token";
import { getZaloWebhookConfig } from "@/lib/zalo/webhook-handler";
import { getSoleGmfGroup, sendGmfText, verifySoleGmfGroup } from "@/lib/zalo/gmf";
import { CALL_STATUSES, readCallLines, newCallLines, formatCallReport, callMessageParts, hasCallVariationSku, splitCallPatterns, formatManualCallSection, type CallLine } from "./report";
import { CALL_SCHEDULE, callingDate, type CallSlotKey } from "./schedule";
import { checkWarehouseStock } from "./warehouse-reader";
import { warehouseNote, partitionCallStock, type WarehouseCheck } from "./warehouse";

interface Shop { shopId: string; externalShopId: string }
interface Task extends Shop { from: number; to: number; status: typeof CALL_STATUSES[number] }
interface VerifyTask extends Shop { orders: string[] }
interface Progress {
  tasks: Task[]; task: number; cursor: string; pages: number;
  pending: string[]; pendingShop: Shop | null;
  verify: VerifyTask[]; verifyAt: number; apiCalls: number;
  horizonDays: number; snapshotAt: string; excluded?: number;
  preparedAt?: string;
  warehouseCheck?: WarehouseCheck;
  issues?: Array<{ orderSn: string; sku: string; variation: string; reason: string }>;
}
interface Run {
  id: string; status: string; progress: Progress; lines: CallLine[];
  created_by: string;
  report_text: string; group_id: string; error_code: string | null;
  created_at: string; sent_at: string | null; lease_id: string | null; lease_until: string | null;
  call_date: string; source: "manual" | "scheduled"; schedule_slot: CallSlotKey | null; target_skus: CallLine["parentSku"][];
}
const RUNS = "purchasing_shopee_call_runs", MESSAGES = "purchasing_shopee_call_messages";
const ACTIVE = ["scanning", "verifying", "ready", "sending", "uncertain"];
const db = () => createAdminClient();
function assertDb(error: { message: string } | null) { if (error) throw new Error("call_database_error"); }
const reader = () => {
  const { config, service } = getShopee();
  return new RealProductSalesReader({ client: new ShopeeClient({ partnerId: config.partnerId, partnerKey: config.partnerKey, apiBaseUrl: config.apiBaseUrl, timeoutMs: 8000, maxRetries: 0, maxConcurrent: 1 }), connections: service });
};
async function token() {
  if (!getZaloWebhookConfig().gmfEnabled) throw new Error("gmf_disabled");
  const t = await getValidZaloAccessToken();
  if (!t.ok) throw new Error("gmf_token_unavailable");
  return t.accessToken;
}
export async function callRunView(run: Run) {
  const { data: messages, error } = await db().from(MESSAGES).select("part,status,error_code,provider_message_id").eq("run_id", run.id).order("part");
  assertDb(error);
  return {
    id: run.id, status: run.status, createdAt: run.created_at, sentAt: run.sent_at,
    report: run.report_text, error: run.error_code, apiCalls: run.progress.apiCalls,
    scannedTasks: run.progress.task, totalTasks: run.progress.tasks.length,
    verifyAt: run.progress.verifyAt, verifyTotal: run.progress.verify.length,
    lines: run.lines.length, quantity: run.lines.reduce((n, l) => n + l.quantity, 0),
    excluded: run.progress.excluded ?? 0, horizonDays: run.progress.horizonDays,
    issues: run.progress.issues ?? [],
    callDate: run.call_date, source: run.source, scheduleSlot: run.schedule_slot, targetSkus: run.target_skus,
    warehouseCheck: run.progress.warehouseCheck ?? null,
    messages: messages ?? [],
  };
}
export async function recentCallRuns() {
  const { data, error } = await db().from(RUNS).select("*").order("created_at", { ascending: false }).limit(8);
  assertDb(error);
  return Promise.all((data as Run[] ?? []).map(callRunView));
}
/** Read-only recheck of a prepared/historical call; never changes messages or ledger. */
export async function previewCallWarehouse(id: string) {
  const result = await db().from(RUNS).select("status,lines").eq("id", id).single(); assertDb(result.error);
  if (!result.data || !["ready", "sent"].includes(result.data.status)) throw new Error("call_not_prepared");
  // Manual-call lines are stored with the run but have no recognised pattern.
  const lines = splitCallPatterns(result.data.lines as CallLine[]).included;
  const check = await checkWarehouseStock(lines, process.env.PURCHASING_WAREHOUSE_SPREADSHEET_ID);
  return { check, note: warehouseNote(check) };
}
export async function createCallRun(userId: string, scheduled?: { date: string; slot: CallSlotKey }) {
  if (scheduled) {
    const existing = await db().from(RUNS).select("*").eq("source", "scheduled").eq("call_date", scheduled.date).eq("schedule_slot", scheduled.slot).maybeSingle();
    assertDb(existing.error);
    if (existing.data) return callRunView(existing.data as Run);
  }
  const { data: active, error: activeError } = await db().from(RUNS).select("*").in("status", ACTIVE).limit(1).maybeSingle();
  assertDb(activeError);
  if (active) return callRunView(active as Run);
  const group = await getSoleGmfGroup(await token());
  const { data: shops, error } = await db().from("shops").select("id,external_shop_id,shop_connections(connection_status)").eq("channel", "shopee").eq("data_source", "live").eq("is_active", true).order("id");
  assertDb(error);
  if (shops?.length !== 5) throw new Error("need_five_connected_shops");
  for (const shop of shops) {
    const connections = Array.isArray(shop.shop_connections) ? shop.shop_connections : [shop.shop_connections];
    if (!shop.external_shop_id || !connections.some((c) => c?.connection_status === "connected")) throw new Error("need_five_connected_shops");
  }
  const now = new Date(), to = Math.floor(now.getTime() / 1000), horizonDays = 90;
  const tasks: Task[] = [];
  // A fixed provider scan horizon, not a today-only report. Small windows avoid
  // Shopee's 15-day request limit; filters are applied at the provider AND locally.
  for (let end = to; end > to - horizonDays * 86400; end -= 15 * 86400) {
    const from = Math.max(to - horizonDays * 86400, end - 15 * 86400 + 1);
    for (const shop of shops) for (const status of CALL_STATUSES) tasks.push({ shopId: shop.id, externalShopId: String(shop.external_shop_id), from, to: end, status });
  }
  const progress: Progress = { tasks, task: 0, cursor: "", pages: 0, pending: [], pendingShop: null, verify: [], verifyAt: 0, apiCalls: 0, horizonDays, snapshotAt: now.toISOString() };
  const slot = scheduled ? CALL_SCHEDULE.find((s) => s.key === scheduled.slot) : null;
  if (scheduled && !slot) throw new Error("invalid_call_slot");
  const inserted = await db().from(RUNS).insert({ created_by: userId, progress, group_id: group, source: scheduled ? "scheduled" : "manual", schedule_slot: scheduled?.slot ?? null, call_date: scheduled?.date ?? callingDate(now), target_skus: slot?.skus ?? ["tham_bali_to", "tham_cuu_to"] }).select("*").single();
  if (inserted.error?.code === "23505") {
    if (scheduled) {
      const prior = await db().from(RUNS).select("*").eq("source", "scheduled").eq("call_date", scheduled.date).eq("schedule_slot", scheduled.slot).maybeSingle(); assertDb(prior.error);
      if (prior.data) return callRunView(prior.data as Run);
    }
    const current = await db().from(RUNS).select("*").in("status", ACTIVE).single(); assertDb(current.error);
    return callRunView(current.data as Run);
  }
  assertDb(inserted.error);
  return callRunView(inserted.data as Run);
}

export async function advanceCallRun(id: string, action: "step" | "send" | "cancel") {
  const leaseId = randomUUID(), now = new Date();
  const { data, error } = await db().from(RUNS).update({ lease_id: leaseId, lease_until: new Date(now.getTime() + 90000).toISOString() }).eq("id", id).in("status", ACTIVE).or(`lease_until.is.null,lease_until.lt.${now.toISOString()}`).select("*").maybeSingle();
  assertDb(error);
  if (!data) {
    const current = await db().from(RUNS).select("*").eq("id", id).single(); assertDb(current.error);
    return { ...await callRunView(current.data as Run), busy: ACTIVE.includes(current.data.status) };
  }
  const run = data as Run;
  const save = async (patch: Partial<Run>) => {
    const { data, error } = await db().from(RUNS).update({ ...patch, updated_at: new Date().toISOString() }).eq("id", id).eq("lease_id", leaseId).select("*").single();
    assertDb(error); Object.assign(run, data);
  };
  try {
    if (run.source === "scheduled" && action !== "cancel") {
      const owner = await db().from("profiles").select("role,is_active").eq("id", run.created_by).maybeSingle(); assertDb(owner.error);
      if (!owner.data?.is_active || owner.data.role !== "admin") throw new Error("schedule_owner_inactive");
    }
    if (run.source === "manual" && run.call_date < callingDate(new Date()) && ["scanning", "verifying", "ready"].includes(run.status) && action !== "cancel") {
      const delivered = await db().from(MESSAGES).select("part", { count: "exact", head: true }).eq("run_id", id).in("status", ["sent", "sending", "uncertain"]); assertDb(delivered.error);
      if (!delivered.count) {
        await save({ status: "cancelled", error_code: "expired_calling_day" });
        return await callRunView(run);
      }
    }
    if (action === "cancel") {
      const { count, error } = await db().from(MESSAGES).select("part", { count: "exact", head: true }).eq("run_id", id).in("status", ["sent", "sending", "uncertain"]);
      assertDb(error);
      if (count) throw new Error("cannot_cancel_after_delivery");
      await save({ status: "cancelled", error_code: null });
    } else if (run.status === "uncertain") {
      return await callRunView(run);
    } else if (action === "step" && ["scanning", "verifying"].includes(run.status)) {
      await scanStep(run, save);
    } else if (action === "send" && ["ready", "sending"].includes(run.status)) {
      await sendStep(run, leaseId, save);
    }
    return await callRunView(run);
  } catch (error) {
    const code = error instanceof Error && /^[a-z_]{3,80}$/.test(error.message) ? error.message : "call_processing_failed";
    await save({ error_code: code });
    // No automatic retry or advance on errors; all successful checkpoints remain.
    return { ...await callRunView(run), stopped: true };
  } finally {
    const released = await db().from(RUNS).update({ lease_id: null, lease_until: null }).eq("id", id).eq("lease_id", leaseId);
    assertDb(released.error);
  }
}

async function scanStep(run: Run, save: (patch: Partial<Run>) => Promise<void>) {
  const p = structuredClone(run.progress), lines = new Map(run.lines.map((l) => [l.key, l]));
  if (p.apiCalls >= 2000 || lines.size > 5000) throw new Error("call_scan_limit_reached");
  if (run.status === "scanning") {
    if (p.pending.length && p.pendingShop) {
      const orders = p.pending.slice(0, 50);
      const result = readCallLines(await reader().getOrderDetails(p.pendingShop, orders), p.pendingShop.shopId, orders, run.target_skus);
      for (const line of result.lines) if (run.target_skus.includes(line.parentSku)) lines.set(line.key, line);
      p.pending = p.pending.slice(orders.length); p.apiCalls++;
    } else if (p.task < p.tasks.length) {
      const task = p.tasks[p.task]!;
      const raw = await reader().listOrders(task, { timeRangeField: "create_time", timeFrom: task.from, timeTo: task.to, cursor: p.cursor, orderStatus: task.status });
      if (typeof (raw as { response?: { more?: unknown } })?.response?.more !== "boolean") throw new Error("shopee_invalid_page");
      const page = parseSalesOrderListPage(raw);
      if (page.more && (!page.nextCursor || page.nextCursor === p.cursor)) throw new Error("shopee_repeated_cursor");
      p.pending = page.orderSns; p.pendingShop = { shopId: task.shopId, externalShopId: task.externalShopId };
      p.cursor = page.more ? page.nextCursor! : ""; p.apiCalls++; p.pages++;
      if (!page.more) p.task++;
    } else {
      const shops = new Map(p.tasks.map((t) => [t.shopId, t]));
      for (const [shopId, shop] of shops) {
        const orders = [...new Set([...lines.values()].filter((l) => l.shopId === shopId).map((l) => l.orderSn))];
        for (let i = 0; i < orders.length; i += 50) p.verify.push({ shopId, externalShopId: shop.externalShopId, orders: orders.slice(i, i + 50) });
      }
      await save({ status: "verifying", progress: p, error_code: null }); return;
    }
    await save({ lines: [...lines.values()], progress: p, error_code: null }); return;
  }
  if (p.verifyAt < p.verify.length) {
    const task = p.verify[p.verifyAt]!;
    const result = readCallLines(await reader().getOrderDetails(task, task.orders), task.shopId, task.orders, run.target_skus);
    // Re-read every matching order before preparing a call; shipped/cancelled
    // orders discovered during scanning must not survive into the output.
    for (const [key, line] of lines) if (line.shopId === task.shopId && task.orders.includes(line.orderSn)) lines.delete(key);
    for (const line of result.lines) if (run.target_skus.includes(line.parentSku)) lines.set(line.key, line);
    p.verifyAt++; p.apiCalls++;
    await save({ lines: [...lines.values()], progress: p, error_code: null }); return;
  }
  const sent = new Map<string, number>(), keys = [...lines.keys()];
  for (let i = 0; i < keys.length; i += 100) {
    const result = await db().from("purchasing_shopee_call_daily_ledger").select("line_key,quantity_sent").eq("call_date", run.call_date).in("line_key", keys.slice(i, i + 100)); assertDb(result.error);
    for (const l of result.data ?? []) sent.set(l.line_key, l.quantity_sent);
  }
  const fresh = newCallLines([...lines.values()], sent).filter((line) => hasCallVariationSku(line.modelSku));
  // Unrecognised patterns are split out and reported for a manual call; they
  // never block the rest of the call from being sent.
  const { included, manual, excluded } = splitCallPatterns(fresh);
  p.issues = manual.map(({ line, reason }) => ({ orderSn: line.orderSn, sku: line.modelSku, variation: line.modelName, reason }));
  p.excluded = excluded;
  if (!included.length && !manual.length) { await save({ status: "empty", lines: [], progress: p, report_text: "Không có đơn/dòng hàng mới đủ điều kiện gọi hàng.", error_code: null }); return; }
  p.warehouseCheck = included.length ? await checkWarehouseStock(included, process.env.PURCHASING_WAREHOUSE_SPREADSHEET_ID) : undefined;
  const { toCall, inStock } = p.warehouseCheck ? partitionCallStock(included, p.warehouseCheck) : { toCall: [], inStock: [] };
  const body = formatCallReport(toCall) || (included.length ? "✅ Các mẫu mới đều có sẵn trong kho; không có mẫu cần gọi thêm." : "Không có mẫu nhận diện được để gọi tự động.");
  const manualSection = formatManualCallSection(manual);
  const scheduleLabel = run.schedule_slot ? CALL_SCHEDULE.find((s) => s.key === run.schedule_slot)!.time : "Thủ công";
  const scopeLabel = run.schedule_slot === "0620" ? "Tổng hợp đầu ngày; các lượt sau chỉ gọi phần bổ sung." : "Chỉ số lượng chưa gọi trong ngày gọi hàng này.";
  const cuuNote = run.target_skus.includes("tham_cuu_to") ? `Đã loại Cừu 40×40 và 40×60: ${p.excluded} sản phẩm.\n` : "";
  const callText = `📅 ${new Date().toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}\nLượt: ${scheduleLabel} · Ngày gọi: ${run.call_date}\nNguồn: 5 shop · Chưa xử lý / Đã xử lý\n${scopeLabel}\n\n${body}\n\nCần gọi: ${toCall.reduce((n, l) => n + l.quantity, 0)} sản phẩm · ${new Set(toCall.map((l) => `${l.shopId}:${l.orderSn}`)).size} đơn\nĐã trừ theo kho: ${inStock.reduce((n, l) => n + l.quantity, 0)} sản phẩm (xem phần kho bên dưới).\n${cuuNote}Mã bản gọi: ${run.id.slice(0, 8)} · Quét ${p.horizonDays} ngày gần nhất.`;
  const report = [callText, manualSection, p.warehouseCheck ? warehouseNote(p.warehouseCheck) : ""].filter(Boolean).join("\n\n━━━━━━━━━━━━━━\n\n");
  const parts = callMessageParts(report);
  // Only undelivered drafts may be replaced. The run is still verifying and
  // cannot be sent until all new parts have been written.
  const removed = await db().from(MESSAGES).delete().eq("run_id", run.id).in("status", ["pending", "failed"]); assertDb(removed.error);
  const inserted = await db().from(MESSAGES).upsert(parts.map((text, part) => ({ run_id: run.id, part, text, status: "pending" })), { onConflict: "run_id,part" }); assertDb(inserted.error);
  p.preparedAt = new Date().toISOString();
  // Finalize every processed line, including stocked and manual-call lines, so
  // later slots do not call/report them again. Keep the warehouse snapshot too.
  await save({ status: "ready", lines: [...included, ...manual.map((m) => m.line)], report_text: report, progress: p, error_code: null });
}

async function sendStep(run: Run, leaseId: string, save: (patch: Partial<Run>) => Promise<void>) {
  if (run.status === "ready" && (!run.progress.preparedAt || Date.now() - Date.parse(run.progress.preparedAt) > 120000)) {
    await save({ status: "verifying", progress: { ...run.progress, verifyAt: 0, preparedAt: undefined }, error_code: "call_refresh_before_send" });
    return;
  }
  const messages = await db().from(MESSAGES).select("*").eq("run_id", run.id).order("part"); assertDb(messages.error);
  if (messages.data?.some((m) => ["sending", "uncertain"].includes(m.status))) { await save({ status: "uncertain", error_code: "delivery_needs_verification" }); return; }
  const message = messages.data?.find((m) => m.status !== "sent");
  if (!message) {
    const result = await db().rpc("finish_purchasing_shopee_call", { p_run_id: run.id, p_lease_id: leaseId }); assertDb(result.error);
    if (!result.data) throw new Error("call_finish_incomplete");
    run.status = "sent"; run.sent_at = new Date().toISOString(); return;
  }
  const accessToken = await token();
  await verifySoleGmfGroup(accessToken, run.group_id);
  await save({ status: "sending", error_code: null });
  const claimed = await db().from(MESSAGES).update({ status: "sending", error_code: null }).eq("run_id", run.id).eq("part", message.part).in("status", ["pending", "failed"]).select("part").single(); assertDb(claimed.error);
  const response = await sendGmfText(accessToken, run.group_id, message.text);
  const status = response.ok ? "sent" : response.errorCode === "gmf_send_failed" ? "uncertain" : "failed";
  const updated = await db().from(MESSAGES).update({ status, provider_message_id: response.ok ? response.providerMessageId : null, error_code: response.ok ? null : response.errorCode, sent_at: response.ok ? new Date().toISOString() : null }).eq("run_id", run.id).eq("part", message.part); assertDb(updated.error);
  if (!response.ok) { await save({ status: status === "uncertain" ? "uncertain" : "sending", error_code: status === "uncertain" ? "delivery_needs_verification" : "gmf_send_rejected" }); throw new Error(run.error_code!); }
}
