// ============================================================
// SHOPEE-ADS-RULES-1: weekly ADVISORY rules for ads campaigns (pure: no DB,
// no network, no clock — `now` is passed in).
//
// The output is a recommendation shown to a person ("Việc tuần này"). Nothing
// here changes a campaign: Shopee Ads stays READ ONLY (read-only-policy.md).
//
// Money model (ratios of "giá trị bán" = Salework sales value):
//   m0        = K − costRatio − otherCostRatio        margin before ads
//   K         = doanh thu sau phí / giá trị bán
//   r         = giá trị bán / doanh số Shopee báo     (can be far below 1)
//   adsRatio  = vat × spend / (r × revenue) = vat / (r × ROAS)
//   margin    = m0 − adsRatio
//   breakeven = vat / (r × m0)
//   ROAS for a target margin t = vat / (r × (m0 − t))
// ============================================================

export interface RulesConfig {
  /** Shopee Ads fees carry 8% VAT. */
  vat: number;
  /** Other cost, as a ratio of sales value (packaging, wages …); replaced by the costs typed in at /shopee/margins. */
  otherCostRatio: number;
  /** Target net margin. */
  targetMargin: number;
  /** Highest ROAS target the rules ever propose (a choice of the rules, not a Shopee limit). */
  roasCap: number;
  /** A change is left alone for this many days (Shopee re-learns after each change). */
  waitDays: number;
  /** Fewer clicks than this → not enough data. */
  minClicks: number;
  /** Orders falling by more than this share vs the previous period count as a drop. */
  orderDropLimit: number;
  /** ROAS target raise per week; the heavy step is used when the campaign is ≥ 10% of the shop's ads cost. */
  raiseStep: number;
  raiseStepHeavy: number;
  /** Budget used at or above this share → room to raise the budget. */
  budgetFullShare: number;
  /** Budget used below this share → the ROAS target is what limits delivery. */
  budgetLowShare: number;
  budgetStep: number;
  /** Cut: raise the ROAS target by this share (or switch the campaign off). */
  cutStep: number;
  /** Safety margin above break-even before the target may be lowered. */
  breakevenCushion: number;
}

export const DEFAULT_RULES_CONFIG: RulesConfig = {
  vat: 1.08,
  otherCostRatio: 0.066,
  targetMargin: 0.11,
  roasCap: 15,
  waitDays: 7,
  minClicks: 100,
  orderDropLimit: 0.2,
  raiseStep: 0.1,
  raiseStepHeavy: 0.05,
  budgetFullShare: 0.9,
  budgetLowShare: 0.2,
  budgetStep: 0.2,
  cutStep: 0.3,
  breakevenCushion: 1.3,
};

export interface CampaignWeekInput {
  campaignId: string;
  name: string;
  /** ROAS target currently set (Shopee roas_target). */
  roasTarget: number | null;
  dailyBudget: number | null;
  /** Totals of the last 7 days, same attribution (Broad or Direct) for revenue and orders. */
  spend: number;
  revenue: number;
  orders: number;
  clicks: number;
  /** The 7 days before. */
  prevOrders: number;
  prevClicks: number;
  /** spend / (dailyBudget × days with spend), 0..1; null when unknown. */
  budgetUsedShare: number | null;
  /** When the sync last saw a budget / ROAS / status change; null when never. */
  lastConfigChangeAt: Date | null;
  now: Date;
  /** Cost of goods / sales value (e.g. 0.404). */
  costRatio: number;
  /** K: revenue after platform fees / sales value (e.g. 0.636). */
  netRevenueRatio: number;
  /** r: sales value / Shopee-reported sales (e.g. 0.8; 0.6 for a campaign Shopee over-reports). */
  valueRatio: number;
  /** Campaign share of the shop's ads cost (0..1), optional. */
  shopCostShare?: number;
  /** Seasonal / planned campaigns (Tết …) follow their own schedule. */
  protectedCampaign?: boolean;
}

