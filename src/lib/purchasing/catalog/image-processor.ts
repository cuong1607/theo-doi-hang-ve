// ============================================================
// PHASE 03: Purchasing — server-only Image Validator & Thumbnail Generator.
//
// Uses `sharp` (same engine that Phase 05 Image Generator uses — single
// image pipeline across the entire module).
// Guarantees:
//   - Validates real binary format via sharp.metadata() (prevents MIME spoofing)
//   - Enforces max file size (5 MiB) & sane dimensions
//   - Preserves original image without cropping or distorting
//   - Never writes size/quantity text onto the original image
//   - Generates clean WebP thumbnail (max 400x400, fit: "inside")
// ============================================================
import "server-only";

import sharp, { type Metadata } from "sharp";

import { PURCHASING_MAX_IMAGE_BYTES } from "../config";
import type { OriginalImageExtension } from "./normalizers";

export interface ProcessedProductImage {
  originalBuffer: Buffer;
  originalExt: OriginalImageExtension;
  originalMime: string;
  thumbnailBuffer: Buffer;
  thumbnailExt: "webp";
  thumbnailMime: "image/webp";
  width: number;
  height: number;
}

const FORMAT_MAP: Record<string, { ext: OriginalImageExtension; mime: string }> = {
  jpeg: { ext: "jpg", mime: "image/jpeg" },
  png: { ext: "png", mime: "image/png" },
  webp: { ext: "webp", mime: "image/webp" },
};

const MAX_DIMENSION = 10000;
const MIN_DIMENSION = 10;
const THUMBNAIL_MAX_SIDE = 400;

export class ImageValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ImageValidationError";
  }
}

export async function processProductImage(inputBuffer: Buffer): Promise<ProcessedProductImage> {
  if (!inputBuffer || inputBuffer.byteLength === 0) {
    throw new ImageValidationError("File ảnh trống.");
  }
  if (inputBuffer.byteLength > PURCHASING_MAX_IMAGE_BYTES) {
    throw new ImageValidationError("Ảnh vượt quá giới hạn dung lượng 5 MB.");
  }

  let meta: Metadata;
  try {
    meta = await sharp(inputBuffer).metadata();
  } catch {
    throw new ImageValidationError("Không đọc được nội dung ảnh. Chỉ hỗ trợ JPG, PNG hoặc WEBP hợp lệ.");
  }

  const formatInfo = meta.format ? FORMAT_MAP[meta.format] : undefined;
  if (!formatInfo) {
    throw new ImageValidationError(
      `Định dạng ảnh không được hỗ trợ (${meta.format ?? "không rõ"}). Chỉ hỗ trợ JPG, PNG, WEBP.`
    );
  }

  const width = meta.width ?? 0;
  const height = meta.height ?? 0;
  if (width < MIN_DIMENSION || height < MIN_DIMENSION || width > MAX_DIMENSION || height > MAX_DIMENSION) {
    throw new ImageValidationError(`Kích thước ảnh không hợp lệ (${width}×${height}px).`);
  }

  // Keep original pixels untouched unless EXIF orientation requires auto-rotation
  let originalBuffer = inputBuffer;
  if (meta.orientation && meta.orientation > 1) {
    const rotated = sharp(inputBuffer).rotate();
    if (formatInfo.ext === "jpg") originalBuffer = await rotated.jpeg({ quality: 95 }).toBuffer();
    else if (formatInfo.ext === "png") originalBuffer = await rotated.png().toBuffer();
    else originalBuffer = await rotated.webp({ quality: 92 }).toBuffer();
  }

  // Thumbnail: fit inside 400x400, never crop, never distort, never enlarge small images
  const thumbnailBuffer = await sharp(inputBuffer)
    .rotate()
    .resize({
      width: THUMBNAIL_MAX_SIDE,
      height: THUMBNAIL_MAX_SIDE,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: 80 })
    .toBuffer();

  return {
    originalBuffer,
    originalExt: formatInfo.ext,
    originalMime: formatInfo.mime,
    thumbnailBuffer,
    thumbnailExt: "webp",
    thumbnailMime: "image/webp",
    width,
    height,
  };
}
