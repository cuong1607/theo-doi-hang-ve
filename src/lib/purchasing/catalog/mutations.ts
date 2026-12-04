// ============================================================
// PHASE 03: Purchasing — server-only Catalog Mutations, Bulk Actions & Import.
//
// Every function assumes the caller has already authorized the actor
// via src/lib/purchasing/server.ts (purchasing:manage or purchasing:import).
// ============================================================
import "server-only";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";

import { createAdminClient } from "@/lib/supabase/admin";
import type { ProductSizeMode } from "../types";
import {
  buildOriginalImagePath,
  buildThumbnailImagePath,
  canonicalProductNameKey,
  normalizeGroupCode,
  normalizePatternName,
  normalizeSize,
} from "./normalizers";
import { processProductImage, ImageValidationError } from "./image-processor";
import { removePurchasingAssets, uploadPurchasingAsset } from "./storage";

export class CatalogError extends Error {
  status: number;
  code: string;
  constructor(message: string, status = 400, code = "catalog_error") {
    super(message);
    this.name = "CatalogError";
    this.status = status;
    this.code = code;
  }
}

export interface SizeInput {
  size: string;
  displaySize?: string;
  sortOrder?: number;
  isActive?: boolean;
}

function sanitizeSizes(sizes: readonly SizeInput[]): Array<{
  size: string;
  displaySize: string;
  sortOrder: number;
  isActive: boolean;
}> {
  const seen = new Set<string>();
  const out: Array<{ size: string; displaySize: string; sortOrder: number; isActive: boolean }> = [];
  for (let i = 0; i < sizes.length; i++) {
    const raw = sizes[i];
    const size = normalizeSize(raw.size);
    if (!size) continue;
    if (seen.has(size)) {
      throw new CatalogError(`Kích thước "${size}" bị trùng trong danh sách.`, 400, "duplicate_size");
    }
    seen.add(size);
    const displaySize = (raw.displaySize?.trim() || size).slice(0, 40);
    out.push({
      size: size.slice(0, 40),
      displaySize,
      sortOrder: typeof raw.sortOrder === "number" ? raw.sortOrder : (i + 1) * 10,
      isActive: raw.isActive !== false,
    });
  }
  return out;
}

// ------------------------------------------------------------
// 1. Groups & Group Default Sizes
// ------------------------------------------------------------

export async function createPurchasingGroup(input: {
  code: string;
  name: string;
  sortOrder?: number;
  isActive?: boolean;
  defaultSizes?: SizeInput[];
  actorId: string;
}) {
  const supabase = createAdminClient();
  const code = normalizeGroupCode(input.code);
  const name = input.name.normalize("NFC").trim();
  if (!code || !/^[A-Z0-9_-]{1,32}$/.test(code)) {
    throw new CatalogError("Mã nhóm không hợp lệ (chỉ gồm chữ in hoa, số, _ hoặc -).", 400, "invalid_code");
  }
  if (!name) throw new CatalogError("Tên nhóm không được để trống.", 400, "invalid_name");

  const { data: group, error } = await supabase
    .from("purchasing_groups")
    .insert({
      code,
      name,
      sort_order: input.sortOrder ?? 0,
      is_active: input.isActive !== false,
      created_by: input.actorId,
      updated_by: input.actorId,
    })
    .select("id, code, name, sort_order, is_active, created_at, updated_at")
    .single();

  if (error) {
    if (error.code === "23505") {
      throw new CatalogError(`Mã nhóm "${code}" đã tồn tại.`, 409, "duplicate_group_code");
    }
    throw new CatalogError(`Không thể tạo nhóm: ${error.message}`, 500, "db_error");
  }

  if (input.defaultSizes && input.defaultSizes.length > 0) {
    await saveGroupDefaultSizes(group.id, input.defaultSizes);
  }

  return group;
}

export async function updatePurchasingGroup(
  groupId: string,
  input: {
    code?: string;
    name?: string;
    sortOrder?: number;
    isActive?: boolean;
    actorId: string;
  }
) {
  const supabase = createAdminClient();
  const patch: Record<string, unknown> = { updated_by: input.actorId };

  if (input.code !== undefined) {
    const code = normalizeGroupCode(input.code);
    if (!code || !/^[A-Z0-9_-]{1,32}$/.test(code)) {
      throw new CatalogError("Mã nhóm không hợp lệ.", 400, "invalid_code");
    }
    patch.code = code;
  }
  if (input.name !== undefined) {
    const name = input.name.normalize("NFC").trim();
    if (!name) throw new CatalogError("Tên nhóm không được để trống.", 400, "invalid_name");
    patch.name = name;
  }
  if (input.sortOrder !== undefined) patch.sort_order = input.sortOrder;
  if (input.isActive !== undefined) patch.is_active = input.isActive;

  const { data, error } = await supabase
    .from("purchasing_groups")
    .update(patch)
    .eq("id", groupId)
    .select("id, code, name, sort_order, is_active, created_at, updated_at")
    .maybeSingle();

  if (error) {
    if (error.code === "23505") {
      throw new CatalogError("Mã nhóm mới đã tồn tại.", 409, "duplicate_group_code");
    }
    throw new CatalogError(`Không thể cập nhật nhóm: ${error.message}`, 500, "db_error");
  }
  if (!data) throw new CatalogError("Không tìm thấy nhóm sản phẩm.", 404, "not_found");
  return data;
}

