// ============================================================
// Shop-level auto campaign (GMS): day numbers from range totals, and the
// campaign-performance job end to end on an in-memory table store.
//   node --test src/lib/channels/shopee/ads/gms.test.ts
// All figures are made up.
// ============================================================
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SupabaseClient } from "@supabase/supabase-js";

import { ExecutionBudget } from "../../core/retry-policy.ts";
import type { SyncJobRow } from "../../core/sync-jobs.ts";
import { JobProgress } from "../../core/sync-progress.ts";
import type { JobLease, SliceOutcome } from "../../core/sync-runner.ts";
import type { ShopeeClient } from "../client.ts";
import { ShopeeApiError } from "../errors.ts";
import type { ShopeeTokenSource } from "../token.ts";
import { gmsAdvance, gmsNextRange, isNoGmsCampaign, parseGmsCampaignPerformance, type GmsCheckpoint, type GmsTotals } from "./gms.ts";
import { FixtureShopeeAdsProvider, RealShopeeAdsProvider, type AdsDateRange, type AdsFixtureData, type AdsProviderContext } from "./provider.ts";
import { RealAdsDashboardSource } from "./real-source.ts";
import { addDaysIso, AdsCampaignPerformanceReadRunner } from "./sync.ts";

const totals = (n: number, over: Partial<GmsTotals> = {}): GmsTotals => ({ expense: 100 * n, broadGmv: 1000 * n, impression: 50 * n, clicks: 5 * n, directOrder: n, broadOrder: 2 * n, directItemSold: n, broadItemSold: 3 * n, ...over });
const cpOf = (windows: AdsDateRange[]): GmsCheckpoint => ({ windows, windowIndex: 0, campaignIds: ["9"], end: null, prev: null });

test("a day is the difference of two totals with the same start; every window needs one extra read", () => {
  const cp = cpOf([{ from: "2026-12-01", to: "2026-12-02" }, { from: "2026-12-03", to: "2026-12-03" }]);
  const seen: string[] = [];
  const days: Array<[string, string]> = [];
  for (let r = gmsNextRange(cp); r; r = gmsNextRange(cp)) {
    seen.push(`${r.from}..${r.to}`);
    const n = (Date.parse(r.to) - Date.parse(r.from)) / 86_400_000 + 1;
    const { row } = gmsAdvance(cp, { campaignId: "9", totals: totals(n) });
    if (row) days.push([row.reportDate, row.expense]);
  }
  assert.deepEqual(seen, ["2026-11-29..2026-11-30", "2026-11-29..2026-12-01", "2026-11-29..2026-12-02", "2026-12-01..2026-12-02", "2026-12-01..2026-12-03"]);
  assert.deepEqual(days, [["2026-12-01", "100"], ["2026-12-02", "100"], ["2026-12-03", "100"]]);
});

test("float noise is not negative; a real drop is never stored, and the next day is still read", () => {
  const cp = cpOf([{ from: "2026-12-01", to: "2026-12-02" }]);
  gmsAdvance(cp, { campaignId: "9", totals: totals(1, { expense: 0.1 + 0.2 }) });
  assert.equal(gmsAdvance(cp, { campaignId: "9", totals: totals(1, { expense: 0.3 }) }).row?.expense, "0");
  assert.deepEqual(gmsAdvance(cp, { campaignId: "9", totals: totals(1, { expense: 0 }) }), { row: null, negative: true });
  assert.equal(gmsNextRange(cp), null);
});

test("an answer with a missing figure is refused, never read as 0", () => {
  const report = { expense: 1, broad_gmv: 2, impression: 3, clicks: 4, direct_order: 5, broad_order: 6, direct_order_amount: 7, broad_order_amount: 8 };
  assert.deepEqual(parseGmsCampaignPerformance({ response: { campaign_id: 9, report } }), { campaignId: "9", totals: { expense: 1, broadGmv: 2, impression: 3, clicks: 4, directOrder: 5, broadOrder: 6, directItemSold: 7, broadItemSold: 8 } });
  for (const k of Object.keys(report)) assert.throws(() => parseGmsCampaignPerformance({ response: { campaign_id: 9, report: { ...report, [k]: undefined } } }), new RegExp(k));
  assert.throws(() => parseGmsCampaignPerformance({ response: null }));
});

