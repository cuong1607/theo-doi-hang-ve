// ============================================================
// PHASE 06.2 (HOTFIX-02 / HOTFIX-03): Pure Group Size Sync Planner
//
// Zero DB / DOM I/O — 100% deterministic & unit-testable.
// Rules:
//   - Mode 1 (`add_missing`, default & safest):
//       * Creates ONLY missing variants that have NEVER existed on the product.
//       * Preserves existing variant UUIDs.
//       * NEVER deletes or hides custom/extra variants.
//       * NEVER auto-reactivates variants that were manually set inactive.
//       * Syncs displaySize/sortOrder on matching active variants if changed.
//   - Mode 2 (`replace_with_group`, explicit opt-in with preview):
//       * Creates missing active group sizes.
//       * Reactivates inactive variants that match active group sizes.
//       * Soft-hides (`is_active = false`) active variants NOT in active group sizes.
//       * NEVER hard-deletes variants.
// ============================================================
import type { ProductSizeMode } from "../types.ts";

export type GroupSizeSyncMode = "add_missing" | "replace_with_group";
export type GroupSizeSyncScope = "inherit_only" | "selected_products" | "all_products";

export interface SyncGroupSizeTemplate {
  size: string;
  displaySize: string;
  sortOrder: number;
  isActive: boolean;
}

export interface SyncExistingVariant {
  id: string;
  size: string;
  displaySize: string;
  sortOrder: number;
  isActive: boolean;
}

export interface SyncTargetProduct {
  id: string;
  name: string;
  isActive: boolean;
  sizeMode: ProductSizeMode;
  variants: readonly SyncExistingVariant[];
}

export interface VariantMetaUpdate {
  variantId: string;
  size: string;
  displaySize: string;
  sortOrder: number;
}

export interface ProductSyncPlan {
  productId: string;
  productName: string;
  productIsActive: boolean;
  currentSizeMode: ProductSizeMode;
  willSwitchToInherit: boolean;
  inScope: boolean;
  activeVariantCount: number;
  toCreate: Array<{ size: string; displaySize: string; sortOrder: number }>;
  skippedInactive: string[];
  toReactivate: VariantMetaUpdate[];
  toUpdateMeta: VariantMetaUpdate[];
  toHide: Array<{ variantId: string; size: string }>;
  needsChange: boolean;
}

export interface GroupSizeSyncPreview {
  groupId: string;
  groupCode: string;
  mode: GroupSizeSyncMode;
  scope: GroupSizeSyncScope;
  switchSelectedToInherit: boolean;
  activeGroupSizes: Array<{ size: string; displaySize: string; sortOrder: number }>;
  totalProductsInGroup: number;
  selectedProductCount: number;
  inheritProductCount: number;
  customProductCount: number;
  productsMissingSizesCount: number;
  productsNeedingChangeCount: number;
  productsUnchangedCount: number;
  variantsToCreateCount: number;
  variantsToReactivateCount: number;
  variantsToHideCount: number;
  variantsToUpdateMetaCount: number;
  items: ProductSyncPlan[];
}

export function planProductVariantSync(input: {
  groupSizes: readonly SyncGroupSizeTemplate[];
  product: SyncTargetProduct;
  mode: GroupSizeSyncMode;
  inScope: boolean;
  switchToInherit?: boolean;
  /** When an inherit product syncs after group sizes were hidden, soft-hide those inactive group sizes. */
  syncHiddenGroupSizesForInherit?: boolean;
}): ProductSyncPlan {
  const activeGroupSizes = input.groupSizes.filter((s) => s.isActive);
  const inactiveGroupSizeSet = new Set(
    input.groupSizes.filter((s) => !s.isActive).map((s) => s.size)
  );
  const activeGroupSizeSet = new Set(activeGroupSizes.map((s) => s.size));

  const variantBySize = new Map<string, SyncExistingVariant>();
  for (const v of input.product.variants) {
    variantBySize.set(v.size, v);
  }

  const activeVariantCount = input.product.variants.filter((v) => v.isActive).length;
  const willSwitchToInherit =
    input.inScope && Boolean(input.switchToInherit) && input.product.sizeMode !== "inherit";

  if (!input.inScope) {
    return {
      productId: input.product.id,
      productName: input.product.name,
      productIsActive: input.product.isActive,
      currentSizeMode: input.product.sizeMode,
      willSwitchToInherit: false,
      inScope: false,
      activeVariantCount,
      toCreate: [],
      skippedInactive: [],
      toReactivate: [],
      toUpdateMeta: [],
      toHide: [],
      needsChange: false,
    };
  }

  const toCreate: ProductSyncPlan["toCreate"] = [];
  const skippedInactive: string[] = [];
  const toReactivate: VariantMetaUpdate[] = [];
  const toUpdateMeta: VariantMetaUpdate[] = [];
  const toHide: ProductSyncPlan["toHide"] = [];

  for (const gs of activeGroupSizes) {
    const existing = variantBySize.get(gs.size);
    if (!existing) {
      toCreate.push({
        size: gs.size,
        displaySize: gs.displaySize,
        sortOrder: gs.sortOrder,
      });
    } else if (!existing.isActive) {
      if (input.mode === "replace_with_group") {
        toReactivate.push({
          variantId: existing.id,
          size: gs.size,
          displaySize: gs.displaySize,
          sortOrder: gs.sortOrder,
        });
      } else {
        // Mode 1 (add_missing): NEVER auto-reactivate variants hidden by Admin
        skippedInactive.push(gs.size);
      }
    } else if (existing.displaySize !== gs.displaySize || existing.sortOrder !== gs.sortOrder) {
      toUpdateMeta.push({
        variantId: existing.id,
        size: gs.size,
        displaySize: gs.displaySize,
        sortOrder: gs.sortOrder,
      });
    }
  }

  if (input.mode === "replace_with_group") {
    for (const v of input.product.variants) {
      if (v.isActive && !activeGroupSizeSet.has(v.size)) {
        toHide.push({ variantId: v.id, size: v.size });
      }
    }
  } else if (
    input.syncHiddenGroupSizesForInherit &&
    (input.product.sizeMode === "inherit" || willSwitchToInherit)
  ) {
    // When a group default size is explicitly deactivated, mirror deactivation on inherit products (soft-hide only)
    for (const v of input.product.variants) {
      if (v.isActive && inactiveGroupSizeSet.has(v.size)) {
        toHide.push({ variantId: v.id, size: v.size });
      }
    }
  }

  const needsChange =
    willSwitchToInherit ||
    toCreate.length > 0 ||
    toReactivate.length > 0 ||
    toUpdateMeta.length > 0 ||
    toHide.length > 0;

  return {
    productId: input.product.id,
    productName: input.product.name,
    productIsActive: input.product.isActive,
    currentSizeMode: input.product.sizeMode,
    willSwitchToInherit,
    inScope: true,
    activeVariantCount,
    toCreate,
    skippedInactive,
    toReactivate,
    toUpdateMeta,
    toHide,
    needsChange,
  };
}