export async function saveGroupDefaultSizes(groupId: string, sizes: readonly SizeInput[]) {
  const supabase = createAdminClient();
  const clean = sanitizeSizes(sizes);

  // Replace group default sizes cleanly without touching existing products' variants
  const { error: delErr } = await supabase.from("purchasing_group_sizes").delete().eq("group_id", groupId);
  if (delErr) throw new CatalogError(`Lỗi cập nhật kích thước nhóm: ${delErr.message}`, 500, "db_error");

  if (clean.length === 0) return [];

  const { data, error } = await supabase
    .from("purchasing_group_sizes")
    .insert(
      clean.map((s) => ({
        group_id: groupId,
        size: s.size,
        display_size: s.displaySize,
        sort_order: s.sortOrder,
        is_active: s.isActive,
      }))
    )
    .select("id, group_id, size, display_size, sort_order, is_active, created_at, updated_at")
    .order("sort_order", { ascending: true });

  if (error) throw new CatalogError(`Lỗi lưu kích thước nhóm: ${error.message}`, 500, "db_error");
  try {
    revalidatePath("/apps/purchasing", "layout");
  } catch {
    // Non-fatal outside Next.js request lifecycle
  }
  return data ?? [];
}

// ------------------------------------------------------------
// 2. Safe Image Upload & Replacement (with orphan cleanup)
// ------------------------------------------------------------

async function uploadProcessedImageForProduct(
  groupId: string,
  productId: string,
  imageBuffer: Buffer
): Promise<{ imagePath: string; thumbnailPath: string }> {
  let processed;
  try {
    processed = await processProductImage(imageBuffer);
  } catch (err) {
    if (err instanceof ImageValidationError) {
      throw new CatalogError(err.message, 400, "invalid_image");
    }
    throw err;
  }

  const imagePath = buildOriginalImagePath(groupId, productId, processed.originalExt);
  const thumbnailPath = buildThumbnailImagePath(groupId, productId, processed.thumbnailExt);

  await uploadPurchasingAsset(imagePath, processed.originalBuffer, processed.originalMime);
  try {
    await uploadPurchasingAsset(thumbnailPath, processed.thumbnailBuffer, processed.thumbnailMime);
  } catch (err) {
    // Cleanup orphan original if thumbnail upload fails
    await removePurchasingAssets([imagePath]).catch(() => undefined);
    throw err;
  }

  return { imagePath, thumbnailPath };
}

// ------------------------------------------------------------
// 3. Products & Variants CRUD
// ------------------------------------------------------------

export async function syncProductVariants(productId: string, sizes: readonly SizeInput[]) {
  const supabase = createAdminClient();
  const clean = sanitizeSizes(sizes);

  const { data: existing } = await supabase
    .from("purchasing_variants")
    .select("id, size")
    .eq("product_id", productId);

  const existingBySize = new Map((existing ?? []).map((v) => [v.size, v.id]));
  const keepSizes = new Set(clean.map((s) => s.size));

  // Soft-hide variants removed by admin (NEVER hard-delete to preserve variant ID references)
  const toHideIds = (existing ?? []).filter((v) => !keepSizes.has(v.size)).map((v) => v.id);
  if (toHideIds.length > 0) {
    const { error: hideErr } = await supabase
      .from("purchasing_variants")
      .update({ is_active: false })
      .in("id", toHideIds);
    if (hideErr) throw new CatalogError(`Lỗi cập nhật kích thước mẫu: ${hideErr.message}`, 500, "db_error");
  }

  // Upsert kept/new variants (preserving existing variant UUIDs!)
  for (const s of clean) {
    const existingId = existingBySize.get(s.size);
    if (existingId) {
      const { error } = await supabase
        .from("purchasing_variants")
        .update({
          display_size: s.displaySize,
          sort_order: s.sortOrder,
          is_active: s.isActive,
        })
        .eq("id", existingId);
      if (error) throw new CatalogError(`Lỗi cập nhật kích thước "${s.size}": ${error.message}`, 500, "db_error");
    } else {
      const { error } = await supabase.from("purchasing_variants").insert({
        product_id: productId,
        size: s.size,
        display_size: s.displaySize,
        sort_order: s.sortOrder,
        is_active: s.isActive,
      });
      if (error) throw new CatalogError(`Lỗi thêm kích thước "${s.size}": ${error.message}`, 500, "db_error");
    }
  }
}

