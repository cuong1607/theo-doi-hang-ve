// ============================================================
// PHASE 02: Purchasing — server-only Supabase Storage helpers.
//
// Uses createAdminClient() (service_role) strictly on the server after
// RBAC checks. Never import this file in Client Components.
// Prepares source-image retrieval for the Phase 05 server renderer.
// ============================================================
import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { PURCHASING_STORAGE_BUCKET } from "../config";

const DEFAULT_SIGNED_URL_SECONDS = 60 * 60; // 1 hour

export async function downloadPurchasingOriginalImage(imagePath: string): Promise<Buffer> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.storage.from(PURCHASING_STORAGE_BUCKET).download(imagePath);
  if (error || !data) {
    throw new Error(`Không thể tải ảnh gốc từ Storage (${imagePath}): ${error?.message ?? "empty"}`);
  }
  const arrayBuffer = await data.arrayBuffer();
  return Buffer.from(arrayBuffer);
}

export async function createPurchasingSignedUrl(
  objectPath: string,
  expiresInSeconds = DEFAULT_SIGNED_URL_SECONDS
): Promise<string | null> {
  const supabase = createAdminClient();
  const { data, error } = await supabase.storage
    .from(PURCHASING_STORAGE_BUCKET)
    .createSignedUrl(objectPath, expiresInSeconds);
  if (error || !data?.signedUrl) return null;
  return data.signedUrl;
}

export async function uploadPurchasingAsset(
  objectPath: string,
  body: Buffer | Uint8Array,
  contentType: string
): Promise<void> {
  const supabase = createAdminClient();
  const { error } = await supabase.storage.from(PURCHASING_STORAGE_BUCKET).upload(objectPath, body, {
    contentType,
    upsert: true,
    cacheControl: "31536000",
  });
  if (error) {
    throw new Error(`Không thể tải ảnh lên Storage (${objectPath}): ${error.message}`);
  }
}

export async function removePurchasingAssets(objectPaths: string[]): Promise<void> {
  const valid = objectPaths.filter(Boolean);
  if (valid.length === 0) return;
  const supabase = createAdminClient();
  const { error } = await supabase.storage.from(PURCHASING_STORAGE_BUCKET).remove(valid);
  if (error) {
    throw new Error(`Không thể xóa ảnh trên Storage: ${error.message}`);
  }
}