export type RuleAction =
  | "hold_protected"
  | "wait"
  | "watch"
  | "cut"
  | "raise_price"
  | "step_back"
  | "hold_fix_conversion"
  | "raise_budget"
  | "lower_roas"
  | "raise_roas"
  | "hold_at_cap"
  | "hold";

export interface RuleResult {
  action: RuleAction;
  /** Short label for the table. */
  label: string;
  /** One sentence in Vietnamese, with the numbers. */
  reason: string;
  newRoasTarget: number | null;
  newDailyBudget: number | null;
  /** Price rise (e.g. 0.105 = +10,5%) that reaches the target margin at constant orders; null when not needed or not reachable. */
  priceIncreaseForTarget: number | null;
  /** Look again on or after this day; null for protected campaigns. */
  checkAfter: Date | null;
  breakevenRoas: number | null;
  roasForTarget: number | null;
  actualRoas: number | null;
  /** Estimated net margin (ratio of sales value); null when it cannot be computed. */
  estimatedMargin: number | null;
}

const DAY_MS = 86_400_000;

/** Day in Vietnam: 25/12/2026 */
const vnDay = (d: Date) => new Date(d.getTime() + 7 * 3_600_000).toISOString().slice(0, 10).split("-").reverse().join("/");
const addDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY_MS);
const round1 = (n: number) => Math.round(n * 10) / 10;
const fmt = (n: number | null, digits = 1) => (n === null ? "—" : n.toFixed(digits).replace(".", ","));
const pct = (n: number | null) => (n === null ? "—" : `${(n * 100).toFixed(1).replace(".", ",")}%`);

/** Margin before ads, ratio of sales value. */
export function marginBeforeAds(i: Pick<CampaignWeekInput, "netRevenueRatio" | "costRatio">, cfg: RulesConfig = DEFAULT_RULES_CONFIG): number {
  return i.netRevenueRatio - i.costRatio - cfg.otherCostRatio;
}

export function breakevenRoas(i: CampaignWeekInput, cfg: RulesConfig = DEFAULT_RULES_CONFIG): number | null {
  const m0 = marginBeforeAds(i, cfg);
  return m0 > 0 && i.valueRatio > 0 ? cfg.vat / (i.valueRatio * m0) : null;
}

/** Shopee-reported ROAS needed for a net margin `target`; null when unreachable. */
export function roasForMargin(i: CampaignWeekInput, target: number, cfg: RulesConfig = DEFAULT_RULES_CONFIG): number | null {
  const room = marginBeforeAds(i, cfg) - target;
  return room > 0 && i.valueRatio > 0 ? cfg.vat / (i.valueRatio * room) : null;
}

export function estimatedMargin(i: CampaignWeekInput, cfg: RulesConfig = DEFAULT_RULES_CONFIG): number | null {
  if (i.spend <= 0 || i.revenue <= 0 || i.valueRatio <= 0) return null;
  const roas = i.revenue / i.spend;
  return marginBeforeAds(i, cfg) - cfg.vat / (i.valueRatio * roas);
}

/**
 * Price rise that brings the margin to `target`, orders and ads cost unchanged:
 *   margin = K − other − (costRatio + adsRatio) / (1 + p)   →   p = (costRatio + adsRatio) / (K − other − target) − 1
 * Returns null when already at / above the target or when no price can reach it.
 */
export function priceIncreaseForMargin(i: CampaignWeekInput, target: number, cfg: RulesConfig = DEFAULT_RULES_CONFIG): number | null {
  if (i.spend <= 0 || i.revenue <= 0 || i.valueRatio <= 0) return null;
  const adsRatio = cfg.vat / (i.valueRatio * (i.revenue / i.spend));
  const room = i.netRevenueRatio - cfg.otherCostRatio - target;
  if (room <= 0) return null;
  const p = (i.costRatio + adsRatio) / room - 1;
  return p > 0 ? p : null;
}