export async function createPurchasingProduct(input: {
  groupId: string;
  name: string;
  sortOrder?: number;
  isActive?: boolean;
  sizes?: SizeInput[];
  useGroupDefaultSizes?: boolean;
  sizeMode?: ProductSizeMode;
  imageBuffer?: Buffer | null;
  actorId: string;
}) {
  const supabase = createAdminClient();
  const name = input.name.normalize("NFC").trim();
  if (!name) throw new CatalogError("Tên mẫu phân loại không được để trống.", 400, "invalid_name");

  const canonicalKey = canonicalProductNameKey(name);

  // Check duplicate proactively before uploading Storage assets
  const { data: existing } = await supabase
    .from("purchasing_products")
    .select("id")
    .eq("group_id", input.groupId)
    .eq("normalized_name", canonicalKey)
    .maybeSingle();

  if (existing) {
    throw new CatalogError(`Mẫu "${name}" đã tồn tại trong nhóm này.`, 409, "duplicate_product");
  }

  const productId = randomUUID();
  let uploadedPaths: { imagePath: string; thumbnailPath: string } | null = null;

  if (input.imageBuffer && input.imageBuffer.byteLength > 0) {
    uploadedPaths = await uploadProcessedImageForProduct(input.groupId, productId, input.imageBuffer);
  }

  const resolvedSizeMode: ProductSizeMode =
    input.sizeMode ??
    (input.sizes && input.sizes.length > 0 && input.useGroupDefaultSizes === false ? "custom" : "inherit");

  const { data: product, error } = await supabase
    .from("purchasing_products")
    .insert({
      id: productId,
      group_id: input.groupId,
      name,
      normalized_name: canonicalKey,
      image_path: uploadedPaths?.imagePath ?? null,
      thumbnail_path: uploadedPaths?.thumbnailPath ?? null,
      sort_order: input.sortOrder ?? 0,
      is_active: input.isActive !== false,
      size_mode: resolvedSizeMode,
      created_by: input.actorId,
      updated_by: input.actorId,
    })
    .select("id, group_id, name, normalized_name, image_path, thumbnail_path, sort_order, is_active, size_mode, created_at, updated_at")
    .single();

  if (error) {
    // Cleanup orphan files in Storage if DB insert fails
    if (uploadedPaths) {
      await removePurchasingAssets([uploadedPaths.imagePath, uploadedPaths.thumbnailPath]).catch(() => undefined);
    }
    if (error.code === "23505") {
      throw new CatalogError(`Mẫu "${name}" đã tồn tại trong nhóm này.`, 409, "duplicate_product");
    }
    throw new CatalogError(`Không thể tạo mẫu phân loại: ${error.message}`, 500, "db_error");
  }

  // Determine initial variants:
  // - sizeMode === "none": ZERO variants (sizeless product, no fake sizes!)
  // - sizeMode === "inherit": read active group default sizes from DB
  // - sizeMode === "custom": use explicit input.sizes
  let sizesToCreate: SizeInput[] = resolvedSizeMode === "none" ? [] : (input.sizes ?? []);
  if (resolvedSizeMode === "inherit" && (sizesToCreate.length === 0 || input.useGroupDefaultSizes !== false)) {
    const { data: defaults } = await supabase
      .from("purchasing_group_sizes")
      .select("size, display_size, sort_order, is_active")
      .eq("group_id", input.groupId)
      .eq("is_active", true)
      .order("sort_order", { ascending: true })
      .order("size", { ascending: true });
    if ((defaults ?? []).length > 0) {
      sizesToCreate = (defaults ?? []).map((d) => ({
        size: d.size,
        displaySize: d.display_size,
        sortOrder: d.sort_order,
        isActive: true,
      }));
    }
  }

  if (resolvedSizeMode !== "none" && sizesToCreate.length > 0) {
    await syncProductVariants(product.id, sizesToCreate);
  }

  try {
    revalidatePath("/apps/purchasing", "layout");
  } catch {
    // Non-fatal outside Next.js request lifecycle
  }

  return product;
}

