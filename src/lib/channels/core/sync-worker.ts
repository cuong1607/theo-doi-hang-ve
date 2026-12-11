// ============================================================
// PHASE SHOPEE-PERF-1: the sync worker (channel-agnostic).
//
// runOne():   claim ONE job → run ONE bounded slice → re-queue / finish /
//             retry / fail. Never processes the whole queue in one call.
// runBurst(): recover stale jobs, then runOne() repeatedly until the
//             invocation's time budget is spent or nothing is claimable.
//
// Per job: one channel_sync_logs summary row (created on the first slice,
// finished when the job ends) and the channel_sync_states checkpoint
// (last_success_at advanced only on a clean incremental/full run).
// Shops are isolated: a failing job only affects itself; the claim never
// runs two jobs of the same shop + sync type, and at most
// config.globalWorkers jobs run at once across all shops.
// ============================================================
import type { SupabaseClient } from "@supabase/supabase-js";

import { ExecutionBudget, type ErrorCategory, type JobFailure } from "./retry-policy.ts";

/** Same list as shopee/sync-errors PROVIDER_FAILURE_CATEGORIES (core stays channel-agnostic). */
const PROVIDER_FAILURE_CATEGORIES: readonly ErrorCategory[] = ["AUTH", "RATE_LIMIT", "PROVIDER_TEMPORARY", "PROVIDER_INVALID_REQUEST", "NETWORK", "TIMEOUT"];
import type { SyncConfig } from "./sync-config.ts";
import { claimNextSyncJob, JobLease, LeaseLostError, recoverStaleSyncJobs, RUNNABLE_SYNC_TYPES, type SyncJobRow } from "./sync-jobs.ts";
import { finishSyncLog, saveSyncState, startSyncLog } from "./sync-log.ts";
import { markHeartbeatError, RATE_LIMIT_HEARTBEAT } from "./sync-heartbeat.ts";
import { JobProgress } from "./sync-progress.ts";
import type { ContinuationReason, RemainingWork, SliceOutcome, SyncJobRunner } from "./sync-runner.ts";

export interface RunnerHandle {
  runner: SyncJobRunner;
  /** Live provider-call counters of this slice (ApiCallMeter). */
  meter: { calls: Record<string, number>; rateLimitHits: number };
}

export type RunnerFactory = (job: SyncJobRow, budget: ExecutionBudget) => RunnerHandle | Promise<RunnerHandle>;

export interface SliceReport {
  jobId: string;
  shopId: string;
  syncType: string;
  mode: string;
  /** Job status after this slice. */
  status: "pending" | "success" | "retry" | "failed" | "cancelled" | "lease_lost";
  logStatus?: string;
  apiCalls: number;
  durationMs: number;
  errorCode?: string;
  /** status "pending": why the slice stopped (SHOPEE-PERF-2). */
  continuationReason?: ContinuationReason;
  remainingWork?: RemainingWork;
}

export interface BurstReport {
  recovered: number;
  slices: SliceReport[];
  stoppedBy: "empty" | "time";
}

export type WorkerLogger = (event: Record<string, unknown>) => void;

/** One structured log line per slice, named after the job's lifecycle step (LOCAL-LIVE-1 §47). */
const SLICE_EVENTS: Record<SliceReport["status"], string> = {
  pending: "job_continued",
  success: "job_success",
  retry: "job_retry",
  failed: "job_failed",
  cancelled: "job_cancelled",
  lease_lost: "job_lease_lost",
};

const defaultLogger: WorkerLogger = (event) => console.info(JSON.stringify({ source: "sync-worker", ...event }));

export class SyncWorker {
  private readonly db: SupabaseClient;
  private readonly config: SyncConfig;
  private readonly workerId: string;
  private readonly createRunner: RunnerFactory;
  private readonly classifyError: (err: unknown) => JobFailure;
  private readonly now: () => Date;
  private readonly clock: () => number;
  private readonly random?: () => number;
  private readonly log: WorkerLogger;
  private readonly region: string;
  private readonly syncTypes: readonly string[];
  private readonly maxRunningAds: number | null;
  private readonly idleWaitMs: number;

