// ============================================================
// PHASE 03: Purchasing Catalog, Storage, Bulk & Import — integration tests.
// Runs against local Supabase (configured via .env.local):
//   node --env-file=.env.local --test src/lib/purchasing/catalog/catalog.integration.test.ts
// ============================================================
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import sharp from "sharp";
import { createClient } from "@supabase/supabase-js";

import { PURCHASING_MAX_IMAGE_BYTES, PURCHASING_STORAGE_BUCKET } from "../config.ts";
import { canonicalProductNameKey, buildOriginalImagePath, buildThumbnailImagePath } from "./normalizers.ts";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  throw new Error("Thiếu biến môi trường Supabase.");
}

const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const TAG = `P3_${Date.now().toString().slice(-6)}`;
const createdGroupIds: string[] = [];
const createdStoragePaths: string[] = [];

async function makeRealPng(r: number, g: number, b: number): Promise<Buffer> {
  return sharp({
    create: { width: 600, height: 400, channels: 3, background: { r, g, b } },
  })
    .png()
    .toBuffer();
}

async function makeRealJpeg(): Promise<Buffer> {
  return sharp({
    create: { width: 800, height: 800, channels: 3, background: { r: 220, g: 180, b: 120 } },
  })
    .jpeg({ quality: 90 })
    .toBuffer();
}

before(async () => {
  // Verify bucket exists
  const { data, error } = await admin.storage.getBucket(PURCHASING_STORAGE_BUCKET);
  assert.equal(error, null);
  assert.equal(data?.public, false);
});

after(async () => {
  if (createdStoragePaths.length > 0) {
    await admin.storage.from(PURCHASING_STORAGE_BUCKET).remove(createdStoragePaths);
  }
  for (const gid of createdGroupIds) {
    await admin.from("purchasing_products").delete().eq("group_id", gid);
    await admin.from("purchasing_groups").delete().eq("id", gid);
  }
});

test("groups, default sizes, products with Vietnamese diacritics & 02/08, cross-group same name", async () => {
  const codeA = `${TAG}_A`;
  const codeB = `${TAG}_B`;

  const { data: gA, error: eA } = await admin
    .from("purchasing_groups")
    .insert({ code: codeA, name: "Nhóm Test A", sort_order: 901 })
    .select("id, code")
    .single();
  assert.equal(eA, null);
  createdGroupIds.push(gA!.id);

  const { data: gB, error: eB } = await admin
    .from("purchasing_groups")
    .insert({ code: codeB, name: "Nhóm Test B", sort_order: 902 })
    .select("id, code")
    .single();
  assert.equal(eB, null);
  createdGroupIds.push(gB!.id);

  // Default sizes for group A
  const { error: sErr } = await admin.from("purchasing_group_sizes").insert([
    { group_id: gA!.id, size: "40x60", display_size: "40x60", sort_order: 10 },
    { group_id: gA!.id, size: "60x90", display_size: "60x90", sort_order: 20 },
  ]);
  assert.equal(sErr, null);

  // Create products: "chó tai dài", "02", "08" in group A, and "chó tai dài" in group B (allowed!)
  const pNames = ["chó tai dài", "02", "08"];
  for (const name of pNames) {
    const { error } = await admin.from("purchasing_products").insert({
      group_id: gA!.id,
      name,
      normalized_name: canonicalProductNameKey(name),
    });
    assert.equal(error, null, `create ${name} in group A`);
  }

  // Same name in different group B MUST succeed
  const { data: pInB, error: bProdErr } = await admin
    .from("purchasing_products")
    .insert({
      group_id: gB!.id,
      name: "chó tai dài",
      normalized_name: canonicalProductNameKey("chó tai dài"),
    })
    .select("id")
    .single();
  assert.equal(bProdErr, null, "same pattern name in different group must be allowed");

  // Duplicate in same group A MUST fail (case-insensitive)
  const dup = await admin.from("purchasing_products").insert({
    group_id: gA!.id,
    name: "Chó  Tai Dài",
    normalized_name: canonicalProductNameKey("Chó  Tai Dài"),
  });
  assert.ok(dup.error, "case/space duplicate in same group must be rejected");

  // Distinct diacritic name ("cho tai dai") in same group A MUST NOT auto-merge
  const noAccent = await admin.from("purchasing_products").insert({
    group_id: gA!.id,
    name: "cho tai dai",
    normalized_name: canonicalProductNameKey("cho tai dai"),
  });
  assert.equal(noAccent.error, null, "distinct diacritic name must not be auto-merged");

  // Add variants to product in B and check duplicate size blocked
  const { error: v1 } = await admin
    .from("purchasing_variants")
    .insert({ product_id: pInB!.id, size: "60x90", display_size: "60x90", sort_order: 10 });
  assert.equal(v1, null);

  const vDup = await admin
    .from("purchasing_variants")
    .insert({ product_id: pInB!.id, size: "60x90", display_size: "60x90", sort_order: 20 });
  assert.ok(vDup.error, "duplicate size on same product must fail");
});

