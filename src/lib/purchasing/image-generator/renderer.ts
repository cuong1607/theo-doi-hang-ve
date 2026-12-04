// ============================================================
// PHASE 05: Purchasing — Server-only Image Renderer (sharp + @resvg/resvg-js).
//
// Directly inherits the rendering pipeline from tham-goi-hang (commit be61558):
//   lib/bali-image/renderer.ts -> renderSvgToPng(), renderImage()
//
// Upgrades for production & Supabase Storage:
//   - Accepts authenticated source image Buffer (never reads local product files)
//   - Validates real image format (jpeg/png/webp) & pixel ceiling (40 MP)
//   - Auto-rotates EXIF & flattens PNG alpha onto white before JPEG quality 90
//   - Uses bundled Inter Black font with loadSystemFonts: false (Vercel-safe)
// ============================================================
import "server-only";

import sharp, { type Metadata } from "sharp";
import { Resvg } from "@resvg/resvg-js";

import { PURCHASING_MAX_IMAGE_BYTES } from "../config";
import { resolveInterBlackFontPath, ImageFontError } from "./font-loader";
import { buildOverlayLayout } from "./overlay";

const MAX_INPUT_PIXELS = 40_000_000; // 40 MP ceiling to prevent memory exhaustion
const SUPPORTED_FORMATS = new Set(["jpeg", "png", "webp"]);

export type ImageRenderErrorCode =
  | "missing_image"
  | "storage_not_found"
  | "storage_forbidden"
  | "corrupt_image"
  | "unsupported_format"
  | "image_too_large"
  | "font_error"
  | "render_error";

export class ImageRenderError extends Error {
  readonly code: ImageRenderErrorCode;
  readonly status: number;
  constructor(code: ImageRenderErrorCode, message: string, status = 422) {
    super(message);
    this.name = "ImageRenderError";
    this.code = code;
    this.status = status;
  }
}

export interface RenderedCallImageResult {
  buffer: Buffer;
  width: number;
  height: number;
  bytes: number;
  fontSize: number;
  lines: string[];
}

export function renderSvgToPng(svgString: string): Buffer {
  const fontPath = resolveInterBlackFontPath();
  const resvg = new Resvg(svgString, {
    font: {
      fontFiles: [fontPath],
      loadSystemFonts: false,
      defaultFontFamily: "Inter",
    },
  });
  const pngData = resvg.render();
  return Buffer.from(pngData.asPng());
}

/**
 * Render `sizeSummary` directly into the pixels of `sourceBuffer` and return JPEG (quality 90).
 */
export async function renderCallImage(
  sourceBuffer: Buffer,
  sizeSummary: string
): Promise<RenderedCallImageResult> {
  if (!sourceBuffer || sourceBuffer.byteLength === 0) {
    throw new ImageRenderError("corrupt_image", "Ảnh gốc rỗng hoặc bị hỏng.", 422);
  }
  if (sourceBuffer.byteLength > PURCHASING_MAX_IMAGE_BYTES * 2) {
    throw new ImageRenderError("image_too_large", "Ảnh gốc vượt quá giới hạn dung lượng xử lý.", 422);
  }

  let meta: Metadata;
  try {
    meta = await sharp(sourceBuffer, { limitInputPixels: MAX_INPUT_PIXELS }).metadata();
  } catch {
    throw new ImageRenderError("corrupt_image", "Không đọc được ảnh gốc (file bị hỏng hoặc vượt giới hạn pixel).", 422);
  }

  if (!meta.format || !SUPPORTED_FORMATS.has(meta.format)) {
    throw new ImageRenderError(
      "unsupported_format",
      `Định dạng ảnh gốc không được hỗ trợ (${meta.format ?? "không rõ"}).`,
      422
    );
  }

  // Respect EXIF rotation when computing effective output dimensions
  const needsSwap = meta.orientation !== undefined && meta.orientation >= 5 && meta.orientation <= 8;
  const rawW = meta.width ?? 800;
  const rawH = meta.height ?? 800;
  const imgWidth = needsSwap ? rawH : rawW;
  const imgHeight = needsSwap ? rawW : rawH;

  if (imgWidth * imgHeight > MAX_INPUT_PIXELS) {
    throw new ImageRenderError("image_too_large", "Độ phân giải ảnh vượt quá giới hạn 40MP.", 422);
  }

  // PHASE 07.1: Sizeless product with quantity === 1 -> clean JPEG from original without text overlay
  if (sizeSummary.trim() === "") {
    try {
      const outputBuffer = await sharp(sourceBuffer, { limitInputPixels: MAX_INPUT_PIXELS })
        .rotate()
        .flatten({ background: "#ffffff" })
        .jpeg({ quality: 90 })
        .toBuffer();

      return {
        buffer: outputBuffer,
        width: imgWidth,
        height: imgHeight,
        bytes: outputBuffer.byteLength,
        fontSize: 0,
        lines: [],
      };
    } catch {
      throw new ImageRenderError("render_error", "Lỗi xuất ảnh JPEG từ ảnh gốc.", 500);
    }
  }

  const layout = buildOverlayLayout(sizeSummary, imgWidth, imgHeight);

  let overlayPng: Buffer;
  try {
    overlayPng = renderSvgToPng(layout.svg);
  } catch (err) {
    if (err instanceof ImageFontError) {
      throw new ImageRenderError("font_error", err.message, 500);
    }
    throw new ImageRenderError("render_error", "Lỗi tạo lớp chữ kích thước trên ảnh.", 500);
  }

  try {
    // Rotate EXIF first, flatten transparent PNGs onto white, composite text overlay, output JPEG q=90
    const outputBuffer = await sharp(sourceBuffer, { limitInputPixels: MAX_INPUT_PIXELS })
      .rotate()
      .flatten({ background: "#ffffff" })
      .composite([{ input: overlayPng, top: 0, left: 0 }])
      .jpeg({ quality: 90 })
      .toBuffer();

    return {
      buffer: outputBuffer,
      width: imgWidth,
      height: imgHeight,
      bytes: outputBuffer.byteLength,
      fontSize: layout.fontSize,
      lines: layout.lines,
    };
  } catch {
    throw new ImageRenderError("render_error", "Lỗi ghép chữ lên ảnh gốc.", 500);
  }
}
