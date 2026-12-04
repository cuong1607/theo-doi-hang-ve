// ============================================================
// PHASE 07.1: Support Products Without Size (`size_mode = 'none'`)
// Covers Tests 01–07 (qty 3, qty 1, merge, multi-sizeless, mixed cart,
// inactive sized vs none, group size sync isolation, real JPEG render).
// ============================================================
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import sharp from "sharp";
import { Resvg } from "@resvg/resvg-js";

import { addItem, getCartSummary, groupCartForDisplay, updateQuantity } from "./cart/index.ts";
import { isProductCallableWithoutSize } from "./catalog/sizeless.ts";
import { planGroupSizeSync, type SyncGroupSizeTemplate, type SyncTargetProduct } from "./catalog/size-sync-planner.ts";
import { buildNormalizedCallSnapshot } from "./calling-engine/normalize.ts";
import { buildOverlayLayout } from "./image-generator/overlay.ts";
import { renderImagesRequestSchema, type CallItem } from "./types.ts";

const FONT_PATH = path.resolve(import.meta.dirname, "image-generator/fonts/inter-black.ttf");

function makeSizelessItem(over: Partial<CallItem> & { productId: string; productName: string; quantity: number }): CallItem {
  return {
    groupId: over.groupId ?? "g-bep",
    groupCode: over.groupCode ?? "BEP",
    groupSortOrder: over.groupSortOrder ?? 10,
    productId: over.productId,
    productName: over.productName,
    productNormalizedName: over.productName.toLowerCase(),
    productSortOrder: over.productSortOrder ?? 0,
    imagePath: over.imagePath ?? null,
    variantId: null,
    size: "",
    displaySize: "",
    sizeSortOrder: 0,
    quantity: over.quantity,
  };
}

test("Test 01 & 02 — Sizeless qty=3 & qty=1: text, image job, clean JPEG (qty=1) & '(3)' JPEG (qty=3)", async () => {
  const item3 = makeSizelessItem({ productId: "p-01", productName: "01", quantity: 3 });
  const snap3 = buildNormalizedCallSnapshot([item3]);
  assert.equal(snap3.text, "BEP\n01 (3)");
  assert.equal(snap3.imageJobs.length, 1);
  assert.equal(snap3.imageJobs[0].sizes.length, 0);
  assert.equal(snap3.imageJobs[0].quantity, 3);
  assert.equal(snap3.imageJobs[0].sizeSummary, "(3)");

  const item1 = makeSizelessItem({ productId: "p-02", productName: "02", quantity: 1 });
  const snap1 = buildNormalizedCallSnapshot([item1]);
  assert.equal(snap1.text, "BEP\n02");
  assert.doesNotMatch(snap1.text, /null|undefined|N\/A|Default|Freesize|:/i);
  assert.equal(snap1.imageJobs[0].quantity, 1);
  assert.equal(snap1.imageJobs[0].sizeSummary, "");

  // Real JPEG render check: qty=3 renders "(3)", qty=1 outputs clean JPEG without overlay
  const srcBuf = await sharp({
    create: { width: 400, height: 400, channels: 3, background: { r: 245, g: 245, b: 245 } },
  })
    .jpeg()
    .toBuffer();

  const layout3 = buildOverlayLayout(snap3.imageJobs[0].sizeSummary, 400, 400);
  assert.deepEqual(layout3.lines, ["(3)"]);
  const png3 = new Resvg(layout3.svg, {
    font: { fontFiles: [FONT_PATH], loadSystemFonts: false, defaultFontFamily: "Inter" },
  })
    .render()
    .asPng();
  const jpeg3 = await sharp(srcBuf).composite([{ input: png3, top: 0, left: 0 }]).jpeg({ quality: 90 }).toBuffer();
  assert.equal(jpeg3[0], 0xff);
  assert.equal(jpeg3[1], 0xd8);

  const jpeg1 = await sharp(srcBuf).rotate().flatten({ background: "#ffffff" }).jpeg({ quality: 90 }).toBuffer();
  assert.equal(jpeg1[0], 0xff);
  assert.equal(jpeg1[1], 0xd8);
});

