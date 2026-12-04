"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  CheckCircle2,
  FolderOpen,
  ImagePlus,
  Loader2,
  RefreshCw,
  RotateCcw,
  Upload,
  XCircle,
} from "lucide-react";

import { PURCHASING_MAX_IMAGE_BYTES } from "@/lib/purchasing/config";
import { scanImportFiles, type ParsedImportEntry } from "@/lib/purchasing/catalog/import-parser";
import { parseSizesInput } from "@/lib/purchasing/catalog/normalizers";
import type { DuplicatePolicy, ImportPreviewGroupSummary, ImportPreviewItemResult } from "@/lib/purchasing/catalog/mutations";
import type { PurchasingGroupWithDetails } from "@/lib/purchasing/catalog/queries";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { PageContainer, PageHeader } from "@/components/patterns/page-header";

const UPLOAD_CONCURRENCY = 3;

interface WizardRow {
  clientId: string;
  file: File;
  previewUrl: string;
  relativePath: string;
  groupCode: string;
  productName: string;
  selected: boolean;
  duplicateAction: DuplicatePolicy;
  scanWarning?: string;
  scanError?: string;
  serverStatus: "pending_preview" | "new" | "duplicate" | "invalid";
  existingProductName: string | null;
  similarProductNames: string[];
  serverError?: string;
  execStatus: "idle" | "uploading" | "created" | "updated" | "skipped" | "failed";
  execMessage?: string;
}

interface DroppedEntryFile {
  file: File;
  relativePath: string;
}

async function readDataTransferFiles(dataTransfer: DataTransfer): Promise<DroppedEntryFile[]> {
  const out: DroppedEntryFile[] = [];
  const items = Array.from(dataTransfer.items ?? []);

  type WebkitEntry = {
    isFile: boolean;
    isDirectory: boolean;
    name: string;
    fullPath: string;
    file?: (cb: (f: File) => void, err?: () => void) => void;
    createReader?: () => { readEntries: (cb: (entries: WebkitEntry[]) => void, err?: () => void) => void };
  };

  async function walkEntry(entry: WebkitEntry, prefix: string): Promise<void> {
    if (entry.isFile && entry.file) {
      await new Promise<void>((resolve) => {
        entry.file!(
          (file) => {
            out.push({ file, relativePath: prefix ? `${prefix}/${file.name}` : file.name });
            resolve();
          },
          () => resolve()
        );
      });
    } else if (entry.isDirectory && entry.createReader) {
      const reader = entry.createReader();
      const nextPrefix = prefix ? `${prefix}/${entry.name}` : entry.name;
      while (true) {
        const batch = await new Promise<WebkitEntry[]>((resolve) => {
          reader.readEntries(
            (entries) => resolve(entries),
            () => resolve([])
          );
        });
        if (batch.length === 0) break;
        for (const child of batch) {
          await walkEntry(child, nextPrefix);
        }
      }
    }
  }

  let usedEntries = false;
  for (const item of items) {
    const getEntry = (item as unknown as { webkitGetAsEntry?: () => WebkitEntry | null }).webkitGetAsEntry;
    if (typeof getEntry === "function") {
      const entry = getEntry.call(item);
      if (entry) {
        usedEntries = true;
        await walkEntry(entry, "");
      }
    }
  }

  if (!usedEntries) {
    for (const file of Array.from(dataTransfer.files ?? [])) {
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      out.push({ file, relativePath: rel });
    }
  }
  return out;
}

