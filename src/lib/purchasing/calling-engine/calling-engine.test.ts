// ============================================================
// PHASE 04: Purchasing Calling Engine — pure unit tests.
// Covers Cart Engine, Text Generator, Image Contract, Size Sorting,
// and user-scoped Draft Storage keys.
// Run: node --test src/lib/purchasing/calling-engine/calling-engine.test.ts
// ============================================================
import test from "node:test";
import assert from "node:assert/strict";

import {
  addItem,
  addItems,
  clearCart,
  getCartSummary,
  groupCartForDisplay,
  isValidCallQuantity,
  removeItem,
  removeProduct,
  updateQuantity,
} from "../cart/index.ts";
import { cartDraftStorageKey } from "../cart/storage.ts";
import { compareSizeValues } from "../catalog/normalizers.ts";
import { buildNormalizedCallSnapshot } from "./normalize.ts";
import type { CallItem } from "../types.ts";

function makeItem(over: Partial<CallItem> = {}): CallItem {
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
    sizeSortOrder: 0,
    quantity: 2,
    ...over,
  };
}

test("Cart Engine: add, multi-size add, merge duplicates, reject invalid qty, remove & clear", () => {
  assert.equal(isValidCallQuantity(0), false);
  assert.equal(isValidCallQuantity(-3), false);
  assert.equal(isValidCallQuantity(1.5), false);
  assert.equal(isValidCallQuantity(Number.NaN), false);
  assert.equal(isValidCallQuantity(1000), false);
  assert.equal(isValidCallQuantity(1), true);
  assert.equal(isValidCallQuantity(999), true);

  // Add item twice -> merges by (productId, variantId)
  let cart = addItem([], makeItem({ quantity: 2 }));
  cart = addItem(cart, makeItem({ quantity: 3 }));
  assert.equal(cart.length, 1);
  assert.equal(cart[0].quantity, 5);

  // Add multiple sizes on same product (ignoring qty 0 / negative / decimal)
  const v40 = makeItem({
    variantId: "33333333-3333-4333-8333-333333333332",
    size: "40x60",
    displaySize: "40x60",
    quantity: 3,
  });
  const vZero = makeItem({
    variantId: "33333333-3333-4333-8333-333333333333",
    size: "50x70",
    displaySize: "50x70",
    quantity: 0,
  });
  cart = addItems(cart, [v40, vZero]);
  assert.equal(cart.length, 2);

  // Same pattern name in DIFFERENT group is NOT merged
  const otherGroup = makeItem({
    groupId: "11111111-1111-4111-8111-111111111112",
    groupCode: "BALI",
    groupSortOrder: 20,
    productId: "22222222-2222-4222-8222-222222222299",
    variantId: "33333333-3333-4333-8333-333333333399",
    size: "120x160",
    displaySize: "120x160",
    quantity: 1,
  });
  cart = addItem(cart, otherGroup);
  assert.equal(cart.length, 3);

  const sum = getCartSummary(cart);
  assert.deepEqual(sum, {
    groupCount: 2,
    productCount: 2,
    variantCount: 3,
    totalQuantity: 9,
    imageCount: 2,
  });

  // Update qty (decimal ignored, 0 removes variant)
  cart = updateQuantity(cart, v40.productId, v40.variantId, 2.5);
  assert.equal(cart.find((c) => c.variantId === v40.variantId)?.quantity, 3);
  cart = updateQuantity(cart, v40.productId, v40.variantId, 0);
  assert.equal(cart.length, 2);

  // Remove 1 product removes all its variants
  cart = removeProduct(cart, makeItem().productId);
  assert.equal(cart.length, 1);
  assert.equal(cart[0].groupCode, "BALI");

  // Remove single variant & clear
  cart = removeItem(cart, otherGroup.productId, otherGroup.variantId);
  assert.equal(cart.length, 0);
  assert.deepEqual(clearCart(), []);
});

test("Numeric size ordering: 40x60 sorts before 100x150 (not lexicographical)", () => {
  const sizes = ["160x230", "100x150", "40x60", "60x90", "80x120", "50x70"].map((size) => ({ size, sortOrder: 0 }));
  sizes.sort(compareSizeValues);
  assert.deepEqual(
    sizes.map((s) => s.size),
    ["40x60", "50x70", "60x90", "80x120", "100x150", "160x230"]
  );
});

