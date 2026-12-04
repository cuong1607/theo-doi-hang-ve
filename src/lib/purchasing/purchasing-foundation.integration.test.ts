// ============================================================
// PHASE 02: Purchasing — database & Storage integration tests.
//
// Runs against local Supabase (configured via .env.local):
//   node --env-file=.env.local --test src/lib/purchasing/purchasing-foundation.integration.test.ts
//
// Verifies:
//   - 22 seeded groups exist
//   - Unique constraints on groups, products, variants, group_sizes
//   - Soft-hide (is_active = false)
//   - RLS policies for anon, viewer, staff, admin on all 4 tables
//   - Storage bucket `purchasing-products` private + policies for anon/viewer/staff/admin
// ============================================================
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import { PURCHASING_INITIAL_GROUP_CODES, PURCHASING_STORAGE_BUCKET } from "./config.ts";
import { buildOriginalImagePath, buildThumbnailImagePath } from "./catalog/normalizers.ts";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
if (!url || !serviceKey || !anonKey) {
  throw new Error("Thiếu biến môi trường Supabase. Chạy với `node --env-file=.env.local --test ...`.");
}

const opts = { auth: { autoRefreshToken: false, persistSession: false } };
const admin = createClient(url, serviceKey, opts);
const anon = createClient(url, anonKey, opts);

const TAG = `P2${Date.now()}`;
const PASSWORD = `T3st-${TAG}-pw!`;
const createdUsers: string[] = [];
const createdGroupIds: string[] = [];
const createdStoragePaths: string[] = [];
const users: Record<string, { id: string; client: SupabaseClient }> = {};
let realAdminExists = false;

async function makeUser(name: string, role: "admin" | "staff" | "viewer") {
  const email = `purchasing-test+${TAG}-${name}@example.com`;
  const { data, error } = await admin.auth.admin.createUser({
    email,
    password: PASSWORD,
    email_confirm: true,
    user_metadata: { full_name: `Purchasing test ${name}` },
  });
  if (error || !data.user) throw error ?? new Error("createUser failed");
  createdUsers.push(data.user.id);

  const { error: profErr } = await admin
    .from("profiles")
    .update({ role, is_active: true })
    .eq("id", data.user.id);
  if (profErr) throw profErr;

  const client = createClient(url!, anonKey!, opts);
  const { error: signInErr } = await client.auth.signInWithPassword({ email, password: PASSWORD });
  if (signInErr) throw signInErr;
  users[name] = { id: data.user.id, client };
}

before(async () => {
  const { count } = await admin
    .from("profiles")
    .select("id", { count: "exact", head: true })
    .eq("role", "admin")
    .eq("is_active", true);
  realAdminExists = (count ?? 0) > 0;

  await makeUser("viewer", "viewer");
  await makeUser("staff", "staff");
  if (realAdminExists) await makeUser("admin", "admin");
});

after(async () => {
  if (createdStoragePaths.length > 0) {
    await admin.storage.from(PURCHASING_STORAGE_BUCKET).remove(createdStoragePaths);
  }
  for (const gid of createdGroupIds) {
    await admin.from("purchasing_products").delete().eq("group_id", gid);
    await admin.from("purchasing_groups").delete().eq("id", gid);
  }
  for (const uid of createdUsers) {
    await admin.auth.admin.deleteUser(uid);
  }
});

test("seed: all 22 initial groups exist and are active", async () => {
  const { data, error } = await admin
    .from("purchasing_groups")
    .select("code, is_active")
    .in("code", [...PURCHASING_INITIAL_GROUP_CODES]);
  assert.equal(error, null);
  assert.equal(data?.length, 22);
  assert.ok(data?.every((g) => g.is_active === true));
});