export async function updatePurchasingProduct(
  productId: string,
  input: {
    groupId?: string;
    name?: string;
    sortOrder?: number;
    isActive?: boolean;
    sizeMode?: ProductSizeMode;
    sizes?: SizeInput[];
    imageBuffer?: Buffer | null;
    actorId: string;
  }
) {
  const supabase = createAdminClient();
  const { data: current, error: curErr } = await supabase
    .from("purchasing_products")
    .select("id, group_id, name, normalized_name, image_path, thumbnail_path")
    .eq("id", productId)
    .maybeSingle();

  if (curErr || !current) throw new CatalogError("Không tìm thấy mẫu phân loại.", 404, "not_found");

  const targetGroupId = input.groupId ?? current.group_id;
  const targetName = input.name !== undefined ? input.name.normalize("NFC").trim() : current.name;
  if (!targetName) throw new CatalogError("Tên mẫu phân loại không được để trống.", 400, "invalid_name");
  const targetNormalized = canonicalProductNameKey(targetName);

  // Check duplicate if name or group changed
  if (targetGroupId !== current.group_id || targetNormalized !== current.normalized_name) {
    const { data: conflict } = await supabase
      .from("purchasing_products")
      .select("id")
      .eq("group_id", targetGroupId)
      .eq("normalized_name", targetNormalized)
      .neq("id", productId)
      .maybeSingle();
    if (conflict) {
      throw new CatalogError(`Mẫu "${targetName}" đã tồn tại trong nhóm đích.`, 409, "duplicate_product");
    }
  }

  // Safe image replacement: upload new BEFORE deleting old; cleanup orphan on DB failure
  let newPaths: { imagePath: string; thumbnailPath: string } | null = null;
  if (input.imageBuffer && input.imageBuffer.byteLength > 0) {
    newPaths = await uploadProcessedImageForProduct(targetGroupId, productId, input.imageBuffer);
  }

  const patch: Record<string, unknown> = {
    group_id: targetGroupId,
    name: targetName,
    normalized_name: targetNormalized,
    updated_by: input.actorId,
  };
  if (input.sortOrder !== undefined) patch.sort_order = input.sortOrder;
  if (input.isActive !== undefined) patch.is_active = input.isActive;
  if (input.sizeMode !== undefined) patch.size_mode = input.sizeMode;
  if (newPaths) {
    patch.image_path = newPaths.imagePath;
    patch.thumbnail_path = newPaths.thumbnailPath;
  }

  const { data: updated, error: updErr } = await supabase
    .from("purchasing_products")
    .update(patch)
    .eq("id", productId)
    .select("id, group_id, name, normalized_name, image_path, thumbnail_path, sort_order, is_active, size_mode, created_at, updated_at")
    .single();

  if (updErr) {
    if (newPaths) {
      const orphans = [
        newPaths.imagePath !== current.image_path ? newPaths.imagePath : "",
        newPaths.thumbnailPath !== current.thumbnail_path ? newPaths.thumbnailPath : "",
      ].filter(Boolean);
      await removePurchasingAssets(orphans).catch(() => undefined);
    }
    if (updErr.code === "23505") {
      throw new CatalogError(`Mẫu "${targetName}" đã tồn tại trong nhóm đích.`, 409, "duplicate_product");
    }
    throw new CatalogError(`Không thể cập nhật mẫu: ${updErr.message}`, 500, "db_error");
  }

  // Delete obsolete old paths only AFTER DB update succeeded
  if (newPaths) {
    const obsolete = [
      current.image_path && current.image_path !== newPaths.imagePath ? current.image_path : "",
      current.thumbnail_path && current.thumbnail_path !== newPaths.thumbnailPath ? current.thumbnail_path : "",
    ].filter(Boolean);
    if (obsolete.length > 0) {
      await removePurchasingAssets(obsolete).catch(() => undefined);
    }
  }

  if (input.sizeMode === "none") {
    // Switching to sizeless: soft-hide any existing variants (NEVER hard-delete)
    await supabase
      .from("purchasing_variants")
      .update({ is_active: false })
      .eq("product_id", productId);
  } else if (input.sizes !== undefined) {
    await syncProductVariants(productId, input.sizes);
  }

  try {
    revalidatePath("/apps/purchasing", "layout");
  } catch {
    // Non-fatal outside Next.js request lifecycle
  }

  return updated;
}

// ------------------------------------------------------------
// 4. Bulk Actions
// ------------------------------------------------------------

export type BulkActionPayload =
  | { action: "hide"; productIds: string[] }
  | { action: "activate"; productIds: string[] }
  | { action: "add_sizes"; productIds: string[]; sizes: SizeInput[] }
  | { action: "hide_sizes"; productIds: string[]; sizes: string[] }
  | { action: "apply_group_default_sizes"; productIds: string[] }
  | { action: "replace_sizes"; productIds: string[]; sizes: SizeInput[] }
  | { action: "move_group"; productIds: string[]; targetGroupId: string };

