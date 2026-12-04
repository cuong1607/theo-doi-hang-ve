import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { CatalogError, saveGroupDefaultSizes } from "@/lib/purchasing/catalog/mutations";
import { syncGroupSizes } from "@/lib/purchasing/catalog/size-sync";
import { authorizePurchasingApi } from "@/lib/purchasing/server";
import { uuidSchema } from "@/lib/purchasing/types";

export const dynamic = "force-dynamic";

const putSizesSchema = z.object({
  sizes: z
    .array(
      z.object({
        size: z.string().trim().min(1).max(40),
        displaySize: z.string().trim().min(1).max(40).optional(),
        sortOrder: z.number().int().optional(),
        isActive: z.boolean().optional(),
      })
    )
    .max(50),
  sync: z
    .object({
      mode: z.enum(["add_missing", "replace_with_group"]).default("add_missing"),
      scope: z.enum(["inherit_only", "selected_products", "all_products"]).default("inherit_only"),
      productIds: z.array(uuidSchema).max(500).optional(),
      switchSelectedToInherit: z.boolean().default(false),
    })
    .optional(),
});

export async function PUT(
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

  const parsed = putSizesSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { success: false, errorMessage: parsed.error.issues[0]?.message ?? "Danh sách kích thước không hợp lệ." },
      { status: 400 }
    );
  }

  try {
    const sizes = await saveGroupDefaultSizes(groupId, parsed.data.sizes);
    let syncResult = null;
    if (parsed.data.sync) {
      syncResult = await syncGroupSizes({
        groupId,
        mode: parsed.data.sync.mode,
        scope: parsed.data.sync.scope,
        productIds: parsed.data.sync.productIds,
        switchSelectedToInherit: parsed.data.sync.switchSelectedToInherit,
        syncHiddenGroupSizesForInherit: true,
        actorId: gate.auth.user.id,
      });
    }
    return NextResponse.json({ success: true, sizes, syncResult }, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof CatalogError) {
      return NextResponse.json({ success: false, errorCode: err.code, errorMessage: err.message }, { status: err.status });
    }
    return NextResponse.json({ success: false, errorMessage: "Lỗi lưu kích thước mặc định nhóm." }, { status: 500 });
  }
}