test("sharp thumbnail generation & private Storage upload / replace / cleanup", async () => {
  const code = `${TAG}_IMG`;
  const { data: grp } = await admin
    .from("purchasing_groups")
    .insert({ code, name: "Img Group", sort_order: 903 })
    .select("id")
    .single();
  createdGroupIds.push(grp!.id);

  const { data: prod } = await admin
    .from("purchasing_products")
    .insert({ group_id: grp!.id, name: "ball 02", normalized_name: canonicalProductNameKey("ball 02") })
    .select("id")
    .single();

  // 1. Upload PNG original + WebP thumbnail
  const pngBuf = await makeRealPng(40, 120, 200);
  const thumbBuf = await sharp(pngBuf)
    .resize({ width: 400, height: 400, fit: "inside", withoutEnlargement: true })
    .webp({ quality: 80 })
    .toBuffer();

  const thumbMeta = await sharp(thumbBuf).metadata();
  assert.equal(thumbMeta.format, "webp");
  assert.equal(thumbMeta.width, 400);
  assert.equal(thumbMeta.height, 267); // 600x400 preserved aspect ratio, not cropped!

  const origPngPath = buildOriginalImagePath(grp!.id, prod!.id, "png");
  const thumbPath = buildThumbnailImagePath(grp!.id, prod!.id, "webp");

  const up1 = await admin.storage.from(PURCHASING_STORAGE_BUCKET).upload(origPngPath, pngBuf, {
    contentType: "image/png",
    upsert: true,
  });
  assert.equal(up1.error, null);
  createdStoragePaths.push(origPngPath);

  const up2 = await admin.storage.from(PURCHASING_STORAGE_BUCKET).upload(thumbPath, thumbBuf, {
    contentType: "image/webp",
    upsert: true,
  });
  assert.equal(up2.error, null);
  createdStoragePaths.push(thumbPath);

  const { error: dbUpd } = await admin
    .from("purchasing_products")
    .update({ image_path: origPngPath, thumbnail_path: thumbPath })
    .eq("id", prod!.id);
  assert.equal(dbUpd, null);

  // 2. Replace with JPEG and remove old PNG path
  const jpgBuf = await makeRealJpeg();
  const origJpgPath = buildOriginalImagePath(grp!.id, prod!.id, "jpg");
  const up3 = await admin.storage.from(PURCHASING_STORAGE_BUCKET).upload(origJpgPath, jpgBuf, {
    contentType: "image/jpeg",
    upsert: true,
  });
  assert.equal(up3.error, null);
  createdStoragePaths.push(origJpgPath);

  const { error: dbUpd2 } = await admin
    .from("purchasing_products")
    .update({ image_path: origJpgPath })
    .eq("id", prod!.id);
  assert.equal(dbUpd2, null);

  const delOld = await admin.storage.from(PURCHASING_STORAGE_BUCKET).remove([origPngPath]);
  assert.equal(delOld.error, null);

  // Verify bucket rejects disallowed MIME type (e.g. text/plain) & oversize (> 5 MiB)
  const badMime = await admin.storage
    .from(PURCHASING_STORAGE_BUCKET)
    .upload(buildOriginalImagePath(grp!.id, prod!.id, "jpg"), Buffer.from("not-an-image"), {
      contentType: "text/plain",
      upsert: false,
    });
  assert.ok(badMime.error, "storage bucket must reject text/plain");

  const tooBig = Buffer.alloc(PURCHASING_MAX_IMAGE_BYTES + 1024, 0xff);
  const badSize = await admin.storage
    .from(PURCHASING_STORAGE_BUCKET)
    .upload(buildOriginalImagePath(grp!.id, prod!.id, "webp"), tooBig, {
      contentType: "image/webp",
      upsert: false,
    });
  assert.ok(badSize.error, "storage bucket must reject files > 5 MiB");
});