export interface BulkActionResult {
  action: BulkActionPayload["action"];
  requestedCount: number;
  succeededCount: number;
  failed: Array<{ productId: string; productName?: string; reason: string }>;
}

export async function runBulkProductAction(
  payload: BulkActionPayload,
  actorId: string
): Promise<BulkActionResult> {
  const supabase = createAdminClient();
  const uniqueIds = Array.from(new Set(payload.productIds));
  const failed: BulkActionResult["failed"] = [];
  let succeededCount = 0;

  if (payload.action === "hide" || payload.action === "activate") {
    const isActive = payload.action === "activate";
    const { data, error } = await supabase
      .from("purchasing_products")
      .update({ is_active: isActive, updated_by: actorId })
      .in("id", uniqueIds)
      .select("id");
    if (error) throw new CatalogError(`Lỗi thao tác hàng loạt: ${error.message}`, 500, "db_error");
    return {
      action: payload.action,
      requestedCount: uniqueIds.length,
      succeededCount: data?.length ?? 0,
      failed: [],
    };
  }

  if (payload.action === "add_sizes") {
    const clean = sanitizeSizes(payload.sizes);
    if (clean.length === 0) throw new CatalogError("Vui lòng nhập ít nhất 1 kích thước.", 400, "empty_sizes");
    for (const pid of uniqueIds) {
      try {
        for (const s of clean) {
          const { data: ex } = await supabase
            .from("purchasing_variants")
            .select("id")
            .eq("product_id", pid)
            .eq("size", s.size)
            .maybeSingle();
          if (ex) {
            await supabase
              .from("purchasing_variants")
              .update({ is_active: true, display_size: s.displaySize })
              .eq("id", ex.id);
          } else {
            const { error } = await supabase.from("purchasing_variants").insert({
              product_id: pid,
              size: s.size,
              display_size: s.displaySize,
              sort_order: s.sortOrder,
              is_active: true,
            });
            if (error) throw new Error(error.message);
          }
        }
        succeededCount++;
      } catch (err) {
        failed.push({ productId: pid, reason: err instanceof Error ? err.message : "Lỗi thêm kích thước" });
      }
    }
    return { action: payload.action, requestedCount: uniqueIds.length, succeededCount, failed };
  }

  if (payload.action === "hide_sizes") {
    const sizes = Array.from(new Set(payload.sizes.map(normalizeSize).filter(Boolean)));
    if (sizes.length === 0) throw new CatalogError("Vui lòng chọn ít nhất 1 kích thước cần ẩn.", 400, "empty_sizes");
    const { error } = await supabase
      .from("purchasing_variants")
      .update({ is_active: false })
      .in("product_id", uniqueIds)
      .in("size", sizes);
    if (error) throw new CatalogError(`Lỗi ẩn kích thước hàng loạt: ${error.message}`, 500, "db_error");
    return { action: payload.action, requestedCount: uniqueIds.length, succeededCount: uniqueIds.length, failed: [] };
  }

  if (payload.action === "replace_sizes") {
    const clean = sanitizeSizes(payload.sizes);
    for (const pid of uniqueIds) {
      try {
        await syncProductVariants(pid, clean);
        succeededCount++;
      } catch (err) {
        failed.push({ productId: pid, reason: err instanceof Error ? err.message : "Lỗi thay thế kích thước" });
      }
    }
    return { action: payload.action, requestedCount: uniqueIds.length, succeededCount, failed };
  }

  if (payload.action === "apply_group_default_sizes") {
    const { data: prods } = await supabase
      .from("purchasing_products")
      .select("id, name, group_id")
      .in("id", uniqueIds);

    const groupIds = Array.from(new Set((prods ?? []).map((p) => p.group_id)));
    const { data: defaults } = await supabase
      .from("purchasing_group_sizes")
      .select("group_id, size, display_size, sort_order")
      .in("group_id", groupIds)
      .eq("is_active", true)
      .order("sort_order", { ascending: true });

    const byGroup = new Map<string, SizeInput[]>();
    for (const d of defaults ?? []) {
      const list = byGroup.get(d.group_id) ?? [];
      list.push({ size: d.size, displaySize: d.display_size, sortOrder: d.sort_order, isActive: true });
      byGroup.set(d.group_id, list);
    }

    for (const p of prods ?? []) {
      const gSizes = byGroup.get(p.group_id) ?? [];
      if (gSizes.length === 0) {
        failed.push({ productId: p.id, productName: p.name, reason: "Nhóm chưa cấu hình kích thước mặc định." });
        continue;
      }
      try {
        for (const s of gSizes) {
          const { data: ex } = await supabase
            .from("purchasing_variants")
            .select("id")
            .eq("product_id", p.id)
            .eq("size", s.size)
            .maybeSingle();
          if (ex) {
            await supabase.from("purchasing_variants").update({ is_active: true }).eq("id", ex.id);
          } else {
            await supabase.from("purchasing_variants").insert({
              product_id: p.id,
              size: s.size,
              display_size: s.displaySize ?? s.size,
              sort_order: s.sortOrder ?? 0,
              is_active: true,
            });
          }
        }
        succeededCount++;
      } catch (err) {
        failed.push({ productId: p.id, productName: p.name, reason: err instanceof Error ? err.message : "Lỗi áp dụng size" });
      }
    }
    return { action: payload.action, requestedCount: uniqueIds.length, succeededCount, failed };
  }

  // move_group with duplicate conflict check per product
  const { data: targetGroup } = await supabase
    .from("purchasing_groups")
    .select("id, code")
    .eq("id", payload.targetGroupId)
    .maybeSingle();
  if (!targetGroup) throw new CatalogError("Không tìm thấy nhóm đích.", 404, "not_found");

  const { data: prods } = await supabase
    .from("purchasing_products")
    .select("id, name, normalized_name, group_id")
    .in("id", uniqueIds);

  const { data: targetExisting } = await supabase
    .from("purchasing_products")
    .select("id, normalized_name")
    .eq("group_id", payload.targetGroupId);

  const occupiedNames = new Set((targetExisting ?? []).map((p) => p.normalized_name));

  for (const p of prods ?? []) {
    if (p.group_id === payload.targetGroupId) {
      succeededCount++;
      continue;
    }
    if (occupiedNames.has(p.normalized_name)) {
      failed.push({
        productId: p.id,
        productName: p.name,
        reason: `Tên "${p.name}" đã tồn tại trong nhóm ${targetGroup.code}.`,
      });
      continue;
    }
    const { error } = await supabase
      .from("purchasing_products")
      .update({ group_id: payload.targetGroupId, updated_by: actorId })
      .eq("id", p.id);
    if (error) {
      failed.push({ productId: p.id, productName: p.name, reason: error.message });
    } else {
      occupiedNames.add(p.normalized_name);
      succeededCount++;
    }
  }

  return { action: payload.action, requestedCount: uniqueIds.length, succeededCount, failed };
}