test("live provider: exactly one POST read, dates in the body, 'no campaign' is not a connection error", async () => {
  const sent: Array<Record<string, unknown>> = [];
  let failures = 0;
  let error: ShopeeApiError | null = null;
  const provider = new RealShopeeAdsProvider({
    client: { request: async (o: Record<string, unknown>) => { sent.push(o); if (error) throw error; return { data: {}, requestId: "r" }; } } as unknown as ShopeeClient,
    connections: { getValidAccessToken: async () => "t", recordApiFailure: async () => void failures++ } as unknown as ShopeeTokenSource,
  });
  const ctx: AdsProviderContext = { shopId: "s", externalShopId: "1" };
  await provider.getShopAutoCampaignPerformance(ctx, { range: { from: "2026-12-01", to: "2026-12-02" } });
  assert.equal(sent[0].method, "POST");
  assert.equal(sent[0].path, "/api/v2/ads/get_gms_campaign_performance");
  assert.deepEqual(sent[0].body, { start_date: "01-12-2026", end_date: "02-12-2026" });
  assert.equal(sent[0].query, undefined);
  await provider.getAllCpcAdsDailyPerformance(ctx, { range: { from: "2026-12-01", to: "2026-12-01" } });
  assert.equal(sent[1].method, "GET");
  assert.equal(sent[1].body, undefined);
  await assert.rejects(provider.getShopAutoCampaignPerformance(ctx, { range: { from: "2026-12-01", to: "2026-12-01" } }), /2…28/);
  await assert.rejects(provider.getShopAutoCampaignPerformance(ctx, { range: { from: "2026-11-01", to: "2026-12-01" } }), /2…28/);
  error = new ShopeeApiError({ apiPath: "x", errorCode: "ads_error_product_gms_campaign_not_found", message: "" });
  await assert.rejects(provider.getShopAutoCampaignPerformance(ctx, { range: { from: "2026-12-01", to: "2026-12-02" } }), isNoGmsCampaign);
  assert.equal(failures, 0);
  error = new ShopeeApiError({ apiPath: "x", errorCode: "error_server", message: "" });
  await assert.rejects(provider.getShopAutoCampaignPerformance(ctx, { range: { from: "2026-12-01", to: "2026-12-02" } }));
  assert.equal(failures, 1);
});

// ------------------------------------------------------------------ job

type Row = Record<string, unknown>;

/** The few PostgREST operations the job uses, on plain arrays. */
function memoryDb(tables: Record<string, Row[]>) {
  const from = (name: string) => {
    const rows = (tables[name] ??= []);
    const tests: Array<(r: Row) => boolean> = [];
    let sort: { col: string; asc: boolean } | null = null;
    let window: [number, number] = [0, 999];
    let patch: Row | null = null;
    const q: Record<string, unknown> = {};
    const chain = (fn: (...a: never[]) => void) => (...a: never[]) => (fn(...a), q);
    const run = () => {
      const hit = rows.filter((r) => tests.every((t) => t(r)));
      if (patch) for (const r of hit) Object.assign(r, patch);
      const s = sort;
      if (s) hit.sort((x, y) => (String(x[s.col]) < String(y[s.col]) ? -1 : 1) * (s.asc ? 1 : -1));
      return hit.slice(window[0], window[1] + 1);
    };
    Object.assign(q, {
      select: chain(() => {}),
      eq: chain((c: string, v: unknown) => void tests.push((r) => r[c] === v)),
      match: chain((m: Row) => void tests.push((r) => Object.entries(m).every(([c, v]) => r[c] === v))),
      in: chain((c: string, v: unknown[]) => void tests.push((r) => v.includes(r[c]))),
      not: chain((c: string) => void tests.push((r) => r[c] != null)),
      gt: chain((c: string, v: number) => void tests.push((r) => Number(r[c]) > v)),
      gte: chain((c: string, v: string) => void tests.push((r) => String(r[c]) >= v)),
      lte: chain((c: string, v: string) => void tests.push((r) => String(r[c]) <= v)),
      or: chain(() => {}),
      order: chain((col: string, o?: { ascending?: boolean }) => void (sort = { col, asc: o?.ascending ?? true })),
      limit: chain((n: number) => void (window = [0, n - 1])),
      range: chain((a: number, b: number) => void (window = [a, b])),
      update: chain((p: Row) => void (patch = p)),
      insert: chain((r: Row) => void rows.push({ id: `${name}${rows.length}`, ...r })),
      upsert: chain((list: Row[] | Row, o: { onConflict: string }) => {
        for (const r of [list].flat()) {
          const old = rows.find((x) => o.onConflict.split(",").every((c) => x[c] === r[c]));
          if (old) Object.assign(old, r);
          else rows.push({ id: `${name}${rows.length}`, ...r });
        }
      }),
      maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
      then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: run(), error: null }).then(ok),
    });
    return q;
  };
  return { from } as unknown as SupabaseClient;
}

