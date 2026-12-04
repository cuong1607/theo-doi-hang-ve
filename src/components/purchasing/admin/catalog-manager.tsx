"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FolderUp,
  Image as ImageIcon,
  LayoutGrid,
  List,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  ZoomIn,
} from "lucide-react";

import type { PurchasingGroupWithDetails, PurchasingProductView } from "@/lib/purchasing/catalog/queries";
import { normalizeSize, parseSizesInput } from "@/lib/purchasing/catalog/normalizers";
import type { ProductSizeMode } from "@/lib/purchasing/types";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageContainer, PageHeader } from "@/components/patterns/page-header";
import { EmptyState } from "@/components/patterns/empty-state";

interface VariantDraft {
  size: string;
  displaySize: string;
  sortOrder: number;
  isActive: boolean;
}

type BulkMode =
  | "hide"
  | "activate"
  | "add_sizes"
  | "hide_sizes"
  | "apply_group_default_sizes"
  | "replace_sizes"
  | "move_group";

export function PurchasingCatalogManager({
  groups,
  initialItems,
  initialTotal,
  initialSizes,
}: {
  groups: PurchasingGroupWithDetails[];
  initialItems: PurchasingProductView[];
  initialTotal: number;
  initialSizes: string[];
}) {
  const [items, setItems] = useState<PurchasingProductView[]>(initialItems);
  const [total, setTotal] = useState(initialTotal);
  const [page, setPage] = useState(1);
  const pageSize = 24;
  const [totalPages, setTotalPages] = useState(Math.max(1, Math.ceil(initialTotal / pageSize)));
  const [availableSizes, setAvailableSizes] = useState<string[]>(initialSizes);

  // Filters
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");
  const [search, setSearch] = useState("");
  const [groupId, setGroupId] = useState("");
  const [sizeFilter, setSizeFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState<"active" | "inactive" | "all">("active");
  const [sortBy, setSortBy] = useState<"sort_order" | "name" | "updated_at">("sort_order");

  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "error"; text: string } | null>(null);

  // Selection for bulk actions
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Lightbox
  const [lightboxProduct, setLightboxProduct] = useState<PurchasingProductView | null>(null);

  // Create / Edit Product Dialog
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editing, setEditing] = useState<PurchasingProductView | null>(null);
  const [formGroupId, setFormGroupId] = useState(groups[0]?.id ?? "");
  const [formName, setFormName] = useState("");
  const [formSortOrder, setFormSortOrder] = useState("0");
  const [formIsActive, setFormIsActive] = useState(true);
  const [formSizeMode, setFormSizeMode] = useState<ProductSizeMode>("inherit");
  const [formVariants, setFormVariants] = useState<VariantDraft[]>([]);
  const [newSize, setNewSize] = useState("");
  const [newDisplaySize, setNewDisplaySize] = useState("");
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [previewObjectUrl, setPreviewObjectUrl] = useState<string | null>(null);
  const [savingProduct, setSavingProduct] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // Bulk Action Dialog
  const [bulkMode, setBulkMode] = useState<BulkMode | null>(null);
  const [bulkSizesText, setBulkSizesText] = useState("");
  const [bulkTargetGroupId, setBulkTargetGroupId] = useState(groups[0]?.id ?? "");
  const [runningBulk, setRunningBulk] = useState(false);

  const isFirstMount = useRef(true);

  const fetchProducts = useCallback(
    async (targetPage = page) => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const sp = new URLSearchParams({
          page: String(targetPage),
          pageSize: String(pageSize),
          status: statusFilter,
          sortBy,
          includeSizes: "true",
        });
        if (groupId) sp.set("groupId", groupId);
        if (sizeFilter) sp.set("size", sizeFilter);
        if (search.trim()) sp.set("q", search.trim());

        const res = await fetch(`/api/purchasing/products?${sp.toString()}`, { cache: "no-store" });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.errorMessage || "Không tải được danh mục.");

        setItems(data.items);
        setTotal(data.total);
        setPage(data.page);
        setTotalPages(data.totalPages);
        if (Array.isArray(data.availableSizes)) setAvailableSizes(data.availableSizes);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : "Lỗi tải danh mục.");
      } finally {
        setLoading(false);
      }
    },
    [groupId, page, pageSize, search, sizeFilter, sortBy, statusFilter]
  );

  useEffect(() => {
    if (isFirstMount.current) {
      isFirstMount.current = false;
      return;
    }
    const timer = setTimeout(() => {
      void fetchProducts(1);
    }, 220);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, sizeFilter, statusFilter, sortBy, search]);

  useEffect(() => {
    return () => {
      if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    };
  }, [previewObjectUrl]);

  function selectFile(file: File | null) {
    if (previewObjectUrl) URL.revokeObjectURL(previewObjectUrl);
    setSelectedFile(file);
    setPreviewObjectUrl(file ? URL.createObjectURL(file) : null);
  }

  function applyGroupDefaultsToForm(gid: string) {
    const g = groups.find((x) => x.id === gid);
    if (!g) return;
    setFormVariants(
      g.defaultSizes
        .filter((s) => s.isActive)
        .map((s) => ({
          size: s.size,
          displaySize: s.displaySize,
          sortOrder: s.sortOrder,
          isActive: true,
        }))
    );
  }

  function openCreateDialog() {
    const defaultGid = groupId || groups[0]?.id || "";
    const grp = groups.find((x) => x.id === defaultGid);
    const hasDefaults = Boolean(grp && grp.defaultSizes.some((s) => s.isActive));
    setEditing(null);
    setFormGroupId(defaultGid);
    setFormName("");
    setFormSortOrder("0");
    setFormIsActive(true);
    setFormSizeMode(hasDefaults ? "inherit" : "none");
    setNewSize("");
    setNewDisplaySize("");
    setSaveError(null);
    selectFile(null);
    if (hasDefaults) applyGroupDefaultsToForm(defaultGid);
    else setFormVariants([]);
    setDialogOpen(true);
  }

  function openEditDialog(p: PurchasingProductView) {
    setEditing(p);
    setFormGroupId(p.groupId);
    setFormName(p.name);
    setFormSortOrder(String(p.sortOrder));
    setFormIsActive(p.isActive);
    setFormSizeMode(p.sizeMode);
    setFormVariants(
      p.variants.map((v) => ({
        size: v.size,
        displaySize: v.displaySize,
        sortOrder: v.sortOrder,
        isActive: v.isActive,
      }))
    );
    setNewSize("");
    setNewDisplaySize("");
    setSaveError(null);
    selectFile(null);
    setDialogOpen(true);
  }

  function addVariantToForm() {
    const normalized = normalizeSize(newSize);
    if (!normalized) return;
    if (formVariants.some((v) => v.size === normalized)) {
      setSaveError(`Kích thước "${normalized}" đã tồn tại trong mẫu này.`);
      return;
    }
    setSaveError(null);
    setFormVariants((prev) => [
      ...prev,
      {
        size: normalized,
        displaySize: newDisplaySize.trim() || normalized,
        sortOrder: (prev.length + 1) * 10,
        isActive: true,
      },
    ]);
    setNewSize("");
    setNewDisplaySize("");
  }

  async function handleSaveProduct(e: React.FormEvent) {
    e.preventDefault();
    setSavingProduct(true);
    setSaveError(null);
    try {
      const fd = new FormData();
      fd.set("groupId", formGroupId);
      fd.set("name", formName.trim());
      fd.set("sortOrder", String(Number(formSortOrder) || 0));
      fd.set("isActive", String(formIsActive));
      fd.set("sizeMode", formSizeMode);
      fd.set("useGroupDefaultSizes", String(formSizeMode === "inherit"));
      fd.set("sizesJson", JSON.stringify(formSizeMode === "none" ? [] : formVariants));
      if (selectedFile) fd.set("image", selectedFile);

      const url = editing ? `/api/purchasing/products/${editing.id}` : "/api/purchasing/products";
      const method = editing ? "PATCH" : "POST";

      const res = await fetch(url, { method, body: fd });
      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.errorMessage || "Không thể lưu mẫu sản phẩm.");
      }

      setDialogOpen(false);
      selectFile(null);
      setFeedback({
        type: "ok",
        text: editing ? `Đã cập nhật mẫu "${formName.trim()}".` : `Đã thêm mẫu "${formName.trim()}".`,
      });
      await fetchProducts(page);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : "Lỗi lưu mẫu sản phẩm.");
    } finally {
      setSavingProduct(false);
    }
  }

  async function handleQuickToggleProduct(p: PurchasingProductView) {
    setFeedback(null);
    try {
      const res = await fetch(`/api/purchasing/products/${p.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !p.isActive }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.errorMessage || "Lỗi cập nhật trạng thái.");
      setFeedback({
        type: "ok",
        text: !p.isActive ? `Đã kích hoạt lại mẫu "${p.name}".` : `Đã ẩn mẫu "${p.name}".`,
      });
      await fetchProducts(page);
    } catch (err) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Có lỗi xảy ra." });
    }
  }

  function toggleSelect(id: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleSelectAllPage() {
    const pageIds = items.map((i) => i.id);
    const allSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of pageIds) {
        if (allSelected) next.delete(id);
        else next.add(id);
      }
      return next;
    });
  }

  async function executeBulkAction() {
    if (!bulkMode || selectedIds.size === 0) return;
    setRunningBulk(true);
    setFeedback(null);
    try {
      const productIds = Array.from(selectedIds);
      let body: Record<string, unknown> = { action: bulkMode, productIds };
      if (bulkMode === "add_sizes" || bulkMode === "replace_sizes") {
        body = { ...body, sizes: parseSizesInput(bulkSizesText) };
      } else if (bulkMode === "hide_sizes") {
        body = { ...body, sizes: parseSizesInput(bulkSizesText).map((s) => s.size) };
      } else if (bulkMode === "move_group") {
        body = { ...body, targetGroupId: bulkTargetGroupId };
      }

      const res = await fetch("/api/purchasing/products/bulk", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.errorMessage || "Thao tác hàng loạt thất bại.");

      const r = data.result;
      const failText =
        r.failed?.length > 0
          ? ` (${r.failed.length} mẫu bị lỗi/trùng: ${r.failed
              .slice(0, 3)
              .map((f: { productName?: string; reason: string }) => `${f.productName ?? ""}: ${f.reason}`)
              .join("; ")})`
          : "";
      setFeedback({
        type: r.failed?.length > 0 && r.succeededCount === 0 ? "error" : "ok",
        text: `Hoàn tất: ${r.succeededCount}/${r.requestedCount} mẫu thành công.${failText}`,
      });
      setBulkMode(null);
      setBulkSizesText("");
      setSelectedIds(new Set());
      await fetchProducts(page);
    } catch (err) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Có lỗi xảy ra." });
    } finally {
      setRunningBulk(false);
    }
  }

  return (
    <PageContainer>
      <PageHeader
        title="Danh mục mẫu phân loại"
        description="Quản lý ảnh gốc, thumbnail, kích thước riêng và thao tác hàng loạt trên mẫu phân loại."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Link href="/apps/purchasing/import">
              <Button variant="outline">
                <FolderUp className="mr-1.5 size-4" /> Import thư mục
              </Button>
            </Link>
            <Button onClick={openCreateDialog} disabled={groups.length === 0}>
              <Plus className="mr-1.5 size-4" /> Thêm mẫu
            </Button>
          </div>
        }
      />

      {feedback && (
        <div
          role="status"
          className={`rounded-lg border px-3 py-2 text-sm ${
            feedback.type === "ok"
              ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/50 dark:text-emerald-300"
              : "border-destructive/30 bg-destructive/10 text-destructive"
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* Filter & View bar */}
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1 max-w-xs">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm tên mẫu hoặc mã nhóm..."
            className="pl-9"
          />
        </div>

        <select
          aria-label="Lọc theo nhóm"
          value={groupId}
          onChange={(e) => setGroupId(e.target.value)}
          className="h-9 rounded-md border bg-background px-2.5 text-sm"
        >
          <option value="">Tất cả nhóm</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>
              {g.code} ({g.productCount})
            </option>
          ))}
        </select>

        <select
          aria-label="Lọc theo kích thước"
          value={sizeFilter}
          onChange={(e) => setSizeFilter(e.target.value)}
          className="h-9 rounded-md border bg-background px-2.5 text-sm"
        >
          <option value="">Tất cả kích thước</option>
          {availableSizes.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <select
          aria-label="Lọc theo trạng thái"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as "active" | "inactive" | "all")}
          className="h-9 rounded-md border bg-background px-2.5 text-sm"
        >
          <option value="active">Đang hoạt động</option>
          <option value="inactive">Đang ẩn</option>
          <option value="all">Tất cả trạng thái</option>
        </select>

        <select
          aria-label="Sắp xếp"
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value as "sort_order" | "name" | "updated_at")}
          className="h-9 rounded-md border bg-background px-2.5 text-sm"
        >
          <option value="sort_order">Theo nhóm & thứ tự</option>
          <option value="name">Theo tên A–Z</option>
          <option value="updated_at">Mới cập nhật</option>
        </select>

        <div className="ml-auto flex items-center gap-1 rounded-md border p-0.5">
          <Button
            type="button"
            variant={viewMode === "grid" ? "secondary" : "ghost"}
            size="icon-sm"
            onClick={() => setViewMode("grid")}
            title="Chế độ lưới"
          >
            <LayoutGrid className="size-4" />
          </Button>
          <Button
            type="button"
            variant={viewMode === "table" ? "secondary" : "ghost"}
            size="icon-sm"
            onClick={() => setViewMode("table")}
            title="Chế độ bảng"
          >
            <List className="size-4" />
          </Button>
        </div>
      </div>

      {/* Bulk actions bar */}
      {selectedIds.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2 text-sm">
          <span className="inline-flex items-center gap-1.5 font-medium">
            <CheckSquare className="size-4 text-primary" /> Đã chọn {selectedIds.size} mẫu
          </span>
          <div className="flex flex-wrap items-center gap-1.5 ml-auto">
            <Button size="sm" variant="outline" onClick={() => setBulkMode("activate")}>
              Kích hoạt
            </Button>
            <Button size="sm" variant="outline" onClick={() => setBulkMode("hide")}>
              Ẩn
            </Button>
            <Button size="sm" variant="outline" onClick={() => setBulkMode("add_sizes")}>
              Thêm size
            </Button>
            <Button size="sm" variant="outline" onClick={() => setBulkMode("hide_sizes")}>
              Ẩn size
            </Button>
            <Button size="sm" variant="outline" onClick={() => setBulkMode("apply_group_default_sizes")}>
              Áp dụng size nhóm
            </Button>
            <Button size="sm" variant="outline" onClick={() => setBulkMode("replace_sizes")}>
              Thay thế size
            </Button>
            <Button size="sm" variant="outline" onClick={() => setBulkMode("move_group")}>
              Chuyển nhóm
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelectedIds(new Set())}>
              Bỏ chọn
            </Button>
          </div>
        </div>
      )}

      {/* Error / Loading / Empty / Content */}
      {errorMsg ? (
        <Card className="border-destructive/40">
          <CardContent className="flex items-center justify-between gap-3 py-6">
            <p className="text-sm text-destructive">{errorMsg}</p>
            <Button variant="outline" size="sm" onClick={() => void fetchProducts(page)}>
              <RefreshCw className="mr-1.5 size-4" /> Thử lại
            </Button>
          </CardContent>
        </Card>
      ) : loading ? (
        <div className="grid gap-4 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
          {Array.from({ length: 12 }).map((_, i) => (
            <Skeleton key={i} className="h-64 w-full rounded-xl" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={ImageIcon}
          title="Chưa có mẫu phân loại nào"
          description="Thêm mẫu mới hoặc dùng Import hàng loạt để nhập thư mục ảnh sản phẩm."
        />
      ) : viewMode === "grid" ? (
        <>
          <div className="flex items-center justify-between text-xs text-muted-foreground">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={items.length > 0 && items.every((i) => selectedIds.has(i.id))}
                onChange={toggleSelectAllPage}
              />
              Chọn tất cả trang này ({items.length})
            </label>
            <span>Tổng {total} mẫu</span>
          </div>

          <div className="grid gap-4 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6">
            {items.map((p) => {
              const checked = selectedIds.has(p.id);
              const activeVariants = p.variants.filter((v) => v.isActive);
              return (
                <Card
                  key={p.id}
                  className={`overflow-hidden transition-all ${checked ? "ring-2 ring-primary" : ""} ${!p.isActive ? "opacity-65" : ""}`}
                >
                  <div className="relative aspect-square bg-muted">
                    <input
                      type="checkbox"
                      aria-label={`Chọn ${p.name}`}
                      checked={checked}
                      onChange={() => toggleSelect(p.id)}
                      className="absolute top-2 left-2 z-10 size-4 cursor-pointer accent-primary"
                    />
                    {p.thumbnailUrl ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={p.thumbnailUrl}
                          alt={p.name}
                          loading="lazy"
                          decoding="async"
                          className="h-full w-full object-contain bg-white"
                        />
                        <button
                          type="button"
                          onClick={() => setLightboxProduct(p)}
                          title="Xem ảnh lớn"
                          className="absolute right-2 bottom-2 rounded-md bg-black/55 p-1.5 text-white transition hover:bg-black/75"
                        >
                          <ZoomIn className="size-3.5" />
                        </button>
                      </>
                    ) : (
                      <div className="flex h-full w-full flex-col items-center justify-center gap-1 text-xs text-muted-foreground">
                        <ImageIcon className="size-6 opacity-40" />
                        <span>Chưa có ảnh</span>
                      </div>
                    )}
                  </div>
                  <CardContent className="space-y-2 p-3">
                    <div className="flex items-center justify-between gap-1">
                      <Badge variant="secondary" className="font-mono text-[10px]">
                        {p.groupCode}
                      </Badge>
                      {!p.isActive && (
                        <Badge variant="outline" className="text-[10px]">
                          Ẩn
                        </Badge>
                      )}
                    </div>
                    <div className="line-clamp-2 min-h-[2.25rem] text-sm font-medium break-words" title={p.name}>
                      {p.name}
                    </div>
                    <div className="flex flex-wrap gap-1 min-h-[1.5rem]">
                      {activeVariants.length === 0 ? (
                        <span className="text-[11px] text-muted-foreground">Chưa có size</span>
                      ) : (
                        activeVariants.slice(0, 4).map((v) => (
                          <Badge key={v.id} variant="outline" className="px-1.5 py-0 text-[10px]">
                            {v.displaySize}
                          </Badge>
                        ))
                      )}
                      {activeVariants.length > 4 && (
                        <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
                          +{activeVariants.length - 4}
                        </Badge>
                      )}
                    </div>
                    <div className="flex items-center justify-end gap-1 pt-1 border-t">
                      <Button variant="ghost" size="icon-sm" onClick={() => openEditDialog(p)} title="Sửa mẫu">
                        <Pencil className="size-3.5" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        onClick={() => void handleQuickToggleProduct(p)}
                        title={p.isActive ? "Ẩn mẫu" : "Kích hoạt lại"}
                      >
                        {p.isActive ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </>
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">
                      <input
                        type="checkbox"
                        checked={items.length > 0 && items.every((i) => selectedIds.has(i.id))}
                        onChange={toggleSelectAllPage}
                      />
                    </TableHead>
                    <TableHead className="w-16">Ảnh</TableHead>
                    <TableHead>Tên phân loại</TableHead>
                    <TableHead className="w-28">Nhóm</TableHead>
                    <TableHead>Kích thước</TableHead>
                    <TableHead className="w-20 text-right">Thứ tự</TableHead>
                    <TableHead className="w-28">Trạng thái</TableHead>
                    <TableHead className="w-28 text-right">Thao tác</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((p) => (
                    <TableRow key={p.id} className={!p.isActive ? "opacity-65" : undefined}>
                      <TableCell>
                        <input
                          type="checkbox"
                          checked={selectedIds.has(p.id)}
                          onChange={() => toggleSelect(p.id)}
                        />
                      </TableCell>
                      <TableCell>
                        {p.thumbnailUrl ? (
                          <button type="button" onClick={() => setLightboxProduct(p)} className="block size-11 overflow-hidden rounded border bg-white">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={p.thumbnailUrl} alt={p.name} loading="lazy" className="h-full w-full object-contain" />
                          </button>
                        ) : (
                          <div className="flex size-11 items-center justify-center rounded border bg-muted text-muted-foreground">
                            <ImageIcon className="size-4" />
                          </div>
                        )}
                      </TableCell>
                      <TableCell className="max-w-[260px] font-medium break-words">{p.name}</TableCell>
                      <TableCell>
                        <Badge variant="secondary" className="font-mono text-xs">
                          {p.groupCode}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {p.variants.length === 0 ? (
                            <span className="text-xs text-muted-foreground">—</span>
                          ) : (
                            p.variants.map((v) => (
                              <Badge key={v.id} variant={v.isActive ? "outline" : "secondary"} className="text-[11px]">
                                {v.displaySize}
                                {!v.isActive ? " (ẩn)" : ""}
                              </Badge>
                            ))
                          )}
                        </div>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{p.sortOrder}</TableCell>
                      <TableCell>
                        <Badge variant={p.isActive ? "default" : "outline"}>
                          {p.isActive ? "Hoạt động" : "Đang ẩn"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button variant="ghost" size="icon-sm" onClick={() => openEditDialog(p)}>
                            <Pencil className="size-4" />
                          </Button>
                          <Button variant="ghost" size="icon-sm" onClick={() => void handleQuickToggleProduct(p)}>
                            {p.isActive ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>
      )}

      {/* Pagination */}
      {totalPages > 1 && (
        <div className="flex items-center justify-between pt-2">
          <span className="text-xs text-muted-foreground">
            Trang {page} / {totalPages} · Tổng {total} mẫu
          </span>
          <div className="flex items-center gap-1.5">
            <Button
              variant="outline"
              size="sm"
              disabled={page <= 1 || loading}
              onClick={() => void fetchProducts(page - 1)}
            >
              <ChevronLeft className="mr-1 size-4" /> Trước
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={page >= totalPages || loading}
              onClick={() => void fetchProducts(page + 1)}
            >
              Sau <ChevronRight className="ml-1 size-4" />
            </Button>
          </div>
        </div>
      )}

      {/* Full-size Image Lightbox */}
      <Dialog open={Boolean(lightboxProduct)} onOpenChange={(open) => !open && setLightboxProduct(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {lightboxProduct?.groupCode} — {lightboxProduct?.name}
            </DialogTitle>
          </DialogHeader>
          {lightboxProduct?.originalUrl && (
            <div className="flex max-h-[70vh] items-center justify-center overflow-hidden rounded-lg bg-muted/40 p-2">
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

      {/* Create / Edit Product Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent className="sm:max-w-xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing ? `Chỉnh sửa mẫu: ${editing.name}` : "Thêm mẫu phân loại mới"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveProduct} className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <label className="text-xs font-medium">Nhóm sản phẩm</label>
                <select
                  value={formGroupId}
                  onChange={(e) => {
                    const gid = e.target.value;
                    setFormGroupId(gid);
                    if (!editing) applyGroupDefaultsToForm(gid);
                  }}
                  className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
                  required
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.code} — {g.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium">Thứ tự hiển thị</label>
                <Input
                  type="number"
                  value={formSortOrder}
                  onChange={(e) => setFormSortOrder(e.target.value)}
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium">Tên mẫu phân loại (giữ dấu tiếng Việt & số 0 đầu)</label>
              <Input
                value={formName}
                onChange={(e) => setFormName(e.target.value)}
                placeholder="VD: chó tai dài hoặc 08"
                required
              />
            </div>

            {/* Image upload / replace */}
            <div className="space-y-2">
              <label className="text-xs font-medium">
                {editing?.originalUrl ? "Thay thế ảnh sản phẩm (JPG/PNG/WEBP, ≤ 5 MB)" : "Ảnh sản phẩm (JPG/PNG/WEBP, ≤ 5 MB)"}
              </label>
              <div className="flex items-center gap-3">
                <div className="flex size-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border bg-white">
                  {previewObjectUrl || editing?.thumbnailUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src={previewObjectUrl ?? editing?.thumbnailUrl ?? ""}
                      alt="Xem trước"
                      className="h-full w-full object-contain"
                    />
                  ) : (
                    <ImageIcon className="size-6 text-muted-foreground/50" />
                  )}
                </div>
                <div className="flex-1 space-y-1.5">
                  <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-md border px-3 py-1.5 text-xs font-medium hover:bg-muted">
                    <Upload className="size-3.5" />
                    {selectedFile ? selectedFile.name : "Chọn file ảnh..."}
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp"
                      className="sr-only"
                      onChange={(e) => selectFile(e.target.files?.[0] ?? null)}
                    />
                  </label>
                  <p className="text-[11px] text-muted-foreground">
                    Hệ thống giữ nguyên ảnh gốc để sinh ảnh gọi hàng và tự tạo thumbnail WebP tối ưu.
                  </p>
                </div>
              </div>
            </div>

            {/* Size Mode + Per-product sizes (PHASE 07.1) */}
            <div className="space-y-2.5 rounded-lg border p-3">
              <div className="space-y-1.5">
                <span className="text-xs font-medium">Chế độ kích thước</span>
                <div className="flex flex-wrap gap-3 text-xs">
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="radio"
                      name="productSizeMode"
                      checked={formSizeMode === "inherit"}
                      onChange={() => {
                        setFormSizeMode("inherit");
                        applyGroupDefaultsToForm(formGroupId);
                      }}
                    />
                    <span>Kế thừa kích thước nhóm</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="radio"
                      name="productSizeMode"
                      checked={formSizeMode === "custom"}
                      onChange={() => setFormSizeMode("custom")}
                    />
                    <span>Kích thước tùy chỉnh</span>
                  </label>
                  <label className="flex cursor-pointer items-center gap-1.5">
                    <input
                      type="radio"
                      name="productSizeMode"
                      checked={formSizeMode === "none"}
                      onChange={() => setFormSizeMode("none")}
                    />
                    <span>Không có kích thước</span>
                  </label>
                </div>
              </div>

              {formSizeMode === "none" ? (
                <p className="rounded-md bg-muted/40 px-2.5 py-2 text-xs text-muted-foreground">
                  Sản phẩm này <strong>không có kích thước</strong>. Khi gọi hàng, nhân viên sẽ nhập trực tiếp số lượng mà không cần chọn size (không tạo size giả).
                </p>
              ) : (
                <>
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium">Kích thước của mẫu ({formVariants.length})</span>
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="h-7 text-xs"
                      onClick={() => applyGroupDefaultsToForm(formGroupId)}
                    >
                      Nạp size mặc định nhóm
                    </Button>
                  </div>
                  <div className="flex gap-2">
                    <Input
                      className="h-8 flex-1 text-xs"
                      placeholder="Size (VD: 60x90)"
                      value={newSize}
                      onChange={(e) => setNewSize(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addVariantToForm();
                        }
                      }}
                    />
                    <Input
                      className="h-8 flex-1 text-xs"
                      placeholder="Nhãn hiển thị (tùy chọn)"
                      value={newDisplaySize}
                      onChange={(e) => setNewDisplaySize(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          addVariantToForm();
                        }
                      }}
                    />
                    <Button type="button" size="sm" variant="secondary" className="h-8" onClick={addVariantToForm}>
                      Thêm
                    </Button>
                  </div>
                  <div className="max-h-40 space-y-1.5 overflow-y-auto">
                    {formVariants.map((v, idx) => (
                      <div key={v.size} className="flex items-center gap-2 rounded border px-2 py-1 text-xs">
                        <span className="w-20 font-mono font-medium">{v.size}</span>
                        <Input
                          className="h-7 flex-1 text-xs"
                          value={v.displaySize}
                          onChange={(e) =>
                            setFormVariants((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, displaySize: e.target.value } : x))
                            )
                          }
                        />
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() =>
                            setFormVariants((prev) =>
                              prev.map((x, i) => (i === idx ? { ...x, isActive: !x.isActive } : x))
                            )
                          }
                          title={v.isActive ? "Đang bật" : "Đang ẩn"}
                        >
                          {v.isActive ? <Eye className="size-3.5" /> : <EyeOff className="size-3.5 text-muted-foreground" />}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          onClick={() => setFormVariants((prev) => prev.filter((_, i) => i !== idx))}
                        >
                          <Trash2 className="size-3.5 text-destructive" />
                        </Button>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>

            {saveError && (
              <p role="alert" className="rounded-md bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {saveError}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setDialogOpen(false)}>
                Hủy
              </Button>
              <Button type="submit" disabled={savingProduct}>
                {savingProduct ? "Đang lưu..." : editing ? "Lưu thay đổi" : "Tạo mẫu"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Bulk Action Confirmation Dialog */}
      <Dialog open={Boolean(bulkMode)} onOpenChange={(open) => !open && setBulkMode(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Xác nhận thao tác hàng loạt ({selectedIds.size} mẫu)</DialogTitle>
          </DialogHeader>
          <div className="space-y-3 text-sm">
            {bulkMode === "hide" && <p>Ẩn {selectedIds.size} mẫu đã chọn khỏi danh mục gọi hàng?</p>}
            {bulkMode === "activate" && <p>Kích hoạt lại {selectedIds.size} mẫu đã chọn?</p>}
            {bulkMode === "apply_group_default_sizes" && (
              <p>Thêm các kích thước mặc định của từng nhóm vào {selectedIds.size} mẫu đã chọn (không xóa size riêng hiện có)?</p>
            )}
            {(bulkMode === "add_sizes" || bulkMode === "hide_sizes" || bulkMode === "replace_sizes") && (
              <div className="space-y-1.5">
                <label className="text-xs font-medium">
                  {bulkMode === "add_sizes" && "Nhập kích thước cần thêm (ngăn cách dấu phẩy):"}
                  {bulkMode === "hide_sizes" && "Nhập kích thước cần ẩn (ngăn cách dấu phẩy):"}
                  {bulkMode === "replace_sizes" && "⚠️ THAY THẾ toàn bộ kích thước của các mẫu đã chọn bằng:"}
                </label>
                <Input
                  value={bulkSizesText}
                  onChange={(e) => setBulkSizesText(e.target.value)}
                  placeholder="VD: 40x60, 50x70, 60x90"
                />
              </div>
            )}
            {bulkMode === "move_group" && (
              <div className="space-y-1.5">
                <label className="text-xs font-medium">Chọn nhóm đích (hệ thống sẽ kiểm tra xung đột tên):</label>
                <select
                  value={bulkTargetGroupId}
                  onChange={(e) => setBulkTargetGroupId(e.target.value)}
                  className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.code} — {g.name}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setBulkMode(null)}>
              Hủy
            </Button>
            <Button type="button" onClick={() => void executeBulkAction()} disabled={runningBulk}>
              {runningBulk ? "Đang xử lý..." : "Xác nhận thực hiện"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
