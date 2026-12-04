// ============================================================
// PHASE 06.2 (HOTFIX-02 / HOTFIX-03): Server Group Size Synchronization Service
//
// Shared by:
//   - `/api/purchasing/groups/[groupId]/sync-sizes` (Preview & Execute)
//   - `/api/purchasing/groups/[groupId]/sizes` (Optional auto-sync on save)
//   - `scripts/purchasing/backfill-group-sizes.ts` (CLI dry-run & backfill)
//
// All callers must enforce `purchasing:manage` RBAC before invoking.
// ============================================================
import "server-only";

import { revalidatePath } from "next/cache";

import { createAdminClient } from "@/lib/supabase/admin";
import type { ProductSizeMode } from "../types";
import { CatalogError } from "./mutations";
import {
  planGroupSizeSync,
  type GroupSizeSyncMode,
  type GroupSizeSyncPreview,
  type GroupSizeSyncScope,
  type SyncExistingVariant,
  type SyncGroupSizeTemplate,
  type SyncTargetProduct,
} from "./size-sync-planner";

export interface PreviewGroupSizeSyncInput {
  groupId: string;
  mode?: GroupSizeSyncMode;
  scope?: GroupSizeSyncScope;
  productIds?: readonly string[];
  switchSelectedToInherit?: boolean;
  syncHiddenGroupSizesForInherit?: boolean;
  /** Optional unsaved group size draft for live preview before saving. */
  draftGroupSizes?: readonly SyncGroupSizeTemplate[];
}

export interface SyncGroupSizesInput {
  groupId: string;
  mode?: GroupSizeSyncMode;
  scope?: GroupSizeSyncScope;
  productIds?: readonly string[];
  switchSelectedToInherit?: boolean;
  syncHiddenGroupSizesForInherit?: boolean;
  actorId: string;
}

export interface SyncGroupSizesResult {
  groupId: string;
  groupCode: string;
  mode: GroupSizeSyncMode;
  scope: GroupSizeSyncScope;
  processedProducts: number;
  updatedProducts: number;
  unchangedProducts: number;
  createdVariants: number;
  reactivatedVariants: number;
  hiddenVariants: number;
  updatedMetaVariants: number;
  switchedToInheritCount: number;
  failed: Array<{ productId: string; productName: string; reason: string }>;
}

async function fetchVariantsForProducts(productIds: readonly string[]): Promise<Map<string, SyncExistingVariant[]>> {
  const supabase = createAdminClient();
  const map = new Map<string, SyncExistingVariant[]>();
  if (productIds.length === 0) return map;

  // Chunk by 100 products to stay safely under PostgREST URL & 1,000-row limits
  const CHUNK = 100;
  for (let i = 0; i < productIds.length; i += CHUNK) {
    const slice = productIds.slice(i, i + CHUNK);
    const { data, error } = await supabase
      .from("purchasing_variants")
      .select("id, product_id, size, display_size, sort_order, is_active")
      .in("product_id", slice)
      .order("sort_order", { ascending: true })
      .order("size", { ascending: true });
    if (error) throw new CatalogError(`Lỗi tải biến thể sản phẩm: ${error.message}`, 500, "db_error");
    for (const row of data ?? []) {
      const list = map.get(row.product_id) ?? [];
      list.push({
        id: row.id,
        size: row.size,
        displaySize: row.display_size,
        sortOrder: row.sort_order,
        isActive: row.is_active,
      });
      map.set(row.product_id, list);
    }
  }
  return map;
}

export async function previewGroupSizeSync(
  input: PreviewGroupSizeSyncInput
): Promise<GroupSizeSyncPreview> {
  const supabase = createAdminClient();
  const mode: GroupSizeSyncMode = input.mode ?? "add_missing";
  const scope: GroupSizeSyncScope = input.scope ?? "inherit_only";

  const { data: group, error: gErr } = await supabase
    .from("purchasing_groups")
    .select("id, code")
    .eq("id", input.groupId)
    .maybeSingle();
  if (gErr) throw new CatalogError(`Lỗi tải nhóm: ${gErr.message}`, 500, "db_error");
  if (!group) throw new CatalogError("Không tìm thấy nhóm sản phẩm.", 404, "not_found");

  const [sizesRes, productsRes] = await Promise.all([
    input.draftGroupSizes
      ? Promise.resolve({ data: null, error: null })
      : supabase
          .from("purchasing_group_sizes")
          .select("size, display_size, sort_order, is_active")
          .eq("group_id", input.groupId)
          .order("sort_order", { ascending: true })
          .order("size", { ascending: true }),
    supabase
      .from("purchasing_products")
      .select("id, name, is_active, size_mode")
      .eq("group_id", input.groupId)
      .order("sort_order", { ascending: true })
      .order("name", { ascending: true }),
  ]);

  if (sizesRes.error) throw new CatalogError(`Lỗi tải kích thước nhóm: ${sizesRes.error.message}`, 500, "db_error");
  if (productsRes.error) throw new CatalogError(`Lỗi tải danh sách mẫu: ${productsRes.error.message}`, 500, "db_error");

  const groupSizes: SyncGroupSizeTemplate[] = input.draftGroupSizes
    ? [...input.draftGroupSizes]
    : (sizesRes.data ?? []).map((s) => ({
        size: s.size,
        displaySize: s.display_size,
        sortOrder: s.sort_order,
        isActive: s.is_active,
      }));

  const prodRows = productsRes.data ?? [];
  const variantsByProduct = await fetchVariantsForProducts(prodRows.map((p) => p.id));

  const products: SyncTargetProduct[] = prodRows.map((p) => ({
    id: p.id,
    name: p.name,
    isActive: p.is_active,
    sizeMode: (p.size_mode === "inherit" || p.size_mode === "none" ? p.size_mode : "custom") as ProductSizeMode,
    variants: variantsByProduct.get(p.id) ?? [],
  }));

  return planGroupSizeSync({
    groupId: group.id,
    groupCode: group.code,
    groupSizes,
    products,
    mode,
    scope,
    selectedProductIds: input.productIds,
    switchSelectedToInherit: input.switchSelectedToInherit,
    syncHiddenGroupSizesForInherit: input.syncHiddenGroupSizesForInherit,
  });
}