const NOW = new Date("2026-12-25T07:00:00Z"); // 14:00 in Vietnam
const TODAY = "2026-12-25";
const GMS_ID = "9";
const gmsDay = { expense: 100, broad_gmv: 1000, impression: 50, clicks: 5, direct_order: 1, broad_order: 2, direct_order_amount: 1, broad_order_amount: 3 };

function setup(opts: { refused?: boolean; gmsId?: string | null; stored?: string[] } = {}) {
  const refused = opts.refused ?? true;
  const gmsId = opts.gmsId === undefined ? GMS_ID : opts.gmsId;
  const camp = (id: string, extra: Row = {}) => ({ id: `c${id}`, shop_id: "s", provider_campaign_id: id, provider_status: "ongoing", performance_unsupported_at: null, ...extra });
  const tables: Record<string, Row[]> = {
    shops: [{ id: "s", external_shop_id: "1", timezone: "Asia/Ho_Chi_Minh", region: "VN", channel: "shopee" }],
    channel_sync_states: [{ shop_id: "s", sync_type: "ads_campaign_read", last_success_at: NOW.toISOString() }],
    shopee_ads_campaigns: [camp("1"), camp(GMS_ID, refused ? { performance_unsupported_at: "2026-10-29T00:00:00Z" } : {})],
    shopee_ads_campaign_daily_performance: (opts.stored ?? []).map((d) => ({ id: d, shop_id: "s", campaign_id: `c${GMS_ID}`, report_date: d, expense: 1 })),
  };
  const daily = new Map(Array.from({ length: 60 }, (_, i) => addDaysIso(TODAY, -i)).map((d) => [d.split("-").reverse().join("-"), gmsDay]));
  const data: AdsFixtureData = { campaignIds: ["1", GMS_ID], settings: new Map(), campaignDaily: new Map(), shopDaily: new Map(), shopHourly: new Map(), campaignHourly: new Map(), replayHourly: false, items: new Map(), ...(gmsId ? { gms: { campaignId: gmsId, daily } } : {}) };
  const calls: string[] = [];
  class Provider extends FixtureShopeeAdsProvider {
    failWith: Error | null = null;
    async getShopAutoCampaignPerformance(ctx: AdsProviderContext, input: { range: AdsDateRange }) {
      calls.push(`${input.range.from}..${input.range.to}`);
      if (this.failWith) throw this.failWith;
      return super.getShopAutoCampaignPerformance(ctx, input);
    }
  }
  const provider = new Provider(data);
  const run = async (strategy: string, scope: string, range: AdsDateRange, batchesPerSlice = 3) => {
    let job = { shop_id: "s", mode: "auto", records_fetched: 0, records_created: 0, records_updated: 0, records_failed: 0, metadata: { strategy, adsScope: scope, adsRange: range } } as unknown as SyncJobRow;
    let slices = 0;
    for (;;) {
      slices++;
      assert.ok(slices < 60, "the job never ends");
      const progress = new JobProgress<unknown>(job);
      const lease = { checkpoint: async () => ({ cancelRequested: false }) } as unknown as JobLease;
      const out: SliceOutcome = await new AdsCampaignPerformanceReadRunner({ db: memoryDb(tables), provider, config: { batchesPerSlice, initialBackfillDays: 30 } }).runSlice({ job, lease, progress, budget: new ExecutionBudget({ timeMs: 60_000, maxApiCalls: 100 }), config: {} as never, now: () => NOW });
      // like the queue: only JSON survives between slices
      job = JSON.parse(JSON.stringify({ ...job, metadata: { ...progress.meta, checkpoint: progress.checkpoint, stats: progress.stats } })) as SyncJobRow;
      if (out.kind !== "more") return { out, slices, meta: job.metadata as Record<string, unknown> };
    }
  };
  const facts = () => tables.shopee_ads_campaign_daily_performance.filter((r) => r.campaign_id === `c${GMS_ID}`).sort((a, b) => (String(a.report_date) < String(b.report_date) ? -1 : 1));
  return { tables, provider, calls, run, facts };
}

