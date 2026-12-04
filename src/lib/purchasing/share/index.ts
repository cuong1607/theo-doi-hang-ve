// ============================================================
// PHASE 06: Purchasing — Shared Web Share API & Batch Sharing Utility
//
// Core rules:
//   - Always shares real `File[]` objects (image/jpeg), NEVER URLs or signed links.
//   - Does NOT attach `text` by default so Zalo receives pure photo files cleanly.
//   - Distinguishes `handed-off` (OS share sheet resolved) from `cancelled-or-unavailable`,
//     `unsupported`, `user-activation-required`, `in-progress`, `invalid-data`, `failed`.
//   - NEVER claims "đã gửi sang Zalo thành công" because browsers cannot inspect Zalo's result.
//   - Single-flight guard prevents overlapping share dialogs on double-tap.
//   - Supports explicit runtime injection (`ShareRuntimeEnv`) for deterministic unit tests.
// ============================================================
import { PURCHASING_DEFAULT_SHARE_BATCH_SIZE } from "../config.ts";

export type ShareSupportLevel = "multi-file" | "single-file" | "download-only";

export const SHARE_BATCH_SIZE_OPTIONS = [5, 10, 15, 20] as const;
export type ShareBatchSizeOption = (typeof SHARE_BATCH_SIZE_OPTIONS)[number];

export type ShareFilesStatus =
  | "handed-off"
  | "cancelled-or-unavailable"
  | "unsupported"
  | "user-activation-required"
  | "in-progress"
  | "invalid-data"
  | "failed";

export interface ShareFilesResult {
  status: ShareFilesStatus;
  fileCount: number;
  totalBytes: number;
  message: string;
  errorName?: string;
}

export interface ShareNavigatorLike {
  share?: (data: ShareData) => Promise<void>;
  canShare?: (data?: ShareData) => boolean;
}

export interface ShareRuntimeEnv {
  navigator?: ShareNavigatorLike | null;
  isSecureContext?: boolean;
}

export interface ShareBatch<T> {
  batchIndex: number;
  totalBatches: number;
  startNumber: number;
  endNumber: number;
  items: T[];
}

export interface ShareSupportReport {
  level: ShareSupportLevel;
  isSecureContext: boolean;
  hasShareApi: boolean;
  hasCanShareApi: boolean;
  message: string;
}

let shareInFlight = false;

/** Reset single-flight guard (for unit tests only). */
export function _resetShareInFlightForTests(): void {
  shareInFlight = false;
}

function resolveEnv(env?: ShareRuntimeEnv): {
  nav: ShareNavigatorLike | null;
  isSecure: boolean;
} {
  if (env) {
    return {
      nav: env.navigator ?? null,
      isSecure: env.isSecureContext ?? true,
    };
  }
  const hasWindow = typeof window !== "undefined";
  const isSecure = hasWindow
    ? Boolean(window.isSecureContext)
    : typeof globalThis !== "undefined" && "isSecureContext" in globalThis
      ? Boolean((globalThis as { isSecureContext?: boolean }).isSecureContext)
      : false;
  const nav: ShareNavigatorLike | null =
    typeof navigator !== "undefined" ? (navigator as ShareNavigatorLike) : null;
  return { nav, isSecure };
}

/** Format byte size into a compact human-readable Vietnamese label. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 KB";
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Sum total bytes of a file list. */
export function sumFileBytes(files: readonly Pick<File, "size">[]): number {
  let total = 0;
  for (const f of files) {
    if (Number.isFinite(f.size) && f.size > 0) total += f.size;
  }
  return total;
}

/** Check whether the current runtime is a secure context (HTTPS / localhost). */
export function isSecureShareContext(env?: ShareRuntimeEnv): boolean {
  return resolveEnv(env).isSecure;
}

/** Check whether `navigator.canShare({ files })` allows sharing this exact file list. */
export function canShareFiles(files: readonly File[], env?: ShareRuntimeEnv): boolean {
  if (files.length === 0) return false;
  const { nav, isSecure } = resolveEnv(env);
  if (!isSecure || !nav || typeof nav.share !== "function" || typeof nav.canShare !== "function") {
    return false;
  }
  try {
    return Boolean(nav.canShare({ files: [...files] }));
  } catch {
    return false;
  }
}

