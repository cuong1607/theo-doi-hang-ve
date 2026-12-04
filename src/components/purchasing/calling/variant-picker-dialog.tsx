"use client";

import { useMemo, useState } from "react";
import { Image as ImageIcon, Minus, Plus, ShoppingBag } from "lucide-react";

import { PURCHASING_MAX_ITEM_QUANTITY } from "@/lib/purchasing/config";
import type { PurchasingProductView } from "@/lib/purchasing/catalog/queries";
import { callItemKey } from "@/lib/purchasing/cart/index";
import type { CallItem } from "@/lib/purchasing/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";

export function VariantPickerDialog({
  product,
  cart,
  onClose,
  onAddItems,
}: {
  product: PurchasingProductView | null;
  cart: readonly CallItem[];
  onClose: () => void;
  onAddItems: (items: CallItem[]) => boolean | void;
}) {
  const isSizeless = Boolean(product?.allowOrderWithoutSize);
  const [sizelessQty, setSizelessQty] = useState(0);
  const [quantities, setQuantities] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    if (product && !product.allowOrderWithoutSize) {
      for (const v of product.variants) {
        if (v.isActive) init[v.id] = 0;
      }
    }
    return init;
  });
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const activeVariants = useMemo(
    () => (product && !product.allowOrderWithoutSize ? product.variants.filter((v) => v.isActive) : []),
    [product]
  );

  const inCartByVariant = useMemo(() => {
    const map = new Map<string, number>();
    if (!product) return map;
    for (const item of cart) {
      if (item.productId === product.id) {
        map.set(item.variantId ?? "__NO_SIZE__", item.quantity);
      }
    }
    return map;
  }, [cart, product]);

  if (!product) return null;

  function incrementSizeless() {
    setErrorMsg(null);
    setSizelessQty((prev) => Math.min(PURCHASING_MAX_ITEM_QUANTITY, prev + 1));
  }

  function decrementSizeless() {
    setErrorMsg(null);
    setSizelessQty((prev) => Math.max(0, prev - 1));
  }

  function handleSizelessInput(rawValue: string) {
    const trimmed = rawValue.trim();
    if (trimmed === "") {
      setErrorMsg(null);
      setSizelessQty(0);
      return;
    }
    if (!/^\d+$/.test(trimmed)) {
      setErrorMsg("Số lượng phải là số nguyên không âm.");
      return;
    }
    const parsed = parseInt(trimmed, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setErrorMsg("Số lượng không hợp lệ.");
      return;
    }
    if (parsed > PURCHASING_MAX_ITEM_QUANTITY) {
      setErrorMsg(`Số lượng tối đa là ${PURCHASING_MAX_ITEM_QUANTITY}.`);
      setSizelessQty(PURCHASING_MAX_ITEM_QUANTITY);
      return;
    }
    setErrorMsg(null);
    setSizelessQty(parsed);
  }

  // Functional state updaters prevent stale closures on rapid consecutive clicks
  function incrementQuantity(variantId: string) {
    setErrorMsg(null);
    setQuantities((prev) => {
      const current = prev[variantId] ?? 0;
      const next = Math.min(PURCHASING_MAX_ITEM_QUANTITY, current + 1);
      return { ...prev, [variantId]: next };
    });
  }

  function decrementQuantity(variantId: string) {
    setErrorMsg(null);
    setQuantities((prev) => {
      const current = prev[variantId] ?? 0;
      const next = Math.max(0, current - 1);
      return { ...prev, [variantId]: next };
    });
  }

  function handleDirectInput(variantId: string, rawValue: string) {
    const trimmed = rawValue.trim();
    if (trimmed === "") {
      setErrorMsg(null);
      setQuantities((prev) => ({ ...prev, [variantId]: 0 }));
      return;
    }
    if (!/^\d+$/.test(trimmed)) {
      setErrorMsg("Số lượng phải là số nguyên không âm.");
      return;
    }
    const parsed = parseInt(trimmed, 10);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setErrorMsg("Số lượng không hợp lệ.");
      return;
    }
    if (parsed > PURCHASING_MAX_ITEM_QUANTITY) {
      setErrorMsg(`Số lượng tối đa mỗi kích thước là ${PURCHASING_MAX_ITEM_QUANTITY}.`);
      setQuantities((prev) => ({ ...prev, [variantId]: PURCHASING_MAX_ITEM_QUANTITY }));
      return;
    }
    setErrorMsg(null);
    setQuantities((prev) => ({ ...prev, [variantId]: parsed }));
  }

  // Compute selected items directly from active variants OR single sizeless item
  const selectedItems: CallItem[] = isSizeless
    ? Number.isInteger(sizelessQty) && sizelessQty > 0
      ? [
          {
            groupId: product.groupId,
            groupCode: product.groupCode,
            groupSortOrder: 0,
            productId: product.id,
            productName: product.name,
            productNormalizedName: product.normalizedName,
            productSortOrder: product.sortOrder,
            imagePath: product.imagePath,
            variantId: null,
            size: "",
            displaySize: "",
            sizeSortOrder: 0,
            quantity: sizelessQty,
          },
        ]
      : []
    : activeVariants
        .filter((v) => {
          const q = quantities[v.id] ?? 0;
          return Number.isInteger(q) && q > 0;
        })
        .map((v) => ({
          groupId: product.groupId,
          groupCode: product.groupCode,
          groupSortOrder: 0,
          productId: product.id,
          productName: product.name,
          productNormalizedName: product.normalizedName,
          productSortOrder: product.sortOrder,
          imagePath: product.imagePath,
          variantId: v.id,
          size: v.size,
          displaySize: v.displaySize,
          sizeSortOrder: v.sortOrder,
          quantity: quantities[v.id]!,
        }));

  const totalSelected = selectedItems.reduce((sum, item) => sum + item.quantity, 0);
  const canAddToCart = selectedItems.length > 0;

  function handleConfirm() {
    if (!canAddToCart) {
      setErrorMsg(isSizeless ? "Nhập số lượng lớn hơn 0." : "Chọn ít nhất 1 kích thước có số lượng lớn hơn 0.");
      return;
    }
    try {
      const ok = onAddItems(selectedItems);
      if (ok === false) {
        setErrorMsg("Không thể thêm vào giỏ hàng. Vui lòng thử lại.");
        return;
      }
      // Reset selector ONLY after cart update succeeds
      setSizelessQty(0);
      const reset: Record<string, number> = {};
      for (const v of activeVariants) reset[v.id] = 0;
      setQuantities(reset);
      setErrorMsg(null);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Không thể thêm vào giỏ hàng.");
    }
  }

  return (
    <Dialog open={Boolean(product)} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2 pr-6">
            <Badge variant="secondary" className="font-mono text-xs shrink-0">
              {product.groupCode}
            </Badge>
            <span className="truncate">{product.name}</span>
          </DialogTitle>
        </DialogHeader>

        <div className="flex items-center gap-3 rounded-lg border bg-muted/20 p-2.5">
          <div className="flex size-16 shrink-0 items-center justify-center overflow-hidden rounded-md border bg-white">
            {product.thumbnailUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={product.thumbnailUrl} alt={product.name} className="h-full w-full object-contain" />
            ) : (
              <ImageIcon className="size-5 text-muted-foreground/40" />
            )}
          </div>
          <div className="min-w-0 text-xs text-muted-foreground">
            <p className="font-medium text-foreground">{product.name}</p>
            <p className="mt-0.5">
              {isSizeless
                ? "Nhập số lượng cần gọi rồi bấm Thêm vào giỏ."
                : "Chọn số lượng cho một hoặc nhiều kích thước cùng lúc (để 0 nếu không chọn)."}
            </p>
          </div>
        </div>

        {isSizeless ? (
          <div
            className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2.5 transition-colors ${
              sizelessQty > 0 ? "border-primary/50 bg-primary/5" : ""
            }`}
          >
            <div className="min-w-0">
              <div className="text-sm font-semibold">Số lượng</div>
              {(inCartByVariant.get("__NO_SIZE__") ?? 0) > 0 && (
                <div className="text-[11px] text-primary">
                  Đang có trong giỏ: {inCartByVariant.get("__NO_SIZE__")}
                </div>
              )}
            </div>
            <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-9 shrink-0"
                disabled={sizelessQty <= 0}
                onClick={(e) => {
                  e.stopPropagation();
                  decrementSizeless();
                }}
                aria-label={`Giảm ${product.name}`}
              >
                <Minus className="size-4" />
              </Button>
              <Input
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                value={String(sizelessQty)}
                onFocus={(e) => e.currentTarget.select()}
                onChange={(e) => handleSizelessInput(e.target.value)}
                className="h-9 w-16 px-1 text-center font-mono text-sm tabular-nums"
                aria-label={`Số lượng ${product.name}`}
              />
              <Button
                type="button"
                variant="outline"
                size="icon"
                className="size-9 shrink-0"
                disabled={sizelessQty >= PURCHASING_MAX_ITEM_QUANTITY}
                onClick={(e) => {
                  e.stopPropagation();
                  incrementSizeless();
                }}
                aria-label={`Tăng ${product.name}`}
              >
                <Plus className="size-4" />
              </Button>
            </div>
          </div>
        ) : activeVariants.length === 0 ? (
          <p className="rounded-lg border border-dashed p-4 text-center text-sm text-muted-foreground">
            Mẫu này chưa có kích thước nào đang hoạt động.
          </p>
        ) : (
          <div className="space-y-2">
            {activeVariants.map((v) => {
              const qty = quantities[v.id] ?? 0;
              const existingInCart = inCartByVariant.get(v.id) ?? 0;
              return (
                <div
                  key={callItemKey(product.id, v.id)}
                  className={`flex items-center justify-between gap-2 rounded-lg border px-3 py-2 transition-colors ${
                    qty > 0 ? "border-primary/50 bg-primary/5" : ""
                  }`}
                >
                  <div className="min-w-0">
                    <div className="font-mono text-sm font-semibold">{v.size}</div>
                    {existingInCart > 0 && (
                      <div className="text-[11px] text-primary">Đang có trong giỏ: {existingInCart}</div>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="size-9 shrink-0"
                      disabled={qty <= 0}
                      onClick={(e) => {
                        e.stopPropagation();
                        decrementQuantity(v.id);
                      }}
                      aria-label={`Giảm ${v.size}`}
                    >
                      <Minus className="size-4" />
                    </Button>
                    <Input
                      type="text"
                      inputMode="numeric"
                      pattern="[0-9]*"
                      value={String(qty)}
                      onFocus={(e) => e.currentTarget.select()}
                      onChange={(e) => handleDirectInput(v.id, e.target.value)}
                      className="h-9 w-16 px-1 text-center font-mono text-sm tabular-nums"
                      aria-label={`Số lượng ${v.size}`}
                    />
                    <Button
                      type="button"
                      variant="outline"
                      size="icon"
                      className="size-9 shrink-0"
                      disabled={qty >= PURCHASING_MAX_ITEM_QUANTITY}
                      onClick={(e) => {
                        e.stopPropagation();
                        incrementQuantity(v.id);
                      }}
                      aria-label={`Tăng ${v.size}`}
                    >
                      <Plus className="size-4" />
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {errorMsg && (
          <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {errorMsg}
          </p>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            Đóng
          </Button>
          <Button type="button" disabled={!canAddToCart} onClick={handleConfirm}>
            <ShoppingBag className="mr-1.5 size-4" />
            Thêm vào giỏ {totalSelected > 0 ? `(${totalSelected})` : ""}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