export function planGroupSizeSync(input: {
  groupId: string;
  groupCode: string;
  groupSizes: readonly SyncGroupSizeTemplate[];
  products: readonly SyncTargetProduct[];
  mode: GroupSizeSyncMode;
  scope: GroupSizeSyncScope;
  selectedProductIds?: readonly string[];
  switchSelectedToInherit?: boolean;
  syncHiddenGroupSizesForInherit?: boolean;
}): GroupSizeSyncPreview {
  const selectedSet = new Set(input.selectedProductIds ?? []);
  const activeGroupSizes = input.groupSizes
    .filter((s) => s.isActive)
    .map((s) => ({ size: s.size, displaySize: s.displaySize, sortOrder: s.sortOrder }));

  const items: ProductSyncPlan[] = input.products.map((product) => {
    // PHASE 07.1: Products with `sizeMode === "none"` are NEVER auto-synced with group sizes
    // unless Admin explicitly picked them in `selected_products` AND confirmed switching to inherit.
    const isExcludedSizeless =
      product.sizeMode === "none" &&
      !(input.scope === "selected_products" && selectedSet.has(product.id) && input.switchSelectedToInherit);

    const inScope = isExcludedSizeless
      ? false
      : input.scope === "all_products"
        ? true
        : input.scope === "inherit_only"
          ? product.sizeMode === "inherit"
          : selectedSet.has(product.id);

    return planProductVariantSync({
      groupSizes: input.groupSizes,
      product,
      mode: input.mode,
      inScope,
      switchToInherit: input.switchSelectedToInherit,
      syncHiddenGroupSizesForInherit: input.syncHiddenGroupSizesForInherit,
    });
  });

  const inScopeItems = items.filter((i) => i.inScope);
  const productsMissingSizesCount = items.filter((i) => {
    const prod = input.products.find((p) => p.id === i.productId)!;
    const existingSet = new Set(prod.variants.map((v) => v.size));
    return activeGroupSizes.some((s) => !existingSet.has(s.size));
  }).length;

  return {
    groupId: input.groupId,
    groupCode: input.groupCode,
    mode: input.mode,
    scope: input.scope,
    switchSelectedToInherit: Boolean(input.switchSelectedToInherit),
    activeGroupSizes,
    totalProductsInGroup: input.products.length,
    selectedProductCount: inScopeItems.length,
    inheritProductCount: input.products.filter((p) => p.sizeMode === "inherit").length,
    customProductCount: input.products.filter((p) => p.sizeMode === "custom").length,
    productsMissingSizesCount,
    productsNeedingChangeCount: inScopeItems.filter((i) => i.needsChange).length,
    productsUnchangedCount: inScopeItems.filter((i) => !i.needsChange).length,
    variantsToCreateCount: inScopeItems.reduce((sum, i) => sum + i.toCreate.length, 0),
    variantsToReactivateCount: inScopeItems.reduce((sum, i) => sum + i.toReactivate.length, 0),
    variantsToHideCount: inScopeItems.reduce((sum, i) => sum + i.toHide.length, 0),
    variantsToUpdateMetaCount: inScopeItems.reduce((sum, i) => sum + i.toUpdateMeta.length, 0),
    items,
  };
}
