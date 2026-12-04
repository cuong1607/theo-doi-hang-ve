// ============================================================
// PHASE 02: Purchasing (Gọi hàng) — configuration & feature flag.
//
// Pure (no "@/" imports, no I/O): safe for server, proxy and `node --test`.
// PURCHASING_ENABLED defaults to false so the module stays hidden on
// production until acceptance testing is complete.
// ============================================================

type Env = Record<string, string | undefined>;

function parseBool(raw: string | undefined, fallback: boolean): boolean {
  const v = raw?.trim().toLowerCase();
  if (!v) return fallback;
  if (["true", "1", "on", "yes"].includes(v)) return true;
  if (["false", "0", "off", "no"].includes(v)) return false;
  return fallback;
}

export function isPurchasingEnabled(env: Env = process.env): boolean {
  return parseBool(env.PURCHASING_ENABLED, false);
}

export const PURCHASING_STORAGE_BUCKET = "purchasing-products" as const;

export const PURCHASING_MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MiB

export const PURCHASING_ALLOWED_MIME_TYPES = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;

export type PurchasingAllowedMimeType = (typeof PURCHASING_ALLOWED_MIME_TYPES)[number];

/** Maximum number of rendered images per single API request (safe under Vercel 4.5 MB limit). */
export const PURCHASING_MAX_RENDER_BATCH = 10;

/** Calling Engine safety limits. */
export const PURCHASING_MAX_CART_ITEMS = 200;
export const PURCHASING_MAX_ITEM_QUANTITY = 999;

/** Default batch size when sharing multiple images via Web Share API (under Android Chrome's 10-file cap). */
export const PURCHASING_DEFAULT_SHARE_BATCH_SIZE = 8;

/** The 22 initial product groups seeded in migration 00083. */
export const PURCHASING_INITIAL_GROUP_CODES = [
  "ARAP",
  "BACAU",
  "BALI",
  "BEP",
  "BEPSILI",
  "CARO",
  "CCSILI",
  "CHUICHAN",
  "GOC",
  "HD",
  "LOTLY",
  "MAYGIAT",
  "NOEL",
  "NT",
  "NTNEW",
  "OVAL",
  "TET",
  "THD",
  "TIM",
  "TRON",
  "VINTAGE",
  "XANH",
] as const;
