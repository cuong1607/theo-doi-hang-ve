// ============================================================
// PHASE 02: Purchasing — pure unit tests (config, normalizers,
// cart, text generator, image aggregation, share batching, SQL contract).
// Run: node --test src/lib/purchasing/purchasing-foundation.test.ts
// ============================================================
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";

import {
  PURCHASING_INITIAL_GROUP_CODES,
  PURCHASING_MAX_RENDER_BATCH,
  PURCHASING_STORAGE_BUCKET,
  isPurchasingEnabled,
} from "./config.ts";
import {
  buildOriginalImagePath,
  buildRenderedFileName,
  buildThumbnailImagePath,
  looseKey,
  normalizeGroupCode,
  normalizePatternName,
  normalizeSize,
} from "./catalog/normalizers.ts";
import { addCallItem, mergeCallItems, removeCallItem, updateCallItemQuantity } from "./cart/index.ts";
import { formatCallText } from "./text-generator/index.ts";
import { aggregateCallItemsForImages, buildImageSizeSummary } from "./image-generator/index.ts";
import { splitIntoShareBatches } from "./share/index.ts";
import { groupCodeSchema, renderImagesRequestSchema, type CallItem } from "./types.ts";

const ROOT = path.resolve(import.meta.dirname, "../../..");

function sampleItem(over: Partial<CallItem> = {}): CallItem {
  return {
    groupId: "11111111-1111-4111-8111-111111111111",
    groupCode: "CCSILI",
    groupSortOrder: 70,
    productId: "22222222-2222-4222-8222-222222222222",
    productName: "chó tai dài",
    productNormalizedName: "cho tai dai",
    productSortOrder: 10,
    imagePath: "originals/11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222.jpg",
    variantId: "33333333-3333-4333-8333-333333333333",
    size: "60x90",
    displaySize: "60x90",
    sizeSortOrder: 20,
    quantity: 2,
    ...over,
  };
}

test("config: PURCHASING_ENABLED defaults to false; 22 unique initial groups", () => {
  assert.equal(isPurchasingEnabled({}), false);
  assert.equal(isPurchasingEnabled({ PURCHASING_ENABLED: "false" }), false);
  assert.equal(isPurchasingEnabled({ PURCHASING_ENABLED: "0" }), false);
  assert.equal(isPurchasingEnabled({ PURCHASING_ENABLED: "true" }), true);
  assert.equal(isPurchasingEnabled({ PURCHASING_ENABLED: "1" }), true);
  assert.equal(PURCHASING_STORAGE_BUCKET, "purchasing-products");
  assert.equal(PURCHASING_MAX_RENDER_BATCH, 10);
  assert.equal(PURCHASING_INITIAL_GROUP_CODES.length, 22);
  assert.equal(new Set(PURCHASING_INITIAL_GROUP_CODES).size, 22);
});

test("normalizers: group code, pattern name, size & storage paths", () => {
  assert.equal(normalizeGroupCode("  ccsili "), "CCSILI");
  assert.equal(normalizeGroupCode("nt new"), "NT_NEW");
  assert.equal(normalizePatternName("Chó  Tai Dài"), "cho tai dai");
  assert.equal(normalizePatternName("HOÀNG_GIA-TẾT 01"), "hoang gia tet 01");
  assert.equal(looseKey("  Chó   Tai Dài "), "chó tai dài");
  assert.equal(normalizeSize("60cm x 90cm"), "60x90");
  assert.equal(normalizeSize("1m2x1m6"), "120x160");
  assert.equal(normalizeSize("40*60"), "40x60");
  assert.equal(normalizeSize("Bếp Cừu"), "Bếp Cừu");

  const gid = "11111111-1111-4111-8111-111111111111";
  const pid = "22222222-2222-4222-8222-222222222222";
  assert.equal(buildOriginalImagePath(gid, pid), `originals/${gid}/${pid}.jpg`);
  assert.equal(buildThumbnailImagePath(gid, pid), `thumbnails/${gid}/${pid}.webp`);
  assert.equal(buildRenderedFileName("CCSILI", "chó tai dài"), "CCSILI_cho-tai-dai.jpg");
});

test("cart: add, merge duplicates, update quantity, remove", () => {
  const a = sampleItem({ quantity: 1 });
  let cart = addCallItem([], a);
  cart = addCallItem(cart, sampleItem({ quantity: 2 }));
  assert.equal(cart.length, 1);
  assert.equal(cart[0].quantity, 3);

  cart = updateCallItemQuantity(cart, a.productId, a.variantId, 5);
  assert.equal(cart[0].quantity, 5);

  cart = updateCallItemQuantity(cart, a.productId, a.variantId, 0);
  assert.equal(cart.length, 0);

  const b = sampleItem({ variantId: "44444444-4444-4444-8444-444444444444", size: "40x60", displaySize: "40x60", quantity: 3 });
  const merged = mergeCallItems([a, b, sampleItem({ quantity: 1 })]);
  assert.equal(merged.length, 2);
  assert.equal(removeCallItem(merged, a.productId, a.variantId).length, 1);
});