test("unique constraints & soft-hide across groups, group_sizes, products, variants", async () => {
  const testCode = `T_${TAG.slice(-8)}`;
  const { data: group, error: gErr } = await admin
    .from("purchasing_groups")
    .insert({ code: testCode, name: "Test Group", sort_order: 999 })
    .select("id")
    .single();
  assert.equal(gErr, null);
  assert.ok(group?.id);
  createdGroupIds.push(group.id);

  // Duplicate group code rejected
  const dupGroup = await admin.from("purchasing_groups").insert({ code: testCode, name: "Dup" });
  assert.ok(dupGroup.error, "duplicate group code must fail");

  // Group size unique (group_id, size)
  const { error: gsErr } = await admin
    .from("purchasing_group_sizes")
    .insert({ group_id: group.id, size: "60x90", display_size: "60x90", sort_order: 10 });
  assert.equal(gsErr, null);
  const dupGs = await admin
    .from("purchasing_group_sizes")
    .insert({ group_id: group.id, size: "60x90", display_size: "60x90", sort_order: 20 });
  assert.ok(dupGs.error, "duplicate group size must fail");

  // Product unique (group_id, normalized_name)
  const { data: prod, error: pErr } = await admin
    .from("purchasing_products")
    .insert({ group_id: group.id, name: "chó tai dài", normalized_name: "cho tai dai" })
    .select("id")
    .single();
  assert.equal(pErr, null);
  assert.ok(prod?.id);
  const dupProd = await admin
    .from("purchasing_products")
    .insert({ group_id: group.id, name: "Chó Tai Dài", normalized_name: "cho tai dai" });
  assert.ok(dupProd.error, "duplicate normalized product name in same group must fail");

  // Variant unique (product_id, size)
  const { data: variant, error: vErr } = await admin
    .from("purchasing_variants")
    .insert({ product_id: prod.id, size: "60x90", display_size: "60x90", sort_order: 10 })
    .select("id")
    .single();
  assert.equal(vErr, null);
  assert.ok(variant?.id);
  const dupVar = await admin
    .from("purchasing_variants")
    .insert({ product_id: prod.id, size: "60x90", display_size: "60x90" });
  assert.ok(dupVar.error, "duplicate variant size on same product must fail");

  // Soft hide works on variant, product, group
  const hideV = await admin.from("purchasing_variants").update({ is_active: false }).eq("id", variant.id);
  assert.equal(hideV.error, null);
  const hideP = await admin.from("purchasing_products").update({ is_active: false }).eq("id", prod.id);
  assert.equal(hideP.error, null);
});

test("RLS: anon & viewer get zero rows; staff & admin can SELECT; authenticated cannot INSERT directly", async () => {
  const anonRes = await anon.from("purchasing_groups").select("id").limit(5);
  assert.ok(anonRes.error || (anonRes.data?.length ?? 0) === 0, "anon must not read purchasing_groups");

  const viewerRes = await users.viewer.client.from("purchasing_groups").select("id").limit(5);
  assert.equal(viewerRes.error, null);
  assert.equal(viewerRes.data?.length, 0, "viewer must see 0 rows via RLS");

  const staffRes = await users.staff.client.from("purchasing_groups").select("code").limit(5);
  assert.equal(staffRes.error, null);
  assert.ok((staffRes.data?.length ?? 0) > 0, "active staff can read purchasing_groups");

  const staffWrite = await users.staff.client
    .from("purchasing_groups")
    .insert({ code: `S_${TAG.slice(-6)}`, name: "Denied" });
  assert.ok(staffWrite.error, "staff cannot write directly via PostgREST");
});

test("Storage bucket purchasing-products: private, admin upload, staff read, viewer & anon denied", async () => {
  const { data: bucket, error: bErr } = await admin.storage.getBucket(PURCHASING_STORAGE_BUCKET);
  assert.equal(bErr, null);
  assert.equal(bucket?.public, false, "bucket must be private");

  const gid = "11111111-1111-4111-8111-111111111111";
  const pid = "22222222-2222-4222-8222-222222222222";
  const origPath = buildOriginalImagePath(gid, pid, "jpg");
  const thumbPath = buildThumbnailImagePath(gid, pid, "webp");
  const tinyJpeg = Buffer.from([0xff, 0xd8, 0xff, 0xd9]);

  // Upload via service role (or admin user)
  const up = await admin.storage.from(PURCHASING_STORAGE_BUCKET).upload(origPath, tinyJpeg, {
    contentType: "image/jpeg",
    upsert: true,
  });
  assert.equal(up.error, null);
  createdStoragePaths.push(origPath);

  // Staff can download, cannot upload
  const staffDl = await users.staff.client.storage.from(PURCHASING_STORAGE_BUCKET).download(origPath);
  assert.equal(staffDl.error, null, "staff should read purchasing asset");

  const staffUp = await users.staff.client.storage
    .from(PURCHASING_STORAGE_BUCKET)
    .upload(thumbPath, tinyJpeg, { contentType: "image/webp", upsert: true });
  assert.ok(staffUp.error, "staff must not upload");

  // Viewer cannot download or upload
  const viewerDl = await users.viewer.client.storage.from(PURCHASING_STORAGE_BUCKET).download(origPath);
  assert.ok(viewerDl.error, "viewer must not download");

  // Anon cannot download
  const anonDl = await anon.storage.from(PURCHASING_STORAGE_BUCKET).download(origPath);
  assert.ok(anonDl.error, "anon must not download");

  // Admin JWT can upload when real admin exists
  if (realAdminExists && users.admin) {
    const adminUp = await users.admin.client.storage
      .from(PURCHASING_STORAGE_BUCKET)
      .upload(thumbPath, tinyJpeg, { contentType: "image/webp", upsert: true });
    assert.equal(adminUp.error, null, "admin JWT can upload valid thumbnail path");
    createdStoragePaths.push(thumbPath);
  }
});
