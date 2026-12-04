import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { validateCartDraftOnServer } from "@/lib/purchasing/calling-engine/server";
import { PURCHASING_MAX_CART_ITEMS, PURCHASING_MAX_ITEM_QUANTITY } from "@/lib/purchasing/config";
import { authorizePurchasingApi } from "@/lib/purchasing/server";
import { uuidSchema } from "@/lib/purchasing/types";

export const dynamic = "force-dynamic";

const MAX_BODY_BYTES = 64 * 1024;

const validateSchema = z.object({
  items: z
    .array(
      z.object({
        productId: uuidSchema,
        variantId: uuidSchema.nullable(),
        quantity: z.number().int().min(1).max(PURCHASING_MAX_ITEM_QUANTITY),
      })
    )
    .max(PURCHASING_MAX_CART_ITEMS),
});

export async function POST(req: NextRequest) {
  const gate = await authorizePurchasingApi("purchasing:call");
  if (!gate.ok) return gate.response;

  const rawText = await req.text();
  if (Buffer.byteLength(rawText, "utf8") > MAX_BODY_BYTES) {
    return NextResponse.json(
      { success: false, errorMessage: "Dữ liệu nháp quá lớn." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  let body: unknown;
  try {
    body = JSON.parse(rawText);
  } catch {
    return NextResponse.json(
      { success: false, errorMessage: "Dữ liệu JSON không hợp lệ." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  const parsed = validateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, errorMessage: "Dữ liệu nháp không hợp lệ." },
      { status: 400, headers: { "Cache-Control": "private, no-store" } }
    );
  }

  try {
    const result = await validateCartDraftOnServer(parsed.data.items);
    return NextResponse.json(
      {
        success: true,
        validItems: result.validItems,
        conflicts: result.conflicts,
      },
      { status: 200, headers: { "Cache-Control": "private, no-store" } }
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, errorMessage: err instanceof Error ? err.message : "Lỗi kiểm tra giỏ nháp." },
      { status: 500, headers: { "Cache-Control": "private, no-store" } }
    );
  }
}
