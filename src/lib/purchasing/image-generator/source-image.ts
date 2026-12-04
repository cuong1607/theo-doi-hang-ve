// ============================================================
// PHASE 05: Purchasing — Server-only Source Image Loader (Supabase Storage).
//
// Always loads original product images from the private `purchasing-products`
// bucket using verified DB `imagePath` (originals/{group_id}/{product_id}.*).
// Never accepts arbitrary client URLs or filesystem paths.
// ============================================================
import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { PURCHASING_STORAGE_BUCKET } from "../config";
import { ImageRenderError } from "./renderer";

const SAFE_ORIGINAL_PATH_RE = /^originals\/[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|jpeg|png|webp)$/;

export async function loadVerifiedOriginalImage(imagePath: string | null): Promise<Buffer> {
  if (!imagePath) {
    throw new ImageRenderError("missing_image", "Mẫu sản phẩm này chưa có ảnh gốc trong danh mục.", 422);
  }

  if (!SAFE_ORIGINAL_PATH_RE.test(imagePath)) {
    throw new ImageRenderError("storage_forbidden", "Đường dẫn ảnh gốc không hợp lệ.", 403);
  }

  const supabase = createAdminClient();
  const { data, error } = await supabase.storage.from(PURCHASING_STORAGE_BUCKET).download(imagePath);

  if (error || !data) {
    const msg = error?.message?.toLowerCase() ?? "";
    if (msg.includes("not found") || msg.includes("404")) {
      throw new ImageRenderError("storage_not_found", "Không tìm thấy file ảnh gốc trên Supabase Storage.", 404);
    }
    if (msg.includes("forbidden") || msg.includes("unauthorized") || msg.includes("403")) {
      throw new ImageRenderError("storage_forbidden", "Không có quyền truy xuất ảnh gốc trên Storage.", 403);
    }
    throw new ImageRenderError("storage_not_found", "Không thể tải ảnh gốc từ Supabase Storage.", 502);
  }

  const buf = Buffer.from(await data.arrayBuffer());
  if (buf.byteLength === 0) {
    throw new ImageRenderError("corrupt_image", "File ảnh gốc trên Storage bị rỗng.", 422);
  }
  return buf;
}
