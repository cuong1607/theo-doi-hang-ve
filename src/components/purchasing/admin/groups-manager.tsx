"use client";

import { useMemo, useState } from "react";
import { Eye, EyeOff, Layers, Pencil, Plus, Ruler, Search, Trash2 } from "lucide-react";

import type { PurchasingGroupWithDetails } from "@/lib/purchasing/catalog/queries";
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
  const [savingSizes, setSavingSizes] = useState(false);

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

  async function handleSaveDefaultSizes() {
    if (!sizesDialogGroup) return;
    setSavingSizes(true);
    setFeedback(null);
    try {
      const res = await fetch(`/api/purchasing/groups/${sizesDialogGroup.id}/sizes`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sizes: sizeRows }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.errorMessage || "Không thể lưu kích thước mặc định.");
      setFeedback({
        type: "ok",
        text: `Đã lưu ${sizeRows.length} kích thước mặc định cho nhóm ${sizesDialogGroup.code} (không ghi đè sản phẩm cũ).`,
      });
      setSizesDialogGroup(null);
      await reloadGroups();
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
                        {g.activeProductCount}
                        {g.productCount > g.activeProductCount && (
                          <span className="text-xs text-muted-foreground"> / {g.productCount}</span>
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

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setSizesDialogGroup(null)}>
              Hủy
            </Button>
            <Button type="button" onClick={handleSaveDefaultSizes} disabled={savingSizes}>
              {savingSizes ? "Đang lưu..." : "Lưu kích thước"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </PageContainer>
  );
}
