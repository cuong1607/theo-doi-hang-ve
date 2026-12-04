"use client";

import { useCallback, useMemo, useState } from "react";
import { AlertTriangle, Eye, EyeOff, Layers, Loader2, Pencil, Plus, RefreshCw, Ruler, Search, Trash2 } from "lucide-react";

import type { PurchasingGroupWithDetails } from "@/lib/purchasing/catalog/queries";
import type {
  GroupSizeSyncMode,
  GroupSizeSyncPreview,
  GroupSizeSyncScope,
} from "@/lib/purchasing/catalog/size-sync-planner";
import { normalizeSize, parseSizesInput } from "@/lib/purchasing/catalog/normalizers";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageContainer, PageHeader } from "@/components/patterns/page-header";
import { EmptyState } from "@/components/patterns/empty-state";

interface SizeRowDraft {
  size: string;
  displaySize: string;
  sortOrder: number;
  isActive: boolean;
}

export function PurchasingGroupsManager({
  initialGroups,
}: {
  initialGroups: PurchasingGroupWithDetails[];
}) {
  const [groups, setGroups] = useState<PurchasingGroupWithDetails[]>(initialGroups);
  const [search, setSearch] = useState("");
  const [showInactive, setShowInactive] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "error"; text: string } | null>(null);

  // Create / Edit Group Dialog
  const [groupDialogOpen, setGroupDialogOpen] = useState(false);
  const [editingGroup, setEditingGroup] = useState<PurchasingGroupWithDetails | null>(null);
  const [codeInput, setCodeInput] = useState("");
  const [nameInput, setNameInput] = useState("");
  const [sortOrderInput, setSortOrderInput] = useState("0");
  const [allowCodeEdit, setAllowCodeEdit] = useState(false);
  const [quickSizesInput, setQuickSizesInput] = useState("");
  const [savingGroup, setSavingGroup] = useState(false);

  // Default Sizes Dialog
  const [sizesDialogGroup, setSizesDialogGroup] = useState<PurchasingGroupWithDetails | null>(null);
  const [sizeRows, setSizeRows] = useState<SizeRowDraft[]>([]);
  const [newSizeInput, setNewSizeInput] = useState("");
  const [newDisplaySizeInput, setNewDisplaySizeInput] = useState("");
  const [saveSyncAction, setSaveSyncAction] = useState<"none" | "sync_inherit">("sync_inherit");
  const [savingSizes, setSavingSizes] = useState(false);

  // Group Size Synchronization Dialog (HOTFIX-04)
  const [syncDialogGroup, setSyncDialogGroup] = useState<PurchasingGroupWithDetails | null>(null);
  const [syncMode, setSyncMode] = useState<GroupSizeSyncMode>("add_missing");
  const [syncScope, setSyncScope] = useState<GroupSizeSyncScope>("inherit_only");
  const [syncSelectedIds, setSyncSelectedIds] = useState<Set<string>>(new Set());
  const [switchToInherit, setSwitchToInherit] = useState(false);
  const [syncPreview, setSyncPreview] = useState<GroupSizeSyncPreview | null>(null);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [syncExecuting, setSyncExecuting] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  async function reloadGroups() {
    const res = await fetch("/api/purchasing/groups?includeInactive=true", { cache: "no-store" });
    const data = await res.json();
    if (res.ok && data.success) {
      setGroups(data.groups);
    }
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return groups.filter((g) => {
      if (!showInactive && !g.isActive) return false;
      if (!q) return true;
      return g.code.toLowerCase().includes(q) || g.name.toLowerCase().includes(q);
    });
  }, [groups, search, showInactive]);

  function openCreateDialog() {
    setEditingGroup(null);
    setCodeInput("");
    setNameInput("");
    setSortOrderInput(String((groups.length + 1) * 10));
    setAllowCodeEdit(true);
    setQuickSizesInput("");
    setGroupDialogOpen(true);
  }

  function openEditDialog(g: PurchasingGroupWithDetails) {
    setEditingGroup(g);
    setCodeInput(g.code);
    setNameInput(g.name);
    setSortOrderInput(String(g.sortOrder));
    setAllowCodeEdit(false);
    setQuickSizesInput("");
    setGroupDialogOpen(true);
  }

  async function handleSaveGroup(e: React.FormEvent) {
    e.preventDefault();
    setSavingGroup(true);
    setFeedback(null);
    try {
      if (editingGroup) {
        const body: Record<string, unknown> = {
          name: nameInput.trim(),
          sortOrder: Number(sortOrderInput) || 0,
        };
        if (allowCodeEdit && codeInput.trim() !== editingGroup.code) {
          body.code = codeInput.trim().toUpperCase();
        }
        const res = await fetch(`/api/purchasing/groups/${editingGroup.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.errorMessage || "Không thể cập nhật nhóm.");
        setFeedback({ type: "ok", text: `Đã cập nhật nhóm ${data.group.code}.` });
      } else {
        const defaultSizes = quickSizesInput.trim() ? parseSizesInput(quickSizesInput) : [];
        const res = await fetch("/api/purchasing/groups", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            code: codeInput.trim().toUpperCase(),
            name: (nameInput.trim() || codeInput.trim().toUpperCase()),
            sortOrder: Number(sortOrderInput) || 0,
            defaultSizes,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.errorMessage || "Không thể tạo nhóm.");
        setFeedback({ type: "ok", text: `Đã tạo nhóm ${data.group.code}.` });
      }
      setGroupDialogOpen(false);
      await reloadGroups();
    } catch (err) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Có lỗi xảy ra." });
    } finally {
      setSavingGroup(false);
    }
  }

  async function handleToggleActive(g: PurchasingGroupWithDetails) {
    setBusyId(g.id);
    setFeedback(null);
    try {
      const res = await fetch(`/api/purchasing/groups/${g.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ isActive: !g.isActive }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.errorMessage || "Không thể đổi trạng thái nhóm.");
      setFeedback({
        type: "ok",
        text: !g.isActive ? `Đã kích hoạt lại nhóm ${g.code}.` : `Đã ẩn nhóm ${g.code} khỏi danh mục gọi hàng.`,
      });
      await reloadGroups();
    } catch (err) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Có lỗi xảy ra." });
    } finally {
      setBusyId(null);
    }
  }

  function openSizesDialog(g: PurchasingGroupWithDetails) {
    setSizesDialogGroup(g);
    setSizeRows(
      g.defaultSizes.map((s) => ({
        size: s.size,
        displaySize: s.displaySize,
        sortOrder: s.sortOrder,
        isActive: s.isActive,
      }))
    );
    setNewSizeInput("");
    setNewDisplaySizeInput("");
    setSaveSyncAction(g.inheritProductCount > 0 ? "sync_inherit" : "none");
  }

  const loadSyncPreview = useCallback(
    async (
      groupId: string,
      opts: {
        mode: GroupSizeSyncMode;
        scope: GroupSizeSyncScope;
        productIds?: string[];
        switchSelectedToInherit: boolean;
      }
    ) => {
      setPreviewLoading(true);
      setSyncError(null);
      try {
        const res = await fetch(`/api/purchasing/groups/${groupId}/sync-sizes`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            dryRun: true,
            mode: opts.mode,
            scope: opts.scope,
            productIds: opts.scope === "selected_products" ? opts.productIds : undefined,
            switchSelectedToInherit: opts.switchSelectedToInherit,
          }),
        });
        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.errorMessage || "Không tải được xem trước đồng bộ.");
        setSyncPreview(data.preview as GroupSizeSyncPreview);
        return data.preview as GroupSizeSyncPreview;
      } catch (err) {
        setSyncError(err instanceof Error ? err.message : "Lỗi xem trước đồng bộ.");
        return null;
      } finally {
        setPreviewLoading(false);
      }
    },
    []
  );

  async function openSyncDialog(g: PurchasingGroupWithDetails) {
    const initialScope: GroupSizeSyncScope = g.inheritProductCount > 0 ? "inherit_only" : "all_products";
    setSyncDialogGroup(g);
    setSyncMode("add_missing");
    setSyncScope(initialScope);
    setSwitchToInherit(false);
    setSyncPreview(null);
    setSyncError(null);
    const preview = await loadSyncPreview(g.id, {
      mode: "add_missing",
      scope: initialScope,
      switchSelectedToInherit: false,
    });
    if (preview) {
      setSyncSelectedIds(new Set(preview.items.map((i) => i.productId)));
    }
  }

  async function handleSyncOptionChange(next: {
    mode?: GroupSizeSyncMode;
    scope?: GroupSizeSyncScope;
    selectedIds?: Set<string>;
    switchInherit?: boolean;
  }) {
    if (!syncDialogGroup) return;
    const mode = next.mode ?? syncMode;
    const scope = next.scope ?? syncScope;
    const sel = next.selectedIds ?? syncSelectedIds;
    const sw = next.switchInherit ?? switchToInherit;
    setSyncMode(mode);
    setSyncScope(scope);
    setSyncSelectedIds(sel);
    setSwitchToInherit(sw);

    if (scope === "selected_products" && sel.size === 0) {
      setSyncPreview((prev) =>
        prev
          ? {
              ...prev,
              mode,
              scope,
              selectedProductCount: 0,
              productsNeedingChangeCount: 0,
              productsUnchangedCount: 0,
              variantsToCreateCount: 0,
              variantsToReactivateCount: 0,
              variantsToHideCount: 0,
              variantsToUpdateMetaCount: 0,
              items: prev.items.map((i) => ({ ...i, inScope: false, needsChange: false })),
            }
          : null
      );
      return;
    }

    await loadSyncPreview(syncDialogGroup.id, {
      mode,
      scope,
      productIds: scope === "selected_products" ? Array.from(sel) : undefined,
      switchSelectedToInherit: sw,
    });
  }

  async function handleExecuteSync() {
    if (!syncDialogGroup || syncExecuting) return;
    if (syncScope === "selected_products" && syncSelectedIds.size === 0) {
      setSyncError("Vui lòng chọn ít nhất 1 mẫu sản phẩm.");
      return;
    }
    setSyncExecuting(true);
    setSyncError(null);
    try {
      const res = await fetch(`/api/purchasing/groups/${syncDialogGroup.id}/sync-sizes`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          dryRun: false,
          mode: syncMode,
          scope: syncScope,
          productIds: syncScope === "selected_products" ? Array.from(syncSelectedIds) : undefined,
          switchSelectedToInherit: switchToInherit,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.errorMessage || "Lỗi đồng bộ kích thước.");
      const r = data.result;
      setFeedback({
        type: "ok",
        text: `Đã đồng bộ nhóm ${r.groupCode}: cập nhật ${r.updatedProducts}/${r.processedProducts} mẫu (+${r.createdVariants} size mới, ${r.hiddenVariants} ẩn, ${r.reactivatedVariants} bật lại${r.switchedToInheritCount > 0 ? `, ${r.switchedToInheritCount} mẫu chuyển sang inherit` : ""}).`,
      });
      setSyncDialogGroup(null);
      await reloadGroups();
    } catch (err) {
      setSyncError(err instanceof Error ? err.message : "Lỗi thực thi đồng bộ.");
    } finally {
      setSyncExecuting(false);
    }
  }

  function addSizeRow() {
    const normalized = normalizeSize(newSizeInput);
    if (!normalized) return;
    if (sizeRows.some((r) => r.size === normalized)) {
      setFeedback({ type: "error", text: `Kích thước "${normalized}" đã có trong danh sách.` });
      return;
    }
    setSizeRows((prev) => [
      ...prev,
      {
        size: normalized,
        displaySize: newDisplaySizeInput.trim() || normalized,
        sortOrder: (prev.length + 1) * 10,
        isActive: true,
      },
    ]);
    setNewSizeInput("");
    setNewDisplaySizeInput("");
  }

  async function handleSaveDefaultSizes(openSyncAfter = false) {
    if (!sizesDialogGroup) return;
    setSavingSizes(true);
    setFeedback(null);
    const targetGroup = sizesDialogGroup;
    try {
      const payload: Record<string, unknown> = { sizes: sizeRows };
      if (!openSyncAfter && saveSyncAction === "sync_inherit") {
        payload.sync = {
          mode: "add_missing",
          scope: "inherit_only",
          switchSelectedToInherit: false,
        };
      }
      const res = await fetch(`/api/purchasing/groups/${targetGroup.id}/sizes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.errorMessage || "Không thể lưu kích thước mặc định.");
      const syncMsg = data.syncResult
        ? ` Đã đồng bộ ${data.syncResult.updatedProducts} mẫu inherit (+${data.syncResult.createdVariants} size mới, ${data.syncResult.hiddenVariants} ẩn).`
        : "";
      setFeedback({
        type: "ok",
        text: `Đã lưu ${sizeRows.length} kích thước mặc định cho nhóm ${targetGroup.code}.${syncMsg}`,
      });
      setSizesDialogGroup(null);
      await reloadGroups();
      if (openSyncAfter) {
        await openSyncDialog(targetGroup);
      }
    } catch (err) {
      setFeedback({ type: "error", text: err instanceof Error ? err.message : "Có lỗi xảy ra." });
    } finally {
      setSavingSizes(false);
    }
  }

  return (
    <PageContainer>
      <PageHeader
        title="Nhóm sản phẩm & kích thước"
        description="Quản lý danh sách nhóm, thứ tự hiển thị và bộ kích thước mặc định cho từng nhóm (không hardcode, dữ liệu lưu tại Supabase)."
        actions={
          <Button onClick={openCreateDialog}>
            <Plus className="mr-1.5 size-4" /> Thêm nhóm
          </Button>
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

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative min-w-[240px] flex-1 max-w-sm">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Tìm theo mã nhóm hoặc tên hiển thị..."
            className="pl-9"
          />
        </div>
        <Button
          variant={showInactive ? "secondary" : "outline"}
          size="sm"
          onClick={() => setShowInactive((v) => !v)}
        >
          {showInactive ? "Đang hiện cả nhóm ẩn" : "Chỉ hiện nhóm hoạt động"}
        </Button>
        <span className="text-xs text-muted-foreground">Hiển thị {filtered.length}/{groups.length} nhóm</span>
      </div>

      {filtered.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="Không tìm thấy nhóm sản phẩm"
          description="Thử từ khóa khác hoặc tạo nhóm sản phẩm mới."
        />
      ) : (
        <Card>
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-[120px]">Mã nhóm</TableHead>
                    <TableHead>Tên hiển thị</TableHead>
                    <TableHead className="w-[90px] text-right">Thứ tự</TableHead>
                    <TableHead className="w-[100px] text-right">Số mẫu</TableHead>
                    <TableHead>Kích thước mặc định</TableHead>
                    <TableHead className="w-[110px]">Trạng thái</TableHead>
                    <TableHead className="w-[210px] text-right">Thao tác</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filtered.map((g) => (
                    <TableRow key={g.id} className={!g.isActive ? "opacity-60" : undefined}>
                      <TableCell className="font-mono font-semibold">{g.code}</TableCell>
                      <TableCell className="font-medium">{g.name}</TableCell>
                      <TableCell className="text-right tabular-nums">{g.sortOrder}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        <div>
                          {g.activeProductCount}
                          {g.productCount > g.activeProductCount && (
                            <span className="text-xs text-muted-foreground"> / {g.productCount}</span>
                          )}
                        </div>
                        {g.productCount > 0 && (
                          <div className="text-[10px] text-muted-foreground">
                            {g.inheritProductCount} kế thừa · {g.customProductCount} riêng
                          </div>
                        )}
                      </TableCell>
                      <TableCell>
                        <div className="flex flex-wrap gap-1">
                          {g.defaultSizes.length === 0 ? (
                            <span className="text-xs text-muted-foreground">Chưa thiết lập</span>
                          ) : (
                            g.defaultSizes.map((s) => (
                              <Badge key={s.id} variant={s.isActive ? "secondary" : "outline"} className="text-[11px]">
                                {s.displaySize !== s.size ? `${s.size} (${s.displaySize})` : s.size}
                              </Badge>
                            ))
                          )}
                        </div>
                      </TableCell>
                      <TableCell>
                        <Badge variant={g.isActive ? "default" : "outline"}>
                          {g.isActive ? "Hoạt động" : "Đang ẩn"}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="inline-flex items-center gap-1">
                          <Button variant="outline" size="sm" onClick={() => openSizesDialog(g)}>
                            <Ruler className="mr-1 size-3.5" /> Size
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => void openSyncDialog(g)}
                            disabled={g.productCount === 0}
                            title="Xem trước và đồng bộ kích thước nhóm xuống các mẫu"
                          >
                            <RefreshCw className="mr-1 size-3.5" /> Đồng bộ
                          </Button>
                          <Button variant="ghost" size="icon-sm" onClick={() => openEditDialog(g)} title="Sửa nhóm">
                            <Pencil className="size-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon-sm"
                            disabled={busyId === g.id}
                            onClick={() => handleToggleActive(g)}
                            title={g.isActive ? "Ẩn nhóm" : "Kích hoạt lại"}
                          >
                            {g.isActive ? <EyeOff className="size-4" /> : <Eye className="size-4" />}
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

      {/* Create / Edit Group Dialog */}
      <Dialog open={groupDialogOpen} onOpenChange={setGroupDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{editingGroup ? `Chỉnh sửa nhóm ${editingGroup.code}` : "Thêm nhóm sản phẩm"}</DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveGroup} className="space-y-4">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <label className="text-xs font-medium">Mã nhóm (IN HOA)</label>
                {editingGroup && (
                  <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={allowCodeEdit}
                      onChange={(e) => setAllowCodeEdit(e.target.checked)}
                    />
                    Mở khóa sửa mã
                  </label>
                )}
              </div>
              <Input
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                disabled={Boolean(editingGroup) && !allowCodeEdit}
                placeholder="VD: CCSILI"
                required
              />
              {editingGroup && allowCodeEdit && (
                <p className="text-xs text-amber-600 dark:text-amber-400">
                  Lưu ý: Sửa mã nhóm sẽ ảnh hưởng tiêu đề nhóm trong text gọi hàng. Không xóa hay ảnh hưởng sản phẩm bên trong.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium">Tên nhóm hiển thị</label>
              <Input
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="VD: Chùi chân Silicon"
                required
              />
            </div>

            <div className="space-y-1.5">
              <label className="text-xs font-medium">Thứ tự hiển thị</label>
              <Input
                type="number"
                value={sortOrderInput}
                onChange={(e) => setSortOrderInput(e.target.value)}
              />
            </div>

            {!editingGroup && (
              <div className="space-y-1.5">
                <label className="text-xs font-medium">Kích thước mặc định ban đầu (tùy chọn)</label>
                <Input
                  value={quickSizesInput}
                  onChange={(e) => setQuickSizesInput(e.target.value)}
                  placeholder="VD: 40x60, 50x70, 60x90"
                />
                <p className="text-xs text-muted-foreground">Ngăn cách bằng dấu phẩy. Có thể cấu hình chi tiết sau.</p>
              </div>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setGroupDialogOpen(false)}>
                Hủy
              </Button>
              <Button type="submit" disabled={savingGroup}>
                {savingGroup ? "Đang lưu..." : "Lưu nhóm"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Default Sizes Dialog */}
      <Dialog open={Boolean(sizesDialogGroup)} onOpenChange={(open) => !open && setSizesDialogGroup(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Kích thước mặc định — {sizesDialogGroup?.code}
            </DialogTitle>
          </DialogHeader>
          <p className="text-xs text-muted-foreground">
            Kích thước mặc định được tự động đề xuất khi tạo/import mẫu mới. Thay đổi tại đây không tự động ghi đè các sản phẩm đã có.
          </p>

          <div className="flex flex-wrap gap-2">
            <Input
              className="flex-1 min-w-[130px]"
              placeholder="Size chuẩn (VD: 60x90)"
              value={newSizeInput}
              onChange={(e) => setNewSizeInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addSizeRow();
                }
              }}
            />
            <Input
              className="flex-1 min-w-[130px]"
              placeholder="Nhãn hiển thị (tùy chọn, VD: M2)"
              value={newDisplaySizeInput}
              onChange={(e) => setNewDisplaySizeInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addSizeRow();
                }
              }}
            />
            <Button type="button" variant="secondary" onClick={addSizeRow}>
              <Plus className="mr-1 size-4" /> Thêm
            </Button>
          </div>

          <div className="max-h-64 space-y-2 overflow-y-auto pr-1">
            {sizeRows.length === 0 ? (
              <p className="rounded-md border border-dashed p-4 text-center text-xs text-muted-foreground">
                Chưa có kích thước mặc định nào cho nhóm này.
              </p>
            ) : (
              sizeRows.map((row, idx) => (
                <div key={row.size} className="flex items-center gap-2 rounded-md border p-2">
                  <span className="w-24 font-mono text-xs font-semibold">{row.size}</span>
                  <Input
                    className="h-8 flex-1 text-xs"
                    value={row.displaySize}
                    onChange={(e) =>
                      setSizeRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, displaySize: e.target.value } : r))
                      )
                    }
                    placeholder="Nhãn hiển thị"
                  />
                  <Input
                    type="number"
                    className="h-8 w-16 text-xs"
                    value={row.sortOrder}
                    onChange={(e) =>
                      setSizeRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, sortOrder: Number(e.target.value) || 0 } : r))
                      )
                    }
                    title="Thứ tự"
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() =>
                      setSizeRows((prev) =>
                        prev.map((r, i) => (i === idx ? { ...r, isActive: !r.isActive } : r))
                      )
                    }
                    title={row.isActive ? "Đang bật" : "Đang ẩn"}
                  >
                    {row.isActive ? <Eye className="size-4" /> : <EyeOff className="size-4 text-muted-foreground" />}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    onClick={() => setSizeRows((prev) => prev.filter((_, i) => i !== idx))}
                    title="Xóa kích thước"
                  >
                    <Trash2 className="size-4 text-destructive" />
                  </Button>
                </div>
              ))
            )}
          </div>

          <div className="space-y-2 rounded-md border bg-muted/30 p-2.5 text-xs">
            <div className="font-medium">Sau khi lưu kích thước mặc định:</div>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="radio"
                name="saveSyncAction"
                checked={saveSyncAction === "none"}
                onChange={() => setSaveSyncAction("none")}
              />
              <span>Chỉ cập nhật kích thước mặc định của nhóm</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2">
              <input
                type="radio"
                name="saveSyncAction"
                checked={saveSyncAction === "sync_inherit"}
                onChange={() => setSaveSyncAction("sync_inherit")}
              />
              <span>
                Tự động đồng bộ các mẫu chế độ kế thừa (inherit:{" "}
                <strong>{sizesDialogGroup?.inheritProductCount ?? 0}</strong> mẫu)
              </span>
            </label>
          </div>

          <DialogFooter className="flex-wrap gap-2">
            <Button type="button" variant="outline" onClick={() => setSizesDialogGroup(null)}>
              Hủy
            </Button>
            {(sizesDialogGroup?.productCount ?? 0) > 0 && (
              <Button
                type="button"
                variant="secondary"
                onClick={() => void handleSaveDefaultSizes(true)}
                disabled={savingSizes}
              >
                Lưu &amp; xem trước đồng bộ
              </Button>
            )}
            <Button type="button" onClick={() => void handleSaveDefaultSizes(false)} disabled={savingSizes}>
              {savingSizes ? "Đang lưu..." : "Lưu kích thước"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Group Size Synchronization Dialog (HOTFIX-04) */}
      <Dialog open={Boolean(syncDialogGroup)} onOpenChange={(open) => !open && setSyncDialogGroup(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Đồng bộ kích thước nhóm — {syncDialogGroup?.code}</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 text-xs">
            {/* Sync Mode */}
            <div className="space-y-2 rounded-lg border p-3">
              <div className="font-semibold text-sm">1. Chế độ đồng bộ</div>
              <label className="flex cursor-pointer items-start gap-2">
                <input
                  type="radio"
                  name="syncMode"
                  className="mt-0.5"
                  checked={syncMode === "add_missing"}
                  onChange={() => void handleSyncOptionChange({ mode: "add_missing" })}
                />
                <span>
                  <strong>Bổ sung kích thước còn thiếu (Khuyến nghị)</strong> — Chỉ thêm các size nhóm chưa có trên mẫu. Giữ nguyên size riêng và không tự bật lại size đã ẩn thủ công.
                </span>
              </label>
              <label className="flex cursor-pointer items-start gap-2">
                <input
                  type="radio"
                  name="syncMode"
                  className="mt-0.5"
                  checked={syncMode === "replace_with_group"}
                  onChange={() => void handleSyncOptionChange({ mode: "replace_with_group" })}
                />
                <span>
                  <strong>Thay thế bằng kích thước nhóm</strong> — Bật đầy đủ size nhóm và ẩn (không xóa cứng) các size nằm ngoài nhóm.
                </span>
              </label>
              {syncMode === "replace_with_group" && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-amber-300 bg-amber-50 p-2 text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" />
                  <span>
                    Cảnh báo: Chế độ thay thế sẽ ẩn các kích thước tùy chỉnh không có trong nhóm (không hard-delete) và bật lại các size nhóm đang bị ẩn trên mẫu được chọn. Hãy kiểm tra kỹ Preview bên dưới trước khi xác nhận.
                  </span>
                </div>
              )}
            </div>

            {/* Sync Scope */}
            <div className="space-y-2 rounded-lg border p-3">
              <div className="font-semibold text-sm">2. Phạm vi mẫu áp dụng</div>
              <div className="flex flex-wrap gap-3">
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="radio"
                    name="syncScope"
                    checked={syncScope === "inherit_only"}
                    onChange={() => void handleSyncOptionChange({ scope: "inherit_only" })}
                  />
                  <span>Chỉ mẫu kế thừa (inherit)</span>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="radio"
                    name="syncScope"
                    checked={syncScope === "all_products"}
                    onChange={() => void handleSyncOptionChange({ scope: "all_products" })}
                  />
                  <span>Tất cả mẫu trong nhóm</span>
                </label>
                <label className="flex cursor-pointer items-center gap-1.5">
                  <input
                    type="radio"
                    name="syncScope"
                    checked={syncScope === "selected_products"}
                    onChange={() => void handleSyncOptionChange({ scope: "selected_products" })}
                  />
                  <span>Chọn từng mẫu cụ thể</span>
                </label>
              </div>
              <label className="flex cursor-pointer items-center gap-2 pt-1 text-muted-foreground">
                <input
                  type="checkbox"
                  checked={switchToInherit}
                  onChange={(e) => void handleSyncOptionChange({ switchInherit: e.target.checked })}
                />
                <span>
                  Chuyển các mẫu trong phạm vi sang chế độ <strong>kế thừa (inherit)</strong> để tự động đồng bộ về sau
                </span>
              </label>
            </div>

            {syncError && (
              <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-destructive">
                {syncError}
              </div>
            )}

            {/* Preview Summary */}
            {previewLoading && !syncPreview ? (
              <div className="flex items-center justify-center gap-2 py-8 text-muted-foreground">
                <Loader2 className="size-4 animate-spin" /> Đang phân tích dữ liệu nhóm...
              </div>
            ) : syncPreview ? (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <div className="rounded-md border bg-muted/30 p-2 text-center">
                    <div className="text-[10px] text-muted-foreground">Tổng mẫu / Chọn</div>
                    <div className="text-sm font-bold tabular-nums">
                      {syncPreview.totalProductsInGroup} / {syncPreview.selectedProductCount}
                    </div>
                  </div>
                  <div className="rounded-md border bg-muted/30 p-2 text-center">
                    <div className="text-[10px] text-muted-foreground">Kế thừa / Riêng</div>
                    <div className="text-sm font-bold tabular-nums">
                      {syncPreview.inheritProductCount} / {syncPreview.customProductCount}
                    </div>
                  </div>
                  <div className="rounded-md border bg-primary/10 p-2 text-center">
                    <div className="text-[10px] text-primary">Variant sẽ tạo mới</div>
                    <div className="text-sm font-bold tabular-nums text-primary">
                      +{syncPreview.variantsToCreateCount}
                    </div>
                  </div>
                  <div className="rounded-md border bg-muted/30 p-2 text-center">
                    <div className="text-[10px] text-muted-foreground">Đổi trạng thái / Giữ nguyên</div>
                    <div className="text-sm font-bold tabular-nums">
                      {syncPreview.variantsToHideCount + syncPreview.variantsToReactivateCount} /{" "}
                      {syncPreview.productsUnchangedCount}
                    </div>
                  </div>
                </div>

                <div className="text-[11px] text-muted-foreground">
                  Size mặc định đang bật ({syncPreview.activeGroupSizes.length}):{" "}
                  <span className="font-mono text-foreground">
                    {syncPreview.activeGroupSizes.map((s) => s.size).join(", ") || "(Chưa có)"}
                  </span>
                </div>

                <div className="max-h-64 space-y-1.5 overflow-y-auto rounded-lg border p-2">
                  {syncPreview.items.map((item) => {
                    const checked = syncSelectedIds.has(item.productId);
                    return (
                      <div
                        key={item.productId}
                        className={`flex items-start justify-between gap-2 rounded border p-2 ${
                          item.inScope ? "bg-background" : "bg-muted/20 opacity-60"
                        }`}
                      >
                        <div className="flex items-start gap-2 min-w-0">
                          {syncScope === "selected_products" && (
                            <input
                              type="checkbox"
                              className="mt-0.5 size-4"
                              checked={checked}
                              onChange={() => {
                                const next = new Set(syncSelectedIds);
                                if (next.has(item.productId)) next.delete(item.productId);
                                else next.add(item.productId);
                                void handleSyncOptionChange({ selectedIds: next });
                              }}
                            />
                          )}
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="font-medium">{item.productName}</span>
                              <Badge variant={item.currentSizeMode === "inherit" ? "default" : "outline"} className="text-[10px]">
                                {item.currentSizeMode}
                              </Badge>
                              {item.willSwitchToInherit && (
                                <Badge variant="secondary" className="text-[10px]">
                                  → inherit
                                </Badge>
                              )}
                            </div>
                            <div className="flex flex-wrap gap-1.5 text-[11px]">
                              {item.toCreate.length > 0 && (
                                <span className="font-mono text-emerald-700 dark:text-emerald-400">
                                  +Tạo: {item.toCreate.map((s) => s.size).join(", ")}
                                </span>
                              )}
                              {item.toReactivate.length > 0 && (
                                <span className="font-mono text-blue-700 dark:text-blue-400">
                                  Bật lại: {item.toReactivate.map((s) => s.size).join(", ")}
                                </span>
                              )}
                              {item.toHide.length > 0 && (
                                <span className="font-mono text-amber-700 dark:text-amber-400">
                                  Ẩn: {item.toHide.map((s) => s.size).join(", ")}
                                </span>
                              )}
                              {item.skippedInactive.length > 0 && (
                                <span className="text-muted-foreground">
                                  (Giữ ẩn: {item.skippedInactive.join(", ")})
                                </span>
                              )}
                              {item.inScope && !item.needsChange && (
                                <span className="text-muted-foreground">Đã đủ kích thước, không cần cập nhật</span>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setSyncDialogGroup(null)}>
              Hủy
            </Button>
            <Button
              type="button"
              variant={syncMode === "replace_with_group" ? "destructive" : "default"}
              disabled={
                syncExecuting ||
                previewLoading ||
                !syncPreview ||
                syncPreview.productsNeedingChangeCount === 0
              }
              onClick={() => void handleExecuteSync()}
            >
              {syncExecuting ? (
                <>
                  <Loader2 className="mr-1.5 size-4 animate-spin" /> Đang đồng bộ...
                </>
              ) : (
                `Xác nhận đồng bộ (${syncPreview?.productsNeedingChangeCount ?? 0} mẫu)`
              )}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