test("Test 03 — Cộng dồn sizeless: 2 + 3 -> 1 dòng qty 5; không gộp khác productId hoặc khác nhóm", () => {
  let cart: CallItem[] = [];
  cart = addItem(cart, makeSizelessItem({ productId: "p-bep-01", productName: "01", quantity: 2 }));
  cart = addItem(cart, makeSizelessItem({ productId: "p-bep-01", productName: "01", quantity: 3 }));
  // Same name "01" in DIFFERENT group -> must NOT merge
  cart = addItem(
    cart,
    makeSizelessItem({ groupId: "g-other", groupCode: "OTHER", groupSortOrder: 20, productId: "p-other-01", productName: "01", quantity: 1 })
  );

  assert.equal(cart.length, 2);
  assert.equal(cart.find((i) => i.productId === "p-bep-01")?.quantity, 5);
  assert.equal(cart.find((i) => i.productId === "p-other-01")?.quantity, 1);

  const snap = buildNormalizedCallSnapshot(cart);
  assert.equal(snap.text, "BEP\n01 (5)\n\nOTHER\n01");
  assert.equal(snap.imageJobs.find((j) => j.productId === "p-bep-01")?.sizeSummary, "(5)");
  assert.equal(snap.imageJobs.find((j) => j.productId === "p-other-01")?.sizeSummary, "");

  // Update quantity & remove with variantId: null
  cart = updateQuantity(cart, "p-bep-01", null, 7);
  assert.equal(cart.find((i) => i.productId === "p-bep-01")?.quantity, 7);
  cart = updateQuantity(cart, "p-bep-01", null, 0);
  assert.equal(cart.length, 1);
});

test("Test 04 & 05 — Nhiều sản phẩm không size & Giỏ hỗn hợp (sized + sizeless cùng nhóm)", () => {
  const mixed: CallItem[] = [
    {
      groupId: "g-bep",
      groupCode: "BEP",
      groupSortOrder: 10,
      productId: "p-m1",
      productName: "mẫu 01",
      productNormalizedName: "mau 01",
      productSortOrder: 1,
      imagePath: null,
      variantId: "v-40x60",
      size: "40x60",
      displaySize: "40x60",
      sizeSortOrder: 10,
      quantity: 2,
    },
    {
      groupId: "g-bep",
      groupCode: "BEP",
      groupSortOrder: 10,
      productId: "p-m2",
      productName: "mẫu 02",
      productNormalizedName: "mau 02",
      productSortOrder: 2,
      imagePath: null,
      variantId: "v-50x70",
      size: "50x70",
      displaySize: "50x70",
      sizeSortOrder: 20,
      quantity: 1,
    },
    makeSizelessItem({ productId: "p-m3", productName: "mẫu 03", productSortOrder: 3, quantity: 3 }),
    makeSizelessItem({ productId: "p-m4", productName: "mẫu 04", productSortOrder: 4, quantity: 1 }),
  ];

  const summary = getCartSummary(mixed);
  assert.equal(summary.groupCount, 1);
  assert.equal(summary.productCount, 4);
  assert.equal(summary.totalQuantity, 7);
  assert.equal(summary.imageCount, 4);

  const grouped = groupCartForDisplay(mixed);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].products.length, 4);

  const snap = buildNormalizedCallSnapshot(mixed);
  assert.equal(
    snap.text,
    [
      "BEP",
      "40x60: mẫu 01 (2)",
      "50x70: mẫu 02",
      "mẫu 03 (3), mẫu 04",
    ].join("\n")
  );
  assert.equal(snap.imageJobs.length, 4);
  assert.equal(snap.imageJobs.find((j) => j.productId === "p-m3")?.sizeSummary, "(3)");
  assert.equal(snap.imageJobs.find((j) => j.productId === "p-m4")?.sizeSummary, "");

  // Schema allows variantId: null for sizeless items
  const parsed = renderImagesRequestSchema.safeParse({
    items: [{ productId: "11111111-1111-4111-8111-111111111111", variantId: null, quantity: 3 }],
  });
  assert.equal(parsed.success, true);
});