/** Create lightweight probe File objects for feature detection when no real image is ready yet. */
function makeProbeFiles(count: number): File[] {
  if (typeof File === "undefined") return [];
  return Array.from({ length: count }, (_, idx) =>
    new File([new Uint8Array([0xff, 0xd8, 0xff, 0xd9])], `probe-${idx + 1}.jpg`, {
      type: "image/jpeg",
    })
  );
}

/**
 * Inspect browser Web Share file capability and return an honest Vietnamese explanation.
 * Does not trigger any OS dialog.
 */
export function detectShareSupport(
  sampleFiles?: readonly File[],
  env?: ShareRuntimeEnv
): ShareSupportReport {
  const { nav, isSecure } = resolveEnv(env);
  const hasShareApi = Boolean(nav && typeof nav.share === "function");
  const hasCanShareApi = Boolean(nav && typeof nav.canShare === "function");

  if (!isSecure) {
    return {
      level: "download-only",
      isSecureContext: false,
      hasShareApi,
      hasCanShareApi,
      message:
        "Trình duyệt đang chạy ở kết nối không bảo mật (HTTP). Cần mở qua HTTPS để chia sẻ ảnh trực tiếp sang Zalo; hiện tại bạn có thể lưu ảnh về máy.",
    };
  }

  if (!hasShareApi || !hasCanShareApi) {
    return {
      level: "download-only",
      isSecureContext: true,
      hasShareApi,
      hasCanShareApi,
      message:
        "Trình duyệt này chưa hỗ trợ chia sẻ file ảnh trực tiếp. Bạn có thể lưu từng ảnh (.jpg) hoặc mở bằng Chrome (Android) / Safari (iPhone).",
    };
  }

  const probes =
    sampleFiles && sampleFiles.length >= 2
      ? [sampleFiles[0], sampleFiles[1]]
      : sampleFiles && sampleFiles.length === 1
        ? [sampleFiles[0], sampleFiles[0]]
        : makeProbeFiles(2);

  if (probes.length === 0) {
    return {
      level: "download-only",
      isSecureContext: true,
      hasShareApi,
      hasCanShareApi,
      message: "Thiết bị chưa hỗ trợ tạo file ảnh chia sẻ trực tiếp. Vui lòng lưu ảnh về máy.",
    };
  }

  if (canShareFiles(probes, env)) {
    return {
      level: "multi-file",
      isSecureContext: true,
      hasShareApi,
      hasCanShareApi,
      message: "Hỗ trợ chia sẻ nhiều file ảnh trực tiếp sang Zalo qua hộp thoại chia sẻ của máy.",
    };
  }

  if (canShareFiles([probes[0]], env)) {
    return {
      level: "single-file",
      isSecureContext: true,
      hasShareApi,
      hasCanShareApi,
      message:
        "Trình duyệt chỉ hỗ trợ chia sẻ từng ảnh một. Bạn có thể chia sẻ lẻ từng ảnh hoặc lưu ảnh về máy.",
    };
  }

  return {
    level: "download-only",
    isSecureContext: true,
    hasShareApi,
    hasCanShareApi,
    message:
      "Trình duyệt hiện tại không cho phép chia sẻ file ảnh JPEG trực tiếp. Vui lòng lưu ảnh về máy rồi gửi qua Zalo.",
  };
}

/**
 * Invoke native OS Web Share API with real JPEG `File[]` objects.
 *
 * IMPORTANT: Call this synchronously inside a user click/tap handler using pre-built `File[]`
 * so mobile browsers preserve user activation (transient activation).
 */
