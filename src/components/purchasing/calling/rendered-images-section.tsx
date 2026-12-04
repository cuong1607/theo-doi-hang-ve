"use client";

import { useEffect, useState } from "react";
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  CheckSquare,
  Download,
  Image as ImageIcon,
  Layers,
  Loader2,
  RefreshCw,
  Share2,
  Square,
  ZoomIn,
} from "lucide-react";

import {
  downloadRenderedImagesAsZip,
  downloadSingleRenderedImage,
  type RenderedImageAsset,
} from "@/lib/purchasing/image-generator/client-files";
import type { PublicImageJobSummary } from "@/lib/purchasing/image-generator/index";
import {
  detectShareSupport,
  formatBytes,
  SHARE_BATCH_SIZE_OPTIONS,
  shareFiles,
  splitIntoShareBatches,
  sumFileBytes,
  type ShareBatchSizeOption,
  type ShareFilesResult,
  type ShareFilesStatus,
  type ShareSupportReport,
} from "@/lib/purchasing/share/index";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";

export type ImageJobRenderState =
  | { status: "idle" }
  | { status: "rendering" }
  | { status: "done"; asset: RenderedImageAsset }
  | { status: "error"; errorCode?: string; errorMessage: string };

type BatchUiState = {
  status: "idle" | "sharing" | ShareFilesStatus;
  message?: string;
  confirmedSent?: boolean;
};

function batchStatusBadge(state: BatchUiState | undefined) {
  if (state?.confirmedSent) {
    return (
      <Badge variant="default" className="bg-emerald-600 text-[10px]">
        Đã đánh dấu gửi
      </Badge>
    );
  }
  if (!state || state.status === "idle") {
    return (
      <Badge variant="outline" className="text-[10px]">
        Chưa chia sẻ
      </Badge>
    );
  }
  if (state.status === "sharing") {
    return (
      <Badge variant="secondary" className="gap-1 text-[10px]">
        <Loader2 className="size-2.5 animate-spin" /> Đang mở chia sẻ
      </Badge>
    );
  }
  if (state.status === "handed-off") {
    return (
      <Badge variant="secondary" className="text-[10px] text-emerald-700 dark:text-emerald-300">
        Đã chuyển sang chia sẻ
      </Badge>
    );
  }
  if (state.status === "cancelled-or-unavailable") {
    return (
      <Badge variant="outline" className="text-[10px] text-amber-700 dark:text-amber-300">
        Đã hủy / đóng
      </Badge>
    );
  }
  if (state.status === "unsupported") {
    return (
      <Badge variant="outline" className="text-[10px] text-amber-700 dark:text-amber-300">
        Không hỗ trợ
      </Badge>
    );
  }
  return (
    <Badge variant="destructive" className="text-[10px]">
      Thất bại
    </Badge>
  );
}

