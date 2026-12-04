// ============================================================
// PHASE 04: Purchasing — Shared Image Generator Contract & Aggregation.
//
// Pure aggregation & overlay-summary helpers fed from the exact same
// normalized call snapshot as Text Generator.
// The sharp + @resvg/resvg-js renderer will be implemented in Phase 05.
//
// Examples of sizeSummary rendered onto the product image:
//   - Single size, qty 2: "60x90(2)"
//   - Single size, qty 1: "60x90"
//   - Multiple sizes:     "40x60(3) + 60x90(2)"
// ============================================================
import { mergeCartItems } from "../cart/index.ts";
import { compareSizeValues } from "../catalog/normalizers.ts";
import { buildSafeOutputFileName } from "./overlay.ts";
import type { AggregatedCallItem, AggregatedCallSize, CallItem, GeneratedImage } from "../types.ts";

export function formatImageSizeToken(displaySize: string, quantity: number): string {
  return quantity > 1 ? `${displaySize}(${quantity})` : displaySize;
}

export function buildImageSizeSummary(
  sizes: ReadonlyArray<{ size?: string; displaySize: string; sizeSortOrder: number; quantity: number }>
): string {
  return [...sizes]
    .sort((a, b) =>
      compareSizeValues(
        { size: a.size ?? a.displaySize, sortOrder: a.sizeSortOrder },
        { size: b.size ?? b.displaySize, sortOrder: b.sizeSortOrder }
      )
    )
    .map((s) => formatImageSizeToken(s.displaySize, s.quantity))
    .join(" + ");
}

/**
 * Aggregate normalized cart items into 1 job per productId (1 group + 1 pattern = 1 image).
 * Multiple sizes of the same product are merged into `sizes[]` and `sizeSummary`.
 * Same pattern name in DIFFERENT groups has different productIds -> never merged.
 */
export function aggregateCallItemsForImages(items: readonly CallItem[]): AggregatedCallItem[] {
  const merged = mergeCartItems(items);
  if (merged.length === 0) return [];

  const byProduct = new Map<
    string,
    {
      groupId: string;
      groupCode: string;
      groupSortOrder: number;
      productId: string;
      productName: string;
      productNormalizedName: string;
      productSortOrder: number;
      imagePath: string | null;
      sizes: Map<string, AggregatedCallSize>;
      sizelessQuantity: number;
    }
  >();

  for (const item of merged) {
    let entry = byProduct.get(item.productId);
    if (!entry) {
      entry = {
        groupId: item.groupId,
        groupCode: item.groupCode,
        groupSortOrder: item.groupSortOrder,
        productId: item.productId,
        productName: item.productName,
        productNormalizedName: item.productNormalizedName,
        productSortOrder: item.productSortOrder,
        imagePath: item.imagePath,
        sizes: new Map(),
        sizelessQuantity: 0,
      };
      byProduct.set(item.productId, entry);
    }

    if (item.variantId === null || item.size.trim() === "") {
      entry.sizelessQuantity += item.quantity;
    } else {
      const existingSize = entry.sizes.get(item.variantId);
      if (existingSize) {
        existingSize.quantity += item.quantity;
      } else {
        entry.sizes.set(item.variantId, {
          variantId: item.variantId,
          size: item.size,
          displaySize: item.displaySize,
          sizeSortOrder: item.sizeSortOrder,
          quantity: item.quantity,
        });
      }
    }
  }

  return Array.from(byProduct.values())
    .sort(
      (a, b) =>
        a.groupSortOrder - b.groupSortOrder ||
        a.groupCode.localeCompare(b.groupCode, "vi") ||
        a.productSortOrder - b.productSortOrder ||
        a.productName.localeCompare(b.productName, "vi")
    )
    .map((entry) => {
      const sizes = Array.from(entry.sizes.values()).sort((a, b) =>
        compareSizeValues({ size: a.size, sortOrder: a.sizeSortOrder }, { size: b.size, sortOrder: b.sizeSortOrder })
      );
      const isSizeless = sizes.length === 0;
      const totalQuantity = isSizeless
        ? entry.sizelessQuantity
        : sizes.reduce((sum, s) => sum + s.quantity, 0);
      const sizeSummary = isSizeless
        ? totalQuantity > 1
          ? `(${totalQuantity})`
          : ""
        : buildImageSizeSummary(sizes);

      return {
        groupId: entry.groupId,
        groupCode: entry.groupCode,
        groupSortOrder: entry.groupSortOrder,
        productId: entry.productId,
        productName: entry.productName,
        productNormalizedName: entry.productNormalizedName,
        productSortOrder: entry.productSortOrder,
        imagePath: entry.imagePath,
        sizes,
        quantity: totalQuantity,
        sizeSummary,
        fileName: buildSafeOutputFileName(entry.groupCode, entry.productName, entry.productId),
      };
    });
}

/** Public-safe image job summary returned to clients (never leaks raw internal paths or secrets). */
export interface PublicImageJobSummary {
  productId: string;
  groupCode: string;
  productName: string;
  hasSourceImage: boolean;
  sizes: Array<{
    variantId: string;
    size: string;
    displaySize: string;
    quantity: number;
  }>;
  quantity: number;
  sizeSummary: string;
  fileName: string;
}

export function toPublicImageJob(job: AggregatedCallItem): PublicImageJobSummary {
  return {
    productId: job.productId,
    groupCode: job.groupCode,
    productName: job.productName,
    hasSourceImage: Boolean(job.imagePath),
    sizes: job.sizes.map((s) => ({
      variantId: s.variantId,
      size: s.size,
      displaySize: s.displaySize,
      quantity: s.quantity,
    })),
    quantity: job.quantity,
    sizeSummary: job.sizeSummary,
    fileName: job.fileName,
  };
}

/** Contract implemented in Phase 05 by the server-side sharp + resvg renderer. */
export interface PurchasingImageRenderer {
  renderOne(item: AggregatedCallItem, sourceBuffer: Buffer): Promise<GeneratedImage>;
}
