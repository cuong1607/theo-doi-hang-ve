// ============================================================
// PHASE 04: Purchasing — Server-side Authoritative Calling Engine.
//
// NEVER trusts client-supplied productName, groupCode, size, or imagePath.
// Always resolves every (productId, variantId) via batched DB queries
// (zero N+1 queries), verifies group/product/variant are active and
// belong together, and fails explicitly (409) instead of silently
// dropping invalid items.
// ============================================================
import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { isProductCallableWithoutSize } from "../catalog/sizeless";
import { PURCHASING_MAX_ITEM_QUANTITY } from "../config";
import type { CallItem, ProductSizeMode, PurchasingRenderRequestItem } from "../types";
import { buildNormalizedCallSnapshot, type NormalizedCallSnapshot } from "./normalize";

export interface CallItemConflict {
  productId: string;
  variantId: string | null;
  reason: string;
}

export type ResolveCallResult =
  | { ok: true; snapshot: NormalizedCallSnapshot }
  | { ok: false; conflicts: CallItemConflict[] };

export interface DraftValidationResult {
  validItems: CallItem[];
  conflicts: CallItemConflict[];
}

function mergeRequestItems(raw: readonly PurchasingRenderRequestItem[]): PurchasingRenderRequestItem[] {
  const map = new Map<string, PurchasingRenderRequestItem>();
  for (const item of raw) {
    const key = `${item.productId}::${item.variantId ?? "__NO_SIZE__"}`;
    const existing = map.get(key);
    if (existing) {
      existing.quantity = Math.min(PURCHASING_MAX_ITEM_QUANTITY, existing.quantity + item.quantity);
    } else {
      map.set(key, {
        productId: item.productId,
        variantId: item.variantId,
        quantity: item.quantity,
      });
    }
  }
  return Array.from(map.values());
}

/**
 * Batch-resolves (productId, variantId, quantity) against live Supabase catalog.
 * Executes at most 3 indexed queries regardless of cart size (no N+1).
 */