// ------------------------------------------------------------
// 5. Bulk Folder Import: Preview & Idempotent Execute
// ------------------------------------------------------------

export interface ImportPreviewItemInput {
  clientId: string;
  groupCode: string;
  productName: string;
  fileSize: number;
  error?: string;
}

export interface ImportPreviewItemResult {
  clientId: string;
  groupCode: string;
  groupExists: boolean;
  groupId: string | null;
  productName: string;
  status: "new" | "duplicate" | "invalid";
  existingProductId: string | null;
  existingProductName: string | null;
  similarProductNames: string[];
  error?: string;
}

export interface ImportPreviewGroupSummary {
  groupCode: string;
  exists: boolean;
  groupId: string | null;
  groupName: string;
  defaultSizes: Array<{ size: string; displaySize: string; sortOrder: number }>;
  totalFiles: number;
  newCount: number;
  duplicateCount: number;
  invalidCount: number;
}

export async function previewImportBatch(items: readonly ImportPreviewItemInput[]): Promise<{
  items: ImportPreviewItemResult[];
  groups: ImportPreviewGroupSummary[];
}> {
  const supabase = createAdminClient();
  const [groupsRes, sizesRes, productsRes] = await Promise.all([
    supabase.from("purchasing_groups").select("id, code, name"),
    supabase
      .from("purchasing_group_sizes")
      .select("group_id, size, display_size, sort_order, is_active")
      .eq("is_active", true)
      .order("sort_order", { ascending: true }),
    supabase.from("purchasing_products").select("id, group_id, name, normalized_name"),
  ]);

  const groupByCode = new Map((groupsRes.data ?? []).map((g) => [g.code, g]));
  const sizesByGroup = new Map<string, Array<{ size: string; displaySize: string; sortOrder: number }>>();
  for (const s of sizesRes.data ?? []) {
    const list = sizesByGroup.get(s.group_id) ?? [];
    list.push({ size: s.size, displaySize: s.display_size, sortOrder: s.sort_order });
    sizesByGroup.set(s.group_id, list);
  }

  // Index existing products per group by canonical key (exact) AND folded key (similar warning)
  const exactByGroup = new Map<string, Map<string, { id: string; name: string }>>();
  const foldedByGroup = new Map<string, Map<string, string[]>>();
  for (const p of productsRes.data ?? []) {
    let eMap = exactByGroup.get(p.group_id);
    if (!eMap) {
      eMap = new Map();
      exactByGroup.set(p.group_id, eMap);
    }
    eMap.set(p.normalized_name, { id: p.id, name: p.name });

    let fMap = foldedByGroup.get(p.group_id);
    if (!fMap) {
      fMap = new Map();
      foldedByGroup.set(p.group_id, fMap);
    }
    const fKey = normalizePatternName(p.name);
    const list = fMap.get(fKey) ?? [];
    list.push(p.name);
    fMap.set(fKey, list);
  }

  // Also detect duplicates inside the SAME batch
  const seenInBatch = new Set<string>();
  const groupSummaryMap = new Map<string, ImportPreviewGroupSummary>();
  const results: ImportPreviewItemResult[] = [];

  for (const raw of items) {
    const code = normalizeGroupCode(raw.groupCode);
    const name = raw.productName.normalize("NFC").trim();
    const grp = code ? groupByCode.get(code) : undefined;

    if (code && !groupSummaryMap.has(code)) {
      groupSummaryMap.set(code, {
        groupCode: code,
        exists: Boolean(grp),
        groupId: grp?.id ?? null,
        groupName: grp?.name ?? code,
        defaultSizes: grp ? (sizesByGroup.get(grp.id) ?? []) : [],
        totalFiles: 0,
        newCount: 0,
        duplicateCount: 0,
        invalidCount: 0,
      });
    }
    const gSum = code ? groupSummaryMap.get(code) : undefined;
    if (gSum) gSum.totalFiles++;

    if (raw.error || !code || !name) {
      if (gSum) gSum.invalidCount++;
      results.push({
        clientId: raw.clientId,
        groupCode: code,
        groupExists: Boolean(grp),
        groupId: grp?.id ?? null,
        productName: name,
        status: "invalid",
        existingProductId: null,
        existingProductName: null,
        similarProductNames: [],
        error: raw.error ?? (!code ? "Thiếu mã nhóm hợp lệ." : "Thiếu tên mẫu."),
      });
      continue;
    }

    const canonical = canonicalProductNameKey(name);
    const batchKey = `${code}::${canonical}`;
    if (seenInBatch.has(batchKey)) {
      if (gSum) gSum.duplicateCount++;
      results.push({
        clientId: raw.clientId,
        groupCode: code,
        groupExists: Boolean(grp),
        groupId: grp?.id ?? null,
        productName: name,
        status: "duplicate",
        existingProductId: null,
        existingProductName: `${name} (trùng ngay trong lô import)`,
        similarProductNames: [],
      });
      continue;
    }
    seenInBatch.add(batchKey);

    const exact = grp ? exactByGroup.get(grp.id)?.get(canonical) : undefined;
    if (exact) {
      if (gSum) gSum.duplicateCount++;
      results.push({
        clientId: raw.clientId,
        groupCode: code,
        groupExists: true,
        groupId: grp!.id,
        productName: name,
        status: "duplicate",
        existingProductId: exact.id,
        existingProductName: exact.name,
        similarProductNames: [],
      });
      continue;
    }

    // Not an exact match -> check similar (folded diacritics / punctuation) as warning ONLY
    const folded = normalizePatternName(name);
    const similar = grp ? (foldedByGroup.get(grp.id)?.get(folded) ?? []) : [];

    if (gSum) gSum.newCount++;
    results.push({
      clientId: raw.clientId,
      groupCode: code,
      groupExists: Boolean(grp),
      groupId: grp?.id ?? null,
      productName: name,
      status: "new",
      existingProductId: null,
      existingProductName: null,
      similarProductNames: similar,
    });
  }

  return {
    items: results,
    groups: Array.from(groupSummaryMap.values()).sort((a, b) => a.groupCode.localeCompare(b.groupCode, "vi")),
  };
}

