import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { resolveAndGenerateCall } from "@/lib/purchasing/calling-engine/server";
import { PURCHASING_MAX_ITEM_QUANTITY } from "@/lib/purchasing/config";
import { ImageRenderError, renderCallImage } from "@/lib/purchasing/image-generator/renderer";
import { loadVerifiedOriginalImage } from "@/lib/purchasing/image-generator/source-image";
import { createCorrelationId, logPurchasingEvent } from "@/lib/purchasing/logger";
import { authorizePurchasingApi } from "@/lib/purchasing/server";
import { uuidSchema } from "@/lib/purchasing/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 30;

const MAX_BODY_BYTES = 16 * 1024;

const generateSingleImageSchema = z.object({
  productId: uuidSchema,
  items: z
    .array(
      z.object({
        productId: uuidSchema,
        variantId: uuidSchema.nullable(),
        quantity: z.number().int().min(1).max(PURCHASING_MAX_ITEM_QUANTITY),
      })
    )
    .min(1)
    .max(50),
  /** Optional snapshot sync check: must match authoritative server sizeSummary. */
  expectedSizeSummary: z.string().max(300).optional(),
});

/**
 * Renders 1 authoritative calling image (JPEG quality 90) and returns raw binary `image/jpeg`.
 *
 * Architectural benefits over mega-JSON base64 responses:
 *   - Eliminates +33% base64 bloat and Vercel 4.5 MB JSON response limits
 *   - Supports real-time per-image progress, partial success & single-image retry
 *   - Zero temporary Storage leaks
 *   - Client converts `await res.blob()` directly into `File (image/jpeg)` for
 *     Download, Desktop ZIP, and Phase 06 Web Share API (`navigator.share({ files })`).
 */
export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  const correlationId = createCorrelationId();
  const gate = await authorizePurchasingApi("purchasing:call");
  if (!gate.ok) return gate.response;

  const rawText = await req.text();
  if (Buffer.byteLength(rawText, "utf8") > MAX_BODY_BYTES) {
    return NextResponse.json(
      { success: false, errorCode: "payload_too_large", errorMessage: "Dữ liệu yêu cầu quá lớn." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    return NextResponse.json(
      { success: false, errorCode: "invalid_json", errorMessage: "Dữ liệu JSON không hợp lệ." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  const parsed = generateSingleImageSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "invalid_input",
        errorMessage: parsed.error.issues[0]?.message ?? "Yêu cầu sinh ảnh không hợp lệ.",
      },
      { status: 400, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  // Filter strictly to items matching productId (never trust mismatched client items)
  const productItems = parsed.data.items.filter((i) => i.productId === parsed.data.productId);
  if (productItems.length === 0) {
    return NextResponse.json(
      { success: false, errorCode: "invalid_input", errorMessage: "Không có dòng kích thước nào thuộc mẫu yêu cầu." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  // Re-verify catalog & compute authoritative snapshot from Supabase DB
  const resolved = await resolveAndGenerateCall(productItems);
  if (!resolved.ok) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "catalog_conflict",
        errorMessage: resolved.conflicts[0]?.reason ?? "Sản phẩm hoặc kích thước không còn khả dụng.",
        conflicts: resolved.conflicts,
      },
      { status: 409, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  const job = resolved.snapshot.imageJobs.find((j) => j.productId === parsed.data.productId);
  if (!job) {
    return NextResponse.json(
      { success: false, errorCode: "not_found", errorMessage: "Không tìm thấy thông tin mẫu để sinh ảnh." },
      { status: 404, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  // Snapshot sync verification: if catalog/sizes changed since text was generated, refuse silently rendering stale data
  if (parsed.data.expectedSizeSummary !== undefined && parsed.data.expectedSizeSummary !== job.sizeSummary) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "snapshot_out_of_sync",
        errorMessage: "Dữ liệu danh mục hoặc giỏ hàng đã thay đổi so với kết quả text. Vui lòng bấm Gọi hàng lại.",
      },
      { status: 409, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  try {
    const sourceBuffer = await loadVerifiedOriginalImage(job.imagePath);
    const rendered = await renderCallImage(sourceBuffer, job.sizeSummary);

    const encodedFileName = encodeURIComponent(job.fileName);
    const encodedSizeSummary = encodeURIComponent(job.sizeSummary);
    const asciiFallbackName = job.fileName.replace(/[^\x20-\x7E]/g, "_") || `${job.productId}.jpg`;

    return new NextResponse(new Uint8Array(rendered.buffer), {
      status: 200,
      headers: {
        "Content-Type": "image/jpeg",
        "Content-Length": String(rendered.bytes),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `attachment; filename="${asciiFallbackName}"; filename*=UTF-8''${encodedFileName}`,
        "X-Purchasing-Product-Id": job.productId,
        "X-Purchasing-File-Name": encodedFileName,
        "X-Purchasing-Size-Summary": encodedSizeSummary,
        "X-Purchasing-Width": String(rendered.width),
        "X-Purchasing-Height": String(rendered.height),
      },
    });
  } catch (err) {
    if (err instanceof ImageRenderError) {
      logPurchasingEvent("error", {
        correlationId,
        route: "/api/purchasing/generate-images",
        category:
          err.code === "font_error"
            ? "font"
            : err.code === "missing_image" || err.code === "storage_not_found" || err.code === "storage_forbidden"
              ? "storage"
              : "image_render",
        errorCode: err.code,
        durationMs: Date.now() - startedAt,
        failureCount: 1,
        message: err.message,
      });
      return NextResponse.json(
        { success: false, errorCode: err.code, errorMessage: err.message },
        { status: err.status, headers: { "Cache-Control": "private, no-store" } }
      );
    }
    logPurchasingEvent("error", {
      correlationId,
      route: "/api/purchasing/generate-images",
      category: "image_render",
      errorCode: "render_error",
      durationMs: Date.now() - startedAt,
      failureCount: 1,
      message: err instanceof Error ? err.message : "unknown_render_error",
    });
    return NextResponse.json(
      { success: false, errorCode: "render_error", errorMessage: "Lỗi hệ thống khi sinh ảnh gọi hàng." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
