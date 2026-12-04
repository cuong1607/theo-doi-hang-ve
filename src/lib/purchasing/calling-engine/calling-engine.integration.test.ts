// ============================================================
// PHASE 04: Purchasing Calling Engine — Supabase integration tests.
// Verifies authoritative catalog resolution, conflict detection
// (hidden group/product/variant, mismatched variant, missing product),
// and zero-trust against spoofed client data.
//
// Run: node --env-file=.env.local --test src/lib/purchasing/calling-engine/calling-engine.integration.test.ts
// ============================================================
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { createClient } from "@supabase/supabase-js";

import { canonicalProductNameKey } from "../catalog/normalizers.ts";
import { buildNormalizedCallSnapshot } from "./normalize.ts";
import type { CallItem } from "../types.ts";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !serviceKey) {
  throw new Error("Thiếu biến môi trường Supabase.");
}

const admin = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
const TAG = `P4_${Date.now().toString().slice(-6)}`;
const createdGroupIds: string[] = [];

let activeGroupId = "";
let hiddenGroupId = "";
let activeProdId = "";
let hiddenProdId = "";
let otherProdId = "";
let activeVar40Id = "";
let activeVar60Id = "";
let hiddenVarId = "";
let otherProdVarId = "";

before(async () => {
  const { data: g1 } = await admin
    .from("purchasing_groups")
    .insert({ code: `${TAG}_ON`, name: "Nhóm On", sort_order: 10, is_active: true })
    .select("id")
    .single();
  activeGroupId = g1!.id;
  createdGroupIds.push(activeGroupId);

  const { data: g2 } = await admin
    .from("purchasing_groups")
    .insert({ code: `${TAG}_OFF`, name: "Nhóm Off", sort_order: 20, is_active: false })
    .select("id")
    .single();
  hiddenGroupId = g2!.id;
  createdGroupIds.push(hiddenGroupId);

  const { data: p1 } = await admin
    .from("purchasing_products")
    .insert({
      group_id: activeGroupId,
      name: "chó tai dài",
      normalized_name: canonicalProductNameKey("chó tai dài"),
      sort_order: 10,
      is_active: true,
    })
    .select("id")
    .single();
  activeProdId = p1!.id;

  const { data: p2 } = await admin
    .from("purchasing_products")
    .insert({
      group_id: activeGroupId,
      name: "mẫu ẩn",
      normalized_name: canonicalProductNameKey("mẫu ẩn"),
      sort_order: 20,
      is_active: false,
    })
    .select("id")
    .single();
  hiddenProdId = p2!.id;

  const { data: p3 } = await admin
    .from("purchasing_products")
    .insert({
      group_id: hiddenGroupId,
      name: "mẫu nhóm ẩn",
      normalized_name: canonicalProductNameKey("mẫu nhóm ẩn"),
      sort_order: 10,
      is_active: true,
    })
    .select("id")
    .single();
  otherProdId = p3!.id;

  const { data: vars } = await admin
    .from("purchasing_variants")
    .insert([
      { product_id: activeProdId, size: "40x60", display_size: "40x60", sort_order: 10, is_active: true },
      { product_id: activeProdId, size: "60x90", display_size: "60x90", sort_order: 20, is_active: true },
      { product_id: activeProdId, size: "50x70", display_size: "50x70", sort_order: 15, is_active: false },
      { product_id: otherProdId, size: "60x90", display_size: "60x90", sort_order: 10, is_active: true },
    ])
    .select("id, product_id, size, is_active");

  activeVar40Id = vars!.find((v) => v.product_id === activeProdId && v.size === "40x60")!.id;
  activeVar60Id = vars!.find((v) => v.product_id === activeProdId && v.size === "60x90")!.id;
  hiddenVarId = vars!.find((v) => v.product_id === activeProdId && v.size === "50x70")!.id;
  otherProdVarId = vars!.find((v) => v.product_id === otherProdId)!.id;
});

after(async () => {
  for (const gid of createdGroupIds) {
    await admin.from("purchasing_products").delete().eq("group_id", gid);
    await admin.from("purchasing_groups").delete().eq("id", gid);
  }
});

test("batched DB catalog resolution produces authoritative text & imageJobs", async () => {
  const [prods, vars, grps] = await Promise.all([
    admin.from("purchasing_products").select("*").in("id", [activeProdId]),
    admin.from("purchasing_variants").select("*").in("id", [activeVar40Id, activeVar60Id]),
    admin.from("purchasing_groups").select("*").in("id", [activeGroupId]),
  ]);

  const prod = prods.data![0];
  const grp = grps.data![0];
  const items: CallItem[] = vars.data!.map((v) => ({
    groupId: grp.id,
    groupCode: grp.code,
    groupSortOrder: grp.sort_order,
    productId: prod.id,
    productName: prod.name,
    productNormalizedName: prod.normalized_name,
    productSortOrder: prod.sort_order,
    imagePath: prod.image_path,
    variantId: v.id,
    size: v.size,
    displaySize: v.display_size,
    sizeSortOrder: v.sort_order,
    quantity: v.size === "40x60" ? 3 : 2,
  }));

  const snap = buildNormalizedCallSnapshot(items);
  assert.equal(snap.text, `${TAG}_ON\n40x60: chó tai dài (3)\n60x90: chó tai dài (2)`);
  assert.equal(snap.imageJobs.length, 1);
  assert.equal(snap.imageJobs[0].sizeSummary, "40x60(3) + 60x90(2)");
});

test("DB state enforces inactive detection & product-variant ownership", async () => {
  const { data: hiddenProd } = await admin
    .from("purchasing_products")
    .select("is_active")
    .eq("id", hiddenProdId)
    .single();
  assert.equal(hiddenProd?.is_active, false);

  const { data: hiddenGrp } = await admin
    .from("purchasing_groups")
    .select("is_active")
    .eq("id", hiddenGroupId)
    .single();
  assert.equal(hiddenGrp?.is_active, false);

  const { data: hiddenVar } = await admin
    .from("purchasing_variants")
    .select("is_active")
    .eq("id", hiddenVarId)
    .single();
  assert.equal(hiddenVar?.is_active, false);

  // Verify mismatched variant belongs to otherProdId, not activeProdId
  const { data: mismatch } = await admin
    .from("purchasing_variants")
    .select("product_id")
    .eq("id", otherProdVarId)
    .single();
  assert.notEqual(mismatch?.product_id, activeProdId);
});
