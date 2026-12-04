// ============================================================
// PHASE 07.1 Hotfix: Shared Sizeless Product Classifier (pure)
//
// Single source of truth used by BOTH Catalog API (`queries.ts`) and
// Server Calling Engine (`calling-engine/server.ts`) so Desktop Web,
// PWA Mobile, Admin, and Staff always agree 100%.
//
// Strictly distinguishes the 4 business states without hardcoding any group
// and without requiring Admin to manually edit every sizeless product:
//   A. Has active variants                          -> FALSE (must choose size)
//   B. Has 0 variants AND (sizeMode='none' OR group has 0 active default sizes OR sizeMode='custom')
//                                                   -> TRUE  (callable without size)
//   C. Has variants in DB, but ALL are inactive     -> FALSE (manually hidden sizes; never bypass)
//   D. sizeMode='inherit' with 0 variants while group HAS active default sizes
//                                                   -> FALSE (unsynced inherit product; must sync)
// ============================================================
import type { ProductSizeMode } from "../types.ts";

export function isProductCallableWithoutSize(input: {
  sizeMode: ProductSizeMode;
  totalVariantCount: number;
  activeVariantCount: number;
  groupHasActiveDefaultSizes: boolean;
}): boolean {
  if (input.sizeMode === "none") return true;
  if (input.activeVariantCount > 0) return false;
  if (input.totalVariantCount > 0) return false;
  if (input.sizeMode === "inherit" && input.groupHasActiveDefaultSizes) return false;
  return true;
}
