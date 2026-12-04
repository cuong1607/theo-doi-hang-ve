// ============================================================
// PHASE 04: Purchasing — Shared Text Generator (pure).
//
// Business rules:
//   - Group items by official groupCode
//   - Within each group, group by canonical size (numeric-aware sorting,
//     e.g. 40x60 before 100x150, respecting catalog sort_order first)
//   - Multiple patterns of the same size are separated by ", "
//   - Same productId + variantId sums quantities
//   - Quantity === 1 omits parentheses; Quantity > 1 formats "name (qty)"
//   - Groups are separated by exactly one blank line ("\n\n")
//   - Preserves Vietnamese diacritics, leading zeros ("02", "08"),
//     and literal pattern names (including commas or parentheses)
//   - No Markdown, no extra headers, no total summary, no trailing commas
// ============================================================
import { mergeCartItems } from "../cart/index.ts";
import { compareSizeValues } from "../catalog/normalizers.ts";
import type { CallItem } from "../types.ts";

function comparePatternName(
  a: { sortOrder: number; name: string },
  b: { sortOrder: number; name: string }
): number {
  if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder;
  const numA = /^\d+$/.test(a.name.trim()) ? parseInt(a.name.trim(), 10) : Number.NaN;
  const numB = /^\d+$/.test(b.name.trim()) ? parseInt(b.name.trim(), 10) : Number.NaN;
  const isNumA = !Number.isNaN(numA);
  const isNumB = !Number.isNaN(numB);
  if (isNumA && isNumB && numA !== numB) return numA - numB;
  if (isNumA !== isNumB) return isNumA ? -1 : 1;
  return a.name.localeCompare(b.name, "vi");
}

export function formatCallText(items: readonly CallItem[]): string {
  const merged = mergeCartItems(items);
  if (merged.length === 0) return "";

  type PatternBucket = { name: string; sortOrder: number; quantity: number };
  type SizeBucket = { size: string; sortOrder: number; patterns: Map<string, PatternBucket> };
  type GroupBucket = {
    code: string;
    sortOrder: number;
    sizes: Map<string, SizeBucket>;
    sizelessPatterns: Map<string, PatternBucket>;
  };

  const groups = new Map<string, GroupBucket>();

  for (const item of merged) {
    let g = groups.get(item.groupCode);
    if (!g) {
      g = { code: item.groupCode, sortOrder: item.groupSortOrder, sizes: new Map(), sizelessPatterns: new Map() };
      groups.set(item.groupCode, g);
    }

    const isSizeless = item.variantId === null || item.size.trim() === "";
    if (isSizeless) {
      const existing = g.sizelessPatterns.get(item.productId);
      if (existing) {
        existing.quantity += item.quantity;
      } else {
        g.sizelessPatterns.set(item.productId, {
          name: item.productName.trim(),
          sortOrder: item.productSortOrder,
          quantity: item.quantity,
        });
      }
      continue;
    }

    let s = g.sizes.get(item.size);
    if (!s) {
      s = { size: item.size, sortOrder: item.sizeSortOrder, patterns: new Map() };
      g.sizes.set(item.size, s);
    } else if (item.sizeSortOrder < s.sortOrder) {
      s.sortOrder = item.sizeSortOrder;
    }

    // Key by productId so distinct products are never accidentally merged
    const existing = s.patterns.get(item.productId);
    if (existing) {
      existing.quantity += item.quantity;
    } else {
      s.patterns.set(item.productId, {
        name: item.productName.trim(),
        sortOrder: item.productSortOrder,
        quantity: item.quantity,
      });
    }
  }

  const sortedGroups = Array.from(groups.values()).sort(
    (a, b) => a.sortOrder - b.sortOrder || a.code.localeCompare(b.code, "vi")
  );

  const blocks: string[] = [];

  for (const group of sortedGroups) {
    const lines: string[] = [group.code];
    const sortedSizes = Array.from(group.sizes.values()).sort((a, b) =>
      compareSizeValues({ size: a.size, sortOrder: a.sortOrder }, { size: b.size, sortOrder: b.sortOrder })
    );

    for (const sizeBucket of sortedSizes) {
      const sortedPatterns = Array.from(sizeBucket.patterns.values()).sort(comparePatternName);
      const formatted = sortedPatterns.map((p) => (p.quantity > 1 ? `${p.name} (${p.quantity})` : p.name));
      lines.push(`${sizeBucket.size}: ${formatted.join(", ")}`);
    }

    if (group.sizelessPatterns.size > 0) {
      const sortedSizeless = Array.from(group.sizelessPatterns.values()).sort(comparePatternName);
      const formatted = sortedSizeless.map((p) => (p.quantity > 1 ? `${p.name} (${p.quantity})` : p.name));
      lines.push(formatted.join(", "));
    }

    blocks.push(lines.join("\n"));
  }

  return blocks.join("\n\n");
}
