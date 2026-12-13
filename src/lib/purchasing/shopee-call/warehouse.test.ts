import assert from "node:assert/strict";
import { test } from "node:test";
import { parseWarehouseCsv, parseWarehouseGrid, matchWarehouseStock, partitionCallStock, stockPatternKey, warehouseNote } from "./warehouse.ts";
import { checkWarehouseStock } from "./warehouse-reader.ts";
import type { PatternLine } from "./report.ts";
import { formatCallReport, newCallLines } from "./report.ts";
const ID = "synthetic_spreadsheet_id_for_tests";
const NOW = new Date("2026-12-12T10:00:00Z");
const line = (over: Partial<PatternLine> = {}): PatternLine => ({ key: "PRIVATE_KEY", shopId: "PRIVATE_SHOP", orderSn: "PRIVATE_ORDER", parentSku: "tham_bali_to", modelSku: "", modelName: "", quantity: 10, group: "BACAU", pattern: "07", size: "160cmx230cm", ...over });
const csvResponse = (text: string) => new Response(text, { headers: { "content-type": "text/csv; charset=utf-8" } });

test("CSV preserves quoted commas/newlines/escaped quotes and rejects truncation", () => {
  assert.deepEqual(parseWarehouseCsv('\uFEFFA,B\r\n"one,two","line\nwith ""quote"""\r\n'), [["A", "B"], ["one,two", 'line\nwith "quote"']]);
  assert.throws(() => parseWarehouseCsv('A,B\n"unfinished'), /invalid/);
});
test("Bali matches exact group/pattern/size, including numeric codes with leading zeros", () => {
  const grid = [["", "160cmx230cm", "120cmx160cm"], ["BACAU", "7, 04 (2)", "8"], ["NT", "9", ""]];
  const stock = parseWarehouseGrid(grid, "tham_bali_to");
  const matches = matchWarehouseStock([line(), line(), line({ group: "NT" }), line({ size: "120x160" }), line({ parentSku: "tham_cuu_to", group: "CUU" })], stock.entries);
  assert.equal(matches.length, 1); assert.equal(matches[0]!.pattern, "7"); assert.equal(matches[0]!.cell, "B2");
});
test("Cuu matrix reads size columns, kitchen alias and spaces/underscores without confusing percent patterns", () => {
  const grid = [["60x90", "Bếp"], ["LC_Tufted Basic Color (3)", "Tufted_Chấm Vàng"], ["LC_100%", ""]];
  const stock = parseWarehouseGrid(grid, "tham_cuu_to");
  const matches = matchWarehouseStock([line({ parentSku: "tham_cuu_to", group: "CUU", pattern: "LC_Tufted BasicColor", size: "60cmx90cm" }), line({ parentSku: "tham_cuu_to", group: "CUU", pattern: "Tufted Chấm Vàng", size: "Bếp Cừu" })], stock.entries);
  assert.equal(matches.length, 2);
  assert.notEqual(stockPatternKey("LC_1%"), stockPatternKey("LC_100%"));
  assert.equal(stockPatternKey("NOEL_05"), stockPatternKey("Noel 5"));
});

