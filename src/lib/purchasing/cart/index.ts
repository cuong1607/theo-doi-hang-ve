// ============================================================
// PHASE 04: Purchasing — Shared Cart Engine (pure).
// Used identically by Admin Web (/apps/purchasing/call) and
// PWA Mobile (/apps/purchasing/mobile).
// ============================================================
import { PURCHASING_MAX_ITEM_QUANTITY } from "../config.ts";
import { compareSizeValues } from "../catalog/normalizers.ts";
import type { CallItem } from "../types.ts";

export interface CartSummary {
  groupCount: number;
  productCount: number;
  variantCount: number;
  totalQuantity: number;
  imageCount: number;
}

export interface CartDisplayProduct {
  productId: string;
  productName: string;
  productSortOrder: number;
  thumbnailUrl?: string | null;
  variants: CallItem[];
}

export interface CartDisplayGroup {
  groupId: string;
  groupCode: string;
  groupSortOrder: number;
  products: CartDisplayProduct[];
}

/** Unique cart line key: one product + one size variant (or __NO_SIZE__ for sizeless products). */
export function callItemKey(productId: string, variantId: string | null): string {
  return `${productId}::${variantId ?? "__NO_SIZE__"}`;
}

export function isValidCallQuantity(quantity: unknown): quantity is number {
  return (
    typeof quantity === "number" &&
    Number.isFinite(quantity) &&
    Number.isInteger(quantity) &&
    quantity >= 1 &&
    quantity <= PURCHASING_MAX_ITEM_QUANTITY
  );
}

export function clampCallQuantity(quantity: number): number {
  return Math.min(PURCHASING_MAX_ITEM_QUANTITY, Math.max(1, Math.floor(quantity)));
}

/** Merge/deduplicate items with the same (productId, variantId), summing quantities safely. */
export function mergeCartItems(items: readonly CallItem[]): CallItem[] {
  const map = new Map<string, CallItem>();
  for (const item of items) {
    if (!isValidCallQuantity(item.quantity)) continue;
    const key = callItemKey(item.productId, item.variantId);
    const existing = map.get(key);
    if (existing) {
      map.set(key, {
        ...existing,
        quantity: clampCallQuantity(existing.quantity + item.quantity),
      });
    } else {
      map.set(key, { ...item });
    }
  }
  return Array.from(map.values());
}

/** Add a single item to cart (increments quantity if same productId + variantId exists). */
export function addItem(cart: readonly CallItem[], item: CallItem): CallItem[] {
  if (!isValidCallQuantity(item.quantity)) return [...cart];
  return mergeCartItems([...cart, item]);
}

/** Add multiple items (e.g., multiple sizes selected on one product) in one atomic update. */
export function addItems(cart: readonly CallItem[], items: readonly CallItem[]): CallItem[] {
  const valid = items.filter((item) => isValidCallQuantity(item.quantity));
  if (valid.length === 0) return [...cart];
  return mergeCartItems([...cart, ...valid]);
}

/** Update quantity for (productId, variantId). Quantity === 0 removes the line; invalid non-integers are ignored. */
export function updateQuantity(
  cart: readonly CallItem[],
  productId: string,
  variantId: string | null,
  quantity: number
): CallItem[] {
  if (typeof quantity !== "number" || !Number.isFinite(quantity) || !Number.isInteger(quantity)) {
    return [...cart];
  }
  const key = callItemKey(productId, variantId);
  if (quantity <= 0) {
    return cart.filter((item) => callItemKey(item.productId, item.variantId) !== key);
  }
  const clamped = clampCallQuantity(quantity);
  return cart.map((item) =>
    callItemKey(item.productId, item.variantId) === key ? { ...item, quantity: clamped } : item
  );
}

/** Remove a single size variant line from cart. */
export function removeItem(cart: readonly CallItem[], productId: string, variantId: string | null): CallItem[] {
  const key = callItemKey(productId, variantId);
  return cart.filter((item) => callItemKey(item.productId, item.variantId) !== key);
}

/** Remove all size variants belonging to a product from cart. */
export function removeProduct(cart: readonly CallItem[], productId: string): CallItem[] {
  return cart.filter((item) => item.productId !== productId);
}

/** Empty the cart. */
export function clearCart(): CallItem[] {
  return [];
}

/** Compute cart summary metrics (purely for calling workflow). */
export function getCartSummary(cart: readonly CallItem[]): CartSummary {
  const merged = mergeCartItems(cart);
  const groups = new Set<string>();
  const products = new Set<string>();
  let totalQuantity = 0;

  for (const item of merged) {
    groups.add(item.groupId);
    products.add(item.productId);
    totalQuantity += item.quantity;
  }

  return {
    groupCount: groups.size,
    productCount: products.size,
    variantCount: merged.length,
    totalQuantity,
    imageCount: products.size,
  };
}

/** Group cart items hierarchically: Group -> Product -> Sizes (sorted deterministically). */
export function groupCartForDisplay(cart: readonly CallItem[]): CartDisplayGroup[] {
  const merged = mergeCartItems(cart);
  const groupMap = new Map<
    string,
    {
      groupId: string;
      groupCode: string;
      groupSortOrder: number;
      products: Map<string, CartDisplayProduct>;
    }
  >();

  for (const item of merged) {
    let g = groupMap.get(item.groupId);
    if (!g) {
      g = {
        groupId: item.groupId,
        groupCode: item.groupCode,
        groupSortOrder: item.groupSortOrder,
        products: new Map(),
      };
      groupMap.set(item.groupId, g);
    }

    let p = g.products.get(item.productId);
    if (!p) {
      p = {
        productId: item.productId,
        productName: item.productName,
        productSortOrder: item.productSortOrder,
        variants: [],
      };
      g.products.set(item.productId, p);
    }
    p.variants.push(item);
  }

  return Array.from(groupMap.values())
    .sort((a, b) => a.groupSortOrder - b.groupSortOrder || a.groupCode.localeCompare(b.groupCode, "vi"))
    .map((g) => ({
      groupId: g.groupId,
      groupCode: g.groupCode,
      groupSortOrder: g.groupSortOrder,
      products: Array.from(g.products.values())
        .sort((a, b) => a.productSortOrder - b.productSortOrder || a.productName.localeCompare(b.productName, "vi"))
        .map((p) => ({
          ...p,
          variants: [...p.variants].sort((a, b) =>
            compareSizeValues({ size: a.size, sortOrder: a.sizeSortOrder }, { size: b.size, sortOrder: b.sizeSortOrder })
          ),
        })),
    }));
}

// Backwards-compatible aliases from Phase 02
export const mergeCallItems = mergeCartItems;
export const addCallItem = addItem;
export const updateCallItemQuantity = updateQuantity;
export const removeCallItem = removeItem;