export function PurchasingImportWizard({
  existingGroups,
}: {
  existingGroups: PurchasingGroupWithDetails[];
}) {
  const [step, setStep] = useState<"select" | "preview" | "running" | "done">("select");
  const [manualGroupCode, setManualGroupCode] = useState(existingGroups[0]?.code ?? "");
  const [globalDuplicateAction, setGlobalDuplicateAction] = useState<DuplicatePolicy>("skip");
  const [createMissingGroups, setCreateMissingGroups] = useState(true);
  const [saveGroupSizes, setSaveGroupSizes] = useState(true);
  const [dragActive, setDragActive] = useState(false);

  const [rows, setRows] = useState<WizardRow[]>([]);
  const [ignoredCounts, setIgnoredCounts] = useState({ system: 0, nonImage: 0 });
  const [groupSummaries, setGroupSummaries] = useState<ImportPreviewGroupSummary[]>([]);
  const [groupSizesText, setGroupSizesText] = useState<Record<string, string>>({});
  const [previewLoading, setPreviewLoading] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [progressDone, setProgressDone] = useState(0);
  const [progressTotal, setProgressTotal] = useState(0);

  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);
  const rowsRef = useRef<WizardRow[]>(rows);
  rowsRef.current = rows;

  // Cleanup all object URLs on unmount to avoid memory leaks
  useEffect(() => {
    return () => {
      for (const r of rowsRef.current) {
        URL.revokeObjectURL(r.previewUrl);
      }
    };
  }, []);

  // Warn user before leaving while upload is running
  useEffect(() => {
    if (step !== "running") return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [step]);

  function clearCurrentRows() {
    for (const r of rows) URL.revokeObjectURL(r.previewUrl);
    setRows([]);
    setGroupSummaries([]);
    setIgnoredCounts({ system: 0, nonImage: 0 });
    setGlobalError(null);
    setStep("select");
  }

  async function runServerPreview(targetRows: WizardRow[]) {
    if (targetRows.length === 0) return;
    setPreviewLoading(true);
    setGlobalError(null);
    try {
      const res = await fetch("/api/purchasing/import/preview", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          items: targetRows.map((r) => ({
            clientId: r.clientId,
            groupCode: r.groupCode,
            productName: r.productName,
            fileSize: r.file.size,
            error: r.scanError,
          })),
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.errorMessage || "Lỗi phân tích danh sách import.");

      const previewById = new Map<string, ImportPreviewItemResult>(
        (data.items as ImportPreviewItemResult[]).map((item) => [item.clientId, item])
      );

      setGroupSummaries(data.groups ?? []);
      setGroupSizesText((prev) => {
        const next = { ...prev };
        for (const g of (data.groups ?? []) as ImportPreviewGroupSummary[]) {
          if (next[g.groupCode] === undefined) {
            next[g.groupCode] = g.defaultSizes.map((s) => s.size).join(", ");
          }
        }
        return next;
      });

      setRows((prev) =>
        prev.map((r) => {
          const p = previewById.get(r.clientId);
          if (!p) return r;
          return {
            ...r,
            groupCode: p.groupCode || r.groupCode,
            productName: p.productName || r.productName,
            serverStatus: p.status,
            existingProductName: p.existingProductName,
            similarProductNames: p.similarProductNames,
            serverError: p.error,
            selected: p.status !== "invalid" && r.selected,
          };
        })
      );
      setStep("preview");
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : "Lỗi xem trước dữ liệu.");
    } finally {
      setPreviewLoading(false);
    }
  }

  async function ingestPickedFiles(picked: DroppedEntryFile[], fallbackGroup?: string) {
    if (picked.length === 0) return;
    setGlobalError(null);

    const fileMap = new Map<string, File>();
    const rawMeta = picked.map((item, idx) => {
      const clientId = `f-${Date.now()}-${idx}`;
      fileMap.set(clientId, item.file);
      return {
        clientId,
        relativePath: item.relativePath,
        fileName: item.file.name,
        fileSize: item.file.size,
        mimeType: item.file.type,
      };
    });

    const scanned = scanImportFiles(rawMeta, {
      fallbackGroupCode: fallbackGroup,
      maxBytes: PURCHASING_MAX_IMAGE_BYTES,
    });

    setIgnoredCounts({
      system: scanned.ignoredSystemCount,
      nonImage: scanned.ignoredNonImageCount,
    });

    if (scanned.entries.length === 0) {
      setGlobalError("Không tìm thấy file ảnh hợp lệ (JPG, PNG, WEBP) trong nguồn đã chọn.");
      return;
    }

    // Revoke previous previews before replacing
    for (const r of rows) URL.revokeObjectURL(r.previewUrl);

    const nextRows: WizardRow[] = scanned.entries.map((e: ParsedImportEntry) => {
      const file = fileMap.get(e.clientId)!;
      return {
        clientId: e.clientId,
        file,
        previewUrl: URL.createObjectURL(file),
        relativePath: e.relativePath,
        groupCode: e.groupCode,
        productName: e.productName,
        selected: !e.error,
        duplicateAction: globalDuplicateAction,
        scanWarning: e.warning,
        scanError: e.error,
        serverStatus: e.error ? "invalid" : "pending_preview",
        existingProductName: null,
        similarProductNames: [],
        execStatus: "idle",
      };
    });

    setRows(nextRows);
    await runServerPreview(nextRows);
  }

  function applyGlobalDuplicatePolicy(policy: DuplicatePolicy) {
    setGlobalDuplicateAction(policy);
    setRows((prev) => prev.map((r) => ({ ...r, duplicateAction: policy })));
  }

  async function executeQueue(targetIds: string[]) {
    const idSet = new Set(targetIds);
    const queue = rowsRef.current.filter((r) => idSet.has(r.clientId));
    if (queue.length === 0) return;

    setStep("running");
    setProgressDone(0);
    setProgressTotal(queue.length);
    setGlobalError(null);

    let cursor = 0;
    let completed = 0;

    async function worker() {
      while (cursor < queue.length) {
        const idx = cursor++;
        const row = queue[idx];

        setRows((prev) =>
          prev.map((r) => (r.clientId === row.clientId ? { ...r, execStatus: "uploading", execMessage: undefined } : r))
        );

        try {
          const sizes = parseSizesInput(groupSizesText[row.groupCode] ?? "");
          const groupSum = groupSummaries.find((g) => g.groupCode === row.groupCode);
          const defaultKey = (groupSum?.defaultSizes ?? []).map((s) => s.size).join(",");
          const chosenKey = sizes.map((s) => s.size).join(",");
          const importSizeMode =
            sizes.length === 0 && defaultKey === ""
              ? "none"
              : sizes.length === 0 || (defaultKey !== "" && chosenKey === defaultKey) || (defaultKey === "" && saveGroupSizes)
                ? "inherit"
                : "custom";

          const fd = new FormData();
          fd.set("image", row.file);
          fd.set("groupCode", row.groupCode);
          fd.set("productName", row.productName);
          fd.set("createGroupIfMissing", String(createMissingGroups));
          fd.set("saveSizesAsGroupDefault", String(saveGroupSizes));
          fd.set("duplicateAction", row.duplicateAction);
          fd.set("sizeMode", importSizeMode);
          fd.set("sizesJson", JSON.stringify(sizes));

          const res = await fetch("/api/purchasing/import/execute", {
            method: "POST",
            body: fd,
          });
          const data = await res.json();
          if (!res.ok || !data.success) {
            throw new Error(data.errorMessage || "Upload thất bại.");
          }

          setRows((prev) =>
            prev.map((r) =>
              r.clientId === row.clientId
                ? {
                    ...r,
                    execStatus: data.outcome as "created" | "updated" | "skipped",
                    execMessage:
                      data.outcome === "created"
                        ? "Đã tạo mới"
                        : data.outcome === "updated"
                          ? "Đã cập nhật"
                          : "Đã bỏ qua (trùng)",
                  }
                : r
            )
          );
        } catch (err) {
          setRows((prev) =>
            prev.map((r) =>
              r.clientId === row.clientId
                ? {
                    ...r,
                    execStatus: "failed",
                    execMessage: err instanceof Error ? err.message : "Lỗi không xác định",
                  }
                : r
            )
          );
        } finally {
          completed++;
          setProgressDone(completed);
        }
      }
    }

    const workers = Array.from({ length: Math.min(UPLOAD_CONCURRENCY, queue.length) }, () => worker());
    await Promise.all(workers);
    setStep("done");
  }

  const stats = useMemo(() => {
    let newCount = 0;
    let dupCount = 0;
    let invalidCount = 0;
    let selectedCount = 0;
    let createdCount = 0;
    let updatedCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    for (const r of rows) {
      if (r.serverStatus === "new") newCount++;
      else if (r.serverStatus === "duplicate") dupCount++;
      else if (r.serverStatus === "invalid") invalidCount++;
      if (r.selected && r.serverStatus !== "invalid") selectedCount++;
      if (r.execStatus === "created") createdCount++;
      else if (r.execStatus === "updated") updatedCount++;
      else if (r.execStatus === "skipped") skippedCount++;
      else if (r.execStatus === "failed") failedCount++;
    }
    return { newCount, dupCount, invalidCount, selectedCount, createdCount, updatedCount, skippedCount, failedCount };
  }, [rows]);

  const progressPct = progressTotal > 0 ? Math.round((progressDone / progressTotal) * 100) : 0;

  return (
    <PageContainer>
      <PageHeader
        title="Import thư mục ảnh hàng loạt"
        description="Chọn trực tiếp thư mục ảnh từ Windows (1 nhóm hoặc nhiều nhóm), xem trước dữ liệu trùng và upload từng lô an toàn."
        actions={
          step !== "select" && step !== "running" ? (
            <Button variant="outline" onClick={clearCurrentRows}>
              <RotateCcw className="mr-1.5 size-4" /> Chọn nguồn khác
            </Button>
          ) : undefined
        }
      />

      {globalError && (
        <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {globalError}
        </div>
      )}

      {/* STEP 1: Source selection */}
      {step === "select" && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              void readDataTransferFiles(e.dataTransfer).then((files) => ingestPickedFiles(files, manualGroupCode));
            }}
            className={`border-2 border-dashed transition-colors ${dragActive ? "border-primary bg-primary/5" : ""}`}
          >
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <FolderOpen className="size-5 text-primary" /> Chọn thư mục ảnh (khuyến nghị)
              </CardTitle>
              <CardDescription>
                Hỗ trợ chọn 1 thư mục nhóm (vd <code className="font-mono">CCSILI/</code>) hoặc thư mục cha chứa nhiều nhóm (vd{" "}
                <code className="font-mono">products/CCSILI/</code>, <code className="font-mono">products/BALI/</code>), hoặc kéo thả trực tiếp vào đây.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <input
                ref={folderInputRef}
                type="file"
                // @ts-expect-error webkitdirectory is standard in Chromium/Firefox/Safari
                webkitdirectory=""
                directory=""
                multiple
                className="hidden"
                onChange={(e) => {
                  const list = Array.from(e.target.files ?? []).map((file) => ({
                    file,
                    relativePath: (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name,
                  }));
                  e.target.value = "";
                  void ingestPickedFiles(list);
                }}
              />
              <Button type="button" onClick={() => folderInputRef.current?.click()} disabled={previewLoading}>
                {previewLoading ? <Loader2 className="mr-1.5 size-4 animate-spin" /> : <FolderOpen className="mr-1.5 size-4" />}
                Chọn thư mục từ máy tính
              </Button>
              <p className="text-xs text-muted-foreground">
                Tự động giữ dấu tiếng Việt, giữ số 0 đầu (02, 08), bỏ qua Thumbs.db / desktop.ini / __MACOSX.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2 text-base">
                <ImagePlus className="size-5 text-primary" /> Chọn nhiều file ảnh vào 1 nhóm
              </CardTitle>
              <CardDescription>
                Dùng khi bạn chọn nhiều file ảnh rời và muốn gán thủ công vào một nhóm sản phẩm cụ thể.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="space-y-1.5">
                <label className="text-xs font-medium">Nhóm đích cho các file chọn thủ công</label>
                <select
                  value={manualGroupCode}
                  onChange={(e) => setManualGroupCode(e.target.value)}
                  className="h-9 w-full rounded-md border bg-background px-2.5 text-sm"
                >
                  {existingGroups.map((g) => (
                    <option key={g.id} value={g.code}>
                      {g.code} — {g.name}
                    </option>
                  ))}
                </select>
              </div>
              <input
                ref={filesInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                className="hidden"
                onChange={(e) => {
                  const list = Array.from(e.target.files ?? []).map((file) => ({
                    file,
                    relativePath: file.name,
                  }));
                  e.target.value = "";
                  void ingestPickedFiles(list, manualGroupCode);
                }}
              />
              <Button
                type="button"
                variant="outline"
                onClick={() => filesInputRef.current?.click()}
                disabled={previewLoading || !manualGroupCode}
              >
                <Upload className="mr-1.5 size-4" /> Chọn nhiều file ảnh
              </Button>
            </CardContent>
          </Card>
        </div>
      )}

      {/* STEP 2–5: Group Sizes + Preview + Confirm */}
      {step === "preview" && (
        <div className="space-y-4">
          {/* Summary metrics */}
          <div className="grid gap-3 grid-cols-2 sm:grid-cols-5">
            <Card><CardContent className="p-3"><div className="text-xs text-muted-foreground">Tổng file ảnh</div><div className="text-xl font-bold">{rows.length}</div></CardContent></Card>
            <Card><CardContent className="p-3"><div className="text-xs text-muted-foreground">Tổng nhóm</div><div className="text-xl font-bold">{groupSummaries.length}</div></CardContent></Card>
            <Card><CardContent className="p-3"><div className="text-xs text-emerald-700 dark:text-emerald-400">Sản phẩm mới</div><div className="text-xl font-bold text-emerald-700 dark:text-emerald-400">{stats.newCount}</div></CardContent></Card>
            <Card><CardContent className="p-3"><div className="text-xs text-amber-700 dark:text-amber-400">Sản phẩm trùng</div><div className="text-xl font-bold text-amber-700 dark:text-amber-400">{stats.dupCount}</div></CardContent></Card>
            <Card><CardContent className="p-3"><div className="text-xs text-destructive">Không hợp lệ</div><div className="text-xl font-bold text-destructive">{stats.invalidCount}</div></CardContent></Card>
          </div>

          {(ignoredCounts.system > 0 || ignoredCounts.nonImage > 0) && (
            <p className="text-xs text-muted-foreground">
              Đã tự động bỏ qua {ignoredCounts.system} file hệ thống (Thumbs.db/desktop.ini/__MACOSX) và {ignoredCounts.nonImage} file không phải ảnh.
            </p>
          )}

          {/* Group sizes configuration */}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Thiết lập kích thước cho từng nhóm phát hiện</CardTitle>
              <CardDescription>
                Sử dụng kích thước mặc định sẵn có của nhóm hoặc nhập thêm (ngăn cách bằng dấu phẩy). Hệ thống không tự suy luận kích thước từ pixel ảnh.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-2">
                {groupSummaries.map((g) => (
                  <div key={g.groupCode} className="flex flex-col gap-1.5 rounded-lg border p-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-sm font-semibold">{g.groupCode}</span>
                      <div className="flex items-center gap-1.5">
                        <Badge variant={g.exists ? "secondary" : "outline"} className="text-[11px]">
                          {g.exists ? "Đã có nhóm" : "Nhóm mới"}
                        </Badge>
                        <span className="text-xs text-muted-foreground">{g.totalFiles} ảnh</span>
                      </div>
                    </div>
                    <Input
                      className="h-8 text-xs"
                      value={groupSizesText[g.groupCode] ?? ""}
                      onChange={(e) =>
                        setGroupSizesText((prev) => ({ ...prev, [g.groupCode]: e.target.value }))
                      }
                      placeholder="Kích thước (VD: 40x60, 50x70, 60x90)"
                    />
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-2 border-t text-xs">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={createMissingGroups}
                    onChange={(e) => setCreateMissingGroups(e.target.checked)}
                  />
                  Tự tạo nhóm mới nếu chưa có trong danh mục
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="checkbox"
                    checked={saveGroupSizes}
                    onChange={(e) => setSaveGroupSizes(e.target.checked)}
                  />
                  Lưu kích thước vào nhóm nếu nhóm chưa có size mặc định
                </label>
                <div className="flex items-center gap-2 ml-auto">
                  <span className="font-medium">Xử lý sản phẩm trùng:</span>
                  <select
                    value={globalDuplicateAction}
                    onChange={(e) => applyGlobalDuplicatePolicy(e.target.value as DuplicatePolicy)}
                    className="h-8 rounded-md border bg-background px-2 text-xs"
                  >
                    <option value="skip">Bỏ qua (mặc định)</option>
                    <option value="update_image">Cập nhật ảnh (giữ nguyên thông tin)</option>
                    <option value="update_all">Cập nhật ảnh & kích thước</option>
                  </select>
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Preview table */}
          <Card>
            <CardHeader className="pb-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="text-base">Xem trước chi tiết ({rows.length} file)</CardTitle>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={previewLoading}
                    onClick={() => void runServerPreview(rows)}
                  >
                    <RefreshCw className={`mr-1.5 size-3.5 ${previewLoading ? "animate-spin" : ""}`} /> Quét lại trùng
                  </Button>
                  <Button
                    type="button"
                    disabled={stats.selectedCount === 0 || previewLoading}
                    onClick={() =>
                      void executeQueue(
                        rows.filter((r) => r.selected && r.serverStatus !== "invalid").map((r) => r.clientId)
                      )
                    }
                  >
                    <Upload className="mr-1.5 size-4" /> Xác nhận Import ({stats.selectedCount} mẫu)
                  </Button>
                </div>
              </div>
            </CardHeader>
            <CardContent className="p-0">
              <div className="max-h-[520px] overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-10">Chọn</TableHead>
                      <TableHead className="w-16">Ảnh</TableHead>
                      <TableHead className="w-32">Nhóm</TableHead>
                      <TableHead>Tên mẫu phân loại</TableHead>
                      <TableHead className="w-36">Trạng thái</TableHead>
                      <TableHead className="w-44">Hành động</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((r) => (
                      <TableRow key={r.clientId} className={!r.selected ? "opacity-55" : undefined}>
                        <TableCell>
                          <input
                            type="checkbox"
                            disabled={r.serverStatus === "invalid"}
                            checked={r.selected && r.serverStatus !== "invalid"}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((x) => (x.clientId === r.clientId ? { ...x, selected: e.target.checked } : x))
                              )
                            }
                          />
                        </TableCell>
                        <TableCell>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={r.previewUrl} alt={r.productName} className="size-11 rounded border bg-white object-contain" />
                        </TableCell>
                        <TableCell>
                          <Input
                            className="h-8 font-mono text-xs"
                            value={r.groupCode}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((x) =>
                                  x.clientId === r.clientId ? { ...x, groupCode: e.target.value.toUpperCase() } : x
                                )
                              )
                            }
                          />
                        </TableCell>
                        <TableCell>
                          <Input
                            className="h-8 text-xs"
                            value={r.productName}
                            onChange={(e) =>
                              setRows((prev) =>
                                prev.map((x) =>
                                  x.clientId === r.clientId ? { ...x, productName: e.target.value } : x
                                )
                              )
                            }
                          />
                          <div className="mt-1 text-[11px] text-muted-foreground truncate max-w-[300px]" title={r.relativePath}>
                            {r.relativePath} · {(r.file.size / 1024).toFixed(0)} KB
                          </div>
                          {r.similarProductNames.length > 0 && (
                            <div className="mt-1 flex items-center gap-1 text-[11px] text-amber-600 dark:text-amber-400">
                              <AlertTriangle className="size-3 shrink-0" />
                              Tên gần giống: {r.similarProductNames.slice(0, 2).join(", ")} (không tự gộp)
                            </div>
                          )}
                          {(r.scanWarning || r.serverError) && (
                            <div className="mt-1 text-[11px] text-destructive">{r.serverError ?? r.scanWarning}</div>
                          )}
                        </TableCell>
                        <TableCell>
                          {r.serverStatus === "new" && <Badge variant="default">Mới</Badge>}
                          {r.serverStatus === "duplicate" && <Badge variant="secondary">Trùng</Badge>}
                          {r.serverStatus === "invalid" && <Badge variant="destructive">Lỗi</Badge>}
                        </TableCell>
                        <TableCell>
                          {r.serverStatus === "duplicate" ? (
                            <select
                              value={r.duplicateAction}
                              onChange={(e) =>
                                setRows((prev) =>
                                  prev.map((x) =>
                                    x.clientId === r.clientId
                                      ? { ...x, duplicateAction: e.target.value as DuplicatePolicy }
                                      : x
                                  )
                                )
                              }
                              className="h-8 w-full rounded-md border bg-background px-2 text-xs"
                            >
                              <option value="skip">Bỏ qua</option>
                              <option value="update_image">Cập nhật ảnh</option>
                              <option value="update_all">Cập nhật ảnh & size</option>
                            </select>
                          ) : r.serverStatus === "new" ? (
                            <span className="text-xs text-muted-foreground">Tạo mới</span>
                          ) : (
                            <span className="text-xs text-destructive">Không import</span>
                          )}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}

      {/* STEP 6–7: Progress & Result */}
      {(step === "running" || step === "done") && (
        <div className="space-y-4">
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="flex items-center justify-between text-base">
                <span>{step === "running" ? "Đang import danh mục..." : "Kết quả import"}</span>
                <span className="text-sm font-normal text-muted-foreground">
                  {progressDone}/{progressTotal} ({progressPct}%)
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full bg-primary transition-all duration-200"
                  style={{ width: `${progressPct}%` }}
                />
              </div>

              <div className="grid gap-3 grid-cols-2 sm:grid-cols-4 text-sm">
                <div className="rounded-md border p-2.5">
                  <div className="text-xs text-muted-foreground">Tạo mới</div>
                  <div className="text-lg font-bold text-emerald-600">{stats.createdCount}</div>
                </div>
                <div className="rounded-md border p-2.5">
                  <div className="text-xs text-muted-foreground">Cập nhật</div>
                  <div className="text-lg font-bold text-blue-600">{stats.updatedCount}</div>
                </div>
                <div className="rounded-md border p-2.5">
                  <div className="text-xs text-muted-foreground">Bỏ qua</div>
                  <div className="text-lg font-bold text-muted-foreground">{stats.skippedCount}</div>
                </div>
                <div className="rounded-md border p-2.5">
                  <div className="text-xs text-muted-foreground">Thất bại</div>
                  <div className="text-lg font-bold text-destructive">{stats.failedCount}</div>
                </div>
              </div>

              {step === "done" && (
                <div className="flex flex-wrap items-center gap-2 pt-1">
                  {stats.failedCount > 0 && (
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={() =>
                        void executeQueue(rows.filter((r) => r.execStatus === "failed").map((r) => r.clientId))
                      }
                    >
                      <RefreshCw className="mr-1.5 size-4" /> Thử lại {stats.failedCount} file lỗi
                    </Button>
                  )}
                  <Link href="/apps/purchasing/catalog">
                    <Button size="sm">Xem danh mục mẫu</Button>
                  </Link>
                  <Button variant="outline" size="sm" onClick={clearCurrentRows}>
                    Import đợt mới
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent className="p-0">
              <div className="max-h-[420px] overflow-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead className="w-28">Nhóm</TableHead>
                      <TableHead>Tên mẫu</TableHead>
                      <TableHead className="w-36">Kết quả</TableHead>
                      <TableHead>Chi tiết</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows
                      .filter((r) => r.execStatus !== "idle")
                      .map((r) => (
                        <TableRow key={r.clientId}>
                          <TableCell className="font-mono text-xs">{r.groupCode}</TableCell>
                          <TableCell className="text-sm">{r.productName}</TableCell>
                          <TableCell>
                            {r.execStatus === "uploading" && (
                              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                                <Loader2 className="size-3.5 animate-spin" /> Đang tải...
                              </span>
                            )}
                            {(r.execStatus === "created" || r.execStatus === "updated") && (
                              <span className="inline-flex items-center gap-1 text-xs text-emerald-600">
                                <CheckCircle2 className="size-3.5" /> {r.execStatus === "created" ? "Thành công" : "Cập nhật"}
                              </span>
                            )}
                            {r.execStatus === "skipped" && (
                              <Badge variant="secondary" className="text-[11px]">Bỏ qua</Badge>
                            )}
                            {r.execStatus === "failed" && (
                              <span className="inline-flex items-center gap-1 text-xs text-destructive">
                                <XCircle className="size-3.5" /> Thất bại
                              </span>
                            )}
                          </TableCell>
                          <TableCell className="text-xs text-muted-foreground">{r.execMessage ?? "—"}</TableCell>
                        </TableRow>
                      ))}
                  </TableBody>
                </Table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </PageContainer>
  );
}
