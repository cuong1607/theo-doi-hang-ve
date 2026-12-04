import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { CatalogError, runBulkProductAction, type BulkActionPayload } from "@/lib/purchasing/catalog/mutations";
import { authorizePurchasingApi } from "@/lib/purchasing/server";
import { uuidSchema } from "@/lib/purchasing/types";

export const dynamic = "force-dynamic";

const sizeInputSchema = z.object({
  size: z.string().trim().min(1).max(40),
  displaySize: z.string().trim().min(1).max(40).optional(),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

const bulkSchema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("hide"), productIds: z.array(uuidSchema).min(1).max(200) }),
  z.object({ action: z.literal("activate"), productIds: z.array(uuidSchema).min(1).max(200) }),
  z.object({
    action: z.literal("add_sizes"),
    productIds: z.array(uuidSchema).min(1).max(200),
    sizes: z.array(sizeInputSchema).min(1).max(50),
  }),
  z.object({
    action: z.literal("hide_sizes"),
    productIds: z.array(uuidSchema).min(1).max(200),
    sizes: z.array(z.string().trim().min(1).max(40)).min(1).max(50),
  }),
  z.object({
    action: z.literal("apply_group_default_sizes"),
    productIds: z.array(uuidSchema).min(1).max(200),
  }),
  z.object({
    action: z.literal("replace_sizes"),
    productIds: z.array(uuidSchema).min(1).max(200),
    sizes: z.array(sizeInputSchema).max(50),
  }),
  z.object({
    action: z.literal("move_group"),
    productIds: z.array(uuidSchema).min(1).max(200),
    targetGroupId: uuidSchema,
  }),
]);

export async function POST(req: NextRequest) {
  const gate = await authorizePurchasingApi("purchasing:manage");
  if (!gate.ok) return gate.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, errorMessage: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = bulkSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, errorMessage: parsed.error.issues[0]?.message ?? "Yêu cầu thao tác hàng loạt không hợp lệ." },
      { status: 400 }
    );
  }

  try {
    const result = await runBulkProductAction(parsed.data as BulkActionPayload, gate.auth.user.id);
    return NextResponse.json({ success: true, result });
  } catch (err) {
    if (err instanceof CatalogError) {
      return NextResponse.json({ success: false, errorCode: err.code, errorMessage: err.message }, { status: err.status });
    }
    return NextResponse.json({ success: false, errorMessage: "Lỗi thực hiện thao tác hàng loạt." }, { status: 500 });
  }
}
