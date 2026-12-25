// node --test src/lib/channels/shopee/margins/business.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";

import { businessReport, businessTotals, dayPart, otherCostRates, shareOf, type BusinessDay, type OperatingCost } from "./business.ts";

const row = (over: Partial<BusinessDay> = {}): BusinessDay => ({
  shopId: "a", day: "2026-12-01", feeKnown: true,
  doneOrders: 2, doneValue: 1_000, refund: 50, doneNet: 600, doneAffiliate: 20, doneVoucher: 10, doneShipping: 5, doneCost: 300,
  waitOrders: 3, waitValue: 2_000, waitNet: 1_300, waitAffiliate: 40, waitVoucher: 20, waitShipping: 10, waitCost: 700,
  noCostValue: 30, cancelledOrders: 1, cancelled: 400, ads: 250, ...over,
});

test("the cards add up: value − fees = revenue, revenue − cost = profit", () => {
  const t = businessTotals([row(), row({ day: "2026-12-02" })]);
  assert.equal(t.value - t.platform - t.affiliate - t.voucher - t.shipping, t.revenue);
  assert.equal(t.revenue - t.goods - t.ads, t.profit);
  assert.equal(t.profitDone + t.profitWait, t.profit);
  assert.deepEqual([t.value, t.revenue, t.cost, t.profit, t.profitDone, t.profitWait], [6_000, 3_800, 2_500, 1_300, 100, 1_200]);
});

test("a shop without fee figures is left out and named, never counted as zero fees", () => {
  const r = businessReport([row(), row({ shopId: "b", feeKnown: false, waitNet: 0 }), row({ shopId: "c", doneOrders: 0, waitOrders: 0, cancelledOrders: 0 })]);
  assert.deepEqual([r.noFees, r.noOrders, r.shops.map((s) => s.shopId)], [["b"], ["c"], ["a"]]);
  assert.equal(r.totals.value, 3_000);
  // everything already paid out: the real fees are known
  assert.deepEqual(businessReport([row({ feeKnown: false, waitOrders: 0, waitValue: 0, waitNet: 0 })]).noFees, []);
});

test("days are in order and add shops together", () => {
  const r = businessReport([row({ day: "2026-12-02" }), row(), row({ shopId: "b" })]);
  assert.deepEqual(r.days.map((d) => [d.day, d.totals.value]), [["2026-12-01", 6_000], ["2026-12-02", 3_000]]);
  assert.equal(shareOf(1, 0), null);
});

const cost = (over: Partial<OperatingCost> = {}): OperatingCost => ({ id: "1", name: "Lương", kind: "monthly", amount: 31_000_000, shopId: null, fromMonth: "2026-12", toMonth: null, ...over });
const days = Array.from({ length: 31 }, (_, i) => `2026-12-${String(i + 1).padStart(2, "0")}`);

test("a monthly cost is spread over the days and a full month adds up exactly", () => {
  assert.equal(days.reduce((s, d) => s + dayPart(10_000_001, d), 0), 10_000_001);
  const rows = days.map((day) => row({ day }));
  const t = businessReport(rows, [cost({ amount: 10_000_001 })]).totals;
  assert.equal(t.other, 10_000_001);
  assert.equal(t.revenue - t.goods - t.ads - t.other, t.profit);
  assert.equal(t.profitDone + t.profitWait, t.profit);
  assert.equal(t.cost, t.goods + t.ads + t.other);
});

test("a shared cost is split by sold value, and one shop shows its own part", () => {
  const rows = [row(), row({ shopId: "b", doneValue: 3_000, waitValue: 6_000 })];
  const all = businessReport(rows, [cost()]);
  const one = businessReport(rows, [cost()], "b");
  assert.equal(all.totals.other, 1_000_000);
  assert.equal(one.totals.other, 750_000);
  assert.deepEqual(all.shops.find((s) => s.shopId === "b")!.totals, one.totals);
});

