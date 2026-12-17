import assert from "node:assert/strict";
import { test } from "node:test";
import { CALL_STATUSES, readCallLines, parseCallPattern, newCallLines, formatCallReport, callMessageParts, splitCallPatterns, formatManualCallSection, type CallLine } from "./report.ts";
import { FixtureProductSalesReader } from "../../channels/shopee/product-analytics/sales-reader.ts";

const item = { item_id: 1, model_id: 2, item_sku: "tham_bali_to", model_sku: "tham_bali_trai_san_1m2x1m6 bacau_ 04_1m2x1m6", model_name: "Bắc Âu 04,1m2x1m6", model_quantity_purchased: 2 };
const order = (status = "READY_TO_SHIP", over = {}) => ({ order_sn: "A", order_status: status, item_list: [item], buyer_username: "PRIVATE_BUYER", recipient_address: { name: "PRIVATE_NAME", phone: "PRIVATE_PHONE" }, ...over });
const payload = (orders: unknown[]) => ({ response: { order_list: orders } });
const line = (over: Partial<CallLine> = {}): CallLine => ({ key: "s:A:1:2", shopId: "s", orderSn: "A", parentSku: "tham_bali_to", modelSku: item.model_sku, modelName: item.model_name, quantity: 2, ...over });

test("calling data only admits exact target parent SKUs and READY_TO_SHIP/PROCESSED; no PII", () => {
  for (const status of [...CALL_STATUSES, "UNPAID", "SHIPPED", "CANCELLED", "RETRY_SHIP", "COMPLETED"]) {
    const result = readCallLines(payload([order(status)]), "s", ["A"]);
    assert.equal(result.lines.length, CALL_STATUSES.includes(status as typeof CALL_STATUSES[number]) ? 1 : 0);
    assert.ok(!JSON.stringify(result.lines).includes("PRIVATE"));
  }
  assert.equal(readCallLines(payload([order("PROCESSED", { item_list: [{ ...item, item_sku: "tham_bali_to_extra" }] })]), "s", ["A"]).lines.length, 0);
  assert.throws(() => readCallLines(payload([]), "s", ["A"]), /missing_order/);
  assert.throws(() => readCallLines(payload([order("PROCESSED", { item_list: null })]), "s", ["A"]), /missing_items/);
});
test("missing variation SKUs are skipped for both families, including older drafts", () => {
  for (const parentSku of ["tham_bali_to", "tham_cuu_to"] as const) {
    for (const sku of [undefined, null, "", "   "]) {
      const raw = payload([order("PROCESSED", { item_list: [item, { ...item, item_sku: parentSku, model_sku: sku, model_id: null }] })]);
      assert.deepEqual(readCallLines(raw, "s", ["A"]).lines, readCallLines(payload([order()]), "s", ["A"]).lines);
      assert.equal(parseCallPattern(line({ parentSku, modelSku: String(sku ?? "") })), null);
    }
  }
  // A nonempty unrecognized SKU still requires review rather than guessing.
  assert.throws(() => parseCallPattern(line({ modelSku: "unknown" })), /Không nhận diện/);
  for (const sku of ["tham_bali_trai_san_1m6x2m3", "tham_bali_trai_san_1m2x1m6"]) {
    assert.equal(parseCallPattern(line({ modelSku: sku, modelName: "XẢ MẪU [ NGẪU NHIÊN],160cmx230cm" })), null);
    assert.equal(readCallLines(payload([order("PROCESSED", { item_list: [{ ...item, model_sku: sku }] })]), "s", ["A"]).lines.length, 0);
  }
});

