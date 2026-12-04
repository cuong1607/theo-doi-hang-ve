import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { hasPermission } from "@/lib/auth/permissions";
import { CatalogError, createPurchasingProduct, type SizeInput } from "@/lib/purchasing/catalog/mutations";
import { listDistinctCatalogSizes, listPurchasingProducts } from "@/lib/purchasing/catalog/queries";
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

export async function GET(req: NextRequest) {
  const gate = await authorizePurchasingApi("purchasing:view");
  if (!gate.ok) return gate.response;

  const canManage = hasPermission(gate.auth.profile.role, "purchasing:manage");
  const { searchParams } = new URL(req.url);

  const groupId = searchParams.get("groupId") || undefined;
  if (groupId && !uuidSchema.safeParse(groupId).success) {
    return NextResponse.json({ success: false, errorMessage: "groupId không hợp lệ." }, { status: 400 });
  }

  const size = searchParams.get("size") || undefined;
  const search = searchParams.get("q") || undefined;
  const rawStatus = searchParams.get("status");
  const status = rawStatus === "inactive" || rawStatus === "all" ? rawStatus : "active";
  const rawSort = searchParams.get("sortBy");
  const sortBy = rawSort === "name" || rawSort === "updated_at" ? rawSort : "sort_order";
  const page = Number(searchParams.get("page") ?? "1") || 1;
  const pageSize = Number(searchParams.get("pageSize") ?? "24") || 24;
  const includeSizes = searchParams.get("includeSizes") === "true";

  try {
    const [result, availableSizes] = await Promise.all([
      listPurchasingProducts({
        groupId,
        size,
        search,
        status,
        sortBy,
        page,
        pageSize,
        allowInactive: canManage,
      }),
      includeSizes ? listDistinctCatalogSizes({ groupId, allowInactive: canManage }) : Promise.resolve(undefined),
    ]);

    return NextResponse.json(
      { success: true, ...result, ...(availableSizes ? { availableSizes } : {}) },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (err) {
    return NextResponse.json(
      { success: false, errorMessage: err instanceof Error ? err.message : "Lỗi tải danh mục mẫu." },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  const gate = await authorizePurchasingApi("purchasing:manage");
  if (!gate.ok) return gate.response;

  try {
    const contentType = req.headers.get("content-type") ?? "";
    let groupId = "";
    let name = "";
    let sortOrder = 0;
    let isActive = true;
    let useGroupDefaultSizes = true;
    let sizeMode: "inherit" | "custom" | "none" | undefined;
    let sizes: SizeInput[] = [];
    let imageBuffer: Buffer | null = null;

    if (contentType.includes("multipart/form-data")) {
      const form = await req.formData();
      groupId = String(form.get("groupId") ?? "").trim();
      name = String(form.get("name") ?? "").trim();
      sortOrder = Number(form.get("sortOrder") ?? "0") || 0;
      isActive = form.get("isActive") !== "false";
      useGroupDefaultSizes = form.get("useGroupDefaultSizes") !== "false";
      const rawSm = String(form.get("sizeMode") ?? "");
      if (rawSm === "inherit" || rawSm === "custom" || rawSm === "none") sizeMode = rawSm;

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
      groupId = String(body.groupId ?? "").trim();
      name = String(body.name ?? "").trim();
      sortOrder = Number(body.sortOrder ?? 0) || 0;
      isActive = body.isActive !== false;
      useGroupDefaultSizes = body.useGroupDefaultSizes !== false;
      if (body.sizeMode === "inherit" || body.sizeMode === "custom" || body.sizeMode === "none") sizeMode = body.sizeMode;
      if (Array.isArray(body.sizes)) {
        const parsedSizes = z.array(sizeItemSchema).max(50).safeParse(body.sizes);
        if (!parsedSizes.success) {
          return NextResponse.json({ success: false, errorMessage: "Danh sách kích thước không hợp lệ." }, { status: 400 });
        }
        sizes = parsedSizes.data;
      }
    }

    if (!uuidSchema.safeParse(groupId).success) {
      return NextResponse.json({ success: false, errorMessage: "Nhóm sản phẩm không hợp lệ." }, { status: 400 });
    }
    if (!name) {
      return NextResponse.json({ success: false, errorMessage: "Tên mẫu phân loại không được để trống." }, { status: 400 });
    }

    const product = await createPurchasingProduct({
      groupId,
      name,
      sortOrder,
      isActive,
      sizes,
      useGroupDefaultSizes,
      sizeMode,
      imageBuffer,
      actorId: gate.auth.user.id,
    });

    return NextResponse.json({ success: true, product }, { status: 201 });
  } catch (err) {
    if (err instanceof CatalogError) {
      return NextResponse.json({ success: false, errorCode: err.code, errorMessage: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, errorMessage: err instanceof Error ? err.message : "Lỗi tạo mẫu phân loại." },
      { status: 500 }
    );
  }
}