test("per-order costs follow the orders; months and shop are respected", () => {
  const packing = cost({ kind: "per_order", amount: 3_000 });
  const t = businessReport([row()], [packing]).totals;
  assert.deepEqual([t.other, t.profitWait], [15_000, 1_300 - 700 - 9_000]);
  const other = (c: OperatingCost) => businessReport([row()], [c]).totals.other;
  assert.equal(other({ ...packing, shopId: "b" }), 0);
  assert.equal(other({ ...packing, fromMonth: "2027-01" }), 0);
  assert.equal(other({ ...packing, fromMonth: "2026-10", toMonth: "2026-11" }), 0);
  assert.equal(other({ ...packing, fromMonth: "2026-10", toMonth: "2026-12" }), 15_000);
});

test("a shop without fees is left out but keeps its part of the rent", () => {
  const rows = [row(), row({ shopId: "b", feeKnown: false })];
  const r = businessReport(rows, [cost()]);
  assert.deepEqual([r.noFees, r.totals.other], [["b"], 500_000]);
});

const nov = Array.from({ length: 30 }, (_, i) => `2026-11-${String(i + 1).padStart(2, "0")}`);
const sold = (shopId: string, value: number, from = 0) => nov.map((day, i) => row({ shopId, day, doneValue: i < from ? 0 : value, waitValue: 0, doneOrders: i < from ? 0 : 10, waitOrders: 0, ads: 100 }));

test("other-cost share: this month's costs against last month's sales", () => {
  // 30 tr a month on 1 tr + 3 tr a day = 25 %; 5.000 ₫ × 10 orders a day on top
  const rows = [...sold("a", 1_000_000), ...sold("b", 3_000_000)];
  const costs = [cost({ amount: 30_000_000 }), cost({ kind: "per_order", amount: 5_000, shopId: "a" }), cost({ amount: 9e9, toMonth: "2026-11", fromMonth: "2026-11" }), cost({ amount: 9e9, fromMonth: "2027-01" })];
  const r = otherCostRates(rows, costs, "2026-12");
  assert.equal(r.problem, null);
  assert.equal(r.rates.get("a")!.pct.toFixed(4), "0.3000");
  assert.equal(r.rates.get("b")!.pct.toFixed(4), "0.2500");
  assert.equal(otherCostRates(rows, costs.slice(2), "2026-12").problem, "none");
});

test("other-cost share is not guessed when sales are missing", () => {
  const blind = [...sold("a", 1_000_000), ...sold("b", 0)];
  assert.deepEqual(otherCostRates(blind, [cost()], "2026-12"), { rates: new Map(), problem: "no_sales", shops: ["b"] });
  // a cost of one shop needs nothing from the others
  assert.deepEqual([...otherCostRates(blind, [cost({ shopId: "a", amount: 3_000_000 })], "2026-12").rates], [["a", { pct: 0.1, base: "value" }]]);
  // orders read for 10 days only
  assert.equal(otherCostRates([...sold("a", 1_000_000), ...sold("b", 1_000_000, 20)], [cost()], "2026-12").problem, "short");
  // for 20 days: the days before are left out, not counted as days without sales
  assert.equal(otherCostRates([...sold("a", 1_000_000), ...sold("b", 1_000_000, 10)], [cost({ amount: 30_000_000 })], "2026-12").rates.get("a")!.pct.toFixed(4), "0.5000");
  assert.equal(otherCostRates([], [cost()], "2026-12").problem, "short");
});

test("a percentage of revenue replaces the list of costs; without it the list counts", () => {
  const rows = [row(), row({ shopId: "b", doneNet: 333, waitNet: 777 })];
  const t = businessReport(rows, [cost()], null, 6).totals;
  assert.equal(t.other, Math.round(t.revenueDone * 0.06) + Math.round(t.revenueWait * 0.06));
  assert.equal(t.profitDone + t.profitWait, t.profit);
  assert.equal(businessReport(rows, [], null, 6).totals.other, t.other);
  assert.equal(businessReport(rows, [cost()], null, null).totals.other, 1_000_000);
});