export function evaluateCampaign(i: CampaignWeekInput, cfg: RulesConfig = DEFAULT_RULES_CONFIG): RuleResult {
  const be = breakevenRoas(i, cfg);
  const forTarget = roasForMargin(i, cfg.targetMargin, cfg);
  const actual = i.spend > 0 ? i.revenue / i.spend : null;
  const margin = estimatedMargin(i, cfg);
  const priceUp = priceIncreaseForMargin(i, cfg.targetMargin, cfg);
  const base = {
    newRoasTarget: null as number | null,
    newDailyBudget: null as number | null,
    priceIncreaseForTarget: null as number | null,
    checkAfter: addDays(i.now, cfg.waitDays) as Date | null,
    breakevenRoas: be,
    roasForTarget: forTarget,
    actualRoas: actual,
    estimatedMargin: margin,
  };
  const result = (action: RuleAction, label: string, reason: string, extra: Partial<RuleResult> = {}): RuleResult => ({
    ...base,
    action,
    label,
    reason,
    ...extra,
  });

  if (i.protectedCampaign) {
    return result("hold_protected", "Giữ theo lịch riêng", "Chiến dịch theo mùa / kế hoạch riêng: không áp luật tuần.", { checkAfter: null });
  }

  // 1. recently changed → leave it alone
  if (i.lastConfigChangeAt) {
    const readyAt = addDays(i.lastConfigChangeAt, cfg.waitDays);
    if (readyAt.getTime() > i.now.getTime()) {
      return result("wait", "Chờ đủ 7 ngày", `Mới đổi cấu hình, chờ đến ${vnDay(readyAt)} rồi mới xem lại (Shopee học lại sau mỗi lần đổi).`, { checkAfter: readyAt });
    }
  }

  // 2. not enough data
  if (i.clicks < cfg.minClicks || actual === null) {
    return result("watch", "Theo dõi", `Mới ${i.clicks} click (cần ≥ ${cfg.minClicks}): chưa đủ dữ liệu để kết luận.`);
  }

  // 3. no ROAS can make it profitable → only the price helps
  if (marginBeforeAds(i, cfg) <= 0 || be === null) {
    return result("raise_price", "Tăng giá", `Lãi trước quảng cáo đã ≤ 0 (${pct(marginBeforeAds(i, cfg))}): quảng cáo không thể làm mã có lãi, cần tăng giá hoặc giảm giá vốn.`);
  }

  // 4. below break-even → cut
  if ((margin !== null && margin < 0) || actual < be) {
    // never above the cap: a campaign already there can only be switched off
    const raised = i.roasTarget ? Math.min(cfg.roasCap, round1(i.roasTarget * (1 + cfg.cutStep))) : null;
    const next = raised !== null && raised - i.roasTarget! >= 0.3 ? raised : null;
    return result("cut", "Cắt", `ROAS thực ${fmt(actual)} thấp hơn hòa vốn ${fmt(be)} (lãi ước tính ${pct(margin)}): tắt${next === null ? "" : `, hoặc nâng ROAS đặt lên ${fmt(next)}`}.`, { newRoasTarget: next });
  }

  // 5. orders dropped
  const orderChange = i.prevOrders > 0 ? i.orders / i.prevOrders - 1 : 0;
  if (orderChange < -cfg.orderDropLimit) {
    const clickChange = i.prevClicks > 0 ? i.clicks / i.prevClicks - 1 : 0;
    if (clickChange >= 0.1) {
      return result("hold_fix_conversion", "Giữ, sửa chuyển đổi", `Đơn giảm ${pct(-orderChange)} nhưng click tăng ${pct(clickChange)}: khách vào nhiều mà chốt ít, lỗi nằm ở trang sản phẩm / giá / voucher, không phải ROAS.`, { priceIncreaseForTarget: null });
    }
    const floor = be * cfg.breakevenCushion;
    const back = i.roasTarget ? Math.max(round1(i.roasTarget / (1 + cfg.raiseStep)), round1(floor)) : null;
    // the safe floor can be above today's target: "one step back" must never raise it
    if (back !== null && back >= i.roasTarget!) {
      return result("hold", "Giữ", `Đơn giảm ${pct(-orderChange)} và click không tăng, nhưng ROAS đặt ${fmt(i.roasTarget)} không còn cao hơn mức an toàn ${fmt(floor)}: giữ, không lùi thêm.`);
    }
    return result("step_back", "Lùi 1 bước", `Đơn giảm ${pct(-orderChange)} và click không tăng: lùi ROAS đặt một bước${back ? ` về ${fmt(back)}` : ""}, giữ 2 tuần.`, { newRoasTarget: back, checkAfter: addDays(i.now, cfg.waitDays * 2) });
  }

  // 6. the budget is the limit and ROAS is healthy → more budget
  const healthyFloor = Math.max(forTarget !== null && forTarget <= cfg.roasCap ? forTarget : 0, be * cfg.breakevenCushion);
  if (i.budgetUsedShare !== null && i.budgetUsedShare >= cfg.budgetFullShare && i.dailyBudget && actual >= healthyFloor) {
    return result("raise_budget", "Tăng ngân sách", `Đã dùng ${pct(i.budgetUsedShare)} ngân sách, ROAS thực ${fmt(actual)} cao hơn mức an toàn ${fmt(healthyFloor)}: tăng ngân sách ${Math.round(cfg.budgetStep * 100)}%.`, { newDailyBudget: Math.round(i.dailyBudget * (1 + cfg.budgetStep)) });
  }

  // 7. the ROAS target is what limits delivery → lower it by one point, never below the floor
  if (i.budgetUsedShare !== null && i.budgetUsedShare < cfg.budgetLowShare && i.roasTarget && actual >= healthyFloor) {
    const next = Math.max(i.roasTarget - 1, healthyFloor);
    if (next < i.roasTarget - 0.05) {
      return result("lower_roas", "Hạ ROAS", `Chỉ dùng ${pct(i.budgetUsedShare)} ngân sách nhưng ROAS thực ${fmt(actual)} vẫn cao hơn mức an toàn ${fmt(healthyFloor)}: hạ ROAS đặt xuống ${fmt(round1(next))} để lấy thêm đơn.`, { newRoasTarget: round1(next) });
    }
  }

  // 8. below the target margin → raise ROAS (to the cap), otherwise the price
  const belowTarget = margin !== null && margin < cfg.targetMargin;
  if (belowTarget && i.roasTarget) {
    const step = (i.shopCostShare ?? 0) >= 0.1 ? cfg.raiseStepHeavy : cfg.raiseStep;
    const next = Math.min(cfg.roasCap, round1(i.roasTarget * (1 + step)));
    if (next - i.roasTarget >= 0.3) {
      return result("raise_roas", "Nâng ROAS", `Lãi ước tính ${pct(margin)} < ${pct(cfg.targetMargin)}: nâng ROAS đặt ${fmt(i.roasTarget)} → ${fmt(next)}.`, { newRoasTarget: next, priceIncreaseForTarget: forTarget !== null && forTarget <= cfg.roasCap ? null : priceUp });
    }
    return result("hold_at_cap", "Giữ, cân nhắc tăng giá", `ROAS đặt ${fmt(i.roasTarget)} đã chạm trần ${fmt(cfg.roasCap)}; lãi ước tính ${pct(margin)}. Để đạt ${pct(cfg.targetMargin)} cần tăng giá khoảng ${pct(priceUp)} (giả định số đơn không đổi).`, { priceIncreaseForTarget: priceUp });
  }

  return result("hold", "Giữ", `Lãi ước tính ${pct(margin)}, đã đạt mục tiêu: giữ nguyên.`);
}