  constructor(deps: {
    db: SupabaseClient;
    config: SyncConfig;
    workerId: string;
    createRunner: RunnerFactory;
    classifyError: (err: unknown) => JobFailure;
    now?: () => Date;
    clock?: () => number;
    random?: () => number;
    logger?: WorkerLogger;
    /** Where this worker runs (VERCEL_REGION) — tagged on every slice for the region benchmark. */
    region?: string;
    /** SHOPEE-ADS-0: job types this worker may claim (default: every runnable type). Empty = claims nothing. */
    syncTypes?: readonly string[];
    /** SHOPEE-ADS-2: global cap on RUNNING Ads jobs (null = only the global cap). */
    maxRunningAds?: number | null;
    /** SHOPEE-ADS-2: when the queue looks empty, wait up to this long for a job that is about to become due. */
    idleWaitMs?: number;
  }) {
    this.maxRunningAds = deps.maxRunningAds ?? null;
    this.idleWaitMs = deps.idleWaitMs ?? 0;
    this.region = deps.region ?? "local";
    this.syncTypes = deps.syncTypes ?? RUNNABLE_SYNC_TYPES;
    this.db = deps.db;
    this.config = deps.config;
    this.workerId = deps.workerId;
    this.createRunner = deps.createRunner;
    this.classifyError = deps.classifyError;
    this.now = deps.now ?? (() => new Date());
    this.clock = deps.clock ?? Date.now;
    this.random = deps.random;
    this.log = deps.logger ?? defaultLogger;
  }

  async runBurst(options: { timeBudgetMs?: number } = {}): Promise<BurstReport> {
    const started = this.clock();
    const budgetMs = options.timeBudgetMs ?? this.config.workerTimeBudgetMs;
    const recovered = (await recoverStaleSyncJobs(this.db, this.config.staleJobMinutes)).length;
    const slices: SliceReport[] = [];
    for (;;) {
      const left = budgetMs - (this.clock() - started);
      // Admit short slices into the remaining budget instead of discarding
      // the last 10–20 seconds. The server wiring caps each API at 8 seconds
      // without inline retries; the 45-second burst keeps a platform margin.
      if (left < Math.min(this.config.sliceTimeBudgetMs, 10_000)) return { recovered, slices, stoppedBy: "time" };
      const report = await this.runOne(left);
      if (!report) {
        // SHOPEE-ADS-2: a job due in a few seconds (stagger jitter) is waited for inside the
        // budget instead of being left for the next scheduler minute. Off by default (idleWaitMs 0).
        const wait = await this.nextDueWithin(Math.min(this.idleWaitMs, left - Math.min(this.config.sliceTimeBudgetMs, 10_000)));
        if (wait === null) return { recovered, slices, stoppedBy: "empty" };
        await new Promise((resolve) => setTimeout(resolve, wait));
        continue;
      }
      slices.push(report);
    }
  }

  /** Milliseconds until the next job of this worker's types becomes due, if within `withinMs`; else null. */
  private async nextDueWithin(withinMs: number): Promise<number | null> {
    if (withinMs <= 0 || this.syncTypes.length === 0) return null;
    const now = Date.now();
    let q = this.db
      .from("channel_sync_jobs")
      .select("next_attempt_at")
      .in("status", ["pending", "retry"])
      .in("sync_type", [...this.syncTypes])
      .gt("next_attempt_at", new Date(now).toISOString())
      .lte("next_attempt_at", new Date(now + withinMs).toISOString())
      .order("next_attempt_at", { ascending: true })
      .limit(1);
    if (this.config.shopAllowlist) q = q.in("shop_id", [...this.config.shopAllowlist]);
    const { data, error } = await q;
    const next = (data ?? [])[0] as { next_attempt_at: string } | undefined;
    if (error || !next) return null;
    return Math.max(50, Date.parse(next.next_attempt_at) - now + 50);
  }

