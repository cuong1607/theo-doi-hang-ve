import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { resolveAndGenerateCall } from "@/lib/purchasing/calling-engine/server";
import { PURCHASING_MAX_CART_ITEMS, PURCHASING_MAX_ITEM_QUANTITY } from "@/lib/purchasing/config";
import { createCorrelationId, logPurchasingEvent } from "@/lib/purchasing/logger";
import { authorizePurchasingApi } from "@/lib/purchasing/server";
import { uuidSchema } from "@/lib/purchasing/types";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 64 * 1024; // 64 KB

const generateRequestSchema = z.object({
  items: z
    .array(
      z.object({
        productId: uuidSchema,
        variantId: uuidSchema.nullable(),
        quantity: z
          .number()
          .int("Số lượng phải là số nguyên.")
          .min(1, "Số lượng tối thiểu là 1.")
          .max(PURCHASING_MAX_ITEM_QUANTITY, `Số lượng tối đa là ${PURCHASING_MAX_ITEM_QUANTITY}.`),
      })
    )
    .min(1, "Giỏ gọi hàng đang trống.")
    .max(PURCHASING_MAX_CART_ITEMS, `Tối đa ${PURCHASING_MAX_CART_ITEMS} dòng trong một lượt gọi hàng.`),
});

export async function POST(req: NextRequest) {
  const startedAt = Date.now();
  const correlationId = createCorrelationId();
  const gate = await authorizePurchasingApi("purchasing:call");
  if (!gate.ok) return gate.response;

  const rawText = await req.text();
  if (Buffer.byteLength(rawText, "utf8") > MAX_BODY_BYTES) {
    return NextResponse.json(
      { success: false, errorCode: "payload_too_large", errorMessage: "Dữ liệu gửi lên vượt quá giới hạn cho phép." },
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

  const parsed = generateRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        errorCode: "invalid_input",
        errorMessage: parsed.error.issues[0]?.message ?? "Danh sách gọi hàng không hợp lệ.",
      },
      { status: 400, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  try {
    const result = await resolveAndGenerateCall(parsed.data.items);
    if (!result.ok) {
      logPurchasingEvent("warn", {
        correlationId,
        route: "/api/purchasing/generate",
        category: "calling",
        errorCode: "catalog_conflict",
        durationMs: Date.now() - startedAt,
        failureCount: result.conflicts.length,
      });
      return NextResponse.json(
        {
          success: false,
          errorCode: "catalog_conflict",
          errorMessage: "Một số sản phẩm hoặc kích thước trong giỏ không còn khả dụng. Vui lòng kiểm tra và chỉnh sửa giỏ.",
          conflicts: result.conflicts,
        },
        { status: 409, headers: { "Cache-Control": "private, no-store" } }
      );
    }

    return NextResponse.json(
      {
        success: true,
        text: result.snapshot.text,
        summary: result.snapshot.summary,
        imageJobs: result.snapshot.publicImageJobs,
      },
      { status: 200, headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    logPurchasingEvent("error", {
      correlationId,
      route: "/api/purchasing/generate",
      category: "calling",
      errorCode: "server_error",
      durationMs: Date.now() - startedAt,
      message: err instanceof Error ? err.message : "unknown_error",
    });
    return NextResponse.json(
      {
        success: false,
        errorCode: "server_error",
        errorMessage: "Lỗi hệ thống khi tạo đơn gọi hàng. Vui lòng thử lại.",
      },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