test("job: today of the shop-level campaign is stored next to the product campaigns", async () => {
  const t = setup({ stored: ["2026-12-24"] });
  const { out } = await t.run("hot", "hot", { from: TODAY, to: TODAY });
  assert.equal(out.kind === "done" && out.logStatus, "success");
  assert.deepEqual(t.calls, ["2026-12-23..2026-12-24", "2026-12-23..2026-12-25"]);
  const row = t.facts().find((r) => r.report_date === TODAY)!;
  assert.deepEqual([row.expense, row.broad_gmv, row.impression, row.clicks, row.broad_order, row.broad_item_sold], ["100", "1000", 50, 5, 2, 3]);
});

test("job: no call for shops without a refused campaign; HOT waits until the campaign was found once", async () => {
  const none = setup({ refused: false });
  await none.run("cold", "all", { from: "2026-12-18", to: TODAY });
  assert.deepEqual(none.calls, []);
  const unknown = setup();
  await unknown.run("hot", "hot", { from: TODAY, to: TODAY });
  assert.deepEqual(unknown.calls, []);
});

test("job: COLD fills 30 days once, resumed over many slices; the next COLD reads its normal range", async () => {
  const t = setup();
  const first = await t.run("cold", "all", { from: "2026-12-18", to: TODAY });
  assert.ok(first.slices > 5, `${first.slices} slices`);
  assert.equal(t.facts().length, 31);
  assert.equal(t.facts()[0].report_date, "2026-11-25");
  assert.ok(t.facts().every((r) => r.expense === "100" && r.broad_gmv === "1000"));
  t.calls.length = 0;
  await t.run("cold", "all", { from: "2026-12-18", to: TODAY });
  assert.equal(t.calls.length, 10, "8 days in 2 windows");
  assert.equal(t.facts().length, 31);
  await t.run("cold", "all", { from: "2026-12-18", to: TODAY }, 1); // one call per slice still ends
});

test("job: 'no such campaign' is fine; another error or an unknown id makes the job partial, product campaigns stay stored", async () => {
  const no = setup({ gmsId: null });
  assert.equal(((await no.run("warm", "warm", { from: "2026-12-22", to: "2026-12-24" })).out as { logStatus: string }).logStatus, "success");
  assert.equal(no.calls.length, 1);
  const bad = setup();
  bad.provider.failWith = new ShopeeApiError({ apiPath: "x", errorCode: "error_param", message: "nope" });
  assert.equal(((await bad.run("warm", "warm", { from: "2026-12-22", to: "2026-12-24" })).out as { logStatus: string }).logStatus, "partial");
  assert.equal(bad.calls.length, 1);
  assert.equal(bad.tables.shopee_ads_campaign_daily_performance.filter((r) => r.campaign_id === "c1").length, 3);
  const other = setup({ gmsId: "1" }); // an ordinary campaign must never receive these numbers
  assert.equal(((await other.run("warm", "warm", { from: "2026-12-22", to: "2026-12-24" })).out as { logStatus: string }).logStatus, "partial");
  assert.equal(other.facts().length, 0);
  const limited = setup();
  limited.provider.failWith = new ShopeeApiError({ apiPath: "x", errorCode: "error_rate_limit", message: "slow down" });
  await assert.rejects(limited.run("warm", "warm", { from: "2026-12-22", to: "2026-12-24" }), ShopeeApiError);
});

