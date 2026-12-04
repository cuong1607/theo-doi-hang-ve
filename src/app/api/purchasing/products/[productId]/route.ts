import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { hasPermission } from "@/lib/auth/permissions";
import { CatalogError, updatePurchasingProduct, type SizeInput } from "@/lib/purchasing/catalog/mutations";
import { getPurchasingProductById } from "@/lib/purchasing/catalog/queries";
import { authorizePurchasingApi } from "@/lib/purchasing/server";
import { uuidSchema } from "@/lib/purchasing/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const sizeItemSchema = z.object({
  size: z.string().trim().min(1).max(40),
  displaySize: z.string().trim().min(1).max(40).optional(),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ productId: string }> }
) {
  const gate = await authorizePurchasingApi("purchasing:view");
  if (!gate.ok) return gate.response;

  const { productId } = await context.params;
  if (!uuidSchema.safeParse(productId).success) {
    return NextResponse.json({ success: false, errorMessage: "ID sản phẩm không hợp lệ." }, { status: 400 });
  }

  const canManage = hasPermission(gate.auth.profile.role, "purchasing:manage");
  const product = await getPurchasingProductById(productId, { allowInactive: canManage });
  if (!product) {
    return NextResponse.json({ success: false, errorMessage: "Không tìm thấy mẫu phân loại." }, { status: 404 });
  }

  return NextResponse.json({ success: true, product }, { headers: { "Cache-Control": "no-store" } });
}

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ productId: string }> }
) {
  const gate = await authorizePurchasingApi("purchasing:manage");
  if (!gate.ok) return gate.response;

  const { productId } = await context.params;
  if (!uuidSchema.safeParse(productId).success) {
    return NextResponse.json({ success: false, errorMessage: "ID sản phẩm không hợp lệ." }, { status: 400 });
  }

  try {
    const contentType = req.headers.get("content-type") ?? "";
    let groupId: string | undefined;
    let name: string | undefined;
    let sortOrder: number | undefined;
    let isActive: boolean | undefined;
    let sizeMode: "inherit" | "custom" | "none" | undefined;
    let sizes: SizeInput[] | undefined;
    let imageBuffer: Buffer | null = null;

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      if (form.has("groupId")) groupId = String(form.get("groupId")).trim();
      if (form.has("name")) name = String(form.get("name")).trim();
      if (form.has("sortOrder")) sortOrder = Number(form.get("sortOrder")) || 0;
      if (form.has("isActive")) isActive = form.get("isActive") === "true";
      if (form.has("sizeMode")) {
        const sm = String(form.get("sizeMode"));
        if (sm === "inherit" || sm === "custom" || sm === "none") sizeMode = sm;
      }

      const sizesRaw = form.get("sizesJson");
      if (typeof sizesRaw === "string" && sizesRaw.trim()) {
        const parsedSizes = z.array(sizeItemSchema).max(50).safeParse(JSON.parse(sizesRaw));
        if (!parsedSizes.success) {
          return NextResponse.json({ success: false, errorMessage: "Danh sách kích thước không hợp lệ." }, { status: 400 });
        }
        sizes = parsedSizes.data;
      }

      const file = form.get("image");
      if (file instanceof File && file.size > 0) {
        imageBuffer = Buffer.from(await file.arrayBuffer());
      }
    } else {
      const body = await req.json();
      if (body.groupId !== undefined) groupId = String(body.groupId).trim();
      if (body.name !== undefined) name = String(body.name).trim();
      if (body.sortOrder !== undefined) sortOrder = Number(body.sortOrder) || 0;
      if (body.isActive !== undefined) isActive = Boolean(body.isActive);
      if (body.sizeMode === "inherit" || body.sizeMode === "custom" || body.sizeMode === "none") sizeMode = body.sizeMode;
      if (body.sizes !== undefined) {
        const parsedSizes = z.array(sizeItemSchema).max(50).safeParse(body.sizes);
        if (!parsedSizes.success) {
          return NextResponse.json({ success: false, errorMessage: "Danh sách kích thước không hợp lệ." }, { status: 400 });
        }
        sizes = parsedSizes.data;
      }
    }

    if (groupId !== undefined && !uuidSchema.safeParse(groupId).success) {
      return NextResponse.json({ success: false, errorMessage: "Nhóm sản phẩm không hợp lệ." }, { status: 400 });
    }

    const updated = await updatePurchasingProduct(productId, {
      groupId,
      name,
      sortOrder,
      isActive,
      sizeMode,
      sizes,
      imageBuffer,
      actorId: gate.auth.user.id,
    });

    return NextResponse.json({ success: true, product: updated });
  } catch (err) {
    if (err instanceof CatalogError) {
      return NextResponse.json({ success: false, errorCode: err.code, errorMessage: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, errorMessage: err instanceof Error ? err.message : "Lỗi cập nhật mẫu phân loại." },
      { status: 500 }
    );
  }
}
