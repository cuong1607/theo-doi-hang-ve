// ============================================================
// FEES-1: job `order_fees_read` — orders Shopee has paid out since the last
// clean run → shopee_order_fee_lines → today's margins. Resumable: progress is
// saved after every call. Background tier (priority 8): Ads and today's sales go
// first. Planned once a day per enabled shop; never from a page render.
// ============================================================
import type { SupabaseClient } from "@supabase/supabase-js";

import { continuation, type SliceInput, type SliceOutcome, type SyncJobRunner } from "../../core/sync-runner.ts";
import { mapWithConcurrency, splitTimeWindows, type TimeWindow } from "../../core/time-windows.ts";
import { shopToday } from "../ads/sync.ts";
import { feeLinesOf, type FeeLine, type MinimalPayout, type ReleasedOrder } from "./fee-lines.ts";
import { ShopeeApiError } from "../errors.ts";
import { FEE_BATCH_SIZE, isRefusedRequest, type FeeContext, type FeeReader } from "./fee-reader.ts";

export const FEE_SYNC_TYPE = "order_fees_read";
export const FEE_SYNC_PRIORITY = 8;
const LANE = "fees";

const DAY_S = 86_400;
/** The margins use orders placed up to 43 days ago; none of them was paid out before that. */
export const FEE_BACKFILL_DAYS = 44;
const WINDOW_S = 7 * DAY_S;
const OVERLAP_S = 3600;
/** With the time limit of a background slice (8 seconds) whichever comes first. */
const CALLS_PER_SLICE = 8;
/** One order per call is slow: a few side by side when the batch read does not work. */
const SINGLE_CONCURRENCY = 3;
const SINGLE_PER_SLICE = 24;
const MAX_BATCH_FAILS = 3;
const MAX_PAGES = 1500;
/** Every day at 05:00 (Vietnam). */
const DAILY_HOUR_UTC = 22;
const RETRY_MS = 3_600_000;

interface FeeCheckpoint {
  windows: TimeWindow[];
  window: number;
  page: number;
  pages: number;
  pending: ReleasedOrder[];
  /** false once Shopee refused the batch read in this job. Absent in a job begun before the
   *  batch read worked: tried again there. */
  batchRead?: boolean;
  /** Batch reads that ended in a timeout or a Shopee error. */
  batchFails?: number;
}

export class OrderFeesReadRunner implements SyncJobRunner {
  private readonly deps: { db: SupabaseClient; reader: FeeReader };

  constructor(deps: { db: SupabaseClient; reader: FeeReader }) {
    this.deps = deps;
  }

  /** Whatever goes wrong with a batch read, its orders are read one by one: a real login or
   *  network problem then shows up there. Only "too many requests" stops the job at once. */
  private async read(ctx: FeeContext, cp: FeeCheckpoint, orders: ReleasedOrder[], meta: Record<string, unknown>): Promise<MinimalPayout[]> {
    const { reader } = this.deps;
    let got: MinimalPayout[] = [];
    if (cp.batchRead !== false) {
      try {
        got = await reader.payouts(ctx, orders.map((o) => o.orderSn));
        if (got.length * 2 < orders.length) {
          cp.batchRead = false;
          meta.batchError = `${got.length}/${orders.length}`;
        }
      } catch (err) {
        if (!(err instanceof ShopeeApiError) || err.category === "rate_limit") throw err;
        cp.batchFails = (cp.batchFails ?? 0) + 1;
        if (err.category !== "transient" || cp.batchFails >= MAX_BATCH_FAILS) cp.batchRead = false;
        meta.batchError = err.errorCode.slice(0, 60);
      }
    }
    const have = new Set(got.map((p) => p.order_sn));
    const one = await mapWithConcurrency(orders.filter((o) => !have.has(o.orderSn)), SINGLE_CONCURRENCY, async (o) => {
      try {
        return await reader.payout(ctx, o.orderSn);
      } catch (err) {
        if (isRefusedRequest(err)) return null; // this order only: reported below
        throw err;
      }
    });
    return [...got, ...one.filter((p) => p !== null)];
  }