test("dashboard: the campaign is listed under its Seller Center name, counted in the campaign total and alerted", async () => {
  const agg = (id: string, over: Row) => ({ campaign_id: id, shop_id: "s", provider_campaign_id: id, campaign_name: null, provider_status: "ongoing", provider_ad_type: "auto", provider_bidding_method: "auto", provider_placement: "all", daily_budget: 1_000_000, roas_target: 12, item_ids: [], expense: 0, impression: 0, clicks: 0, direct_order: 0, broad_order: 0, direct_gmv: 0, broad_gmv: 0, broad_item_sold: 0, daily: [], products: [], ...over });
  const day = { report_date: "2026-12-24", expense: 800_000, impression: 9000, clicks: 900, direct_order: 1, broad_order: 20, direct_gmv: 0, broad_gmv: 5_000_000, broad_item_sold: 25 };
  const rpc: Record<string, Row[]> = {
    ads_dashboard_shop_daily: [day],
    ads_dashboard_campaigns: [agg("gms", { ...day, expense: 700_000, daily: [{ d: "2026-12-24", e: 700_000, g: 5_000_000 }] }), agg("dead", {})],
  };
  const base = memoryDb({ shops: [{ id: "s", shop_name: "Shop mẫu", region: "VN", timezone: "Asia/Ho_Chi_Minh", channel: "shopee", data_source: "live", is_active: true }], shopee_ads_campaigns: ["gms", "dead"].map((id) => ({ id, shop_id: "s", performance_unsupported_at: "x" })) });
  const db = Object.assign(base, { rpc: (fn: string) => ({ order: () => ({ range: async () => ({ data: rpc[fn] ?? [], error: null }) }), then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok) }) });
  const d = await new RealAdsDashboardSource(db as unknown as SupabaseClient, { now: () => NOW }).load({ preset: "yesterday", from: "2026-12-24", to: "2026-12-24", shop: "all", status: "all", type: "all" } as never);
  const row = d.campaigns.find((c) => c.id === "gms")!;
  assert.equal(row.name, "Chiến dịch Tự Động Chọn Sản phẩm (cấp độ Shop)");
  assert.equal(row.shopLevel, true);
  assert.equal(d.campaigns.find((c) => c.id === "dead")!.shopLevel, false, "refused but without numbers: unknown, not labelled");
  assert.equal(d.overview.outsideProductCampaigns?.spend, 100_000);
  // budget use compares the spend and the budget of the SAME campaigns (700k of 1 tr, not the shop's 800k)
  assert.deepEqual([d.overview.budget, d.overview.budgetUse], [1_000_000, { spend: 700_000, campaigns: 1, unknown: 0 }]);
  assert.deepEqual(d.alerts.map((a) => [a.displayName, a.signals[0].rule]), [["Chiến dịch Tự Động Chọn Sản phẩm (cấp độ Shop)", "below_target"]]);
});

test("dashboard: a previous period that begins before the first stored day is not compared (missing is not 0)", async () => {
  const day = { expense: 100_000, impression: 1000, clicks: 100, direct_order: 1, broad_order: 2, direct_gmv: 0, broad_gmv: 900_000, broad_item_sold: 2 };
  const load = async (first: string) => {
    const base = memoryDb({ shops: [{ id: "s", shop_name: "Shop mẫu", region: "VN", timezone: "Asia/Ho_Chi_Minh", channel: "shopee", data_source: "live", is_active: true }], shopee_ads_shop_daily_performance: [{ shop_id: "s", report_date: "2026-01-01", impression: 0 }, { shop_id: "s", report_date: first, impression: 5 }] });
    const db = Object.assign(base, { rpc: (fn: string, a: { p_from: string }) => ({ order: () => ({ range: async () => ({ data: fn === "ads_dashboard_shop_daily" ? [{ ...day, report_date: a.p_from }] : [], error: null }) }), then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: [], error: null }).then(ok) }) });
    return new RealAdsDashboardSource(db as unknown as SupabaseClient, { now: () => NOW }).load({ preset: "custom", from: "2026-12-18", to: "2026-12-24", shop: "all", status: "all", type: "all" } as never);
  };
  const full = await load("2026-12-11"); // = first day of the previous period
  assert.deepEqual([full.dataFrom, full.overview.previous.spend], ["2026-12-11", 100_000]);
  const partial = await load("2026-12-12");
  assert.deepEqual([partial.dataFrom, partial.overview.previous.spend, partial.overview.current.spend], ["2026-12-12", 0, 100_000]);
});
