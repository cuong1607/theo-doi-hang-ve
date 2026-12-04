import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { CatalogError, updatePurchasingGroup } from "@/lib/purchasing/catalog/mutations";
import { authorizePurchasingApi } from "@/lib/purchasing/server";
import { uuidSchema } from "@/lib/purchasing/types";

export const dynamic = "force-dynamic";

const updateGroupSchema = z.object({
  code: z.string().trim().min(1).max(32).optional(),
  name: z.string().trim().min(1).max(120).optional(),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ groupId: string }> }
) {
  const gate = await authorizePurchasingApi("purchasing:manage");
  if (!gate.ok) return gate.response;

  const { groupId } = await context.params;
  if (!uuidSchema.safeParse(groupId).success) {
    return NextResponse.json({ success: false, errorMessage: "ID nhóm không hợp lệ." }, { status: 400 });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, errorMessage: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = updateGroupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, errorMessage: parsed.error.issues[0]?.message ?? "Dữ liệu cập nhật không hợp lệ." },
      { status: 400 }
    );
  }

  try {
    const group = await updatePurchasingGroup(groupId, {
      ...parsed.data,
      actorId: gate.auth.user.id,
    });
    return NextResponse.json({ success: true, group });
  } catch (err) {
    if (err instanceof CatalogError) {
      return NextResponse.json({ success: false, errorCode: err.code, errorMessage: err.message }, { status: err.status });
    }
    return NextResponse.json({ success: false, errorMessage: "Lỗi cập nhật nhóm sản phẩm." }, { status: 500 });
  }
}
