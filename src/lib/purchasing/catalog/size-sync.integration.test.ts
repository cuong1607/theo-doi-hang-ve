// ============================================================
// PHASE 06.2: Integration Tests for Group Size Synchronization
// Runs against LOCAL Supabase (`127.0.0.1:55321`).
// Covers Tests 01–07 + Calling Engine text & JPEG render on synced size.
// ============================================================
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { Resvg } from "@resvg/resvg-js";
import sharp from "sharp";

import { planGroupSizeSync, type SyncExistingVariant, type SyncTargetProduct } from "./size-sync-planner.ts";
import { buildNormalizedCallSnapshot } from "../calling-engine/normalize.ts";
import { buildOverlayLayout } from "../image-generator/overlay.ts";
import type { CallItem } from "../types.ts";

const FONT_PATH = path.resolve(import.meta.dirname, "../image-generator/fonts/inter-black.ttf");

const db = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!,
  { auth: { autoRefreshToken: false, persistSession: false } }
);

const TAG = `P62T${Date.now().toString().slice(-6)}`;

test("PHASE 06.2 Integration: ARAP 7-size sync, inherit vs custom, idempotency, inactive preservation & JPEG render", async () => {
  let groupId = "";
  try {
    // 1. Create temp group with 7 default sizes (mirroring ARAP)
    const { data: grp, error: gErr } = await db
      .from("purchasing_groups")
      .insert({ code: TAG, name: `Test ${TAG}`, sort_order: 999, is_active: true })
      .select("id, code")
      .single();
    assert.ifError(gErr);
    groupId = grp.id;

    const sevenSizes = [
      { size: "100x150", display_size: "100x150", sort_order: 10, is_active: true },
      { size: "80x150", display_size: "80x150", sort_order: 20, is_active: true },
      { size: "80x200", display_size: "80x200", sort_order: 30, is_active: true },
      { size: "120x160", display_size: "120x160", sort_order: 40, is_active: true },
      { size: "140x200", display_size: "140x200", sort_order: 50, is_active: true },
      { size: "160x230", display_size: "160x230", sort_order: 60, is_active: true },
      { size: "200x300", display_size: "200x300", sort_order: 70, is_active: true },
    ];
    const { error: gsErr } = await db
      .from("purchasing_group_sizes")
      .insert(sevenSizes.map((s) => ({ ...s, group_id: groupId })));
    assert.ifError(gsErr);

    // 2. Create 3 products:
    //    - "02" (inherit, currently only 2 variants: 100x150 & 80x150 -> reproduces ARAP-02 bug!)
    //    - "03" (inherit, has 160x230 manually hidden is_active=false)
    //    - "04-custom" (custom, only 2 custom sizes: 100x150 & 90x120)
    const { data: prods, error: pErr } = await db
      .from("purchasing_products")
      .insert([
        { group_id: groupId, name: "02", normalized_name: "02", size_mode: "inherit", is_active: true },
        { group_id: groupId, name: "03", normalized_name: "03", size_mode: "inherit", is_active: true },
        { group_id: groupId, name: "04-custom", normalized_name: "04-custom", size_mode: "custom", is_active: true },
      ])
      .select("id, name, size_mode, is_active");
    assert.ifError(pErr);

    const p02 = prods!.find((p) => p.name === "02")!;
    const p03 = prods!.find((p) => p.name === "03")!;
    const p04 = prods!.find((p) => p.name === "04-custom")!;

    const { data: origVars, error: vErr } = await db
      .from("purchasing_variants")
      .insert([
        { product_id: p02.id, size: "100x150", display_size: "100x150", sort_order: 10, is_active: true },
        { product_id: p02.id, size: "80x150", display_size: "80x150", sort_order: 20, is_active: true },
        { product_id: p03.id, size: "100x150", display_size: "100x150", sort_order: 10, is_active: true },
        { product_id: p03.id, size: "160x230", display_size: "160x230", sort_order: 60, is_active: false },
        { product_id: p04.id, size: "100x150", display_size: "100x150", sort_order: 10, is_active: true },
        { product_id: p04.id, size: "90x120", display_size: "90x120", sort_order: 20, is_active: true },
      ])
      .select("id, product_id, size");
    assert.ifError(vErr);

    const origP02Ids = new Map(origVars!.filter((v) => v.product_id === p02.id).map((v) => [v.size, v.id]));

    // Helper executing planner + DB upsert (mirrors size-sync.ts without server-only import)
    async function runSync(mode: "add_missing" | "replace_with_group", scope: "inherit_only" | "all_products") {
      const [sRes, pRes, vRes] = await Promise.all([
        db.from("purchasing_group_sizes").select("size, display_size, sort_order, is_active").eq("group_id", groupId),
        db.from("purchasing_products").select("id, name, is_active, size_mode").eq("group_id", groupId),
        db
          .from("purchasing_variants")
          .select("id, product_id, size, display_size, sort_order, is_active")
          .in("product_id", [p02.id, p03.id, p04.id]),
      ]);
      const vMap = new Map<string, SyncExistingVariant[]>();
      for (const v of vRes.data ?? []) {
        const list = vMap.get(v.product_id) ?? [];
        list.push({ id: v.id, size: v.size, displaySize: v.display_size, sortOrder: v.sort_order, isActive: v.is_active });
        vMap.set(v.product_id, list);
      }
      const targets: SyncTargetProduct[] = (pRes.data ?? []).map((p) => ({
        id: p.id,
        name: p.name,
        isActive: p.is_active,
        sizeMode: p.size_mode === "inherit" ? "inherit" : "custom",
        variants: vMap.get(p.id) ?? [],
      }));
      const preview = planGroupSizeSync({
        groupId,
        groupCode: TAG,
        groupSizes: (sRes.data ?? []).map((s) => ({
          size: s.size,
          displaySize: s.display_size,
          sortOrder: s.sort_order,
          isActive: s.is_active,
        })),
        products: targets,
        mode,
        scope,
      });

      for (const item of preview.items.filter((i) => i.inScope && i.needsChange)) {
        if (item.toCreate.length > 0) {
          const { error } = await db.from("purchasing_variants").upsert(
            item.toCreate.map((s) => ({
              product_id: item.productId,
              size: s.size,
              display_size: s.displaySize,
              sort_order: s.sortOrder,
              is_active: true,
            })),
            { onConflict: "product_id,size", ignoreDuplicates: true }
          );
          assert.ifError(error);
        }
      }
      return preview;
    }

    // 3. First sync (add_missing, inherit_only)
    const first = await runSync("add_missing", "inherit_only");
    assert.equal(first.variantsToCreateCount, 10); // p02: +5, p03: +5 (160x230 stays inactive!)

    // Verify p02 now has all 7 active variants AND preserved original UUIDs
    const { data: p02Vars } = await db
      .from("purchasing_variants")
      .select("id, size, display_size, sort_order, is_active")
      .eq("product_id", p02.id);
    assert.equal(p02Vars!.filter((v) => v.is_active).length, 7);
    assert.equal(p02Vars!.find((v) => v.size === "100x150")?.id, origP02Ids.get("100x150"));
    assert.equal(p02Vars!.find((v) => v.size === "80x150")?.id, origP02Ids.get("80x150"));

    // Verify p03 kept 160x230 inactive (Test 05)
    const { data: p03Vars } = await db
      .from("purchasing_variants")
      .select("size, is_active")
      .eq("product_id", p03.id);
    assert.equal(p03Vars!.find((v) => v.size === "160x230")?.is_active, false);

    // Verify p04-custom was untouched (Test 03)
    const { data: p04Vars } = await db
      .from("purchasing_variants")
      .select("size, is_active")
      .eq("product_id", p04.id);
    assert.deepEqual(
      p04Vars!.map((v) => v.size).sort(),
      ["100x150", "90x120"]
    );

    // 4. Second sync -> idempotent (0 changes!) (Test 04)
    const second = await runSync("add_missing", "inherit_only");
    assert.equal(second.variantsToCreateCount, 0);
    assert.equal(second.productsNeedingChangeCount, 0);

    // 5. Calling Engine & Image Engine on newly synced size 160x230 qty 3 (HOTFIX-08)
    const v160 = p02Vars!.find((v) => v.size === "160x230")!;
    const callItem: CallItem = {
      groupId,
      groupCode: TAG,
      groupSortOrder: 10,
      productId: p02.id,
      productName: "02",
      productNormalizedName: "02",
      productSortOrder: 0,
      imagePath: null,
      variantId: v160.id,
      size: v160.size,
      displaySize: v160.display_size,
      sizeSortOrder: v160.sort_order,
      quantity: 3,
    };
    const snapshot = buildNormalizedCallSnapshot([callItem]);
    assert.match(snapshot.text, /160x230: 02 \(3\)/);
    assert.equal(snapshot.imageJobs[0].sizeSummary, "160x230(3)");

    const dummyImg = await sharp({
      create: { width: 400, height: 400, channels: 3, background: { r: 240, g: 240, b: 240 } },
    })
      .jpeg()
      .toBuffer();
    const layout = buildOverlayLayout(snapshot.imageJobs[0].sizeSummary, 400, 400);
    const overlayPng = new Resvg(layout.svg, {
      font: { fontFiles: [FONT_PATH], loadSystemFonts: false, defaultFontFamily: "Inter" },
    })
      .render()
      .asPng();
    const renderedBuffer = await sharp(dummyImg)
      .composite([{ input: overlayPng, top: 0, left: 0 }])
      .jpeg({ quality: 90 })
      .toBuffer();
    assert.equal(renderedBuffer[0], 0xff);
    assert.equal(renderedBuffer[1], 0xd8);
    assert.equal(renderedBuffer[2], 0xff);
  } finally {
    if (groupId) {
      await db.from("purchasing_products").delete().eq("group_id", groupId);
      await db.from("purchasing_groups").delete().eq("id", groupId);
    }
  }
});
