// ============================================================
// PHASE 05: Purchasing — Client-side Rendered Image Asset Helpers.
//
// Manages Blob -> File (image/jpeg) + objectUrl lifecycle on the browser,
// single-file JPEG download, Desktop ZIP export (jszip), AND prepares
// real `File` objects ready for Phase 06 Web Share API (`navigator.share`).
// ============================================================

export interface RenderedImageAsset {
  productId: string;
  groupCode: string;
  productName: string;
  sizeSummary: string;
  fileName: string;
  mimeType: "image/jpeg";
  bytes: number;
  blob: Blob;
  /** Ready for Phase 06 Web Share API: `navigator.share({ files: [asset.file] })`. */
  file: File;
  objectUrl: string;
}

/** Create a RenderedImageAsset from a binary JPEG Blob returned by the server. */
export function createRenderedImageAsset(meta: {
  productId: string;
  groupCode: string;
  productName: string;
  sizeSummary: string;
  fileName: string;
  blob: Blob;
}): RenderedImageAsset {
  const jpegBlob =
    meta.blob.type === "image/jpeg" ? meta.blob : new Blob([meta.blob], { type: "image/jpeg" });
  const file = new File([jpegBlob], meta.fileName, { type: "image/jpeg" });
  const objectUrl = URL.createObjectURL(jpegBlob);
  return {
    productId: meta.productId,
    groupCode: meta.groupCode,
    productName: meta.productName,
    sizeSummary: meta.sizeSummary,
    fileName: meta.fileName,
    mimeType: "image/jpeg",
    bytes: jpegBlob.size,
    blob: jpegBlob,
    file,
    objectUrl,
  };
}

/** Release object URLs to prevent browser memory leaks. */
export function revokeRenderedImageAssets(assets: Iterable<RenderedImageAsset | null | undefined>): void {
  for (const a of assets) {
    if (a?.objectUrl) {
      try {
        URL.revokeObjectURL(a.objectUrl);
      } catch {
        // ignore
      }
    }
  }
}

/** Trigger browser download for a single rendered JPEG image. */
export function downloadSingleRenderedImage(asset: RenderedImageAsset): void {
  const a = document.createElement("a");
  a.href = asset.objectUrl;
  a.download = asset.fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

/**
 * Build a ZIP archive client-side from already-rendered JPEG assets (Desktop only).
 * Deduplicates filenames safely so no image overwrites another inside the ZIP.
 */
export async function downloadRenderedImagesAsZip(
  assets: readonly RenderedImageAsset[],
  zipName?: string
): Promise<void> {
  if (assets.length === 0) return;
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  const usedNames = new Map<string, number>();

  for (const asset of assets) {
    const key = asset.fileName.toLowerCase();
    const count = usedNames.get(key) ?? 0;
    usedNames.set(key, count + 1);
    const entryName =
      count === 0
        ? asset.fileName
        : asset.fileName.replace(/\.jpg$/i, ` (${count + 1}).jpg`);
    zip.file(entryName, asset.blob);
  }

  const zipBlob = await zip.generateAsync({
    type: "blob",
    compression: "DEFLATE",
    compressionOptions: { level: 6 },
  });

  const url = URL.createObjectURL(zipBlob);
  try {
    const a = document.createElement("a");
    a.href = url;
    a.download = zipName ?? `goi-hang-${new Date().toISOString().slice(0, 10)}.zip`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 5000);
  }
}

/** Extract ready-to-share `File[]` for Phase 06 Web Share API (`navigator.share({ files })`). */
export function getShareableImageFiles(assets: readonly RenderedImageAsset[]): File[] {
  return assets.map((a) => a.file);
}