test("Test 07 — Group Size Synchronization: inherit cập nhật, custom giữ nguyên, none KHÔNG tự phát sinh size", () => {
  const groupSizes: SyncGroupSizeTemplate[] = [
    { size: "40x60", displaySize: "40x60", sortOrder: 10, isActive: true },
    { size: "60x90", displaySize: "60x90", sortOrder: 20, isActive: true },
  ];
  const products: SyncTargetProduct[] = [
    { id: "p-inh", name: "01", isActive: true, sizeMode: "inherit", variants: [] },
    { id: "p-cus", name: "02", isActive: true, sizeMode: "custom", variants: [{ id: "v1", size: "50x70", displaySize: "50x70", sortOrder: 10, isActive: true }] },
    { id: "p-none", name: "03-nosize", isActive: true, sizeMode: "none", variants: [] },
  ];

  const previewInherit = planGroupSizeSync({
    groupId: "g1",
    groupCode: "BEP",
    groupSizes,
    products,
    mode: "add_missing",
    scope: "inherit_only",
  });
  assert.equal(previewInherit.items.find((i) => i.productId === "p-inh")?.toCreate.length, 2);
  assert.equal(previewInherit.items.find((i) => i.productId === "p-cus")?.inScope, false);
  assert.equal(previewInherit.items.find((i) => i.productId === "p-none")?.inScope, false);

  // Even under scope="all_products", sizeMode="none" MUST NOT auto-create sizes!
  const previewAll = planGroupSizeSync({
    groupId: "g1",
    groupCode: "BEP",
    groupSizes,
    products,
    mode: "add_missing",
    scope: "all_products",
  });
  assert.equal(previewAll.items.find((i) => i.productId === "p-none")?.inScope, false);
  assert.equal(previewAll.items.find((i) => i.productId === "p-none")?.toCreate.length, 0);
});

test("Hotfix 07.1 — isProductCallableWithoutSize distinguishes BEPSILI-Caro màu vs inactive variants vs unsynced inherit", () => {
  // 1. Legacy BEPSILI - Caro màu (sizeMode='custom' from 00084, 0 variants ever created) -> TRUE without manual edit!
  assert.equal(
    isProductCallableWithoutSize({
      sizeMode: "custom",
      totalVariantCount: 0,
      activeVariantCount: 0,
      groupHasActiveDefaultSizes: false,
    }),
    true
  );

  // 2. Explicit sizeMode='none' -> TRUE
  assert.equal(
    isProductCallableWithoutSize({
      sizeMode: "none",
      totalVariantCount: 0,
      activeVariantCount: 0,
      groupHasActiveDefaultSizes: true,
    }),
    true
  );

  // 3. Sized product (ARAP - 02, 7 active variants) -> FALSE
  assert.equal(
    isProductCallableWithoutSize({
      sizeMode: "inherit",
      totalVariantCount: 7,
      activeVariantCount: 7,
      groupHasActiveDefaultSizes: true,
    }),
    false
  );

  // 4. Sized product with ALL variants manually set inactive -> FALSE (never bypass!)
  assert.equal(
    isProductCallableWithoutSize({
      sizeMode: "custom",
      totalVariantCount: 3,
      activeVariantCount: 0,
      groupHasActiveDefaultSizes: true,
    }),
    false
  );

  // 5. Unsynced inherit product in a group that HAS active default sizes -> FALSE (must sync!)
  assert.equal(
    isProductCallableWithoutSize({
      sizeMode: "inherit",
      totalVariantCount: 0,
      activeVariantCount: 0,
      groupHasActiveDefaultSizes: true,
    }),
    false
  );

  // 6. Inherit product in a group with 0 default sizes & 0 variants -> TRUE
  assert.equal(
    isProductCallableWithoutSize({
      sizeMode: "inherit",
      totalVariantCount: 0,
      activeVariantCount: 0,
      groupHasActiveDefaultSizes: false,
    }),
    true
  );
});