export function RenderedImagesSection({
  mode,
  imageJobs,
  jobStates,
  onRetryOne,
  onRetryAllFailed,
}: {
  mode: "desktop" | "mobile";
  imageJobs: readonly PublicImageJobSummary[];
  jobStates: Readonly<Record<string, ImageJobRenderState>>;
  onRetryOne: (productId: string) => void;
  onRetryAllFailed: () => void;
}) {
  const [selectedIds, setSelectedIds] = useState<Set<string>>(
    () => new Set(imageJobs.map((j) => j.productId))
  );
  const [zipping, setZipping] = useState(false);
  const [sharingKey, setSharingKey] = useState<string | null>(null);
  const [lastShareFeedback, setLastShareFeedback] = useState<ShareFilesResult | null>(null);
  const [batchSize, setBatchSize] = useState<ShareBatchSizeOption>(10);
  const [showBatchPanel, setShowBatchPanel] = useState(false);
  const [batchStates, setBatchStates] = useState<Record<number, BatchUiState>>({});
  const [zoomAsset, setZoomAsset] = useState<RenderedImageAsset | null>(null);
  const [supportReport, setSupportReport] = useState<ShareSupportReport | null>(null);

  useEffect(() => {
    const timer = setTimeout(() => {
      setSupportReport(detectShareSupport());
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  const total = imageJobs.length;
  let doneCount = 0;
  let errorCount = 0;
  let renderingCount = 0;
  const readyAssets: RenderedImageAsset[] = [];

  for (const job of imageJobs) {
    const st = jobStates[job.productId];
    if (!st || st.status === "idle") continue;
    if (st.status === "rendering") renderingCount++;
    else if (st.status === "done") {
      doneCount++;
      readyAssets.push(st.asset);
    } else if (st.status === "error") {
      errorCount++;
    }
  }

  const completed = doneCount + errorCount;
  const pct = total > 0 ? Math.round((completed / total) * 100) : 0;
  const isRendering = renderingCount > 0 || (total > 0 && completed < total);

  const selectedAssets = readyAssets.filter((a) => selectedIds.has(a.productId));
  const selectedBytes = sumFileBytes(selectedAssets.map((a) => a.file));

  const batches = splitIntoShareBatches(selectedAssets, batchSize);

  const needsBatching = selectedAssets.length > batchSize;
  const batchPanelVisible = needsBatching || showBatchPanel;
  const isAnySharing = sharingKey !== null;

  function toggleSelect(productId: string) {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
    setBatchStates({});
  }

  function selectAllReady() {
    setSelectedIds(new Set(imageJobs.map((j) => j.productId)));
    setBatchStates({});
  }

  function deselectAll() {
    setSelectedIds(new Set());
    setBatchStates({});
  }

  function handleChangeBatchSize(nextSize: ShareBatchSizeOption) {
    setBatchSize(nextSize);
    setBatchStates({});
  }

  // IMPORTANT: Invoke shareFiles() synchronously inside user click handler with pre-built File[]
  // so mobile browsers preserve transient user activation.
  function handleShareSelected() {
    if (selectedAssets.length === 0 || isRendering || isAnySharing) return;
    if (selectedAssets.length > batchSize) {
      setShowBatchPanel(true);
      setLastShareFeedback({
        status: "handed-off",
        fileCount: selectedAssets.length,
        totalBytes: selectedBytes,
        message: `Đang có ${selectedAssets.length} ảnh (nhiều hơn ${batchSize} ảnh/đợt). Hãy bấm "Chia sẻ đợt này" cho từng đợt bên dưới để gửi sang Zalo ổn định nhất.`,
      });
      return;
    }

    const files = selectedAssets.map((a) => a.file);
    setSharingKey("all");
    void shareFiles(files).then((res) => {
      setLastShareFeedback(res);
      setSharingKey(null);
    });
  }

  function handleShareSingle(asset: RenderedImageAsset) {
    if (isAnySharing) return;
    setSharingKey(`single:${asset.productId}`);
    void shareFiles([asset.file]).then((res) => {
      setLastShareFeedback(res);
      setSharingKey(null);
    });
  }

  function handleShareBatch(batchIndex: number, assets: readonly RenderedImageAsset[]) {
    if (assets.length === 0 || isAnySharing) return;
    const files = assets.map((a) => a.file);
    setSharingKey(`batch:${batchIndex}`);
    setBatchStates((prev) => ({
      ...prev,
      [batchIndex]: { ...prev[batchIndex], status: "sharing" },
    }));

    void shareFiles(files).then((res) => {
      setLastShareFeedback(res);
      setBatchStates((prev) => ({
        ...prev,
        [batchIndex]: {
          ...prev[batchIndex],
          status: res.status,
          message: res.message,
        },
      }));
      setSharingKey(null);
    });
  }

  function toggleBatchConfirmed(batchIndex: number) {
    setBatchStates((prev) => ({
      ...prev,
      [batchIndex]: {
        status: prev[batchIndex]?.status ?? "idle",
        message: prev[batchIndex]?.message,
        confirmedSent: !prev[batchIndex]?.confirmedSent,
      },
    }));
  }

  async function handleDownloadZip() {
    const targets = selectedAssets.length > 0 ? selectedAssets : readyAssets;
    if (targets.length === 0 || zipping) return;
    setZipping(true);
    try {
      await downloadRenderedImagesAsZip(targets);
    } finally {
      setZipping(false);
    }
  }

  const allReadySelected =
    readyAssets.length > 0 && readyAssets.every((a) => selectedIds.has(a.productId));
  const confirmedBatchCount = batches.filter((b) => batchStates[b.batchIndex]?.confirmedSent).length;

  return (
    <div className="space-y-3 rounded-lg border p-3">
      {/* Header & overall status */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold">
          <ImageIcon className="size-4 text-primary" />
          <span>
            Ảnh gọi hàng ({doneCount}/{total})
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {isRendering && (
            <Badge variant="secondary" className="gap-1 text-[11px]">
              <Loader2 className="size-3 animate-spin" /> Đang sinh {completed}/{total}
            </Badge>
          )}
          {!isRendering && errorCount === 0 && doneCount === total && total > 0 && (
            <Badge variant="default" className="gap-1 text-[11px]">
              <CheckCircle2 className="size-3" /> Đã sinh đủ
            </Badge>
          )}
          {!isRendering && errorCount > 0 && doneCount > 0 && (
            <Badge variant="secondary" className="gap-1 text-[11px] text-amber-700 dark:text-amber-300">
              <AlertCircle className="size-3" /> Một phần ({errorCount} lỗi)
            </Badge>
          )}
          {!isRendering && errorCount > 0 && doneCount === 0 && (
            <Badge variant="destructive" className="gap-1 text-[11px]">
              <AlertCircle className="size-3" /> Thất bại ({errorCount})
            </Badge>
          )}
        </div>
      </div>

      {/* Progress bar */}
      {total > 0 && (
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
          <div
            className="h-full bg-primary transition-all duration-200"
            style={{ width: `${pct}%` }}
          />
        </div>
      )}

      {/* Partial success warning */}
      {!isRendering && errorCount > 0 && doneCount > 0 && (
        <div
          role="alert"
          className="rounded-md border border-amber-300 bg-amber-50 px-2.5 py-2 text-xs text-amber-900 dark:border-amber-800 dark:bg-amber-950/50 dark:text-amber-200"
        >
          Có <strong>{errorCount}</strong> ảnh bị lỗi chưa sinh được. Bạn vẫn có thể chia sẻ{" "}
          <strong>{doneCount}</strong> ảnh đã sẵn sàng hoặc bấm &ldquo;Thử lại ảnh lỗi&rdquo;.
        </div>
      )}

      {/* Selection summary bar */}
      {readyAssets.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-muted/50 px-2.5 py-1.5 text-xs">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={allReadySelected ? deselectAll : selectAllReady}
              className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
            >
              {allReadySelected ? (
                <>
                  <CheckSquare className="size-3.5" /> Bỏ chọn tất cả
                </>
              ) : (
                <>
                  <Square className="size-3.5" /> Chọn tất cả ({readyAssets.length})
                </>
              )}
            </button>
          </div>
          <span className="text-[11px] text-muted-foreground tabular-nums">
            Đã chọn <strong>{selectedAssets.length}</strong> ảnh · {formatBytes(selectedBytes)}
          </span>
        </div>
      )}

      {/* Primary Action Toolbar */}
      <div className="flex flex-wrap items-center gap-2">
        {readyAssets.length > 0 && (
          <Button
            type="button"
            size={mode === "mobile" ? "default" : "sm"}
            className={mode === "mobile" ? "w-full min-h-11 font-semibold" : ""}
            disabled={selectedAssets.length === 0 || isRendering || isAnySharing}
            onClick={handleShareSelected}
            data-testid="purchasing-share-selected-btn"
          >
            {sharingKey === "all" ? (
              <Loader2 className="mr-1.5 size-4 animate-spin" />
            ) : (
              <Share2 className="mr-1.5 size-4" />
            )}
            {needsBatching
              ? `Chia sẻ theo đợt (${selectedAssets.length} ảnh → ${batches.length} đợt)`
              : `Chia sẻ ảnh (${selectedAssets.length})`}
          </Button>
        )}

        {readyAssets.length > 1 && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => setShowBatchPanel((v) => !v)}
            data-testid="purchasing-toggle-batch-btn"
          >
            <Layers className="mr-1.5 size-3.5" />
            {batchPanelVisible ? "Ẩn chia đợt" : `Chia đợt (${batchSize}/đợt)`}
          </Button>
        )}

        {mode === "desktop" && readyAssets.length > 0 && (
          <Button
            type="button"
            size="sm"
            variant="secondary"
            disabled={zipping}
            onClick={() => void handleDownloadZip()}
          >
            {zipping ? (
              <Loader2 className="mr-1.5 size-3.5 animate-spin" />
            ) : (
              <Archive className="mr-1.5 size-3.5" />
            )}
            Tải ZIP ({selectedAssets.length > 0 ? selectedAssets.length : readyAssets.length} ảnh)
          </Button>
        )}

        {errorCount > 0 && !isRendering && (
          <Button type="button" size="sm" variant="outline" onClick={onRetryAllFailed}>
            <RefreshCw className="mr-1.5 size-3.5" /> Thử lại {errorCount} ảnh lỗi
          </Button>
        )}
      </div>

      {/* Share support notice when browser doesn't support Web Share file sharing */}
      {supportReport && supportReport.level === "download-only" && readyAssets.length > 0 && (
        <div
          role="note"
          className="rounded-md border border-dashed bg-muted/40 px-2.5 py-2 text-[11px] text-muted-foreground"
          data-testid="purchasing-share-fallback-notice"
        >
          {supportReport.message}
        </div>
      )}

      {/* Honest feedback from the most recent share attempt */}
      {lastShareFeedback && (
        <div
          role="status"
          data-testid="purchasing-share-feedback"
          className={`rounded-md border px-2.5 py-2 text-xs ${
            lastShareFeedback.status === "handed-off"
              ? "border-emerald-300 bg-emerald-50 text-emerald-900 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-200"
              : lastShareFeedback.status === "cancelled-or-unavailable" ||
                  lastShareFeedback.status === "unsupported"
                ? "border-amber-300 bg-amber-50 text-amber-900 dark:border-amber-800 dark:bg-amber-950/40 dark:text-amber-200"
                : "border-destructive/40 bg-destructive/10 text-destructive"
          }`}
        >
          {lastShareFeedback.message}
        </div>
      )}

      {/* Batch Sharing Panel (5 / 10 / 15 / 20 per batch) */}
      {batchPanelVisible && selectedAssets.length > 0 && (
        <div
          className="space-y-2.5 rounded-lg border bg-muted/30 p-2.5"
          data-testid="purchasing-batch-share-panel"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="text-xs font-semibold">
              Chia đợt gửi Zalo ({confirmedBatchCount}/{batches.length} đợt đã đánh dấu gửi)
            </div>
            <div className="flex items-center gap-1">
              <span className="text-[11px] text-muted-foreground">Ảnh/đợt:</span>
              {SHARE_BATCH_SIZE_OPTIONS.map((sizeOpt) => (
                <button
                  key={sizeOpt}
                  type="button"
                  onClick={() => handleChangeBatchSize(sizeOpt)}
                  className={`min-h-7 min-w-8 rounded border px-2 text-xs font-medium transition-colors ${
                    batchSize === sizeOpt
                      ? "border-primary bg-primary text-primary-foreground"
                      : "bg-background hover:bg-muted"
                  }`}
                >
                  {sizeOpt}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            {batches.map((batch) => {
              const st = batchStates[batch.batchIndex];
              const batchBytes = sumFileBytes(batch.items.map((a) => a.file));
              const isThisBatchSharing = sharingKey === `batch:${batch.batchIndex}`;
              const hasSharedBefore =
                st?.status === "handed-off" ||
                st?.status === "cancelled-or-unavailable" ||
                st?.status === "failed";

              return (
                <div
                  key={batch.batchIndex}
                  className="space-y-2 rounded-md border bg-background p-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <div className="font-medium">
                      Đợt {batch.batchIndex + 1}/{batch.totalBatches}: Ảnh {batch.startNumber}–
                      {batch.endNumber}{" "}
                      <span className="font-normal text-muted-foreground">
                        ({batch.items.length} ảnh · {formatBytes(batchBytes)})
                      </span>
                    </div>
                    {batchStatusBadge(st)}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <Button
                      type="button"
                      size="sm"
                      variant={st?.confirmedSent ? "outline" : "default"}
                      className="min-h-9"
                      disabled={isRendering || isAnySharing}
                      onClick={() => handleShareBatch(batch.batchIndex, batch.items)}
                    >
                      {isThisBatchSharing ? (
                        <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                      ) : (
                        <Share2 className="mr-1.5 size-3.5" />
                      )}
                      {hasSharedBefore ? "Chia sẻ lại đợt này" : "Chia sẻ đợt này"}
                    </Button>

                    <label className="inline-flex cursor-pointer items-center gap-1.5 text-[11px] text-muted-foreground select-none">
                      <input
                        type="checkbox"
                        checked={Boolean(st?.confirmedSent)}
                        onChange={() => toggleBatchConfirmed(batch.batchIndex)}
                        className="size-4 accent-primary"
                      />
                      <span>Tôi đã gửi đợt này</span>
                    </label>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Rendered image cards */}
      <div className={mode === "mobile" ? "space-y-2" : "max-h-96 space-y-2 overflow-y-auto pr-1"}>
        {imageJobs.map((job) => {
          const st = jobStates[job.productId] ?? { status: "idle" };
          const checked = selectedIds.has(job.productId);
          const isThisSingleSharing = sharingKey === `single:${job.productId}`;
          return (
            <div
              key={job.productId}
              className="flex items-start gap-2.5 rounded-md border bg-background p-2 text-xs"
            >
              {st.status === "done" && (
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleSelect(job.productId)}
                  className="mt-1 size-4 shrink-0 accent-primary"
                  aria-label={`Chọn ảnh ${job.productName}`}
                />
              )}

              {/* Thumbnail preview of ACTUAL rendered JPEG */}
              <div className="relative flex size-16 shrink-0 items-center justify-center overflow-hidden rounded border bg-muted">
                {st.status === "done" ? (
                  <>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={st.asset.objectUrl}
                      alt={`${job.groupCode} ${job.productName} ${job.sizeSummary}`}
                      className="h-full w-full bg-white object-contain"
                    />
                    <button
                      type="button"
                      onClick={() => setZoomAsset(st.asset)}
                      title="Xem ảnh đã chèn chữ"
                      className="absolute right-0.5 bottom-0.5 rounded bg-black/60 p-1 text-white hover:bg-black/80"
                    >
                      <ZoomIn className="size-3" />
                    </button>
                  </>
                ) : st.status === "rendering" || st.status === "idle" ? (
                  <Loader2 className="size-4 animate-spin text-muted-foreground" />
                ) : (
                  <AlertCircle className="size-5 text-destructive" />
                )}
              </div>

              <div className="min-w-0 flex-1 space-y-1">
                <div className="flex items-center gap-1.5">
                  <Badge variant="secondary" className="px-1.5 py-0 font-mono text-[10px]">
                    {job.groupCode}
                  </Badge>
                  <span className="truncate font-medium" title={job.productName}>
                    {job.productName}
                  </span>
                </div>
                <div className="font-mono text-[11px] text-primary">
                  {job.sizeSummary || `SL: ${job.quantity} (ảnh gốc không chèn chữ)`}
                </div>

                {st.status === "done" && (
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <Button
                      type="button"
                      size="sm"
                      variant="default"
                      className="h-8 px-2.5 text-[11px]"
                      disabled={isAnySharing}
                      onClick={() => handleShareSingle(st.asset)}
                    >
                      {isThisSingleSharing ? (
                        <Loader2 className="mr-1 size-3 animate-spin" />
                      ) : (
                        <Share2 className="mr-1 size-3" />
                      )}
                      Chia sẻ
                    </Button>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 px-2.5 text-[11px]"
                      onClick={() => downloadSingleRenderedImage(st.asset)}
                    >
                      <Download className="mr-1 size-3" /> Lưu (.jpg)
                    </Button>
                    <span className="text-[10px] text-muted-foreground">
                      {formatBytes(st.asset.bytes)}
                    </span>
                  </div>
                )}

                {st.status === "error" && (
                  <div className="space-y-1 pt-0.5">
                    <p className="text-[11px] text-destructive">{st.errorMessage}</p>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      className="h-8 px-2.5 text-[11px]"
                      onClick={() => onRetryOne(job.productId)}
                    >
                      <RefreshCw className="mr-1 size-3" /> Thử lại
                    </Button>
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Full-size preview modal of rendered JPEG */}
      <Dialog open={Boolean(zoomAsset)} onOpenChange={(open) => !open && setZoomAsset(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>
              {zoomAsset?.groupCode} — {zoomAsset?.productName}
              {zoomAsset?.sizeSummary ? ` (${zoomAsset.sizeSummary})` : ""}
            </DialogTitle>
          </DialogHeader>
          {zoomAsset && (
            <div className="space-y-3">
              <div className="flex max-h-[64vh] items-center justify-center overflow-hidden rounded-lg bg-muted/40 p-2">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={zoomAsset.objectUrl}
                  alt={zoomAsset.fileName}
                  className="max-h-[60vh] w-auto object-contain"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
                <span className="truncate font-mono">{zoomAsset.fileName}</span>
                <div className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    disabled={isAnySharing}
                    onClick={() => handleShareSingle(zoomAsset)}
                  >
                    <Share2 className="mr-1.5 size-3.5" /> Chia sẻ
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => downloadSingleRenderedImage(zoomAsset)}
                  >
                    <Download className="mr-1.5 size-3.5" /> Lưu (.jpg)
                  </Button>
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
