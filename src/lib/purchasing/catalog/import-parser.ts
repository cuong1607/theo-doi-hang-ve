// ============================================================
// PHASE 03: Purchasing — pure Folder / File Import Parser.
//
// Shared between Client (Import Wizard scan) and Server (validation).
// Rules:
//   - Ignore system files: Thumbs.db, desktop.ini, .DS_Store, __MACOSX, dotfiles
//   - Only accept .jpg, .jpeg, .png, .webp
//   - Group code = immediate parent folder name (normalized to UPPERCASE)
//     or manual fallbackGroupCode for flat multi-file uploads
//   - Pattern name = filename without extension (preserves Vietnamese diacritics
//     and leading zeros like "02", "08"!)
// ============================================================
import { normalizeGroupCode, canonicalProductNameKey, normalizePatternName } from "./normalizers.ts";

const IGNORED_FILENAMES = new Set(["thumbs.db", "desktop.ini", ".ds_store", "icon\r"]);
const SUPPORTED_EXT_RE = /\.(jpe?g|png|webp)$/i;

export function isIgnoredSystemPath(relativePath: string): boolean {
  const normalized = relativePath.replace(/\\/g, "/");
  const segments = normalized.split("/").filter(Boolean);
  if (segments.length === 0) return true;
  for (const seg of segments) {
    if (seg === "__MACOSX" || seg.startsWith(".")) return true;
  }
  const fileName = segments[segments.length - 1].toLowerCase();
  if (IGNORED_FILENAMES.has(fileName)) return true;
  if (fileName.startsWith("._")) return true;
  return false;
}

export function isSupportedImageFileName(fileName: string): boolean {
  return SUPPORTED_EXT_RE.test(fileName);
}

export interface ParsedImportEntry {
  clientId: string;
  relativePath: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
  groupCode: string;
  productName: string;
  canonicalKey: string;
  foldedKey: string;
  warning?: string;
  error?: string;
}

export interface ScanImportResult {
  entries: ParsedImportEntry[];
  ignoredSystemCount: number;
  ignoredNonImageCount: number;
}

/**
 * Parse a single relative path (from webkitRelativePath or drag-and-drop) into
 * { groupCode, productName } while preserving Vietnamese diacritics & leading zeros.
 *
 * Examples:
 *   "products/CCSILI/ball 02.jpg"       -> groupCode="CCSILI", productName="ball 02"
 *   "CCSILI/chó tai dài.png"            -> groupCode="CCSILI", productName="chó tai dài"
 *   "BACAU/08.jpg"                      -> groupCode="BACAU",  productName="08"
 *   "08.jpg" (with fallback="BACAU")    -> groupCode="BACAU",  productName="08"
 */
export function parseRelativeImportPath(
  relativePath: string,
  fallbackGroupCode?: string
): { groupCode: string; productName: string; warning?: string; error?: string } {
  const cleanPath = relativePath.replace(/\\/g, "/").replace(/^\/+/, "");
  const segments = cleanPath.split("/").filter(Boolean);
  if (segments.length === 0) {
    return { groupCode: "", productName: "", error: "Đường dẫn file không hợp lệ." };
  }

  const rawFileName = segments[segments.length - 1];
  const productName = rawFileName.replace(/\.[^.]+$/, "").normalize("NFC").trim();
  if (!productName) {
    return { groupCode: "", productName: "", error: "Tên mẫu phân loại không được để trống." };
  }

  let rawGroup = "";
  let warning: string | undefined;

  if (segments.length >= 2) {
    // Immediate parent directory is treated as group code
    rawGroup = segments[segments.length - 2];
    if (segments.length > 3) {
      warning = `Thư mục lồng nhiều cấp (${segments.slice(0, -1).join("/")}); đã lấy thư mục gần nhất "${rawGroup}" làm mã nhóm.`;
    }
  } else if (fallbackGroupCode) {
    rawGroup = fallbackGroupCode;
  } else {
    return {
      groupCode: "",
      productName,
      error: "Không xác định được mã nhóm từ cấu trúc thư mục. Hãy chọn nhóm thủ công.",
    };
  }

  const groupCode = normalizeGroupCode(rawGroup);
  if (!groupCode) {
    return {
      groupCode: "",
      productName,
      error: `Tên thư mục "${rawGroup}" không thể chuẩn hóa thành mã nhóm hợp lệ.`,
    };
  }

  return { groupCode, productName, warning };
}

export interface RawImportFileMeta {
  clientId: string;
  relativePath: string;
  fileName: string;
  fileSize: number;
  mimeType: string;
}

export function scanImportFiles(
  files: readonly RawImportFileMeta[],
  opts: { fallbackGroupCode?: string; maxBytes: number }
): ScanImportResult {
  const entries: ParsedImportEntry[] = [];
  let ignoredSystemCount = 0;
  let ignoredNonImageCount = 0;

  for (const f of files) {
    const pathToUse = f.relativePath || f.fileName;
    if (isIgnoredSystemPath(pathToUse)) {
      ignoredSystemCount++;
      continue;
    }
    if (!isSupportedImageFileName(f.fileName)) {
      ignoredNonImageCount++;
      continue;
    }

    const parsed = parseRelativeImportPath(pathToUse, opts.fallbackGroupCode);
    let error = parsed.error;
    if (!error && f.fileSize <= 0) {
      error = "File ảnh rỗng (0 bytes).";
    } else if (!error && f.fileSize > opts.maxBytes) {
      const mb = (f.fileSize / (1024 * 1024)).toFixed(2);
      const maxMb = (opts.maxBytes / (1024 * 1024)).toFixed(0);
      error = `File quá lớn (${mb} MB, giới hạn tối đa ${maxMb} MB).`;
    }

    entries.push({
      clientId: f.clientId,
      relativePath: pathToUse,
      fileName: f.fileName,
      fileSize: f.fileSize,
      mimeType: f.mimeType,
      groupCode: parsed.groupCode,
      productName: parsed.productName,
      canonicalKey: canonicalProductNameKey(parsed.productName),
      foldedKey: normalizePatternName(parsed.productName),
      warning: parsed.warning,
      error,
    });
  }

  return { entries, ignoredSystemCount, ignoredNonImageCount };
}
