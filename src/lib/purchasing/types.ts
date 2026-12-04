// ============================================================
// PHASE 02: Purchasing (Gọi hàng) — shared domain types & contracts.
//
// Pure (no "@/" imports, no I/O): shared by Admin Web, PWA Mobile,
// Route Handlers, Server Actions and `node --test`.
// ============================================================
import { z } from "zod";

// ------------------------------------------------------------
// 1. Core Catalog Entities (mirroring public.purchasing_* tables)
// ------------------------------------------------------------

export interface ProductGroup {
  id: string;
  code: string; // e.g. "CCSILI"
  name: string; // e.g. "CCSILI" or "Bắc Âu"
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface GroupSizeTemplate {
  id: string;
  groupId: string;
  size: string; // normalized, e.g. "60x90"
  displaySize: string; // overlay / display label, e.g. "60x90" or "M2"
  sortOrder: number;
  isActive: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface ProductVariant {
  id: string;
  productId: string;
  size: string; // normalized, e.g. "60x90"
  displaySize: string; // label used on image/text, e.g. "60x90"
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export type ProductSizeMode = "inherit" | "custom";

export interface PurchasingProduct {
  id: string;
  groupId: string;
  groupCode?: string;
  name: string; // e.g. "chó tai dài"
  normalizedName: string; // e.g. "cho tai dai"
  imagePath: string | null; // originals/{group_id}/{product_id}.jpg
  thumbnailPath: string | null; // thumbnails/{group_id}/{product_id}.webp
  sortOrder: number;
  isActive: boolean;
  sizeMode: ProductSizeMode;
  variants?: ProductVariant[];
  createdAt: string;
  updatedAt: string;
}

// ------------------------------------------------------------
// 2. Calling / Cart / Aggregation / Image Contracts
// ------------------------------------------------------------

/** Single line selected in the calling cart (shared by Admin Web & PWA Mobile). */
export interface CallItem {
  groupId: string;
  groupCode: string; // e.g. "CCSILI"
  groupSortOrder: number;
  productId: string;
  productName: string; // e.g. "chó tai dài"
  productNormalizedName: string;
  productSortOrder: number;
  imagePath: string | null;
  variantId: string;
  size: string; // e.g. "60x90"
  displaySize: string; // e.g. "60x90"
  sizeSortOrder: number;
  quantity: number; // positive integer >= 1
}

export interface AggregatedCallSize {
  variantId: string;
  size: string; // e.g. "60x90"
  displaySize: string; // e.g. "60x90"
  sizeSortOrder: number;
  quantity: number; // summed quantity for this variant
}

/**
 * Aggregated per product (1 group + 1 pattern = 1 output image).
 * Example: CCSILI / chó tai dài with 60x90 (2) -> sizeSummary "60x90(2)".
 * Multiple sizes on same product -> "40x60(3) + 60x90(2)".
 */
export interface AggregatedCallItem {
  groupId: string;
  groupCode: string;
  groupSortOrder: number;
  productId: string;
  productName: string;
  productNormalizedName: string;
  productSortOrder: number;
  imagePath: string | null;
  sizes: AggregatedCallSize[];
  sizeSummary: string;
  fileName: string;
}

export type GeneratedImageStatus = "generated" | "missing_source" | "error";

export interface GeneratedImage {
  productId: string;
  groupCode: string;
  productName: string;
  sizeSummary: string; // rendered directly into the JPEG, e.g. "60x90(2)"
  fileName: string;
  mimeType: "image/jpeg";
  width: number | null;
  height: number | null;
  bytes: number | null;
  imageBase64: string | null;
  status: GeneratedImageStatus;
  errorMessage?: string;
}

export interface PurchasingRenderRequestItem {
  productId: string;
  variantId: string;
  quantity: number;
}

// ------------------------------------------------------------
// 3. Zod Validation Schemas (shared by API & Server Actions)
// ------------------------------------------------------------

export const uuidSchema = z.string().uuid("ID không hợp lệ.");

export const groupCodeSchema = z
  .string()
  .trim()
  .transform((v) => v.toUpperCase())
  .pipe(
    z
      .string()
      .min(1, "Mã nhóm không được để trống.")
      .max(32, "Mã nhóm tối đa 32 ký tự.")
      .regex(/^[A-Z0-9_-]+$/, "Mã nhóm chỉ gồm chữ in hoa, số, gạch dưới hoặc gạch ngang.")
  );

export const renderRequestItemSchema = z.object({
  productId: uuidSchema,
  variantId: uuidSchema,
  quantity: z.number().int("Số lượng phải là số nguyên.").min(1, "Số lượng tối thiểu là 1.").max(999, "Số lượng tối đa là 999."),
});

export const renderImagesRequestSchema = z.object({
  items: z.array(renderRequestItemSchema).min(1, "Danh sách gọi hàng đang trống.").max(100, "Tối đa 100 dòng mỗi lần gửi."),
});
