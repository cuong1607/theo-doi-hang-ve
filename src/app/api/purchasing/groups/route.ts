import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { hasPermission } from "@/lib/auth/permissions";
import { CatalogError, createPurchasingGroup } from "@/lib/purchasing/catalog/mutations";
import { listPurchasingGroups } from "@/lib/purchasing/catalog/queries";
import { authorizePurchasingApi } from "@/lib/purchasing/server";

export const dynamic = "force-dynamic";

const sizeSchema = z.object({
  size: z.string().trim().min(1).max(40),
  displaySize: z.string().trim().min(1).max(40).optional(),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

const createGroupSchema = z.object({
  code: z.string().trim().min(1, "Mã nhóm không được để trống.").max(32),
  name: z.string().trim().min(1, "Tên nhóm không được để trống.").max(120),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
  defaultSizes: z.array(sizeSchema).max(50).optional(),
});

export async function GET(req: NextRequest) {
  const gate = await authorizePurchasingApi("purchasing:view");
  if (!gate.ok) return gate.response;

  const canManage = hasPermission(gate.auth.profile.role, "purchasing:manage");
  const { searchParams } = new URL(req.url);
  const search = searchParams.get("q") ?? undefined;
  const includeInactive = canManage && searchParams.get("includeInactive") === "true";

  try {
    const groups = await listPurchasingGroups({ search, includeInactive });
    return NextResponse.json({ success: true, groups }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    return NextResponse.json(
      { success: false, errorMessage: err instanceof Error ? err.message : "Lỗi tải danh sách nhóm." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const gate = await authorizePurchasingApi("purchasing:manage");
  if (!gate.ok) return gate.response;

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ success: false, errorMessage: "Dữ liệu JSON không hợp lệ." }, { status: 400 });
  }

  const parsed = createGroupSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, errorMessage: parsed.error.issues[0]?.message ?? "Dữ liệu nhóm không hợp lệ." },
      { status: 400 }
    );
  }

  try {
    const group = await createPurchasingGroup({
      ...parsed.data,
      actorId: gate.auth.user.id,
    });
    return NextResponse.json({ success: true, group }, { status: 201 });
  } catch (err) {
    if (err instanceof CatalogError) {
      return NextResponse.json({ success: false, errorCode: err.code, errorMessage: err.message }, { status: err.status });
    }
    return NextResponse.json({ success: false, errorMessage: "Lỗi tạo nhóm sản phẩm." }, { status: 500 });
  }
}