export async function syncGroupSizes(input: SyncGroupSizesInput): Promise<SyncGroupSizesResult> {
  const supabase = createAdminClient();
  const preview = await previewGroupSizeSync({
    groupId: input.groupId,
    mode: input.mode ?? "add_missing",
    scope: input.scope ?? "inherit_only",
    productIds: input.productIds,
    switchSelectedToInherit: input.switchSelectedToInherit,
    syncHiddenGroupSizesForInherit: input.syncHiddenGroupSizesForInherit,
  });

  let updatedProducts = 0;
  let unchangedProducts = 0;
  let createdVariants = 0;
  let reactivatedVariants = 0;
  let hiddenVariants = 0;
  let updatedMetaVariants = 0;
  let switchedToInheritCount = 0;
  const failed: SyncGroupSizesResult["failed"] = [];

  const inScope = preview.items.filter((i) => i.inScope);

  for (const plan of inScope) {
    if (!plan.needsChange) {
      unchangedProducts++;
      continue;
    }

    try {
      // 1. Insert ONLY missing variants (idempotent via unique (product_id, size))
      if (plan.toCreate.length > 0) {
        const { error } = await supabase.from("purchasing_variants").upsert(
          plan.toCreate.map((s) => ({
            product_id: plan.productId,
            size: s.size,
            display_size: s.displaySize,
            sort_order: s.sortOrder,
            is_active: true,
          })),
          { onConflict: "product_id,size", ignoreDuplicates: true }
        );
        if (error) throw new Error(error.message);
        createdVariants += plan.toCreate.length;
      }

      // 2. Reactivate matching inactive variants (ONLY in replace_with_group mode)
      for (const v of plan.toReactivate) {
        const { error } = await supabase
          .from("purchasing_variants")
          .update({
            is_active: true,
            display_size: v.displaySize,
            sort_order: v.sortOrder,
          })
          .eq("id", v.variantId);
        if (error) throw new Error(error.message);
        reactivatedVariants++;
      }

      // 3. Update displaySize/sortOrder on active variants (preserving variant UUID!)
      for (const v of plan.toUpdateMeta) {
        const { error } = await supabase
          .from("purchasing_variants")
          .update({
            display_size: v.displaySize,
            sort_order: v.sortOrder,
          })
          .eq("id", v.variantId);
        if (error) throw new Error(error.message);
        updatedMetaVariants++;
      }

      // 4. Soft-hide obsolete variants (NEVER hard-delete!)
      if (plan.toHide.length > 0) {
        const { error } = await supabase
          .from("purchasing_variants")
          .update({ is_active: false })
          .in(
            "id",
            plan.toHide.map((v) => v.variantId)
          );
        if (error) throw new Error(error.message);
        hiddenVariants += plan.toHide.length;
      }

      // 5. Switch product size_mode to inherit if confirmed by Admin
      if (plan.willSwitchToInherit) {
        const { error } = await supabase
          .from("purchasing_products")
          .update({ size_mode: "inherit", updated_by: input.actorId })
          .eq("id", plan.productId);
        if (error) throw new Error(error.message);
        switchedToInheritCount++;
      } else {
        await supabase
          .from("purchasing_products")
          .update({ updated_by: input.actorId })
          .eq("id", plan.productId);
      }

      updatedProducts++;
    } catch (err) {
      failed.push({
        productId: plan.productId,
        productName: plan.productName,
        reason: err instanceof Error ? err.message : "Lỗi đồng bộ kích thước",
      });
    }
  }

  try {
    revalidatePath("/apps/purchasing", "layout");
  } catch {
    // Non-fatal when executed outside Next.js request context (e.g. integration test / CLI)
  }

  return {
    groupId: preview.groupId,
    groupCode: preview.groupCode,
    mode: preview.mode,
    scope: preview.scope,
    processedProducts: inScope.length,
    updatedProducts,
    unchangedProducts,
    createdVariants,
    reactivatedVariants,
    hiddenVariants,
    updatedMetaVariants,
    switchedToInheritCount,
    failed,
  };
}
