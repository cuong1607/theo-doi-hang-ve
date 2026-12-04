// ============================================================
// PHASE 04: Purchasing — Device-local Cart Draft Storage.
//
// Rules:
//   - Partitioned strictly by userId (`purchasing:cart-draft:v1:${userId}`)
//   - Versioned schema (version = 1)
//   - NEVER stores tokens, service role keys, or base64 images
//   - Safe against SSR, private browsing, quota errors, corrupted JSON
// ============================================================
import type { CallItem } from "../types.ts";
import { mergeCartItems } from "./index.ts";

export const CART_DRAFT_VERSION = 1 as const;
const KEY_PREFIX = "purchasing:cart-draft:v1:";

export interface CartDraftEnvelope {
  version: typeof CART_DRAFT_VERSION;
  userId: string;
  updatedAt: string;
  items: CallItem[];
}

export function cartDraftStorageKey(userId: string): string {
  return `${KEY_PREFIX}${userId}`;
}

export function loadCartDraft(userId: string): CallItem[] {
  if (typeof window === "undefined" || !userId) return [];
  try {
    const raw = window.localStorage.getItem(cartDraftStorageKey(userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Partial<CartDraftEnvelope>;
    if (parsed.version !== CART_DRAFT_VERSION || parsed.userId !== userId || !Array.isArray(parsed.items)) {
      return [];
    }
    return mergeCartItems(parsed.items as CallItem[]);
  } catch {
    return [];
  }
}

export function saveCartDraft(userId: string, items: readonly CallItem[]): void {
  if (typeof window === "undefined" || !userId) return;
  try {
    const clean = mergeCartItems(items);
    if (clean.length === 0) {
      window.localStorage.removeItem(cartDraftStorageKey(userId));
      return;
    }
    const payload: CartDraftEnvelope = {
      version: CART_DRAFT_VERSION,
      userId,
      updatedAt: new Date().toISOString(),
      items: clean,
    };
    window.localStorage.setItem(cartDraftStorageKey(userId), JSON.stringify(payload));
  } catch {
    // Ignore quota / private-mode storage failures gracefully
  }
}

export function clearCartDraft(userId: string): void {
  if (typeof window === "undefined" || !userId) return;
  try {
    window.localStorage.removeItem(cartDraftStorageKey(userId));
  } catch {
    // ignore
  }
}

export function clearAllPurchasingDrafts(): void {
  if (typeof window === "undefined") return;
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const k = window.localStorage.key(i);
      if (k && k.startsWith("purchasing:cart-draft:")) keys.push(k);
    }
    for (const k of keys) window.localStorage.removeItem(k);
  } catch {
    // ignore
  }
}
