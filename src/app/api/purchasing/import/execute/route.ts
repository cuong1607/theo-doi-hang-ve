import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

import { CatalogError, executeImportItem, type DuplicatePolicy, type SizeInput } from "@/lib/purchasing/catalog/mutations";
import { authorizePurchasingApi } from "@/lib/purchasing/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const sizeInputSchema = z.object({
  size: z.string().trim().min(1).max(40),
  displaySize: z.string().trim().min(1).max(40).optional(),
  sortOrder: z.number().int().optional(),
  isActive: z.boolean().optional(),
});

const duplicatePolicySchema = z.enum(["skip", "update_image", "update_all"]);

/**
 * Executes 1 import item (1 image file -> 1 product) per request.
 * Keeping requests single-file guarantees we stay safely under Vercel's 4.5 MB
 * body limit (since each image is validated <= 5 MB and typically 100 KB–1.6 MB),
 * enables fine-grained progress & single-file retry, and is idempotent.
 */
export async function POST(req: NextRequest) {
  const gate = await authorizePurchasingApi("purchasing:import");
  if (!gate.ok) return gate.response;

  try {
    const form = await req.formData();
    const file = form.get("image");
    if (!(file instanceof File) || file.size <= 0) {
      return NextResponse.json({ success: false, errorMessage: "Thiếu file ảnh hợp lệ." }, { status: 400 });
    }

    const groupCode = String(form.get("groupCode") ?? "").trim();
    const productName = String(form.get("productName") ?? "").trim();
    const createGroupIfMissing = form.get("createGroupIfMissing") === "true";
    const saveSizesAsGroupDefault = form.get("saveSizesAsGroupDefault") === "true";
    const rawSizeMode = String(form.get("sizeMode") ?? "");
    const sizeMode =
      rawSizeMode === "custom" || rawSizeMode === "inherit" || rawSizeMode === "none"
        ? rawSizeMode
        : undefined;
    const rawPolicy = String(form.get("duplicateAction") ?? "skip");
    const policyParsed = duplicatePolicySchema.safeParse(rawPolicy);
    const duplicateAction: DuplicatePolicy = policyParsed.success ? policyParsed.data : "skip";

    let sizes: SizeInput[] = [];
    const sizesRaw = form.get("sizesJson");
    if (typeof sizesRaw === "string" && sizesRaw.trim()) {
      const parsedSizes = z.array(sizeInputSchema).max(50).safeParse(JSON.parse(sizesRaw));
      if (!parsedSizes.success) {
        return NextResponse.json({ success: false, errorMessage: "Danh sách kích thước không hợp lệ." }, { status: 400 });
      }
      sizes = parsedSizes.data;
    }

    const imageBuffer = Buffer.from(await file.arrayBuffer());
    const result = await executeImportItem({
      groupCode,
      createGroupIfMissing,
      productName,
      sizes,
      sizeMode,
      saveSizesAsGroupDefault,
      duplicateAction,
      imageBuffer,
      actorId: gate.auth.user.id,
    });

    return NextResponse.json({ success: true, ...result });
  } catch (err) {
    if (err instanceof CatalogError) {
      return NextResponse.json({ success: false, errorCode: err.code, errorMessage: err.message }, { status: err.status });
    }
    return NextResponse.json(
      { success: false, errorMessage: err instanceof Error ? err.message : "Lỗi import sản phẩm." },
      { status: 500 }
    );
  }
}