test("text-generator: matches CCSILI spec example, hides (1), sums duplicates, separates groups", () => {
  // Exact spec example
  assert.equal(formatCallText([sampleItem({ quantity: 2 })]), "CCSILI\n60x90: chó tai dài (2)");

  // Quantity = 1 omits parens, multiple patterns comma-separated, multiple groups separated by blank line
  const out = formatCallText([
    sampleItem({ quantity: 1 }),
    sampleItem({ quantity: 1 }), // duplicate -> sums to 2
    sampleItem({
      productId: "22222222-2222-4222-8222-222222222223",
      productName: "mèo vàng",
      productNormalizedName: "meo vang",
      productSortOrder: 20,
      variantId: "33333333-3333-4333-8333-333333333334",
      quantity: 1,
    }),
    sampleItem({
      groupId: "11111111-1111-4111-8111-111111111112",
      groupCode: "BACAU",
      groupSortOrder: 20,
      productId: "22222222-2222-4222-8222-222222222224",
      productName: "08",
      productNormalizedName: "08",
      variantId: "33333333-3333-4333-8333-333333333335",
      size: "120x160",
      displaySize: "120x160",
      quantity: 1,
    }),
  ]);
  assert.equal(out, "BACAU\n120x160: 08\n\nCCSILI\n60x90: chó tai dài (2), mèo vàng");
});

test("image-generator contract: 1 product = 1 image, merges sizes into overlay summary", () => {
  const single = aggregateCallItemsForImages([sampleItem({ quantity: 2 })]);
  assert.equal(single.length, 1);
  assert.equal(single[0].sizeSummary, "60x90(2)");

  const multi = aggregateCallItemsForImages([
    sampleItem({ quantity: 2, size: "60x90", displaySize: "60x90", sizeSortOrder: 20 }),
    sampleItem({
      variantId: "44444444-4444-4444-8444-444444444444",
      size: "40x60",
      displaySize: "40x60",
      sizeSortOrder: 10,
      quantity: 3,
    }),
  ]);
  assert.equal(multi.length, 1);
  assert.equal(multi[0].sizeSummary, "40x60(3) + 60x90(2)");
  assert.equal(
    buildImageSizeSummary([{ displaySize: "60x90", sizeSortOrder: 1, quantity: 1 }]),
    "60x90"
  );
});

test("share batching & Zod schemas", () => {
  const batches = splitIntoShareBatches([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 4);
  assert.equal(batches.length, 3);
  assert.deepEqual(batches.map((b) => b.items.length), [4, 4, 2]);

  assert.equal(groupCodeSchema.parse(" ccsili "), "CCSILI");
  assert.equal(groupCodeSchema.safeParse("bad code!").success, false);
  assert.equal(
    renderImagesRequestSchema.safeParse({
      items: [
        {
          productId: "22222222-2222-4222-8222-222222222222",
          variantId: "33333333-3333-4333-8333-333333333333",
          quantity: 2,
        },
      ],
    }).success,
    true
  );
  assert.equal(renderImagesRequestSchema.safeParse({ items: [] }).success, false);
});

test("migrations 00082 & 00083: contain all 4 tables, storage bucket, RLS, 22 groups, and never alter accounting products", () => {
  const m82 = readFileSync(path.join(ROOT, "supabase/migrations/00082_purchasing_foundation.sql"), "utf8");
  const m83 = readFileSync(path.join(ROOT, "supabase/migrations/00083_purchasing_seed_groups.sql"), "utf8");

  for (const tbl of ["purchasing_groups", "purchasing_group_sizes", "purchasing_products", "purchasing_variants"]) {
    assert.match(m82, new RegExp(`CREATE TABLE public\\.${tbl}\\b`));
  }
  assert.match(m82, /'purchasing-products'/);
  assert.match(m82, /ENABLE ROW LEVEL SECURITY/);
  assert.match(m82, /purchasing_products_storage_select/);
  assert.match(m82, /purchasing_products_storage_insert/);
  assert.doesNotMatch(m82, /ALTER TABLE public\.products\b/i);

  for (const code of PURCHASING_INITIAL_GROUP_CODES) {
    assert.match(m83, new RegExp(`'${code}'`), `seed includes ${code}`);
  }
  assert.match(m83, /ON CONFLICT \(code\) DO NOTHING/i);
});
