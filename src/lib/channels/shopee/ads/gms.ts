// ============================================================
// GMS = Shopee's shop-level "Chiến dịch Tự Động Chọn Sản phẩm": pure part.
//
// The product-campaign reports refuse this campaign ("invalid product ads
// campaign ids"), so its numbers come from get_gms_campaign_performance.
// That read answers ONE total per range and refuses a single day, hence:
//
//   day D = total(base … D) − total(base … D−1)     (same base, 2 days earlier)
//
// Checked against Seller Center on 2026-12-25 (one shop, one day: equal).
// The report has no direct sales figure and there is no hourly report.
// ============================================================
import { ShopeeApiError } from "../errors.ts";
import { AdsPayloadError, money, providerId, type AdsCampaignPerformanceWrite } from "./mapper.ts";
import type { AdsDateRange } from "./provider.ts";

const FIELDS = ["expense", "broadGmv", "impression", "clicks", "directOrder", "broadOrder", "directItemSold", "broadItemSold"] as const;
export type GmsTotals = Record<(typeof FIELDS)[number], number>;

const SOURCE: Record<(typeof FIELDS)[number], string> = {
  expense: "expense",
  broadGmv: "broad_gmv",
  impression: "impression",
  clicks: "clicks",
  directOrder: "direct_order",
  broadOrder: "broad_order",
  directItemSold: "direct_order_amount",
  broadItemSold: "broad_order_amount",
};

/** Resumable position of the GMS part of a campaign-performance job. */
export interface GmsCheckpoint {
  windows: AdsDateRange[];
  windowIndex: number;
  /** Provider ids the product reports refuse: only these may receive GMS numbers. */
  campaignIds: string[];
  /** Next range end to read; null = start of the window. */
  end: string | null;
  /** Total up to the day before `end`. */
  prev: GmsTotals | null;
}

const addDays = (iso: string, days: number) => new Date(Date.parse(`${iso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

/** The range to read next. */
export function gmsNextRange(cp: GmsCheckpoint): AdsDateRange | null {
  const w = cp.windows[cp.windowIndex];
  return w ? { from: addDays(w.from, -2), to: cp.end ?? addDays(w.from, -1) } : null;
}

export function gmsNextWindow(cp: GmsCheckpoint) {
  cp.windowIndex++;
  cp.end = null;
  cp.prev = null;
}

/** Takes the answer for gmsNextRange(cp) and moves on. row null = first range of a window; negative = not usable, never stored. */
export function gmsAdvance(cp: GmsCheckpoint, read: { campaignId: string; totals: GmsTotals }): { row: AdsCampaignPerformanceWrite | null; negative: boolean } {
  const end = gmsNextRange(cp)!.to;
  const prev = cp.prev;
  if (end >= cp.windows[cp.windowIndex].to) gmsNextWindow(cp);
  else {
    cp.end = addDays(end, 1);
    cp.prev = read.totals;
  }
  if (!prev) return { row: null, negative: false };
  // 2 decimals: float noise of the subtraction must not look like a negative amount
  const d = Object.fromEntries(FIELDS.map((k) => [k, Math.round((read.totals[k] - prev[k]) * 100) / 100])) as GmsTotals;
  if (FIELDS.some((k) => d[k] < 0)) return { row: null, negative: true };
  return {
    negative: false,
    row: {
      providerCampaignId: read.campaignId,
      reportDate: end,
      expense: money(d.expense),
      impression: d.impression,
      clicks: d.clicks,
      directOrder: d.directOrder,
      broadOrder: d.broadOrder,
      // not reported by Shopee for this campaign: the page shows "—", never this 0
      directGmv: "0",
      broadGmv: money(d.broadGmv),
      directItemSold: d.directItemSold,
      broadItemSold: d.broadItemSold,
    },
  };
}

/** A missing figure refuses the whole answer: it would become a wrong difference. */
export function parseGmsCampaignPerformance(envelope: unknown): { campaignId: string; totals: GmsTotals } {
  const r = (envelope as { response?: { campaign_id?: unknown; report?: Record<string, unknown> } } | null)?.response;
  if (!r?.report || typeof r.report !== "object") throw new AdsPayloadError("Chiến dịch cấp Shop: không có report.");
  const totals = {} as GmsTotals;
  for (const k of FIELDS) {
    const raw = r.report[SOURCE[k]];
    const v = typeof raw === "string" && raw.trim() ? Number(raw) : raw;
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0) throw new AdsPayloadError(`Chiến dịch cấp Shop: thiếu ${SOURCE[k]}.`);
    totals[k] = v;
  }
  return { campaignId: providerId(r.campaign_id, "campaign_id"), totals };
}

/** The shop simply has no such campaign (in that range) or is not opened for it: not a sync error. */
export function isNoGmsCampaign(err: unknown): boolean {
  return err instanceof ShopeeApiError && /gms_campaign_not_found|not_whitelisted/i.test(err.errorCode);
}