  async runSlice(input: SliceInput): Promise<SliceOutcome> {
    const { job, lease, budget, now } = input;
    const { db, reader } = this.deps;
    const progress = input.progress as SliceInput<FeeCheckpoint>["progress"];
    const { data: shop, error } = await db.from("shops").select("id, external_shop_id, channel").eq("id", job.shop_id).maybeSingle<{ id: string; external_shop_id: string | null; channel: string }>();
    if (error) throw new Error(`Không đọc được shop: ${error.message}`);
    if (!shop?.external_shop_id || shop.channel !== "shopee") throw new Error("Shop không tồn tại hoặc không phải Shopee.");
    const ctx: FeeContext = { shopId: shop.id, externalShopId: shop.external_shop_id };

    if (!progress.checkpoint) {
      const { data: s, error: settingsError } = await db.from("shopee_fee_sync_settings").select("enabled, synced_to").eq("shop_id", ctx.shopId).maybeSingle<{ enabled: boolean; synced_to: string | null }>();
      if (settingsError) throw new Error(`Không đọc được cài đặt đọc phí: ${settingsError.message}`);
      if (!s?.enabled) {
        progress.meta.skipped = "disabled";
        return { kind: "done", logStatus: "success", advanceCheckpoint: false, windowFrom: null, windowTo: null };
      }
      const to = Math.floor(now().getTime() / 1000);
      const oldest = to - FEE_BACKFILL_DAYS * DAY_S;
      const from = s.synced_to ? Math.max(oldest, Math.floor(Date.parse(s.synced_to) / 1000) - OVERLAP_S) : oldest;
      progress.checkpoint = { windows: splitTimeWindows(from, to, WINDOW_S), window: 0, page: 1, pages: 0, pending: [] };
      if ((await lease.checkpoint(progress.toPatch())).cancelRequested) return { kind: "cancelled" };
    }
    const cp = progress.checkpoint;
    let calls = 0;
    let singles = 0;

    while (cp.pending.length > 0 || cp.window < cp.windows.length) {
      const size = cp.batchRead !== false ? FEE_BATCH_SIZE : SINGLE_CONCURRENCY;
      const need = cp.pending.length > 0 && cp.batchRead === false ? Math.min(size, cp.pending.length) : 1;
      const remaining = cp.pending.length > 0 ? "more_details" : "more_pages";
      if (!budget.canSpend(need)) return continuation(budget, remaining);
      if (calls >= CALLS_PER_SLICE || singles >= SINGLE_PER_SLICE) return { kind: "more", reason: "batch_limit", remaining };

      if (cp.pending.length > 0) {
        const orders = cp.pending.slice(0, size);
        const wasBatch = cp.batchRead !== false;
        const payouts = new Map((await this.read(ctx, cp, orders, progress.meta)).map((p) => [p.order_sn, p]));
        if (wasBatch) calls++;
        if (cp.batchRead === false) singles += orders.length;
        const rows: FeeLine[] = [];
        for (const o of orders) {
          const payout = payouts.get(o.orderSn);
          const lines = payout ? feeLinesOf(payout, o.releasedAt) : null;
          if (lines) rows.push(...lines);
          else progress.addFailure({ externalId: o.orderSn, reason: payout ? "Số liệu phí của đơn không đủ." : "Shopee không trả về phí của đơn." });
        }
        if (rows.length) {
          const { error: saveError } = await db.rpc("save_shopee_order_fees", { p_shop_id: ctx.shopId, p_rows: rows });
          if (saveError) throw new Error(`Không lưu được phí đơn hàng: ${saveError.message}`);
        }
        progress.counters.fetched += payouts.size;
        progress.incr("feeLines", rows.length);
        cp.pending = cp.pending.slice(orders.length);
      } else {
        if (cp.pages >= MAX_PAGES) throw new Error("Quá nhiều trang trong một lượt đọc phí (giới hạn an toàn).");
        const w = cp.windows[cp.window];
        const page = await reader.listReleased(ctx, { from: w.from, to: w.to, page: cp.page });
        calls++;
        cp.pages++;
        cp.pending = page.orders;
        progress.incr("ordersListed", page.orders.length);
        if (page.more && page.orders.length === 0) throw new Error("get_escrow_list báo còn trang nhưng trả về trang rỗng.");
        if (page.more) cp.page++;
        else {
          cp.window++;
          cp.page = 1;
        }
      }
      if ((await lease.checkpoint(progress.toPatch())).cancelRequested) return { kind: "cancelled" };
    }

    const failures = progress.failureCount;
    const listed = Number(progress.stats.ordersListed ?? 0);
    progress.meta.batchRead = cp.batchRead !== false;
    // some orders can stay unreadable for ever: only a broken run is read again
    if (failures * 20 > listed) throw new Error(`Không đọc được phí của ${failures}/${listed} đơn: ${progress.failures[0]?.reason ?? ""}`.slice(0, 300));
    const { error: refreshError } = await db.rpc("refresh_shopee_fee_margins", { p_shop_id: ctx.shopId, p_today: shopToday(now(), "Asia/Ho_Chi_Minh") });
    if (refreshError) throw new Error(`Không tính lại được lãi: ${refreshError.message}`);
    const until = new Date(cp.windows.at(-1)!.to * 1000).toISOString();
    const { error: doneError } = await db.from("shopee_fee_sync_settings").update({ synced_to: until }).eq("shop_id", ctx.shopId);
    if (doneError) throw new Error(`Không ghi được mốc đọc phí: ${doneError.message}`);
    return {
      kind: "done",
      logStatus: failures ? "partial" : "success",
      advanceCheckpoint: true,
      windowFrom: new Date(cp.windows[0].from * 1000).toISOString(),
      windowTo: until,
      errorCode: failures ? "partial_failure" : null,
      errorMessage: failures ? `${failures} đơn không đọc được phí; đầu tiên: ${progress.failures[0]?.reason ?? ""}`.slice(0, 500) : null,
    };
  }
}

