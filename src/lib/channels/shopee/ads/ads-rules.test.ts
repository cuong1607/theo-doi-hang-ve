// ============================================================
// SHOPEE-ADS-RULES-1 — weekly advisory rules (pure):
//   node --test src/lib/channels/shopee/ads/ads-rules.test.ts
//
// All figures are made up; each case keeps the shape of a decision agreed with the owner.
// ============================================================
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  DEFAULT_RULES_CONFIG,
  breakevenRoas,
  estimatedMargin,
  evaluateCampaign,
  priceIncreaseForMargin,
  roasForMargin,
  type CampaignWeekInput,
} from "./rules.ts";

const NOW = new Date("2026-12-25T10:00:00Z");

function input(over: Partial<CampaignWeekInput>): CampaignWeekInput {
  return {
    campaignId: "c1",
    name: "test",
    roasTarget: 14,
    dailyBudget: 400_000,
    spend: 1_000_000,
    revenue: 11_000_000,
    orders: 80,
    clicks: 500,
    prevOrders: 80,
    prevClicks: 500,
    budgetUsedShare: 0.5,
    lastConfigChangeAt: null,
    now: NOW,
    costRatio: 0.33,
    netRevenueRatio: 0.64,
    valueRatio: 0.8,
    ...over,
  };
}

// budget barely used, ROAS 11,5 against a target of 14
const CARPET = input({
  roasTarget: 14, dailyBudget: 400_000, spend: 1_000_000, revenue: 11_500_000, orders: 80, clicks: 1200,
  prevOrders: 78, prevClicks: 1100, budgetUsedShare: 0.1,
});
// orders −33 %, clicks +25 %, Shopee over-reports sales (r = 0,6)
const VINTAGE = input({
  roasTarget: 14.6, dailyBudget: 500_000, spend: 600_000, revenue: 6_900_000, orders: 20, clicks: 1000,
  prevOrders: 30, prevClicks: 800, budgetUsedShare: 0.15, costRatio: 0.4, netRevenueRatio: 0.6365, valueRatio: 0.6,
});
// orders almost doubled, target already at 14,9 (cap 15)
const LOANG = input({
  roasTarget: 14.9, dailyBudget: 1_000_000, spend: 6_000_000, revenue: 75_000_000, orders: 300, clicks: 4000,
  prevOrders: 160, prevClicks: 2100, budgetUsedShare: 0.8, costRatio: 0.4, netRevenueRatio: 0.636, valueRatio: 0.83,
});

test("formulas: break-even, ROAS for 11 %, margin", () => {
  const be = breakevenRoas(VINTAGE)!;
  assert.ok(be > 10.4 && be < 11.0, `break-even ${be}`); // ≈ 10,6
  const for11 = roasForMargin(CARPET, 0.11)!;
  assert.ok(for11 > 10 && for11 < 10.2, `ROAS for 11 % ${for11}`); 
  const m = estimatedMargin(VINTAGE)!;
  assert.ok(m > 0.005 && m < 0.02, `margin ${m}`); // ≈ 1 %
  assert.equal(roasForMargin(input({ costRatio: 0.55 }), 0.11), null); // no room left for the target
});

test("price rise needed for the target margin (orders unchanged)", () => {
  const p = priceIncreaseForMargin(LOANG, 0.11)!;
  assert.ok(p > 0.09 && p < 0.12, `price rise ${p}`); // ≈ +9,6 %
  assert.equal(priceIncreaseForMargin(CARPET, 0.05), null); // already above 5 %
});

test("budget barely used and ROAS healthy → lower the target by one point", () => {
  const r = evaluateCampaign(CARPET);
  assert.equal(r.action, "lower_roas");
  assert.equal(r.newRoasTarget, 13);
});

test("budget fully used and ROAS healthy → raise the budget by 20 %", () => {
  const r = evaluateCampaign({ ...CARPET, budgetUsedShare: 0.95 });
  assert.equal(r.action, "raise_budget");
  assert.equal(r.newDailyBudget, 480_000);
});

test("orders down but clicks up → conversion problem, ROAS target untouched", () => {
  const r = evaluateCampaign(VINTAGE);
  assert.equal(r.action, "hold_fix_conversion");
  assert.equal(r.newRoasTarget, null);
});