test("stocked patterns appear only in the warehouse section; all processed lines remain deduplicated", async () => {
  const rows = [line(), line({ key: "second-shop", shopId: "second", quantity: 2 }), line({ key: "other-size", size: "120x160" }), line({ key: "other-group", group: "NT" })];
  const check = await checkWarehouseStock(rows, ID, async () => csvResponse(',160x230,120x160\nBACAU,07,08'), () => NOW);
  const { toCall, inStock } = partitionCallStock(rows, check);
  assert.deepEqual(toCall.map((l) => l.key), ["other-size", "other-group"]);
  assert.equal(inStock.reduce((n, l) => n + l.quantity, 0), 12);
  assert.ok(!formatCallReport(toCall).includes("BACAU\n160cmx230cm: 07"));
  assert.match(warehouseNote(check), /BACAU · 07 · 160cmx230cm/);
  assert.deepEqual(newCallLines(rows, new Map(rows.map((l) => [l.key, l.quantity]))), []);
  const allStocked = partitionCallStock(inStock, check);
  assert.equal(allStocked.toCall.length, 0);
  assert.equal(allStocked.inStock.length, 2);
  assert.equal(rows[0]!.quantity, 10);
  assert.deepEqual(partitionCallStock(rows, { ...check, sources: check.sources.map((s) => ({ ...s, status: "unavailable" })) }).toCall, rows);
});
test("ambiguous dot-separated codes, errors and zero quantities never prove availability", () => {
  const result = parseWarehouseGrid([["", "160x230", "120x160"], ["BACAU", "03, 16.48, 04 (0), 404 not found!", "17"]], "tham_bali_to");
  assert.deepEqual(result.entries.map((r) => r.pattern), ["03", "17"]);
  assert.equal(result.issues.length, 1);
  assert.equal(matchWarehouseStock([line({ pattern: "16" }), line({ pattern: "04" })], result.entries).length, 0);
});
test("blank group rows and unrelated columns do not become inventory", () => {
  const result = parseWarehouseGrid([["", "160x230", "120x160", "notes"], ["BACAU", "7", "", "99"], ["", "08", "", "anything"]], "tham_bali_to");
  assert.deepEqual(result.entries.map((r) => r.pattern), ["7"]);
  assert.throws(() => parseWarehouseGrid([["Unknown", "layout"]], "tham_bali_to"), /layout_changed/);
});
test("reader uses only the requested SKU tab, no cache and no private order data in requests", async () => {
  const before = line(), requested: string[] = [];
  const result = await checkWarehouseStock([before], ID, async (input, options) => {
    requested.push(String(input)); assert.equal(options?.cache, "no-store");
    assert.ok(!JSON.stringify([input, options]).includes("PRIVATE_"));
    assert.equal(new URL(String(input)).searchParams.get("gid"), "0");
    return csvResponse(',160x230,120x160\nBACAU,"07 (2)",08');
  }, () => NOW);
  assert.equal(requested.length, 1); assert.equal(result.matches.length, 1);
  assert.equal(before.quantity, 10, "inventory does not reduce the call quantity");
  assert.ok(!warehouseNote(result).includes("🐑"));
  assert.match(warehouseNote(result), /BACAU · 07 · 160cmx230cm/);
  assert.match(warehouseNote(result), /chưa xác nhận đủ số lượng/i);
});
test("a failed/private/changed sheet is unverified, never reported as zero stock", async () => {
  for (const response of [new Response("login", { headers: { "content-type": "text/html" } }), new Response("denied", { status: 403 }), csvResponse("wrong,layout")]) {
    const result = await checkWarehouseStock([line()], ID, async () => response, () => NOW);
    assert.equal(result.sources[0]!.status, "unavailable");
    assert.match(warehouseNote(result), /Chưa đọc được tab kho/);
    assert.ok(!warehouseNote(result).includes("Chưa tìm thấy mục"));
  }
});
test("one failed tab does not prevent checking the other, and duplicate matches are listed once", async () => {
  const result = await checkWarehouseStock([line(), line(), line({ parentSku: "tham_cuu_to", group: "CUU", pattern: "LC_01", size: "60x90" })], ID, async (input) => {
    if (new URL(String(input)).searchParams.get("gid") === "346944925") throw new Error("offline");
    return csvResponse(',160x230,120x160\nBACAU,07,08');
  }, () => NOW);
  assert.equal(result.matches.length, 1); assert.equal(result.sources.length, 2);
  assert.equal(result.sources[1]!.status, "unavailable");
  assert.match(warehouseNote(result), /Bali To[\s\S]*BACAU[\s\S]*Cừu To[\s\S]*Chưa đọc/);
});