export async function shareFiles(
  files: readonly File[],
  options?: { title?: string },
  env?: ShareRuntimeEnv
): Promise<ShareFilesResult> {
  const totalBytes = sumFileBytes(files);
  const fileCount = files.length;

  if (fileCount === 0) {
    return {
      status: "invalid-data",
      fileCount: 0,
      totalBytes: 0,
      message: "Chưa có ảnh nào được chọn để chia sẻ.",
    };
  }

  if (shareInFlight) {
    return {
      status: "in-progress",
      fileCount,
      totalBytes,
      message: "Hộp thoại chia sẻ đang mở. Vui lòng hoàn tất hoặc đóng trước khi bấm lại.",
      errorName: "InFlight",
    };
  }

  const { nav, isSecure } = resolveEnv(env);
  if (!isSecure || !nav || typeof nav.share !== "function") {
    return {
      status: "unsupported",
      fileCount,
      totalBytes,
      message:
        "Trình duyệt hiện tại không hỗ trợ chia sẻ ảnh trực tiếp. Hãy dùng nút Lưu ảnh (.jpg) rồi gửi qua Zalo.",
    };
  }

  const fileList = [...files];
  if (!canShareFiles(fileList, env)) {
    return {
      status: "unsupported",
      fileCount,
      totalBytes,
      message:
        fileCount > 1
          ? `Trình duyệt không hỗ trợ chia sẻ cùng lúc ${fileCount} ảnh. Hãy chia đợt nhỏ hơn hoặc lưu ảnh về máy.`
          : "Trình duyệt không hỗ trợ chia sẻ file ảnh này. Hãy lưu ảnh (.jpg) về máy.",
    };
  }

  const payload: ShareData = options?.title
    ? { files: fileList, title: options.title }
    : { files: fileList };

  shareInFlight = true;
  try {
    await nav.share(payload);
    return {
      status: "handed-off",
      fileCount,
      totalBytes,
      message: `Đã chuyển ${fileCount} ảnh sang hộp thoại chia sẻ. Hãy kiểm tra trong Zalo để chắc chắn tin nhắn đã gửi.`,
    };
  } catch (err) {
    const errorName = err instanceof Error ? err.name : typeof err === "object" && err && "name" in err ? String((err as { name: unknown }).name) : "UnknownError";

    if (errorName === "AbortError") {
      return {
        status: "cancelled-or-unavailable",
        fileCount,
        totalBytes,
        message: "Bạn đã hủy chia sẻ hoặc ứng dụng đích không nhận được ảnh.",
        errorName,
      };
    }

    if (errorName === "NotAllowedError") {
      return {
        status: "user-activation-required",
        fileCount,
        totalBytes,
        message: "Trình duyệt yêu cầu chạm trực tiếp lại vào nút Chia sẻ để mở hộp thoại.",
        errorName,
      };
    }

    if (errorName === "InvalidStateError") {
      return {
        status: "in-progress",
        fileCount,
        totalBytes,
        message: "Đang có một phiên chia sẻ khác chưa đóng. Vui lòng thử lại sau giây lát.",
        errorName,
      };
    }

    if (errorName === "DataError" || errorName === "TypeError") {
      return {
        status: "invalid-data",
        fileCount,
        totalBytes,
        message: "Dữ liệu file ảnh không hợp lệ để chia sẻ trên trình duyệt này. Vui lòng lưu ảnh về máy.",
        errorName,
      };
    }

    return {
      status: "failed",
      fileCount,
      totalBytes,
      message:
        err instanceof Error && err.message
          ? `Không thể mở hộp thoại chia sẻ (${err.message}). Bạn có thể lưu ảnh về máy.`
          : "Không thể mở hộp thoại chia sẻ. Bạn có thể lưu ảnh về máy.",
      errorName,
    };
  } finally {
    shareInFlight = false;
  }
}

/**
 * Split an array of prepared files into ordered batches for safe Web Share API delivery.
 * Preserves exact order, never duplicates or drops items.
 */
export function splitIntoShareBatches<T>(
  items: readonly T[],
  batchSize = PURCHASING_DEFAULT_SHARE_BATCH_SIZE
): ShareBatch<T>[] {
  const safeSize = Math.max(1, Math.floor(Number.isFinite(batchSize) ? batchSize : PURCHASING_DEFAULT_SHARE_BATCH_SIZE));
  if (items.length === 0) return [];
  const totalBatches = Math.ceil(items.length / safeSize);
  const batches: ShareBatch<T>[] = [];
  for (let i = 0; i < totalBatches; i++) {
    const start = i * safeSize;
    const slice = items.slice(start, start + safeSize);
    batches.push({
      batchIndex: i,
      totalBatches,
      startNumber: start + 1,
      endNumber: start + slice.length,
      items: slice,
    });
  }
  return batches;
}