test("Normalized Call Snapshot: Text Generator + Image Contract stay 100% consistent & deterministic", () => {
  const items: CallItem[] = [
    makeItem({
      productId: "22222222-2222-4222-8222-222222222221",
      productName: "chó tai dài",
      variantId: "33333333-3333-4333-8333-333333333331",
      size: "60x90",
      displaySize: "60x90",
      quantity: 2,
    }),
    makeItem({
      productId: "22222222-2222-4222-8222-222222222221",
      productName: "chó tai dài",
      variantId: "33333333-3333-4333-8333-333333333332",
      size: "40x60",
      displaySize: "40x60",
      quantity: 3,
    }),
    makeItem({
      productId: "22222222-2222-4222-8222-222222222222",
      productName: "ball 02",
      productNormalizedName: "ball 02",
      productSortOrder: 20,
      variantId: "33333333-3333-4333-8333-333333333333",
      size: "50x70",
      displaySize: "50x70",
      quantity: 1,
    }),
  ];

  // Deterministic regardless of input order
  const snap1 = buildNormalizedCallSnapshot(items);
  const snap2 = buildNormalizedCallSnapshot([...items].reverse());
  assert.equal(snap1.text, snap2.text);

  assert.equal(
    snap1.text,
    ["CCSILI", "40x60: chó tai dài (3)", "50x70: ball 02", "60x90: chó tai dài (2)"].join("\n")
  );

  // Image jobs: 2 distinct products -> 2 image jobs
  assert.equal(snap1.imageJobs.length, 2);
  assert.equal(snap1.imageJobs[0].productName, "chó tai dài");
  assert.equal(snap1.imageJobs[0].sizeSummary, "40x60(3) + 60x90(2)");
  assert.equal(snap1.imageJobs[1].productName, "ball 02");
  assert.equal(snap1.imageJobs[1].sizeSummary, "50x70");

  // Total quantity across imageJobs MUST equal summary.totalQuantity
  const imgTotalQty = snap1.imageJobs.reduce(
    (sum, job) => sum + job.sizes.reduce((s, v) => s + v.quantity, 0),
    0
  );
  assert.equal(imgTotalQty, snap1.summary.totalQuantity);
  assert.equal(imgTotalQty, 6);

  // Public image jobs do NOT expose raw Storage imagePath
  assert.equal("imagePath" in snap1.publicImageJobs[0], false);
  assert.equal(snap1.publicImageJobs[0].hasSourceImage, true);
});

test("Text Generator edge cases: leading zeros (02, 08), commas/parens in pattern name, multiple groups", () => {
  const snap = buildNormalizedCallSnapshot([
    makeItem({
      groupId: "g-bacau",
      groupCode: "BACAU",
      groupSortOrder: 10,
      productId: "p-02",
      productName: "02",
      productNormalizedName: "02",
      productSortOrder: 0,
      variantId: "v-1",
      size: "100x150",
      displaySize: "100x150",
      quantity: 1,
    }),
    makeItem({
      groupId: "g-bacau",
      groupCode: "BACAU",
      groupSortOrder: 10,
      productId: "p-08",
      productName: "08",
      productNormalizedName: "08",
      productSortOrder: 0,
      variantId: "v-2",
      size: "100x150",
      displaySize: "100x150",
      quantity: 2,
    }),
    makeItem({
      groupId: "g-ccsili",
      groupCode: "CCSILI",
      groupSortOrder: 20,
      productId: "p-special",
      productName: "hoa (vàng), đỏ",
      productNormalizedName: "hoa (vàng), đỏ",
      variantId: "v-3",
      size: "40x60",
      displaySize: "40x60",
      quantity: 2,
    }),
  ]);

  assert.equal(
    snap.text,
    ["BACAU", "100x150: 02, 08 (2)", "", "CCSILI", "40x60: hoa (vàng), đỏ (2)"].join("\n")
  );
  assert.equal(snap.text.endsWith(","), false);
  assert.equal(snap.text.endsWith("\n"), false);
});

test("groupCartForDisplay & user-scoped draft keys", () => {
  const grouped = groupCartForDisplay([makeItem({ quantity: 2 })]);
  assert.equal(grouped.length, 1);
  assert.equal(grouped[0].groupCode, "CCSILI");
  assert.equal(grouped[0].products[0].productName, "chó tai dài");
  assert.notEqual(cartDraftStorageKey("user-a"), cartDraftStorageKey("user-b"));
});
