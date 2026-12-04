import { NextRequest, NextResponse } from "next/server";

import { hasPermission } from "@/lib/auth/permissions";
import { PURCHASING_STORAGE_BUCKET } from "@/lib/purchasing/config";
import { authorizePurchasingApi } from "@/lib/purchasing/server";
import { uuidSchema } from "@/lib/purchasing/types";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function mimeFromPath(p: string): string {
  const lower = p.toLowerCase();
  if (lower.endsWith(".webp")) return "image/webp";
  if (lower.endsWith(".png")) return "image/png";
  return "image/jpeg";
}

/**
 * Authorized proxy for private `purchasing-products` Storage assets.
 * - Keeps bucket private (never exposes service_role key to client)
 * - Enforces purchasing:view (admin & staff only; blocks viewer & anon)
 * - Blocks staff from accessing assets of inactive products or inactive groups
 */
export async function GET(
  req: NextRequest,
  context: { params: Promise<{ productId: string }> }
) {
  const gate = await authorizePurchasingApi("purchasing:view");
  if (!gate.ok) return gate.response;

  const { productId } = await context.params;
  if (!uuidSchema.safeParse(productId).success) {
    return NextResponse.json({ success: false, errorMessage: "ID sản phẩm không hợp lệ." }, { status: 400 });
  }

  const canManage = hasPermission(gate.auth.profile.role, "purchasing:manage");
  const { searchParams } = new URL(req.url);
  const type = searchParams.get("type") === "original" ? "original" : "thumb";

  const supabase = createAdminClient();
  const { data: product } = await supabase
    .from("purchasing_products")
    .select("id, group_id, image_path, thumbnail_path, is_active, updated_at")
    .eq("id", productId)
    .maybeSingle();

  if (!product) {
    return NextResponse.json({ success: false, errorMessage: "Không tìm thấy sản phẩm." }, { status: 404 });
  }

  if (!canManage) {
    if (!product.is_active) {
      return NextResponse.json({ success: false, errorMessage: "Sản phẩm không khả dụng." }, { status: 404 });
    }
    const { data: group } = await supabase
      .from("purchasing_groups")
      .select("is_active")
      .eq("id", product.group_id)
      .maybeSingle();
    if (!group?.is_active) {
      return NextResponse.json({ success: false, errorMessage: "Nhóm sản phẩm không khả dụng." }, { status: 404 });
    }
  }

  const targetPath =
    type === "thumb" ? (product.thumbnail_path ?? product.image_path) : product.image_path;

  if (!targetPath) {
    return NextResponse.json({ success: false, errorMessage: "Sản phẩm chưa có ảnh." }, { status: 404 });
  }

  const { data: blob, error } = await supabase.storage.from(PURCHASING_STORAGE_BUCKET).download(targetPath);
  if (error || !blob) {
    return NextResponse.json({ success: false, errorMessage: "Không tải được ảnh từ Storage." }, { status: 404 });
  }

  const bytes = await blob.arrayBuffer();
  return new NextResponse(bytes, {
    status: 200,
    headers: {
      "Content-Type": mimeFromPath(targetPath),
      "Cache-Control": "private, max-age=3600, stale-while-revalidate=86400",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
