import assert from "node:assert/strict";
import { test } from "node:test";
import { CALL_SCHEDULE, callingDate, dueCallSlots, vietnamClock } from "./schedule.ts";
import { newCallLines, type CallLine } from "./report.ts";

test("06:20 Vietnam starts a new calling day; the server timezone is irrelevant", () => {
  assert.deepEqual(vietnamClock(new Date("2026-12-12T23:20:00Z")), { date: "2026-12-13", minute: 380 });
  assert.equal(callingDate(new Date("2026-12-12T23:19:59Z")), "2026-12-12");
  assert.equal(callingDate(new Date("2026-12-12T23:20:00Z")), "2026-12-13");
  assert.deepEqual(dueCallSlots(new Date("2026-12-12T23:19:59Z"), "2026-12-13"), []);
  assert.deepEqual(dueCallSlots(new Date("2026-12-12T16:00:00Z"), "2026-12-13"), []);
});
test("four daily slots start at 06:20, 11:30, 14:00 and 14:45 local time", () => {
  for (const [at, expected] of [
    ["2026-12-12T23:20:00Z", ["0620"]],
    ["2026-12-13T04:29:59Z", ["0620"]],
    ["2026-12-13T04:30:00Z", ["0620", "1130"]],
    ["2026-12-13T07:00:00Z", ["0620", "1130", "1400"]],
    ["2026-12-13T07:45:00Z", ["0620", "1130", "1400", "1445"]],
  ] as const) assert.deepEqual(dueCallSlots(new Date(at), "2026-12-13").map((s) => s.key), expected);
});
test("morning and noon accept both SKUs; afternoon accepts Bali only", () => {
  assert.deepEqual(CALL_SCHEDULE[0].skus, ["tham_bali_to", "tham_cuu_to"]);
  assert.deepEqual(CALL_SCHEDULE[1].skus, ["tham_bali_to", "tham_cuu_to"]);
  assert.deepEqual(CALL_SCHEDULE[2].skus, ["tham_bali_to"]);
  assert.deepEqual(CALL_SCHEDULE[3].skus, ["tham_bali_to"]);
});
test("a new day includes yesterday's still-eligible line, later slots only include unsent quantity", () => {
  const line: CallLine = { key: "s:A:1:2", shopId: "s", orderSn: "A", parentSku: "tham_bali_to", modelSku: "bali_01_120x160", modelName: "01", quantity: 3 };
  const yesterday = new Map([[line.key, 3]]), today = new Map<string, number>();
  assert.deepEqual(newCallLines([line], yesterday), []);
  assert.equal(newCallLines([line], today)[0]!.quantity, 3);
  today.set(line.key, 3);
  assert.deepEqual(newCallLines([line], today), []);
  assert.equal(newCallLines([{ ...line, quantity: 5 }], today)[0]!.quantity, 2);
});