  /** Claims one job and runs one slice of it. Null when nothing is claimable. */
  async runOne(timeLeftMs: number = this.config.sliceTimeBudgetMs): Promise<SliceReport | null> {
    if (this.syncTypes.length === 0) return null; // no domain active (e.g. legacy retired, Ads not built yet)
    const job = await claimNextSyncJob(this.db, this.workerId, {
      maxRunning: this.config.globalWorkers,
      syncTypes: this.syncTypes,
      shopIds: this.config.shopAllowlist,
      maxPerShop: this.config.maxRunningPerShop,
      maxRunningAds: this.maxRunningAds,
    });
    if (!job) return null;
    const started = this.clock();
    const lease = new JobLease(this.db, job, this.workerId, this.now);
    const budget = new ExecutionBudget({ timeMs: Math.min(this.config.sliceTimeBudgetMs, timeLeftMs, job.priority > 5 ? 8_000 : 10_000), maxApiCalls: this.config.maxSliceApiCalls, clock: this.clock });
    const progress = new JobProgress<unknown>(job, this.clock);
    progress.attachDbLatency(lease.dbLatency);
    progress.markRegion(this.region);
    const base = { jobId: job.id, shopId: job.shop_id, syncType: job.sync_type, mode: job.mode };
    const report = (status: SliceReport["status"], extra: Partial<SliceReport> = {}): SliceReport => {
      const r: SliceReport = { ...base, status, apiCalls: Object.values(progress.apiCalls()).reduce((a, b) => a + b, 0) - this.baseCalls(job), durationMs: this.clock() - started, ...extra };
      this.log({ event: SLICE_EVENTS[status], ...r, attempt: job.attempt_count });
      return r;
    };
    this.log({ event: "job_claimed", ...base, attempt: job.attempt_count, priority: job.priority, workerId: this.workerId });

    let outcome: SliceOutcome;
    try {
      if (!progress.meta.logId) {
        progress.meta.logId = await startSyncLog(this.db, job.shop_id, job.sync_type, this.now().toISOString(), { jobId: job.id, syncMode: job.mode }, job.id);
      }
      const handle = await this.createRunner(job, budget);
      progress.attachMeter(handle.meter);
      outcome = await handle.runner.runSlice({ job, lease, budget, progress, config: this.config, now: this.now });
    } catch (err) {
      if (err instanceof LeaseLostError) return report("lease_lost");
      const failure = this.classifyError(err);
      try {
        // SHOPEE-9A: the category travels with the job (health page / logs)
        progress.meta.lastErrorCategory = failure.category ?? "UNKNOWN";
        progress.meta.lastErrorAt = this.now().toISOString();
        if (failure.rateLimited) progress.incr("rateLimitedFailures");
        const status = await lease.fail(failure, progress.toPatch(), this.random);
        if (status === "failed") await this.closeJob(job, progress, "failed", { code: failure.code, message: failure.message }, null);
        await this.recordShopOutcome(job.shop_id, failure);
        return report(status, { errorCode: failure.code });
      } catch (writeErr) {
        if (writeErr instanceof LeaseLostError) return report("lease_lost");
        throw writeErr;
      }
    }

    try {
      if (outcome.kind === "more") {
        // Normal continuation: back to pending (due now), never success / retry / failed.
        progress.meta.continuationReason = outcome.reason ?? "batch_limit";
        progress.meta.remainingWork = outcome.remaining ?? null;
        await lease.continueLater(progress.toPatch());
        return report("pending", { continuationReason: outcome.reason ?? "batch_limit", remainingWork: outcome.remaining });
      }
      delete progress.meta.continuationReason;
      delete progress.meta.remainingWork;
      if (outcome.kind === "cancelled") {
        await lease.cancelled(progress.toPatch(), job.cancelled_by);
        await this.closeJob(job, progress, "cancelled", { code: "cancelled", message: "Đã hủy theo yêu cầu." }, null);
        return report("cancelled");
      }
      const error = outcome.errorCode ? { code: outcome.errorCode, message: outcome.errorMessage ?? "" } : null;
      if (outcome.logStatus === "failed") {
        // Deterministic failure (e.g. every window unreadable) — retrying the same input will not help.
        await lease.fail({ kind: "fatal", code: error?.code ?? "sync_failed", message: error?.message ?? "Đồng bộ thất bại." }, progress.toPatch());
        await this.closeJob(job, progress, "failed", error, outcome);
        return report("failed", { logStatus: "failed", errorCode: error?.code });
      }
      await lease.succeed(progress.toPatch());
      await this.closeJob(job, progress, outcome.logStatus, error, outcome);
      await this.recordShopOutcome(job.shop_id, null);
      return report("success", { logStatus: outcome.logStatus });
    } catch (err) {
      if (err instanceof LeaseLostError) return report("lease_lost");
      throw err;
    }
  }

