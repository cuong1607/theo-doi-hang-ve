// ============================================================
// PHASE 06.2: Pure Unit Tests for Group Size Synchronization Planner
// Covers Tests 01–05 (ARAP repro, multi-inherit, custom isolation,
// idempotency, inactive variant preservation, replace soft-hide).
// ============================================================
import test from "node:test";
import assert from "node:assert/strict";

import {
  planGroupSizeSync,
  type SyncGroupSizeTemplate,
  type SyncTargetProduct,
} from "./size-sync-planner.ts";

const ARAP_7_SIZES: SyncGroupSizeTemplate[] = [
  { size: "100x150", displaySize: "100x150", sortOrder: 10, isActive: true },
  { size: "80x150", displaySize: "80x150", sortOrder: 20, isActive: true },
  { size: "80x200", displaySize: "80x200", sortOrder: 30, isActive: true },
  { size: "120x160", displaySize: "120x160", sortOrder: 40, isActive: true },
  { size: "140x200", displaySize: "140x200", sortOrder: 50, isActive: true },
  { size: "160x230", displaySize: "160x230", sortOrder: 60, isActive: true },
  { size: "200x300", displaySize: "200x300", sortOrder: 70, isActive: true },
];

test("Test 01 — Tái hiện lỗi ARAP: group 7 sizes, product 2 variants -> +5 missing sizes, giữ nguyên 2 variant cũ", () => {
  const arap02: SyncTargetProduct = {
    id: "prod-arap-02",
    name: "02",
    isActive: true,
    sizeMode: "custom",
    variants: [
      { id: "var-1", size: "100x150", displaySize: "100x150", sortOrder: 10, isActive: true },
      { id: "var-2", size: "80x150", displaySize: "80x150", sortOrder: 20, isActive: true },
    ],
  };

  const preview = planGroupSizeSync({
    groupId: "grp-arap",
    groupCode: "ARAP",
    groupSizes: ARAP_7_SIZES,
    products: [arap02],
    mode: "add_missing",
    scope: "all_products",
    switchSelectedToInherit: true,
  });

  assert.equal(preview.variantsToCreateCount, 5);
  assert.equal(preview.variantsToHideCount, 0);
  assert.equal(preview.items[0].willSwitchToInherit, true);
  assert.deepEqual(
    preview.items[0].toCreate.map((s) => s.size),
    ["80x200", "120x160", "140x200", "160x230", "200x300"]
  );
});

test("Test 02 & 03 — Multi-inherit vs custom isolation: inherit nhận size mới, custom không bị đụng", () => {
  const products: SyncTargetProduct[] = [
    {
      id: "p-inherit-1",
      name: "01",
      isActive: true,
      sizeMode: "inherit",
      variants: [{ id: "v1", size: "100x150", displaySize: "100x150", sortOrder: 10, isActive: true }],
    },
    {
      id: "p-inherit-2",
      name: "02",
      isActive: true,
      sizeMode: "inherit",
      variants: [{ id: "v2", size: "100x150", displaySize: "100x150", sortOrder: 10, isActive: true }],
    },
    {
      id: "p-custom",
      name: "03-custom",
      isActive: true,
      sizeMode: "custom",
      variants: [
        { id: "v3", size: "100x150", displaySize: "100x150", sortOrder: 10, isActive: true },
        { id: "v4", size: "99x99", displaySize: "99x99", sortOrder: 20, isActive: true },
      ],
    },
  ];

  const preview = planGroupSizeSync({
    groupId: "grp-arap",
    groupCode: "ARAP",
    groupSizes: ARAP_7_SIZES,
    products,
    mode: "add_missing",
    scope: "inherit_only",
  });

  assert.equal(preview.inheritProductCount, 2);
  assert.equal(preview.customProductCount, 1);
  assert.equal(preview.selectedProductCount, 2);
  assert.equal(preview.variantsToCreateCount, 12);
  assert.equal(preview.items[2].inScope, false);
  assert.equal(preview.items[2].needsChange, false);
});

test("Test 04 — Idempotency: khi product đã đủ 7 sizes, chạy lại cho 0 thay đổi", () => {
  const fullProduct: SyncTargetProduct = {
    id: "p-full",
    name: "02",
    isActive: true,
    sizeMode: "inherit",
    variants: ARAP_7_SIZES.map((s, idx) => ({
      id: `v-${idx}`,
      size: s.size,
      displaySize: s.displaySize,
      sortOrder: s.sortOrder,
      isActive: true,
    })),
  };

  const preview = planGroupSizeSync({
    groupId: "grp-arap",
    groupCode: "ARAP",
    groupSizes: ARAP_7_SIZES,
    products: [fullProduct],
    mode: "add_missing",
    scope: "inherit_only",
  });

  assert.equal(preview.variantsToCreateCount, 0);
  assert.equal(preview.productsNeedingChangeCount, 0);
  assert.equal(preview.productsUnchangedCount, 1);
  assert.equal(preview.items[0].needsChange, false);
});

test("Test 05 — Inactive variant: add_missing KHÔNG tự bật lại variant đã ẩn; replace_with_group bật lại & ẩn size dư", () => {
  const prod: SyncTargetProduct = {
    id: "p-inact",
    name: "05",
    isActive: true,
    sizeMode: "inherit",
    variants: [
      { id: "v1", size: "100x150", displaySize: "100x150", sortOrder: 10, isActive: true },
      { id: "v2", size: "160x230", displaySize: "160x230", sortOrder: 60, isActive: false }, // manually hidden!
      { id: "v3", size: "77x77", displaySize: "77x77", sortOrder: 90, isActive: true }, // custom extra
    ],
  };

  // Mode 1: add_missing -> keeps 160x230 inactive AND keeps custom 77x77 active
  const addMissing = planGroupSizeSync({
    groupId: "grp-arap",
    groupCode: "ARAP",
    groupSizes: ARAP_7_SIZES,
    products: [prod],
    mode: "add_missing",
    scope: "inherit_only",
  });
  assert.deepEqual(addMissing.items[0].skippedInactive, ["160x230"]);
  assert.equal(addMissing.items[0].toReactivate.length, 0);
  assert.equal(addMissing.items[0].toHide.length, 0);
  assert.equal(addMissing.items[0].toCreate.length, 5); // 80x150, 80x200, 120x160, 140x200, 200x300

  // Mode 2: replace_with_group -> reactivates 160x230 AND soft-hides 77x77 (never hard-delete)
  const replace = planGroupSizeSync({
    groupId: "grp-arap",
    groupCode: "ARAP",
    groupSizes: ARAP_7_SIZES,
    products: [prod],
    mode: "replace_with_group",
    scope: "all_products",
  });
  assert.deepEqual(replace.items[0].toReactivate.map((v) => v.size), ["160x230"]);
  assert.deepEqual(replace.items[0].toHide.map((v) => v.size), ["77x77"]);
  assert.equal(replace.items[0].toCreate.length, 5);
});