export async function enqueueFeeSync(db: SupabaseClient, shopId: string, createdBy: string | null = null): Promise<void> {
  const { error } = await db.rpc("enqueue_sync_job", { p_shop_id: shopId, p_sync_type: FEE_SYNC_TYPE, p_mode: createdBy ? "manual" : "incremental", p_priority: FEE_SYNC_PRIORITY, p_metadata: { lane: LANE }, p_created_by: createdBy });
  if (error) throw new Error(`Không tạo được lượt đọc phí: ${error.message}`);
}

/** Start of the latest daily slot; until the first clean run, every hour. */
export function dueFeeSlot(now: Date, s: { synced_to: string | null; last_slot_at: string | null }): boolean {
  const last = s.last_slot_at ? Date.parse(s.last_slot_at) : 0;
  if (!s.synced_to) return now.getTime() - last >= RETRY_MS;
  const slot = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), DAILY_HOUR_UTC);
  return last < (slot <= now.getTime() ? slot : slot - DAY_S * 1000);
}

/** Scheduler tick. A missing migration or one broken shop never stops the other jobs. */
export async function runFeeSchedulerTick(db: SupabaseClient, now: Date = new Date()): Promise<{ enqueued: number } | { error: string }> {
  try {
    const { data, error } = await db.from("shopee_fee_sync_settings").select("shop_id, synced_to, last_slot_at, shops!inner(is_active, data_source, shop_connections(connection_status))").eq("enabled", true).eq("shops.is_active", true).eq("shops.data_source", "live");
    if (error) throw new Error(error.message);
    type Row = { shop_id: string; synced_to: string | null; last_slot_at: string | null; shops: { shop_connections: { connection_status: string } | Array<{ connection_status: string }> | null } };
    let enqueued = 0;
    for (const s of (data ?? []) as unknown as Row[]) {
      const connection = [s.shops.shop_connections].flat()[0]?.connection_status ?? "disconnected";
      if (["disconnected", "expired", "revoked"].includes(connection) || !dueFeeSlot(now, s)) continue;
      // claimed before the job is made, so two ticks never plan the same slot
      let claim = db.from("shopee_fee_sync_settings").update({ last_slot_at: now.toISOString() }).eq("shop_id", s.shop_id);
      claim = s.last_slot_at ? claim.eq("last_slot_at", s.last_slot_at) : claim.is("last_slot_at", null);
      const { data: claimed, error: claimError } = await claim.select("shop_id");
      if (claimError) throw new Error(claimError.message);
      if (!claimed?.length) continue;
      await enqueueFeeSync(db, s.shop_id);
      enqueued++;
    }
    return { enqueued };
  } catch (err) {
    const message = err instanceof Error ? err.message.slice(0, 200) : String(err);
    console.warn(JSON.stringify({ source: "sync-scheduler", event: "fee_tick_failed", message }));
    return { error: message };
  }
}