  /**
   * SHOPEE-9A circuit breaker + rate-limit memory. Only provider-side
   * failures (auth, rate limit, Shopee 5xx, network, timeout) count — a bug
   * or a bad record never pauses a shop. Never throws (bookkeeping only).
   */
  private async recordShopOutcome(shopId: string, failure: JobFailure | null) {
    try {
      if (failure && !PROVIDER_FAILURE_CATEGORIES.includes(failure.category ?? "UNKNOWN")) return;
      const { data } = await this.db.rpc("record_shop_sync_outcome", {
        p_shop_id: shopId,
        p_ok: failure === null,
        p_error_code: failure?.code ?? null,
        p_threshold: this.config.circuitBreakerThreshold,
        p_cooldown_minutes: this.config.circuitBreakerCooldownMinutes,
      });
      const r = data as { consecutive_failures?: number; pause_reason?: string | null } | null;
      if (failure && r?.pause_reason === "circuit_breaker" && r.consecutive_failures === this.config.circuitBreakerThreshold) {
        this.log({ event: "shop_circuit_open", shopId, failures: r.consecutive_failures, cooldownMinutes: this.config.circuitBreakerCooldownMinutes, errorCode: failure.code });
      }
      if (failure?.rateLimited) await markHeartbeatError(this.db, RATE_LIMIT_HEARTBEAT, `${shopId}:${failure.code}`, this.now());
    } catch {
      // health bookkeeping must never break the worker
    }
  }

  private baseCalls(job: SyncJobRow): number {
    const calls = (job.metadata?.apiCalls as Record<string, number> | undefined) ?? {};
    return Object.values(calls).reduce((a, b) => a + b, 0);
  }

  /** Job ended: finish its log summary and update the shop's sync state. */
  private async closeJob(
    job: SyncJobRow,
    progress: JobProgress<unknown>,
    logStatus: "success" | "partial" | "failed" | "cancelled",
    error: { code: string; message: string } | null,
    outcome: Extract<SliceOutcome, { kind: "done" }> | null,
  ) {
    const completedIso = this.now().toISOString();
    const logId = progress.meta.logId as string | undefined;
    if (logId) {
      await finishSyncLog(this.db, logId, {
        status: logStatus,
        completedAt: completedIso,
        counts: progress.counters,
        errorCode: error?.code ?? null,
        errorMessage: error?.message ?? null,
        metadata: { jobId: job.id, syncMode: job.mode, windowFrom: outcome?.windowFrom ?? job.window_from, windowTo: outcome?.windowTo ?? job.window_to, ...progress.summary() },
      });
    }
    if (logStatus === "cancelled") return;
    const advance = logStatus === "success" && outcome?.advanceCheckpoint === true && outcome.windowTo;
    await saveSyncState(this.db, job.shop_id, job.sync_type, {
      ...(outcome ? { last_window_from: outcome.windowFrom, last_window_to: outcome.windowTo } : {}),
      ...(advance ? { last_success_at: outcome!.windowTo, last_error_code: null, last_error_message: null } : {}),
      ...(logStatus !== "success" ? { last_failure_at: completedIso, last_error_code: error?.code ?? null, last_error_message: error?.message ?? null } : {}),
      metadata: { lastJobId: job.id, lastJobStatus: logStatus, lastJobFinishedAt: completedIso },
    });
  }
}
