"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Loader2,
  Minus,
  Plus,
  RotateCcw,
  Send,
  ShoppingCart,
  Trash2,
} from "lucide-react";

import { PURCHASING_MAX_ITEM_QUANTITY } from "@/lib/purchasing/config";
import type { CallItemConflict } from "@/lib/purchasing/calling-engine/server";
import {
  callItemKey,
  getCartSummary,
  groupCartForDisplay,
  type CartSummary,
} from "@/lib/purchasing/cart/index";
import type { PublicImageJobSummary } from "@/lib/purchasing/image-generator/index";
import type { CallItem } from "@/lib/purchasing/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

import { RenderedImagesSection, type ImageJobRenderState } from "./rendered-images-section";

export interface GeneratedCallResult {
  text: string;
  summary: CartSummary;
  imageJobs: PublicImageJobSummary[];
}

async function copyTextWithFallback(text: string): Promise<boolean> {
  try {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const el = document.createElement("textarea");
    el.value = text;
    el.setAttribute("readonly", "");
    el.style.position = "fixed";
    el.style.opacity = "0";
    document.body.appendChild(el);
    el.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(el);
    return ok;
  } catch {
    return false;
  }
}

export function CartAndResultPanel({
  mode,
  cart,
  conflicts,
  result,
  imageStates,
  generating,
  generateError,
  onUpdateQty,
  onRemoveVariant,
  onRemoveProduct,
  onRemoveConflicts,
  onClearCart,
  onGenerate,
  onRetryImage,
  onRetryAllFailedImages,
  onBackToEdit,
  onStartNewOrder,
}: {
  mode: "desktop" | "mobile";
  cart: readonly CallItem[];
  conflicts: readonly CallItemConflict[];
  result: GeneratedCallResult | null;
  imageStates: Readonly<Record<string, ImageJobRenderState>>;
  generating: boolean;
  generateError: string | null;
  onUpdateQty: (productId: string, variantId: string | null, qty: number) => void;
  onRemoveVariant: (productId: string, variantId: string | null) => void;
  onRemoveProduct: (productId: string) => void;
  onRemoveConflicts: () => void;
  onClearCart: () => void;
  onGenerate: () => void;
  onRetryImage: (productId: string) => void;
  onRetryAllFailedImages: () => void;
  onBackToEdit: () => void;
  onStartNewOrder: () => void;
}) {
  const [confirmClear, setConfirmClear] = useState(false);
  const [confirmNewOrder, setConfirmNewOrder] = useState(false);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [editingQty, setEditingQty] = useState<Record<string, string>>({});

  const summary = getCartSummary(cart);
  const grouped = groupCartForDisplay(cart);

  async function handleCopy() {
    if (!result?.text) return;
    const ok = await copyTextWithFallback(result.text);
    setCopyState(ok ? "copied" : "failed");
    setTimeout(() => setCopyState("idle"), 2500);
  }

  // RESULT VIEW
  if (result) {
    return (
      <Card className="border-primary/30">
        <CardHeader className="pb-3">
          <div className="flex items-center justify-between gap-2">
            <CardTitle className="text-base">Kết quả gọi hàng</CardTitle>
            <Badge variant="secondary">{result.summary.totalQuantity} chiếc</Badge>
          </div>
          <div className="flex flex-wrap gap-2 pt-1 text-xs text-muted-foreground">
            <span>{result.summary.groupCount} nhóm</span>
            <span>·</span>
            <span>{result.summary.productCount} mẫu</span>
            <span>·</span>
            <span>{result.summary.variantCount} dòng size</span>
            <span>·</span>
            <span>Dự kiến {result.summary.imageCount} ảnh</span>
          </div>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-muted-foreground">Nội dung text gọi hàng</span>
              <Button size="sm" onClick={() => void handleCopy()}>
                {copyState === "copied" ? (
                  <>
                    <Check className="mr-1.5 size-3.5" /> Đã sao chép
                  </>
                ) : (
                  <>
                    <Copy className="mr-1.5 size-3.5" /> Sao chép text
                  </>
                )}
              </Button>
            </div>
            {copyState === "failed" && (
              <p className="text-xs text-destructive">
                Không thể tự động sao chép trên trình duyệt này. Vui lòng bôi đen nội dung bên dưới để copy.
              </p>
            )}
            <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded-lg border bg-muted/40 p-3 font-mono text-xs leading-relaxed select-all">
              {result.text}
            </pre>
          </div>

          {/* Phase 05: Live Rendered Calling Images */}
          <RenderedImagesSection
            key={result.imageJobs.map((j) => `${j.productId}:${j.sizeSummary}`).join("|")}
            mode={mode}
            imageJobs={result.imageJobs}
            jobStates={imageStates}
            onRetryOne={onRetryImage}
            onRetryAllFailed={onRetryAllFailedImages}
          />

          <div className="flex flex-wrap items-center gap-2 pt-1 border-t">
            <Button variant="outline" size="sm" className="flex-1" onClick={onBackToEdit}>
              Tiếp tục chỉnh sửa
            </Button>
            {confirmNewOrder ? (
              <div className="flex items-center gap-1.5">
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => {
                    setConfirmNewOrder(false);
                    onStartNewOrder();
                  }}
                >
                  Xác nhận xóa giỏ
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setConfirmNewOrder(false)}>
                  Hủy
                </Button>
              </div>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => setConfirmNewOrder(true)}>
                <RotateCcw className="mr-1.5 size-3.5" /> Tạo lượt mới
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    );
  }

  // CART VIEW
  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between gap-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <ShoppingCart className="size-4 text-primary" /> Giỏ gọi hàng
          </CardTitle>
          {cart.length > 0 && !confirmClear && (
            <Button variant="ghost" size="sm" className="h-7 px-2 text-xs text-destructive" onClick={() => setConfirmClear(true)}>
              Xóa giỏ
            </Button>
          )}
          {confirmClear && (
            <div className="flex items-center gap-1">
              <Button
                variant="destructive"
                size="sm"
                className="h-7 px-2 text-xs"
                onClick={() => {
                  setConfirmClear(false);
                  onClearCart();
                }}
              >
                Xác nhận
              </Button>
              <Button variant="ghost" size="sm" className="h-7 px-2 text-xs" onClick={() => setConfirmClear(false)}>
                Hủy
              </Button>
            </div>
          )}
        </div>

        <div className="grid grid-cols-4 gap-1.5 pt-2 text-center">
          <div className="rounded-md bg-muted/50 px-1.5 py-1">
            <div className="text-[10px] text-muted-foreground">Nhóm</div>
            <div className="text-sm font-semibold tabular-nums">{summary.groupCount}</div>
          </div>
          <div className="rounded-md bg-muted/50 px-1.5 py-1">
            <div className="text-[10px] text-muted-foreground">Mẫu</div>
            <div className="text-sm font-semibold tabular-nums">{summary.productCount}</div>
          </div>
          <div className="rounded-md bg-muted/50 px-1.5 py-1">
            <div className="text-[10px] text-muted-foreground">Size</div>
            <div className="text-sm font-semibold tabular-nums">{summary.variantCount}</div>
          </div>
          <div className="rounded-md bg-primary/10 px-1.5 py-1">
            <div className="text-[10px] text-primary">Tổng SL</div>
            <div className="text-sm font-semibold tabular-nums text-primary">{summary.totalQuantity}</div>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-3">
        {conflicts.length > 0 && (
          <div role="alert" className="space-y-2 rounded-lg border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200">
            <div className="flex items-center gap-1.5 font-semibold">
              <AlertTriangle className="size-4 shrink-0" />
              Có {conflicts.length} mục trong giỏ không còn khả dụng:
            </div>
            <ul className="list-disc space-y-0.5 pl-4">
              {conflicts.slice(0, 5).map((c) => (
                <li key={`${c.productId}:${c.variantId}`}>{c.reason}</li>
              ))}
            </ul>
            <Button size="sm" variant="outline" className="h-7 text-xs" onClick={onRemoveConflicts}>
              Xóa các mục không khả dụng
            </Button>
          </div>
        )}

        {generateError && (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            {generateError}
          </div>
        )}

        {grouped.length === 0 ? (
          <div className="rounded-lg border border-dashed py-8 text-center text-xs text-muted-foreground">
            Chưa có sản phẩm nào trong giỏ. Chạm vào mẫu bên danh mục để chọn kích thước và số lượng.
          </div>
        ) : (
          <div className="max-h-[420px] space-y-3 overflow-y-auto pr-1">
            {grouped.map((g) => (
              <div key={g.groupId} className="space-y-2 rounded-lg border p-2.5">
                <div className="font-mono text-xs font-bold tracking-wide text-primary">{g.groupCode}</div>
                <div className="space-y-2">
                  {g.products.map((p) => (
                    <div key={p.productId} className="space-y-1.5 border-t pt-2 first:border-t-0 first:pt-0">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-medium break-words">{p.productName}</span>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="size-7 text-muted-foreground hover:text-destructive"
                          onClick={() => onRemoveProduct(p.productId)}
                          title="Xóa toàn bộ mẫu này"
                        >
                          <Trash2 className="size-3.5" />
                        </Button>
                      </div>

                      <div className="space-y-1">
                        {p.variants.map((v) => {
                          const isSizelessLine = v.variantId === null || v.size.trim() === "";
                          return (
                          <div
                            key={callItemKey(v.productId, v.variantId)}
                            className="flex items-center justify-between gap-2 text-xs"
                          >
                            {isSizelessLine ? (
                              <span className="text-muted-foreground">Số lượng</span>
                            ) : (
                              <span className="font-mono text-muted-foreground">{v.size}</span>
                            )}
                            <div className="flex items-center gap-1">
                              <Button
                                type="button"
                                variant="outline"
                                size="icon-sm"
                                className="size-7 shrink-0"
                                onClick={() => {
                                  const k = callItemKey(v.productId, v.variantId);
                                  setEditingQty((prev) => {
                                    const next = { ...prev };
                                    delete next[k];
                                    return next;
                                  });
                                  onUpdateQty(v.productId, v.variantId, v.quantity - 1);
                                }}
                                aria-label={isSizelessLine ? `Giảm ${p.productName}` : `Giảm ${p.productName} ${v.size}`}
                              >
                                <Minus className="size-3" />
                              </Button>
                              <Input
                                type="text"
                                inputMode="numeric"
                                pattern="[0-9]*"
                                value={editingQty[callItemKey(v.productId, v.variantId)] ?? String(v.quantity)}
                                onFocus={(e) => e.currentTarget.select()}
                                onChange={(e) => {
                                  const k = callItemKey(v.productId, v.variantId);
                                  const raw = e.target.value.trim();
                                  if (raw === "") {
                                    setEditingQty((prev) => ({ ...prev, [k]: "" }));
                                    return;
                                  }
                                  if (!/^\d+$/.test(raw)) return;
                                  const val = Math.min(PURCHASING_MAX_ITEM_QUANTITY, parseInt(raw, 10));
                                  setEditingQty((prev) => ({ ...prev, [k]: String(val) }));
                                  if (val >= 1) onUpdateQty(v.productId, v.variantId, val);
                                }}
                                onBlur={() => {
                                  const k = callItemKey(v.productId, v.variantId);
                                  setEditingQty((prev) => {
                                    const next = { ...prev };
                                    delete next[k];
                                    return next;
                                  });
                                }}
                                className="h-7 w-14 px-1 text-center font-mono text-xs tabular-nums"
                                aria-label={isSizelessLine ? `Số lượng ${p.productName}` : `Số lượng ${p.productName} ${v.size}`}
                              />
                              <Button
                                type="button"
                                variant="outline"
                                size="icon-sm"
                                className="size-7 shrink-0"
                                disabled={v.quantity >= PURCHASING_MAX_ITEM_QUANTITY}
                                onClick={() => {
                                  const k = callItemKey(v.productId, v.variantId);
                                  setEditingQty((prev) => {
                                    const next = { ...prev };
                                    delete next[k];
                                    return next;
                                  });
                                  onUpdateQty(v.productId, v.variantId, v.quantity + 1);
                                }}
                                aria-label={isSizelessLine ? `Tăng ${p.productName}` : `Tăng ${p.productName} ${v.size}`}
                              >
                                <Plus className="size-3" />
                              </Button>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon-sm"
                                className="size-7 text-muted-foreground hover:text-destructive"
                                onClick={() => onRemoveVariant(v.productId, v.variantId)}
                                title={isSizelessLine ? `Xóa ${p.productName}` : `Xóa size ${v.size}`}
                              >
                                <Trash2 className="size-3" />
                              </Button>
                            </div>
                          </div>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}

        <Button
          type="button"
          className="w-full"
          size="lg"
          disabled={cart.length === 0 || generating}
          onClick={onGenerate}
        >
          {generating ? (
            <>
              <Loader2 className="mr-2 size-4 animate-spin" /> Đang tạo đơn gọi hàng...
            </>
          ) : (
            <>
              <Send className="mr-2 size-4" /> Gọi hàng ({summary.totalQuantity})
            </>
          )}
        </Button>
      </CardContent>
    </Card>
  );
}