test("line identity is shop-specific, merges duplicate occurrences, and excludes cancelled quantity", () => {
  const raw = payload([order("PROCESSED", { item_list: [item, { ...item, model_quantity_purchased: 3, cancelled_qty: 1 }] })]);
  const a = readCallLines(raw, "s1", ["A"]).lines[0]!;
  const b = readCallLines(raw, "s2", ["A"]).lines[0]!;
  assert.equal(a.quantity, 4); assert.notEqual(a.key, b.key);
  assert.equal(readCallLines(payload([order("PROCESSED", { item_list: [{ ...item, cancelled_qty: 2 }] })]), "s1", ["A"]).lines.length, 0);
});
test("Bali-only slots never select or validate excluded Cuu items", () => {
  const raw = payload([order("PROCESSED", { item_list: [item, { ...item, item_sku: "tham_cuu_to", model_id: null, model_quantity_purchased: "invalid" }] })]);
  const result = readCallLines(raw, "s", ["A"], ["tham_bali_to"]);
  assert.equal(result.lines.length, 1);
  assert.equal(result.lines[0]!.parentSku, "tham_bali_to");
});
test("Bali grouping keeps leading zeros, normalizes size, sums shops and does not use a model", () => {
  const a = parseCallPattern(line())!, b = parseCallPattern(line({ key: "s2:A:1:2", shopId: "s2", quantity: 1 }))!;
  assert.equal(a.pattern, "04"); assert.equal(a.size, "120cmx160cm");
  assert.match(formatCallReport([a, b]), /BACAU\n120cmx160cm: 04 \(3\)/);
  assert.throws(() => parseCallPattern(line({ modelSku: "unknown" })), /Không nhận diện/);
  assert.equal(parseCallPattern(line({ modelSku: "tham_bali_tron_1mx1mtron_NOEL_09_100cmx100cm", modelName: "TRÒN NOEL_09,100cmx100cm" }))!.pattern, "NOEL_09");
  const tpn = parseCallPattern(line({ modelSku: "tham_bali_trai_san_80cmx2m tpn_Cỏ Xanh_80cmx200cm", modelName: "TPN_Cỏ Xanh,80cmx200cm" }))!;
  assert.equal(tpn.group, "TPN"); assert.equal(tpn.pattern, "Cỏ Xanh"); assert.equal(tpn.size, "80cmx200cm");
  assert.match(formatCallReport([tpn]), /TPN\n80cmx200cm: Cỏ Xanh \(2\)/);
});
test("Cuu uses variation name and keeps old 40x40/40x60 exclusions", () => {
  const cuu = (name: string) => parseCallPattern(line({ parentSku: "tham_cuu_to", modelName: name }));
  assert.equal(cuu("LC_Cầu Vồng,40cmx60cm"), null);
  assert.equal(cuu("LC_1%,40cm x 40cm"), null);
  assert.equal(cuu("LC_1%,1m2 x 1m6")!.size, "120cmx160cm");
  assert.equal(cuu("LC_1%")!.size, "Bếp Cừu");
});
test("hotfix 17/12: an unrecognised size is split out for a manual call and never blocks the rest", () => {
  const bad = line({ key: "s:26121756EASCV1:9:9", orderSn: "26121756EASCV1", modelSku: "tham_bali_trai_san_1m6x2m3 nt_10_m6x2m3", modelName: "NGHỆ THUẬT 10,m6x2m3", quantity: 1 });
  const cuu40 = line({ key: "s:C:1:1", parentSku: "tham_cuu_to", modelName: "LC_1%,40cm x 40cm", quantity: 3 });
  const { included, manual, excluded } = splitCallPatterns([line(), bad, cuu40]);
  assert.deepEqual(included.map((l) => [l.group, l.pattern, l.size]), [["BACAU", "04", "120cmx160cm"]]);
  assert.deepEqual(manual.map((m) => [m.line.orderSn, m.reason]), [["26121756EASCV1", "Không nhận diện được kích thước"]]);
  assert.equal(excluded, 3);
  const section = formatManualCallSection(manual);
  assert.match(section, /CẦN GỌI TAY: 1 sản phẩm/);
  assert.match(section, /Đơn 26121756EASCV1 · tham_bali_trai_san_1m6x2m3 nt_10_m6x2m3 · NGHỆ THUẬT 10,m6x2m3 · SL 1 · Không nhận diện được kích thước/);
  assert.equal(formatManualCallSection([]), "");
  // Manual lines are finalized with the run, so a later slot does not report them again.
  assert.deepEqual(newCallLines([bad], new Map([[bad.key, 1]])), []);
});
test("only unsent quantity is called; repeat run is empty and a quantity increase calls only delta", () => {
  const sent = new Map([["s:A:1:2", 2]]);
  assert.deepEqual(newCallLines([line()], sent), []);
  assert.equal(newCallLines([line({ quantity: 5 })], sent)[0]!.quantity, 3);
  assert.deepEqual(newCallLines([line({ quantity: 1 })], sent), []);
  assert.equal(newCallLines([line({ key: "s2:A:1:2" })], sent).length, 1);
});
test("message splitting preserves every line and never silently truncates", () => {
  const body = Array.from({ length: 100 }, (_, i) => `${i}: Mẫu thảm (2)`).join("\n");
  const parts = callMessageParts(body);
  assert.equal(parts.map((p) => p.slice(p.indexOf("\n") + 1)).join("\n"), body);
  assert.ok(parts.every((p) => p.length <= 1900));
  assert.throws(() => callMessageParts("x".repeat(1800)), /quá dài/);
});
test("status-filtered provider fixture returns only the requested orders", async () => {
  const reader = new FixtureProductSalesReader({ orders: new Map([["A", { ...order(), create_time: 10 }], ["B", { ...order("PROCESSED"), order_sn: "B", create_time: 10 }]]) });
  const result = await reader.listOrders({ shopId: "s", externalShopId: "1" }, { timeRangeField: "create_time", timeFrom: 0, timeTo: 20, cursor: "", orderStatus: "PROCESSED" }) as { response: { order_list: unknown[] } };
  assert.deepEqual(result.response.order_list, [{ order_sn: "B" }]);
});
