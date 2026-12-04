"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  ChevronLeft,
  ChevronRight,
  Image as ImageIcon,
  LayoutGrid,
  LogOut,
  Package,
  RefreshCw,
  Search,
  Settings,
  ShoppingCart,
  User,
  ZoomIn,
} from "lucide-react";

import { logout } from "@/lib/auth/actions";
import type { Role } from "@/lib/auth/permissions";
import type { CallItemConflict } from "@/lib/purchasing/calling-engine/server";
import {
  addItems,
  callItemKey,
  clearCart,
  getCartSummary,
  removeItem,
  removeProduct,
  updateQuantity,
} from "@/lib/purchasing/cart/index";
import {
  clearAllPurchasingDrafts,
  clearCartDraft,
  loadCartDraft,
  saveCartDraft,
} from "@/lib/purchasing/cart/storage";
import {
  createRenderedImageAsset,
  revokeRenderedImageAssets,
  type RenderedImageAsset,
} from "@/lib/purchasing/image-generator/client-files";
import type { PublicImageJobSummary } from "@/lib/purchasing/image-generator/index";
import type { PurchasingGroupWithDetails, PurchasingProductView } from "@/lib/purchasing/catalog/queries";
import type { CallItem } from "@/lib/purchasing/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { PageContainer, PageHeader } from "@/components/patterns/page-header";
import { EmptyState } from "@/components/patterns/empty-state";
import { PwaInstallCard } from "@/components/purchasing/mobile/pwa-runtime";

import { CartAndResultPanel, type GeneratedCallResult } from "./cart-and-result-panel";
import type { ImageJobRenderState } from "./rendered-images-section";
import { VariantPickerDialog } from "./variant-picker-dialog";

const IMAGE_RENDER_CONCURRENCY = 3;

export interface PurchasingUserInfo {
  displayName: string;
  email: string;
  role: Role;
}

const ROLE_LABEL: Record<Role, string> = {
  admin: "Quản trị viên",
  staff: "Nhân viên",
  viewer: "Chỉ xem",
};

