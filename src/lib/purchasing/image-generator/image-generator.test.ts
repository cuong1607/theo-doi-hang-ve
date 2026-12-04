// ============================================================
// PHASE 05: Purchasing Image Engine — pure unit tests.
// Run: node --test src/lib/purchasing/image-generator/image-generator.test.ts
// ============================================================
import test from "node:test";
import assert from "node:assert/strict";

import { buildNormalizedCallSnapshot } from "../calling-engine/normalize.ts";
import { buildOverlayLayout, buildOverlaySVG, buildSafeOutputFileName, escapeXml } from "./overlay.ts";
import { aggregateCallItemsForImages, buildImageSizeSummary } from "./index.ts";
import type { CallItem } from "../types.ts";

function sampleCallItem(over: Partial<CallItem> = {}): CallItem {
  return {
    groupId: "11111111-1111-4111-8111-111111111111",
    groupCode: "CCSILI",
    groupSortOrder: 10,
    productId: "22222222-2222-4222-8222-222222222221",
    productName: "chó tai dài",
    productNormalizedName: "chó tai dài",
    productSortOrder: 10,
    imagePath: "originals/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222221.jpg",
    variantId: "33333333-3333-4333-8333-333333333331",
    size: "60x90",
    displaySize: "60x90",
    sizeSortOrder: 20,
    quantity: 2,
    ...over,
  };
}

test("escapeXml & buildOverlaySVG: preserves tham-goi-hang style (Inter 900, white fill, black stroke, 8% width)", () => {
  assert.equal(escapeXml(`a & b <c> "d" 'e'`), "a &amp; b &lt;c&gt; &quot;d&quot; &apos;e&apos;");

  const layout = buildOverlayLayout("60x90(2)", 800, 800);
  assert.equal(layout.fontSize, 64); // 8% of 800
  assert.equal(layout.strokeWidth, 8); // round(64 * 0.12)
  assert.deepEqual(layout.lines, ["60x90(2)"]);
  assert.match(layout.svg, /font-family="Inter"/);
  assert.match(layout.svg, /font-weight="900"/);
  assert.match(layout.svg, /fill="white"/);
  assert.match(layout.svg, /stroke="black"/);
  assert.match(layout.svg, /paint-order="stroke fill"/);
  assert.match(layout.svg, /text-anchor="middle"/);
  assert.match(layout.svg, />60x90\(2\)<\/text>/);

  // Clamping: small image >= 24px, huge image <= 200px
  assert.equal(buildOverlayLayout("60x90", 200, 200).fontSize, 24);
  assert.equal(buildOverlayLayout("60x90", 4000, 4000).fontSize, 200);
});

test("buildOverlayLayout: wraps multi-size cleanly at ' + ' without splitting quantities or leaving '+' alone", () => {
  const summary = "40x60(3) + 50x70 + 60x90(2) + 80x120(4) + 120x160(2)";
  const layout = buildOverlayLayout(summary, 800, 800);
  assert.ok(layout.lines.length >= 2, "long summary should wrap across multiple lines");
  for (const line of layout.lines) {
    assert.ok(!line.startsWith("+"), "line must not start with '+'");
    assert.ok(!line.endsWith("+"), "line must not end with '+'");
  }
  assert.equal(layout.lines.join(" + "), summary, "no size or quantity lost during wrap");
  assert.ok(buildOverlaySVG(summary, 800, 800).includes("40x60(3)"));
});

test("buildSafeOutputFileName: preserves Vietnamese Unicode, strips traversal & unsafe OS characters", () => {
  assert.equal(buildSafeOutputFileName("CCSILI", "chó tai dài"), "CCSILI_chó tai dài.jpg");
  assert.equal(buildSafeOutputFileName("CCSILI", "chim cánh cụt"), "CCSILI_chim cánh cụt.jpg");
  assert.equal(buildSafeOutputFileName("CCSILI", "dê mang lộc về"), "CCSILI_dê mang lộc về.jpg");
  assert.equal(buildSafeOutputFileName("BALI", "hoàng gia tết 01"), "BALI_hoàng gia tết 01.jpg");
  assert.equal(buildSafeOutputFileName("CCSILI", "../../etc/passwd:*?"), "CCSILI_etc passwd.jpg");
});

test("Tests 01–05, 08, 11: sizeSummary, multi-size, cross-group isolation, no hardcoded M2/M4", () => {
  // Qty 1 omits parens; Qty > 1 shows (qty)
  assert.equal(buildImageSizeSummary([{ displaySize: "40x60", sizeSortOrder: 10, quantity: 1 }]), "40x60");
  assert.equal(buildImageSizeSummary([{ displaySize: "60x90", sizeSortOrder: 20, quantity: 2 }]), "60x90(2)");
  assert.equal(
    buildImageSizeSummary([
      { size: "60x90", displaySize: "60x90", sizeSortOrder: 30, quantity: 2 },
      { size: "40x60", displaySize: "40x60", sizeSortOrder: 10, quantity: 3 },
      { size: "50x70", displaySize: "50x70", sizeSortOrder: 20, quantity: 1 },
    ]),
    "40x60(3) + 50x70 + 60x90(2)"
  );

  // Does NOT auto-convert 120x160 -> M2 unless configured in displaySize
  assert.equal(buildImageSizeSummary([{ size: "120x160", displaySize: "120x160", sizeSortOrder: 10, quantity: 2 }]), "120x160(2)");
  assert.equal(buildImageSizeSummary([{ size: "120x160", displaySize: "M2", sizeSortOrder: 10, quantity: 2 }]), "M2(2)");

  // Same pattern name in DIFFERENT groups -> 2 separate image jobs
  const snap = buildNormalizedCallSnapshot([
    sampleCallItem({ groupId: "g1", groupCode: "CCSILI", productId: "p1", variantId: "v1", quantity: 2 }),
    sampleCallItem({ groupId: "g2", groupCode: "BALI", productId: "p2", variantId: "v2", quantity: 3 }),
  ]);
  assert.equal(snap.imageJobs.length, 2);
  assert.equal(snap.summary.totalQuantity, 5);
  assert.equal(aggregateCallItemsForImages(snap.items).length, 2);
});