export type DuplicatePolicy = "skip" | "update_image" | "update_all";

export interface ExecuteImportItemResult {
  outcome: "created" | "updated" | "skipped";
  productId: string;
  groupId: string;
  groupCode: string;
  productName: string;
}

/**
 * Idempotent execution of a single import item (1 image file -> 1 product).
 * Safe against concurrent race conditions on group creation or product uniqueness.
 */
export async function executeImportItem(input: {
  groupCode: string;
  createGroupIfMissing: boolean;
  productName: string;
  sizes: SizeInput[];
  sizeMode?: ProductSizeMode;
  saveSizesAsGroupDefault?: boolean;
  duplicateAction: DuplicatePolicy;
  imageBuffer: Buffer;
  actorId: string;
}): Promise<ExecuteImportItemResult> {
  const supabase = createAdminClient();
  const code = normalizeGroupCode(input.groupCode);
  const name = input.productName.normalize("NFC").trim();
  if (!code) throw new CatalogError("Mã nhóm không hợp lệ.", 400, "invalid_code");
  if (!name) throw new CatalogError("Tên mẫu không hợp lệ.", 400, "invalid_name");

  // 1. Resolve or race-safely create group
  let { data: group } = await supabase
    .from("purchasing_groups")
    .select("id, code")
    .eq("code", code)
    .maybeSingle();

  if (!group) {
    if (!input.createGroupIfMissing) {
      throw new CatalogError(`Nhóm "${code}" chưa tồn tại.`, 404, "group_not_found");
    }
    const { data: inserted, error: gErr } = await supabase
      .from("purchasing_groups")
      .upsert(
        { code, name: code, is_active: true, created_by: input.actorId, updated_by: input.actorId },
        { onConflict: "code", ignoreDuplicates: true }
      )
      .select("id, code")
      .maybeSingle();
    if (gErr) throw new CatalogError(`Không thể tạo nhóm "${code}": ${gErr.message}`, 500, "db_error");
    group = inserted;
    if (!group) {
      const refetch = await supabase.from("purchasing_groups").select("id, code").eq("code", code).single();
      group = refetch.data;
    }
  }
  if (!group) throw new CatalogError(`Không thể xác định nhóm "${code}".`, 500, "db_error");

  if (input.saveSizesAsGroupDefault && input.sizes.length > 0) {
    // Only seed group default sizes if group currently has none (never clobber existing defaults silently)
    const { count } = await supabase
      .from("purchasing_group_sizes")
      .select("id", { count: "exact", head: true })
      .eq("group_id", group.id);
    if ((count ?? 0) === 0) {
      await saveGroupDefaultSizes(group.id, input.sizes);
    }
  }

  // 2. Check existing product by canonical key
  const canonical = canonicalProductNameKey(name);
  const { data: existing } = await supabase
    .from("purchasing_products")
    .select("id, name, size_mode")
    .eq("group_id", group.id)
    .eq("normalized_name", canonical)
    .maybeSingle();

  if (existing) {
    if (input.duplicateAction === "skip") {
      return { outcome: "skipped", productId: existing.id, groupId: group.id, groupCode: group.code, productName: existing.name };
    }
    // Preserve custom sizes on re-import unless Admin explicitly requested custom override with update_all
    const shouldUpdateSizes =
      input.duplicateAction === "update_all" &&
      (existing.size_mode === "inherit" || input.sizeMode === "custom") &&
      input.sizes.length > 0;
    await updatePurchasingProduct(existing.id, {
      imageBuffer: input.imageBuffer,
      sizes: shouldUpdateSizes ? input.sizes : undefined,
      actorId: input.actorId,
    });
    return { outcome: "updated", productId: existing.id, groupId: group.id, groupCode: group.code, productName: existing.name };
  }

  // 3. Create new product (handling race condition 23505 idempotently)
  // If no explicit sizeMode was passed AND both input.sizes and group default sizes are empty -> "none" (sizeless)
  let resolvedImportSizeMode: ProductSizeMode = input.sizeMode ?? "inherit";
  if (!input.sizeMode && input.sizes.length === 0) {
    const { count: groupSizeCount } = await supabase
      .from("purchasing_group_sizes")
      .select("id", { count: "exact", head: true })
      .eq("group_id", group.id)
      .eq("is_active", true);
    if ((groupSizeCount ?? 0) === 0) {
      resolvedImportSizeMode = "none";
    }
  }
  try {
    const created = await createPurchasingProduct({
      groupId: group.id,
      name,
      sizes: resolvedImportSizeMode === "none" ? [] : input.sizes,
      sizeMode: resolvedImportSizeMode,
      useGroupDefaultSizes: resolvedImportSizeMode === "inherit",
      imageBuffer: input.imageBuffer,
      actorId: input.actorId,
    });
    return { outcome: "created", productId: created.id, groupId: group.id, groupCode: group.code, productName: created.name };
  } catch (err) {
    if (err instanceof CatalogError && err.code === "duplicate_product") {
      // Concurrent import created the same product milliseconds ago -> handle idempotently
      const { data: raceRow } = await supabase
        .from("purchasing_products")
        .select("id, name")
        .eq("group_id", group.id)
        .eq("normalized_name", canonical)
        .maybeSingle();
      if (raceRow) {
        if (input.duplicateAction === "skip") {
          return { outcome: "skipped", productId: raceRow.id, groupId: group.id, groupCode: group.code, productName: raceRow.name };
        }
        await updatePurchasingProduct(raceRow.id, {
          imageBuffer: input.imageBuffer,
          sizes: input.duplicateAction === "update_all" ? input.sizes : undefined,
          actorId: input.actorId,
        });
        return { outcome: "updated", productId: raceRow.id, groupId: group.id, groupCode: group.code, productName: raceRow.name };
      }
    }
    throw err;
  }
}