export function PurchasingCallWorkspace({
  mode,
  userId,
  groups,
  initialItems,
  initialTotal,
  initialSizes,
  userInfo,
  canManageCatalog = false,
}: {
  mode: "desktop" | "mobile";
  userId: string;
  groups: PurchasingGroupWithDetails[];
  initialItems: PurchasingProductView[];
  initialTotal: number;
  initialSizes: string[];
  userInfo?: PurchasingUserInfo;
  canManageCatalog?: boolean;
}) {
  const isMobile = mode === "mobile";
  const pageSize = isMobile ? 20 : 24;

  // Catalog state (active-only)
  const [items, setItems] = useState<PurchasingProductView[]>(initialItems);
  const [total, setTotal] = useState(initialTotal);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(Math.max(1, Math.ceil(initialTotal / pageSize)));
  const [availableSizes, setAvailableSizes] = useState<string[]>(initialSizes);

  const [search, setSearch] = useState("");
  const [selectedGroupId, setSelectedGroupId] = useState("");
  const [selectedSize, setSelectedSize] = useState("");
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Cart + Draft + Result + Rendered Images state
  const [cart, setCart] = useState<CallItem[]>([]);
  const [draftHydrated, setDraftHydrated] = useState(false);
  const [conflicts, setConflicts] = useState<CallItemConflict[]>([]);
  const [result, setResult] = useState<GeneratedCallResult | null>(null);
  const [imageStates, setImageStates] = useState<Record<string, ImageJobRenderState>>({});
  const [generating, setGenerating] = useState(false);
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const renderAbortRef = useRef<AbortController | null>(null);
  const renderedAssetsRef = useRef<Map<string, RenderedImageAsset>>(new Map());
  const snapshotCartRef = useRef<CallItem[]>([]);

  // Modals & Mobile Tabs
  const [pickerProduct, setPickerProduct] = useState<PurchasingProductView | null>(null);
  const [lightboxProduct, setLightboxProduct] = useState<PurchasingProductView | null>(null);
  const [mobileTab, setMobileTab] = useState<"catalog" | "cart" | "account">("catalog");
  const [loggingOut, setLoggingOut] = useState(false);

  const isFirstFilterMount = useRef(true);
  const groupSortById = useMemo(
    () => new Map(groups.map((g) => [g.id, g.sortOrder])),
    [groups]
  );

  function showToast(msg: string) {
    setToastMsg(msg);
    setTimeout(() => {
      setToastMsg((cur) => (cur === msg ? null : cur));
    }, 2400);
  }

  // 1. Restore user-scoped localStorage draft & validate against live DB
  // Preserves any in-flight user edits (never overwrites newer quantities with stale draft data).
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      await Promise.resolve();
      if (cancelled) return;

      const saved = loadCartDraft(userId);
      setCart((prev) => (prev.length > 0 ? addItems(saved, prev) : saved));
      setDraftHydrated(true);

      if (saved.length === 0) return;

      try {
        const res = await fetch("/api/purchasing/cart/validate", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: saved.map((i) => ({
              productId: i.productId,
              variantId: i.variantId,
              quantity: i.quantity,
            })),
          }),
        });
        const data = await res.json();
        if (cancelled || !res.ok || !data.success) return;

        // Refresh valid items' display metadata while ALWAYS preserving current item.quantity
        // so concurrent user edits are never overwritten by stale validation responses.
        const refreshedByKey = new Map<string, CallItem>(
          (data.validItems as CallItem[]).map((i) => [callItemKey(i.productId, i.variantId), i])
        );
        setCart((prev) =>
          prev.map((item) => {
            const refreshed = refreshedByKey.get(callItemKey(item.productId, item.variantId));
            return refreshed ? { ...refreshed, quantity: item.quantity } : item;
          })
        );
        setConflicts((data.conflicts as CallItemConflict[]) ?? []);
      } catch {
        // Non-fatal: keep draft as-is; server will validate again on Generate
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [userId]);

  // 2. Persist draft whenever cart changes after hydration
  useEffect(() => {
    if (!draftHydrated) return;
    saveCartDraft(userId, cart);
  }, [cart, draftHydrated, userId]);

  // 3. Fetch active catalog
  const fetchProducts = useCallback(
    async (targetPage = 1, append = false) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const sp = new URLSearchParams({
          page: String(targetPage),
          pageSize: String(pageSize),
          status: "active",
          sortBy: "sort_order",
          includeSizes: "true",
        });
        if (selectedGroupId) sp.set("groupId", selectedGroupId);
        if (selectedSize) sp.set("size", selectedSize);
        if (search.trim()) sp.set("q", search.trim());

        const res = await fetch(`/api/purchasing/products?${sp.toString()}`, { cache: "no-store" });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.errorMessage || "Không tải được danh mục.");

        setItems((prev) => (append ? [...prev, ...(data.items as PurchasingProductView[])] : data.items));
        setTotal(data.total);
        setPage(data.page);
        setTotalPages(data.totalPages);
        if (Array.isArray(data.availableSizes)) setAvailableSizes(data.availableSizes);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Lỗi tải danh mục gọi hàng.");
      } finally {
        setLoading(false);
      }
    },
    [pageSize, search, selectedGroupId, selectedSize]
  );

  useEffect(() => {
    if (isFirstFilterMount.current) {
      isFirstFilterMount.current = false;
      return;
    }
    const timer = setTimeout(() => {
      void fetchProducts(1, false);
    }, 200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedGroupId, selectedSize, search]);

  const resetGeneratedResult = useCallback(() => {
    renderAbortRef.current?.abort();
    renderAbortRef.current = null;
    revokeRenderedImageAssets(renderedAssetsRef.current.values());
    renderedAssetsRef.current.clear();
    setImageStates({});
    setResult(null);
    setGenerateError(null);
  }, []);

  // Release object URLs & abort in-flight renders on unmount
  useEffect(() => {
    const assetsMap = renderedAssetsRef.current;
    return () => {
      renderAbortRef.current?.abort();
      revokeRenderedImageAssets(assetsMap.values());
      assetsMap.clear();
    };
  }, []);

  // Cart mutations — ALWAYS invalidate stale result & abort stale image renders!
  function handleAddItems(newItems: CallItem[]): boolean {
    if (newItems.length === 0) return false;
    const enriched = newItems.map((i) => ({
      ...i,
      groupSortOrder: groupSortById.get(i.groupId) ?? i.groupSortOrder,
    }));
    setCart((prev) => addItems(prev, enriched));
    resetGeneratedResult();
    const totalAdded = enriched.reduce((s, i) => s + i.quantity, 0);
    showToast(`Đã thêm ${enriched[0]?.productName ?? "sản phẩm"} (+${totalAdded}) vào giỏ.`);
    return true;
  }

  function handleUpdateQty(productId: string, variantId: string | null, qty: number) {
    setCart((prev) => updateQuantity(prev, productId, variantId, qty));
    resetGeneratedResult();
  }

  function handleRemoveVariant(productId: string, variantId: string | null) {
    setCart((prev) => removeItem(prev, productId, variantId));
    setConflicts((prev) => prev.filter((c) => !(c.productId === productId && c.variantId === variantId)));
    resetGeneratedResult();
  }

  function handleRemoveProduct(productId: string) {
    setCart((prev) => removeProduct(prev, productId));
    setConflicts((prev) => prev.filter((c) => c.productId !== productId));
    resetGeneratedResult();
  }

  function handleRemoveConflicts() {
    const badKeys = new Set(conflicts.map((c) => callItemKey(c.productId, c.variantId)));
    setCart((prev) => prev.filter((i) => !badKeys.has(callItemKey(i.productId, i.variantId))));
    setConflicts([]);
    resetGeneratedResult();
  }

  function handleClearCart() {
    setCart(clearCart());
    clearCartDraft(userId);
    setConflicts([]);
    resetGeneratedResult();
  }

  async function renderJobList(jobs: readonly PublicImageJobSummary[], cartSnapshot: readonly CallItem[]) {
    if (jobs.length === 0) return;

    renderAbortRef.current?.abort();
    const controller = new AbortController();
    renderAbortRef.current = controller;

    // Mark target jobs as rendering
    setImageStates((prev) => {
      const next = { ...prev };
      for (const j of jobs) next[j.productId] = { status: "rendering" };
      return next;
    });

    let cursor = 0;
    async function worker() {
      while (cursor < jobs.length && !controller.signal.aborted) {
        const job = jobs[cursor++];
        const productItems = cartSnapshot
          .filter((c) => c.productId === job.productId)
          .map((c) => ({ productId: c.productId, variantId: c.variantId, quantity: c.quantity }));

        try {
          const res = await fetch("/api/purchasing/generate-images", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            signal: controller.signal,
            body: JSON.stringify({
              productId: job.productId,
              items: productItems,
              expectedSizeSummary: job.sizeSummary,
            }),
          });

          if (!res.ok) {
            const errJson = await res.json().catch(() => null);
            throw new Error(errJson?.errorMessage || `Lỗi sinh ảnh (HTTP ${res.status}).`);
          }

          const blob = await res.blob();
          if (controller.signal.aborted) return;

          const headerName = res.headers.get("X-Purchasing-File-Name");
          const fileName = headerName ? decodeURIComponent(headerName) : job.fileName;
          const asset = createRenderedImageAsset({
            productId: job.productId,
            groupCode: job.groupCode,
            productName: job.productName,
            sizeSummary: job.sizeSummary,
            fileName,
            blob,
          });

          // Revoke previous asset for this productId if retrying
          const prevAsset = renderedAssetsRef.current.get(job.productId);
          if (prevAsset) revokeRenderedImageAssets([prevAsset]);
          renderedAssetsRef.current.set(job.productId, asset);

          setImageStates((prev) => ({ ...prev, [job.productId]: { status: "done", asset } }));
        } catch (err) {
          if (controller.signal.aborted) return;
          setImageStates((prev) => ({
            ...prev,
            [job.productId]: {
              status: "error",
              errorMessage: err instanceof Error ? err.message : "Không thể sinh ảnh.",
            },
          }));
        }
      }
    }

    const count = Math.min(IMAGE_RENDER_CONCURRENCY, jobs.length);
    await Promise.all(Array.from({ length: count }, () => worker()));
  }

  async function handleGenerate() {
    if (generating || cart.length === 0) return;
    setGenerating(true);
    setGenerateError(null);
    const currentSnapshot = [...cart];

    try {
      const res = await fetch("/api/purchasing/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: currentSnapshot.map((i) => ({
            productId: i.productId,
            variantId: i.variantId,
            quantity: i.quantity,
          })),
        }),
      });
      const data = await res.json();
      if (res.status === 409 && Array.isArray(data.conflicts)) {
        setConflicts(data.conflicts);
        setGenerateError(data.errorMessage || "Một số mục trong giỏ không còn khả dụng.");
        return;
      }
      if (!res.ok || !data.success) {
        throw new Error(data.errorMessage || "Không thể sinh đơn gọi hàng.");
      }

      // Reset previous assets before storing new snapshot
      revokeRenderedImageAssets(renderedAssetsRef.current.values());
      renderedAssetsRef.current.clear();
      snapshotCartRef.current = currentSnapshot;
      setConflicts([]);

      const jobs: PublicImageJobSummary[] = data.imageJobs ?? [];
      const initStates: Record<string, ImageJobRenderState> = {};
      for (const j of jobs) initStates[j.productId] = { status: "idle" };
      setImageStates(initStates);

      setResult({
        text: data.text,
        summary: data.summary,
        imageJobs: jobs,
      });

      // Kick off asynchronous concurrency-limited image rendering right away
      void renderJobList(jobs, currentSnapshot);
    } catch (err) {
      setGenerateError(err instanceof Error ? err.message : "Lỗi sinh đơn gọi hàng.");
    } finally {
      setGenerating(false);
    }
  }

  function handleRetryImage(productId: string) {
    if (!result) return;
    const job = result.imageJobs.find((j) => j.productId === productId);
    if (!job) return;
    void renderJobList([job], snapshotCartRef.current);
  }

  function handleRetryAllFailedImages() {
    if (!result) return;
    const failedJobs = result.imageJobs.filter((j) => imageStates[j.productId]?.status === "error");
    if (failedJobs.length === 0) return;
    void renderJobList(failedJobs, snapshotCartRef.current);
  }

  // Qty per product currently in cart (for badge on product cards)
  const inCartQtyByProduct = useMemo(() => {
    const m = new Map<string, number>();
    for (const i of cart) {
      m.set(i.productId, (m.get(i.productId) ?? 0) + i.quantity);
    }
    return m;
  }, [cart]);

  const summary = getCartSummary(cart);

  async function handleSafeLogout() {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      resetGeneratedResult();
      clearAllPurchasingDrafts();
      await logout();
    } finally {
      setLoggingOut(false);
    }
  }

  const catalogSection = (
    <div className={`space-y-3 ${isMobile ? "pb-28" : ""}`}>
      {/* Search + Size Filter */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-0 flex-1 basis-40">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm tên phân loại hoặc mã nhóm..."
            className={isMobile ? "h-10 pl-9 text-sm" : "pl-9"}
          />
        </div>
        <select
          aria-label="Lọc theo kích thước"
          value={selectedSize}
          onChange={(e) => setSelectedSize(e.target.value)}
          className={`${isMobile ? "h-10" : "h-9"} rounded-md border bg-background px-2.5 text-sm`}
        >
          <option value="">Tất cả size</option>
          {availableSizes.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
      </div>

      {/* Group pills (horizontal scroll on mobile, wrap on desktop) */}
      <div
        className={
          isMobile
            ? "flex gap-1.5 overflow-x-auto pb-1 -mx-1 px-1"
            : "flex flex-wrap gap-1.5"
        }
      >
        <Button
          type="button"
          size="sm"
          variant={selectedGroupId === "" ? "default" : "outline"}
          className="shrink-0 h-8 text-xs"
          onClick={() => setSelectedGroupId("")}
        >
          Tất cả nhóm
        </Button>
        {groups.map((g) => (
          <Button
            key={g.id}
            type="button"
            size="sm"
            variant={selectedGroupId === g.id ? "default" : "outline"}
            className="shrink-0 h-8 font-mono text-xs"
            onClick={() => setSelectedGroupId(g.id)}
          >
            {g.code}
            <span className="ml-1 opacity-70">({g.activeProductCount})</span>
          </Button>
        ))}
      </div>

      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span>Tìm thấy {total} mẫu đang hoạt động</span>
        {toastMsg && (
          <span role="status" className="font-medium text-emerald-700 dark:text-emerald-400">
            {toastMsg}
          </span>
        )}
      </div>

      {/* Product Grid */}
      {errorMsg ? (
        <Card className="border-destructive/40">
          <CardContent className="flex items-center justify-between gap-3 py-6">
            <p className="text-sm text-destructive">{errorMsg}</p>
            <Button variant="outline" size="sm" onClick={() => void fetchProducts(1, false)}>
              <RefreshCw className="mr-1.5 size-4" /> Thử lại
            </Button>
          </CardContent>
        </Card>
      ) : loading && items.length === 0 ? (
        <div className={`grid gap-3 ${isMobile ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4"}`}>
          {Array.from({ length: 8 }).map((_, i) => (
            <Skeleton key={i} className="h-56 w-full rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={ImageIcon}
          title="Không có mẫu phù hợp"
          description="Thử chọn nhóm khác, xóa bộ lọc kích thước hoặc đổi từ khóa tìm kiếm."
        />
      ) : (
        <>
          <div className={`grid gap-3 ${isMobile ? "grid-cols-2" : "grid-cols-2 sm:grid-cols-3 xl:grid-cols-4"}`}>
            {items.map((p) => {
              const qtyInCart = inCartQtyByProduct.get(p.id) ?? 0;
              return (
                <Card
                  key={p.id}
                  className={`group overflow-hidden transition-all cursor-pointer hover:border-primary/50 ${
                    qtyInCart > 0 ? "ring-2 ring-primary" : ""
                  }`}
                  onClick={() => setPickerProduct(p)}
                >
                  <div className="relative aspect-square bg-white">
                    {qtyInCart > 0 && (
                      <Badge className="absolute top-2 left-2 z-10 px-2 py-0.5 text-xs shadow">
                        Trong giỏ: {qtyInCart}
                      </Badge>
                    )}
                    {p.thumbnailUrl ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={p.thumbnailUrl}
                          alt={p.name}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-contain"
                        />
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setLightboxProduct(p);
                          }}
                          title="Xem ảnh lớn"
                          className="absolute right-2 bottom-2 rounded-md bg-black/55 p-1.5 text-white hover:bg-black/75"
                        >
                          <ZoomIn className="size-3.5" />
                        </button>
                      </>
                    ) : (
                      <div className="flex h-full w-full items-center justify-center bg-muted text-muted-foreground/40">
                        <ImageIcon className="size-7" />
                      </div>
                    )}
                  </div>
                  <CardContent className="space-y-1.5 p-2.5">
                    <Badge variant="secondary" className="font-mono text-[10px]">
                      {p.groupCode}
                    </Badge>
                    <div className="line-clamp-2 min-h-[2.25rem] text-sm font-medium break-words" title={p.name}>
                      {p.name}
                    </div>
                    <div className="flex flex-wrap gap-1">
                      {p.variants.slice(0, 3).map((v) => (
                        <Badge key={v.id} variant="outline" className="px-1.5 py-0 text-[10px]">
                          {v.size}
                        </Badge>
                      ))}
                      {p.variants.length > 3 && (
                        <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                          +{p.variants.length - 3}
                        </Badge>
                      )}
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>

          {/* Pagination (Desktop) / Load More (Mobile) */}
          {totalPages > 1 && (
            isMobile ? (
              page < totalPages && (
                <div className="pt-2 text-center">
                  <Button
                    variant="outline"
                    disabled={loading}
                    onClick={() => void fetchProducts(page + 1, true)}
                  >
                    {loading ? "Đang tải..." : `Tải thêm (${items.length}/${total})`}
                  </Button>
                </div>
              )
            ) : (
              <div className="flex items-center justify-between pt-2">
                <span className="text-xs text-muted-foreground">
                  Trang {page} / {totalPages}
                </span>
                <div className="flex items-center gap-1.5">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page <= 1 || loading}
                    onClick={() => void fetchProducts(page - 1, false)}
                  >
                    <ChevronLeft className="mr-1 size-4" /> Trước
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={page >= totalPages || loading}
                    onClick={() => void fetchProducts(page + 1, false)}
                  >
                    Sau <ChevronRight className="ml-1 size-4" />
                  </Button>
                </div>
              </div>
            )
          )}
        </>
      )}
    </div>
  );

  const cartPanelElement = (
    <CartAndResultPanel
      mode={mode}
      cart={cart}
      conflicts={conflicts}
      result={result}
      imageStates={imageStates}
      generating={generating}
      generateError={generateError}
      onUpdateQty={handleUpdateQty}
      onRemoveVariant={handleRemoveVariant}
      onRemoveProduct={handleRemoveProduct}
      onRemoveConflicts={handleRemoveConflicts}
      onClearCart={handleClearCart}
      onGenerate={() => void handleGenerate()}
      onRetryImage={handleRetryImage}
      onRetryAllFailedImages={handleRetryAllFailedImages}
      onBackToEdit={resetGeneratedResult}
      onStartNewOrder={handleClearCart}
    />
  );

  if (isMobile) {
    return (
      <div className="flex min-h-dvh flex-col">
        {/* Compact Mobile Top Bar */}
        <header className="sticky top-0 z-30 flex items-center justify-between gap-2 border-b bg-background/95 px-3 py-2.5 backdrop-blur supports-[backdrop-filter]:bg-background/85">
          <div className="flex items-center gap-2 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src="/icons/purchasing/icon-192.png"
              alt="CONGTRANGBEDDING"
              className="size-7 shrink-0 rounded-md border"
            />
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold leading-tight">
                {mobileTab === "catalog"
                  ? "Gọi hàng"
                  : mobileTab === "cart"
                    ? result
                      ? "Kết quả gọi hàng"
                      : "Giỏ gọi hàng"
                    : "Cá nhân"}
              </h1>
              <p className="truncate text-[11px] text-muted-foreground">
                CONGTRANGBEDDING
              </p>
            </div>
          </div>

          {mobileTab === "catalog" && summary.totalQuantity > 0 && (
            <Button
              type="button"
              size="sm"
              className="h-9 shrink-0 gap-1.5 px-3 text-xs font-semibold"
              onClick={() => setMobileTab("cart")}
            >
              <ShoppingCart className="size-3.5" />
              <span>{result ? "Kết quả" : `Giỏ (${summary.totalQuantity})`}</span>
            </Button>
          )}
        </header>

        {/* Active Tab Content */}
        <div className="flex-1 px-3 pt-3">
          {mobileTab === "catalog" && catalogSection}

          {mobileTab === "cart" && (
            <div className="pb-28">
              {cartPanelElement}
            </div>
          )}

          {mobileTab === "account" && (
            <div className="space-y-3 pb-28">
              <Card>
                <CardContent className="space-y-3 p-4">
                  <div className="flex items-center gap-3">
                    <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                      <User className="size-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-sm font-semibold">
                        {userInfo?.displayName || "Người dùng"}
                      </div>
                      {userInfo?.email && (
                        <div className="truncate text-xs text-muted-foreground">
                          {userInfo.email}
                        </div>
                      )}
                      {userInfo?.role && (
                        <Badge variant="secondary" className="mt-1 text-[10px]">
                          {ROLE_LABEL[userInfo.role]}
                        </Badge>
                      )}
                    </div>
                  </div>
                </CardContent>
              </Card>

              <PwaInstallCard />

              <Card>
                <CardContent className="space-y-2 p-3">
                  <Link
                    href="/apps"
                    className="flex min-h-11 w-full items-center rounded-md border bg-background px-3 text-sm font-medium transition-colors hover:bg-accent"
                  >
                    <LayoutGrid className="mr-2 size-4" /> Mở App Hub (tất cả ứng dụng)
                  </Link>
                  {canManageCatalog && (
                    <Link
                      href="/apps/purchasing"
                      className="flex min-h-11 w-full items-center rounded-md border bg-background px-3 text-sm font-medium transition-colors hover:bg-accent"
                    >
                      <Settings className="mr-2 size-4" /> Quản trị danh mục Gọi hàng
                    </Link>
                  )}
                  <Button
                    type="button"
                    variant="destructive"
                    className="min-h-11 w-full justify-start text-sm"
                    disabled={loggingOut}
                    onClick={() => void handleSafeLogout()}
                    data-testid="purchasing-mobile-logout-btn"
                  >
                    <LogOut className="mr-2 size-4" />
                    {loggingOut ? "Đang đăng xuất..." : "Đăng xuất"}
                  </Button>
                </CardContent>
              </Card>
            </div>
          )}
        </div>

        {/* Fixed 3-item Mobile Bottom Navigation with safe-area-inset-bottom */}
        <nav
          aria-label="Điều hướng gọi hàng"
          data-testid="purchasing-mobile-bottom-nav"
          className="fixed right-0 bottom-0 left-0 z-40 border-t bg-background/95 backdrop-blur supports-[backdrop-filter]:bg-background/90"
          style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
        >
          <div className="mx-auto grid max-w-2xl grid-cols-3">
            <button
              type="button"
              onClick={() => setMobileTab("catalog")}
              data-testid="mobile-nav-catalog"
              aria-current={mobileTab === "catalog" ? "page" : undefined}
              className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                mobileTab === "catalog" ? "text-primary" : "text-muted-foreground"
              }`}
            >
              <Package className="size-5" />
              <span>Danh mục</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileTab("cart")}
              data-testid="mobile-nav-cart"
              aria-current={mobileTab === "cart" ? "page" : undefined}
              className={`relative flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                mobileTab === "cart" ? "text-primary" : "text-muted-foreground"
              }`}
            >
              <span className="relative">
                <ShoppingCart className="size-5" />
                {summary.totalQuantity > 0 && (
                  <span className="absolute -top-1.5 -right-3 flex h-4 min-w-4 items-center justify-center rounded-full bg-primary px-1 text-[10px] font-bold text-primary-foreground tabular-nums">
                    {summary.totalQuantity > 99 ? "99+" : summary.totalQuantity}
                  </span>
                )}
              </span>
              <span>Giỏ gọi hàng</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileTab("account")}
              data-testid="mobile-nav-account"
              aria-current={mobileTab === "account" ? "page" : undefined}
              className={`flex min-h-14 flex-col items-center justify-center gap-0.5 text-[11px] font-medium transition-colors ${
                mobileTab === "account" ? "text-primary" : "text-muted-foreground"
              }`}
            >
              <User className="size-5" />
              <span>Cá nhân</span>
            </button>
          </div>
        </nav>

        {/* Multi-size Variant Picker */}
        <VariantPickerDialog
          key={pickerProduct?.id ?? "closed"}
          product={pickerProduct}
          cart={cart}
          onClose={() => setPickerProduct(null)}
          onAddItems={handleAddItems}
        />

        {/* Full-size Image Lightbox */}
        <Dialog open={Boolean(lightboxProduct)} onOpenChange={(open) => !open && setLightboxProduct(null)}>
          <DialogContent className="sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>
                {lightboxProduct?.groupCode} — {lightboxProduct?.name}
              </DialogTitle>
            </DialogHeader>
            {lightboxProduct?.originalUrl && (
              <div className="flex max-h-[70vh] items-center justify-center overflow-hidden rounded-lg bg-muted/30 p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={lightboxProduct.originalUrl}
                  alt={lightboxProduct.name}
                  className="max-h-[65vh] w-auto object-contain"
                />
              </div>
            )}
          </DialogContent>
        </Dialog>
      </div>
    );
  }

  return (
    <PageContainer>
      <PageHeader
        title="Tạo đơn gọi hàng"
        description="Chọn mẫu, nhập số lượng theo từng kích thước và sinh text gọi hàng chuẩn định dạng."
      />

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px] items-start">
        <div>{catalogSection}</div>
        <div className="lg:sticky lg:top-4">{cartPanelElement}</div>
      </div>

      {/* Multi-size Variant Picker */}
      <VariantPickerDialog
        key={pickerProduct?.id ?? "closed"}
        product={pickerProduct}
        cart={cart}
        onClose={() => setPickerProduct(null)}
        onAddItems={handleAddItems}
      />

      {/* Full-size Image Lightbox */}
      <Dialog open={Boolean(lightboxProduct)} onOpenChange={(open) => !open && setLightboxProduct(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {lightboxProduct?.groupCode} — {lightboxProduct?.name}
            </DialogTitle>
          </DialogHeader>
          {lightboxProduct?.originalUrl && (
            <div className="flex max-h-[70vh] items-center justify-center overflow-hidden rounded-lg bg-muted/30 p-2">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightboxProduct.originalUrl}
                alt={lightboxProduct.name}
                className="max-h-[65vh] w-auto object-contain"
              />
            </div>
          )}
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
