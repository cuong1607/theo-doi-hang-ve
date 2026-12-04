// ============================================================
// PHASE 02: Purchasing — pure normalizers & Storage path helpers.
//
// Inherited & generalized from tham-goi-hang normalizers (without
// hardcoding Bali/Cuu-specific display maps globally).
// Pure (no "@/" imports, no I/O): unit-testable with `node --test`.
// ============================================================

/** Strip Vietnamese diacritics (handles both NFC and NFD input). */
export function removeDiacritics(input: string): string {
  return input
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d");
}

/** Diacritic-preserving comparison key (NFC + lowercase + collapsed whitespace). */
export function looseKey(input: string): string {
  return input.normalize("NFC").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Normalize group code to UPPERCASE matching DB constraint `^[A-Z0-9_-]{1,32}$`. */
export function normalizeGroupCode(input: string): string {
  return removeDiacritics(input)
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "_")
    .replace(/[^A-Z0-9_-]/g, "");
}

/**
 * Canonical deduplication key for a product name within a group.
 * Preserves Vietnamese diacritics AND leading zeros ("02" != "2", "bếp" != "bep")
 * while ignoring case and redundant whitespace.
 */
export function canonicalProductNameKey(input: string): string {
  return looseKey(input);
}

/**
 * Accent-folded search / similarity key: strips Vietnamese diacritics,
 * turns _/- into spaces, lowercases and collapses whitespace.
 * Used for search and "similar name" warnings (never for auto-merging products).
 */
export function normalizePatternName(input: string): string {
  return removeDiacritics(input)
    .replace(/[_\-]+/g, " ")
    .toLowerCase()
    .replace(/[^\w\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseSizesInput(raw: string): Array<{ size: string; displaySize: string; sortOrder: number }> {
  const tokens = raw
    .split(/[\n,;]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const seen = new Set<string>();
  const out: Array<{ size: string; displaySize: string; sortOrder: number }> = [];
  for (const token of tokens) {
    const normalized = normalizeSize(token);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    out.push({
      size: normalized,
      displaySize: normalized,
      sortOrder: (out.length + 1) * 10,
    });
  }
  return out;
}

function parseDimensionUnit(raw: string): number {
  const s = raw.trim().toLowerCase();
  const mDec = s.match(/^(\d+)m(\d+)$/);
  if (mDec) return parseInt(mDec[1], 10) * 100 + parseInt(mDec[2], 10) * 10;
  const mOnly = s.match(/^(\d+)m$/);
  if (mOnly) return parseInt(mOnly[1], 10) * 100;
  const cm = s.match(/^(\d+)(?:cm)?$/);
  if (cm) return parseInt(cm[1], 10);
  return Number.NaN;
}

/**
 * Normalize dimension strings to canonical `WxH` form when parseable.
 * Examples: "60cm x 90cm" -> "60x90", "1m2x1m6" -> "120x160", "40*60" -> "40x60".
 * Non-dimension labels (e.g. "Bếp Cừu") are trimmed and returned as-is.
 */
export function normalizeSize(input: string): string {
  const trimmed = input.trim();
  const parts = trimmed.toLowerCase().split(/\s*[x*×]\s*/);
  if (parts.length !== 2) return trimmed;
  const w = parseDimensionUnit(parts[0]);
  const h = parseDimensionUnit(parts[1]);
  if (Number.isNaN(w) || Number.isNaN(h)) return trimmed;
  return `${w}x${h}`;
}

export type OriginalImageExtension = "jpg" | "jpeg" | "png" | "webp";
export type ThumbnailImageExtension = "webp" | "jpg" | "jpeg" | "png";

/** Canonical Storage object path for original product image (matches DB CHECK). */
export function buildOriginalImagePath(
  groupId: string,
  productId: string,
  ext: OriginalImageExtension = "jpg"
): string {
  return `originals/${groupId}/${productId}.${ext}`;
}

/** Canonical Storage object path for product thumbnail (matches DB CHECK). */
export function buildThumbnailImagePath(
  groupId: string,
  productId: string,
  ext: ThumbnailImageExtension = "webp"
): string {
  return `thumbnails/${groupId}/${productId}.${ext}`;
}

/** Safe ASCII-friendly filename for downloaded/shared rendered images. */
export function buildRenderedFileName(groupCode: string, productName: string): string {
  const slug = normalizePatternName(productName).replace(/\s+/g, "-") || "mau";
  return `${groupCode}_${slug}.jpg`;
}

/**
 * Compare two size strings numerically when both represent `WxH` dimensions,
 * so `40x60` always sorts before `100x150` (avoiding lexicographical bugs).
 * Priority: explicit sortOrder (if different) -> numeric (width, height) -> localeCompare("vi").
 */
export function compareSizeValues(
  a: { size: string; sortOrder?: number },
  b: { size: string; sortOrder?: number }
): number {
  const sa = a.sortOrder ?? 0;
  const sb = b.sortOrder ?? 0;
  if (sa !== sb) return sa - sb;

  const parseWH = (s: string): [number, number] | null => {
    const m = normalizeSize(s).match(/^(\d+)x(\d+)$/);
    if (!m) return null;
    return [parseInt(m[1], 10), parseInt(m[2], 10)];
  };

  const pa = parseWH(a.size);
  const pb = parseWH(b.size);
  if (pa && pb) {
    if (pa[0] !== pb[0]) return pa[0] - pb[0];
    if (pa[1] !== pb[1]) return pa[1] - pb[1];
    return 0;
  }
  if (pa && !pb) return -1;
  if (!pa && pb) return 1;
  return a.size.localeCompare(b.size, "vi");
}