async function resolveItemsAgainstCatalog(
  rawItems: readonly PurchasingRenderRequestItem[]
): Promise<{ validItems: CallItem[]; conflicts: CallItemConflict[] }> {
  const merged = mergeRequestItems(rawItems);
  if (merged.length === 0) return { validItems: [], conflicts: [] };

  const productIds = Array.from(new Set(merged.map((i) => i.productId)));
  const variantIds = Array.from(
    new Set(merged.map((i) => i.variantId).filter((v): v is string => typeof v === "string" && v.length > 0))
  );
  const sizelessProductIds = Array.from(
    new Set(merged.filter((i) => i.variantId === null).map((i) => i.productId))
  );

  const supabase = createAdminClient();
  const [productsRes, variantsRes, sizelessVarCountsRes] = await Promise.all([
    supabase
      .from("purchasing_products")
      .select("id, group_id, name, normalized_name, image_path, sort_order, is_active, size_mode")
      .in("id", productIds),
    variantIds.length > 0
      ? supabase
          .from("purchasing_variants")
          .select("id, product_id, size, display_size, sort_order, is_active")
          .in("id", variantIds)
      : Promise.resolve({ data: [], error: null }),
    sizelessProductIds.length > 0
      ? supabase
          .from("purchasing_variants")
          .select("product_id, is_active")
          .in("product_id", sizelessProductIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (productsRes.error) throw new Error(`Lỗi truy vấn sản phẩm: ${productsRes.error.message}`);
  if (variantsRes.error) throw new Error(`Lỗi truy vấn kích thước: ${variantsRes.error.message}`);
  if (sizelessVarCountsRes.error) throw new Error(`Lỗi kiểm tra kích thước sản phẩm: ${sizelessVarCountsRes.error.message}`);

  const products = productsRes.data ?? [];
  const groupIds = Array.from(new Set(products.map((p) => p.group_id)));

  const [groupsRes, groupSizesRes] = await Promise.all([
    groupIds.length > 0
      ? supabase
          .from("purchasing_groups")
          .select("id, code, sort_order, is_active")
          .in("id", groupIds)
      : Promise.resolve({ data: [], error: null }),
    sizelessProductIds.length > 0 && groupIds.length > 0
      ? supabase
          .from("purchasing_group_sizes")
          .select("group_id")
          .in("group_id", groupIds)
          .eq("is_active", true)
      : Promise.resolve({ data: [], error: null }),
  ]);

  if (groupsRes.error) throw new Error(`Lỗi truy vấn nhóm sản phẩm: ${groupsRes.error.message}`);
  if (groupSizesRes.error) throw new Error(`Lỗi truy vấn kích thước nhóm: ${groupSizesRes.error.message}`);

  const sizelessVarCounts = new Map<string, { total: number; active: number }>();
  for (const row of sizelessVarCountsRes.data ?? []) {
    const c = sizelessVarCounts.get(row.product_id) ?? { total: 0, active: 0 };
    c.total += 1;
    if (row.is_active) c.active += 1;
    sizelessVarCounts.set(row.product_id, c);
  }
  const groupsWithActiveSizes = new Set((groupSizesRes.data ?? []).map((s) => s.group_id));

  const productMap = new Map(products.map((p) => [p.id, p]));
  const variantMap = new Map((variantsRes.data ?? []).map((v) => [v.id, v]));
  const groupMap = new Map((groupsRes.data ?? []).map((g) => [g.id, g]));

  const validItems: CallItem[] = [];
  const conflicts: CallItemConflict[] = [];

  for (const req of merged) {
    const prod = productMap.get(req.productId);
    if (!prod) {
      conflicts.push({
        productId: req.productId,
        variantId: req.variantId,
        reason: "Mẫu sản phẩm không tồn tại hoặc đã bị xóa.",
      });
      continue;
    }
    if (!prod.is_active) {
      conflicts.push({
        productId: req.productId,
        variantId: req.variantId,
        reason: `Mẫu "${prod.name}" hiện đang bị ẩn.`,
      });
      continue;
    }

    const grp = groupMap.get(prod.group_id);
    if (!grp || !grp.is_active) {
      conflicts.push({
        productId: req.productId,
        variantId: req.variantId,
        reason: `Nhóm của mẫu "${prod.name}" hiện đang bị ẩn hoặc không tồn tại.`,
      });
      continue;
    }

    // PHASE 07.1: Strict sizeless validation using shared classifier
    const resolvedSizeMode: ProductSizeMode =
      prod.size_mode === "inherit" || prod.size_mode === "none" ? prod.size_mode : "custom";

    if (req.variantId === null) {
      const counts = sizelessVarCounts.get(prod.id) ?? { total: 0, active: 0 };
      const allowedWithoutSize = isProductCallableWithoutSize({
        sizeMode: resolvedSizeMode,
        totalVariantCount: counts.total,
        activeVariantCount: counts.active,
        groupHasActiveDefaultSizes: groupsWithActiveSizes.has(prod.group_id),
      });

      if (!allowedWithoutSize) {
        conflicts.push({
          productId: req.productId,
          variantId: null,
          reason: `Mẫu "${prod.name}" yêu cầu chọn kích thước hợp lệ.`,
        });
        continue;
      }

      validItems.push({
        groupId: grp.id,
        groupCode: grp.code,
        groupSortOrder: grp.sort_order,
        productId: prod.id,
        productName: prod.name,
        productNormalizedName: prod.normalized_name,
        productSortOrder: prod.sort_order,
        imagePath: prod.image_path,
        variantId: null,
        size: "",
        displaySize: "",
        sizeSortOrder: 0,
        quantity: req.quantity,
      });
      continue;
    }

    if (prod.size_mode === "none") {
      conflicts.push({
        productId: req.productId,
        variantId: req.variantId,
        reason: `Mẫu "${prod.name}" đã chuyển sang chế độ không có kích thước. Vui lòng cập nhật lại giỏ.`,
      });
      continue;
    }

    const variant = variantMap.get(req.variantId);
    if (!variant) {
      conflicts.push({
        productId: req.productId,
        variantId: req.variantId,
        reason: `Kích thước của mẫu "${prod.name}" không còn tồn tại.`,
      });
      continue;
    }
    if (variant.product_id !== prod.id) {
      conflicts.push({
        productId: req.productId,
        variantId: req.variantId,
        reason: `Kích thước không thuộc về mẫu "${prod.name}".`,
      });
      continue;
    }
    if (!variant.is_active) {
      conflicts.push({
        productId: req.productId,
        variantId: req.variantId,
        reason: `Kích thước "${variant.size}" của mẫu "${prod.name}" hiện đang bị ẩn.`,
      });
      continue;
    }

    validItems.push({
      groupId: grp.id,
      groupCode: grp.code,
      groupSortOrder: grp.sort_order,
      productId: prod.id,
      productName: prod.name,
      productNormalizedName: prod.normalized_name,
      productSortOrder: prod.sort_order,
      imagePath: prod.image_path,
      variantId: variant.id,
      size: variant.size,
      displaySize: variant.display_size,
      sizeSortOrder: variant.sort_order,
      quantity: req.quantity,
    });
  }

  return { validItems, conflicts };
}

/** Strict generation: refuses with conflicts if ANY item is invalid/hidden/mismatched. */
export async function resolveAndGenerateCall(
  rawItems: readonly PurchasingRenderRequestItem[]
): Promise<ResolveCallResult> {
  const { validItems, conflicts } = await resolveItemsAgainstCatalog(rawItems);
  if (conflicts.length > 0) {
    return { ok: false, conflicts };
  }
  const snapshot = buildNormalizedCallSnapshot(validItems);
  return { ok: true, snapshot };
}

/** Draft validation on restore: returns refreshed valid items AND explicit conflicts for user action. */
export async function validateCartDraftOnServer(
  rawItems: readonly PurchasingRenderRequestItem[]
): Promise<DraftValidationResult> {
  return resolveItemsAgainstCatalog(rawItems);
}
