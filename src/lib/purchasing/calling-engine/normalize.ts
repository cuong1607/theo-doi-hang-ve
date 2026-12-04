// ============================================================
// PHASE 04: Purchasing — Shared Calling Engine (pure normalizer).
//
// Single source of truth that transforms authoritative CallItems into
// ONE NormalizedCallSnapshot feeding BOTH Text Generator and Image Engine.
// Never duplicates quantity aggregation between text and images.
// ============================================================
import { getCartSummary, mergeCartItems, type CartSummary } from "../cart/index.ts";
import { compareSizeValues } from "../catalog/normalizers.ts";
import { aggregateCallItemsForImages, toPublicImageJob, type PublicImageJobSummary } from "../image-generator/index.ts";
import { formatCallText } from "../text-generator/index.ts";
import type { AggregatedCallItem, CallItem } from "../types.ts";

export interface NormalizedCallSnapshot {
  items: CallItem[];
  text: string;
  summary: CartSummary;
  /** Full server-side image jobs (with verified Storage imagePath for Phase 05). */
  imageJobs: AggregatedCallItem[];
  /** Client-safe image job metadata (omits raw Storage paths). */
  publicImageJobs: PublicImageJobSummary[];
}

export function buildNormalizedCallSnapshot(authoritativeItems: readonly CallItem[]): NormalizedCallSnapshot {
  const merged = mergeCartItems(authoritativeItems).sort(
    (a, b) =>
      a.groupSortOrder - b.groupSortOrder ||
      a.groupCode.localeCompare(b.groupCode, "vi") ||
      a.productSortOrder - b.productSortOrder ||
      a.productName.localeCompare(b.productName, "vi") ||
      compareSizeValues({ size: a.size, sortOrder: a.sizeSortOrder }, { size: b.size, sortOrder: b.sizeSortOrder })
  );

  const summary = getCartSummary(merged);
  const text = formatCallText(merged);
  const imageJobs = aggregateCallItemsForImages(merged);
  const publicImageJobs = imageJobs.map(toPublicImageJob);

  return {
    items: merged,
    text,
    summary,
    imageJobs,
    publicImageJobs,
  };
}