test("orders and clicks both down → step back one step, check in 2 weeks", () => {
  const r = evaluateCampaign(input({ roasTarget: 14.9, prevOrders: 115, orders: 80, prevClicks: 520, clicks: 500 }));
  assert.equal(r.action, "step_back");
  assert.equal(r.newRoasTarget, 13.5);
  assert.equal(r.checkAfter!.getTime(), NOW.getTime() + 14 * 86_400_000);
});

test("target at the cap and margin below 11 % → hold and suggest the price rise", () => {
  const r = evaluateCampaign(LOANG);
  assert.equal(r.action, "hold_at_cap");
  assert.ok(r.priceIncreaseForTarget! > 0.09 && r.priceIncreaseForTarget! < 0.12);
});

test("margin below target with room under the cap → raise ROAS by 10 %", () => {
  const r = evaluateCampaign(input({ roasTarget: 12.2, costRatio: 0.42, netRevenueRatio: 0.64, valueRatio: 0.8, revenue: 11_000_000 }));
  assert.equal(r.action, "raise_roas");
  assert.equal(r.newRoasTarget, 13.4);
});

test("a campaign of 10 %+ of the shop's ads cost is raised by 5 %", () => {
  const r = evaluateCampaign(input({ roasTarget: 12.2, costRatio: 0.42, netRevenueRatio: 0.64, valueRatio: 0.8, shopCostShare: 0.12 }));
  assert.equal(r.action, "raise_roas");
  assert.equal(r.newRoasTarget, 12.8);
});

test("changed less than 7 days ago → wait", () => {
  const changed = new Date(NOW.getTime() - 2 * 86_400_000);
  const r = evaluateCampaign({ ...CARPET, lastConfigChangeAt: changed });
  assert.equal(r.action, "wait");
  assert.equal(r.checkAfter!.getTime(), changed.getTime() + 7 * 86_400_000);
  const old = evaluateCampaign({ ...CARPET, lastConfigChangeAt: new Date(NOW.getTime() - 8 * 86_400_000) });
  assert.notEqual(old.action, "wait");
});

test("fewer than 100 clicks → watch, whatever the ROAS", () => {
  assert.equal(evaluateCampaign({ ...CARPET, clicks: 60 }).action, "watch");
});

test("ROAS below break-even → cut (raise the target 30 %)", () => {
  const r = evaluateCampaign(input({ roasTarget: 6, spend: 1_000_000, revenue: 5_000_000, costRatio: 0.4, netRevenueRatio: 0.64, valueRatio: 0.6 }));
  assert.equal(r.action, "cut");
  assert.equal(r.newRoasTarget, 7.8);
});

test("cut never proposes a target above the cap; at the cap only switching off is left", () => {
  const low = { spend: 1_000_000, revenue: 5_000_000, costRatio: 0.4, netRevenueRatio: 0.64, valueRatio: 0.6 };
  assert.equal(evaluateCampaign(input({ ...low, roasTarget: 13 })).newRoasTarget, 15);
  const atCap = evaluateCampaign(input({ ...low, roasTarget: 15 }));
  assert.deepEqual([atCap.action, atCap.newRoasTarget], ["cut", null]);
  assert.doesNotMatch(atCap.reason, /nâng/);
});

test("one step back never raises the target", () => {
  const r = evaluateCampaign(input({ roasTarget: 7, prevOrders: 115, orders: 80, prevClicks: 520, clicks: 500 }));
  assert.deepEqual([r.action, r.newRoasTarget], ["hold", null]);
});

test("no margin before ads → only the price helps", () => {
  assert.equal(evaluateCampaign(input({ costRatio: 0.6 })).action, "raise_price");
});

test("protected (Tết / Noel) campaigns are never touched by the weekly rules", () => {
  const r = evaluateCampaign({ ...CARPET, protectedCampaign: true, clicks: 5000 });
  assert.equal(r.action, "hold_protected");
  assert.equal(r.checkAfter, null);
});

test("read-only: the rules module has no network, DB or Shopee write", () => {
  const src = readFileSync(new URL("./rules.ts", import.meta.url), "utf8");
  assert.ok(!/fetch\(|supabase|createClient|process\.env|method:\s*"(POST|PUT|PATCH|DELETE)"/.test(src));
});

test("defaults match the agreed rules", () => {
  assert.equal(DEFAULT_RULES_CONFIG.targetMargin, 0.11);
  assert.equal(DEFAULT_RULES_CONFIG.roasCap, 15);
  assert.equal(DEFAULT_RULES_CONFIG.waitDays, 7);
  assert.equal(DEFAULT_RULES_CONFIG.vat, 1.08);
});
