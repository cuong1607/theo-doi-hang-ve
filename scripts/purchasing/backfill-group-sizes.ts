// ============================================================
// PHASE 06.2 (HOTFIX-07): Safe Group Size Backfill CLI (Dry-Run by Default)
//
// Rules:
//   - Defaults to DRY-RUN (zero writes). Must pass `--apply` explicitly to write.
//   - Reads active default sizes directly from `purchasing_group_sizes` (ZERO hardcoded sizes).
//   - Uses `add_missing` mode ONLY:
//       * Never deletes or hides custom sizes.
//       * Never reactivates manually hidden (`is_active = false`) variants.
//       * Preserves existing variant UUIDs.
//       * 100% idempotent (`onConflict: "product_id,size", ignoreDuplicates: true`).
//   - Never switches `size_mode` to `inherit` unless `--switch-to-inherit` is explicitly passed.
//
// Usage:
//   # 1. Dry-run preview for ARAP:
//   node --env-file=.env.local scripts/purchasing/backfill-group-sizes.ts --group=ARAP
//
//   # 2. Apply missing sizes for ARAP (and optionally mark confirmed products as inherit):
//   node --env-file=.env.local scripts/purchasing/backfill-group-sizes.ts --group=ARAP --switch-to-inherit --apply
//
//   # 3. Filter specific products:
//   node --env-file=.env.local scripts/purchasing/backfill-group-sizes.ts --group=ARAP --product-ids=uuid1,uuid2 --apply
// ============================================================
import { createClient } from "@supabase/supabase-js";

import {
  planGroupSizeSync,
  type SyncExistingVariant,
  type SyncGroupSizeTemplate,
  type SyncTargetProduct,
} from "../../src/lib/purchasing/catalog/size-sync-planner.ts";

function parseArgValue(prefix: string): string | null {
  const found = process.argv.slice(2).find((a) => a.startsWith(prefix));
  return found ? found.slice(prefix.length) : null;
}

async function main() {
  const args = process.argv.slice(2);
  const apply = args.includes("--apply");
  const allGroups = args.includes("--all-groups");
  const switchToInherit = args.includes("--switch-to-inherit");
  const groupArg = parseArgValue("--group=");
  const productIdsArg = parseArgValue("--product-ids=");

  if (!groupArg && !allGroups) {
    console.error("Usage: --group=ARAP[,BACAU] or --all-groups [--product-ids=id1,id2] [--switch-to-inherit] [--apply]");
    process.exit(1);
  }

  const filterCodes = groupArg
    ? new Set(
        groupArg
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      )
    : null;
  const selectedProductIds = productIdsArg
    ? productIdsArg
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    : undefined;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
    process.exit(1);
  }

  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

  // Probe size_mode column
  const probe = await db.from("purchasing_products").select("size_mode").limit(1);
  const hasSizeMode = !probe.error;
  if (switchToInherit && !hasSizeMode) {
    console.error("Cannot use --switch-to-inherit before applying migration 00084_purchasing_product_size_mode.sql.");
    process.exit(1);
  }

  const { data: groups, error: gErr } = await db
    .from("purchasing_groups")
    .select("id, code, name, is_active")
    .order("sort_order", { ascending: true });
  if (gErr) throw new Error(gErr.message);

  const targetGroups = (groups ?? []).filter((g) => (filterCodes ? filterCodes.has(g.code) : true));
  if (targetGroups.length === 0) {
    console.log("No matching groups found.");
    return;
  }

  console.log(`\n=== PURCHASING GROUP SIZE BACKFILL (${apply ? "APPLY MODE" : "DRY-RUN PREVIEW"}) ===`);
  console.log(`Database: ${url}`);
  console.log(`Groups: ${targetGroups.map((g) => g.code).join(", ")} | switchToInherit=${switchToInherit}\n`);

  let totalCreated = 0;
  let totalUpdatedProducts = 0;
  let totalSkippedProducts = 0;
  let totalSwitchedInherit = 0;
  let totalFailed = 0;

  for (const g of targetGroups) {
    const [sizesRes, productsRes] = await Promise.all([
      db
        .from("purchasing_group_sizes")
        .select("size, display_size, sort_order, is_active")
        .eq("group_id", g.id)
        .order("sort_order", { ascending: true })
        .order("size", { ascending: true }),
      db
        .from("purchasing_products")
        .select(hasSizeMode ? "id, name, is_active, size_mode" : "id, name, is_active")
        .eq("group_id", g.id)
        .order("name", { ascending: true }),
    ]);

    if (sizesRes.error) throw new Error(sizesRes.error.message);
    if (productsRes.error) throw new Error(productsRes.error.message);

    const groupSizes: SyncGroupSizeTemplate[] = (sizesRes.data ?? []).map((s) => ({
      size: s.size,
      displaySize: s.display_size,
      sortOrder: s.sort_order,
      isActive: s.is_active,
    }));

    const prodRows = (productsRes.data ?? []) as unknown as Array<{
      id: string;
      name: string;
      is_active: boolean;
      size_mode?: string;
    }>;
    if (prodRows.length === 0) continue;

    // Fetch variants chunked by 100 products
    const variantsByProduct = new Map<string, SyncExistingVariant[]>();
    for (let i = 0; i < prodRows.length; i += 100) {
      const slice = prodRows.slice(i, i + 100).map((p) => p.id);
      const { data: vRows, error: vErr } = await db
        .from("purchasing_variants")
        .select("id, product_id, size, display_size, sort_order, is_active")
        .in("product_id", slice);
      if (vErr) throw new Error(vErr.message);
      for (const v of vRows ?? []) {
        const list = variantsByProduct.get(v.product_id) ?? [];
        list.push({
          id: v.id,
          size: v.size,
          displaySize: v.display_size,
          sortOrder: v.sort_order,
          isActive: v.is_active,
        });
        variantsByProduct.set(v.product_id, list);
      }
    }

    const products: SyncTargetProduct[] = prodRows.map((p) => ({
      id: p.id,
      name: p.name,
      isActive: p.is_active,
      sizeMode: p.size_mode === "inherit" ? "inherit" : "custom",
      variants: variantsByProduct.get(p.id) ?? [],
    }));

    const preview = planGroupSizeSync({
      groupId: g.id,
      groupCode: g.code,
      groupSizes,
      products,
      mode: "add_missing",
      scope: selectedProductIds ? "selected_products" : "all_products",
      selectedProductIds,
      switchSelectedToInherit: switchToInherit,
    });

    console.log(
      `Group ${g.code}: total=${preview.totalProductsInGroup}, selected=${preview.selectedProductCount}, needChange=${preview.productsNeedingChangeCount}, +variants=${preview.variantsToCreateCount}, unchanged=${preview.productsUnchangedCount}`
    );

    for (const item of preview.items.filter((i) => i.inScope)) {
      if (!item.needsChange) {
        totalSkippedProducts++;
        continue;
      }
      console.log(
        `  - ${item.productName}: +create=[${item.toCreate.map((s) => s.size).join(",")}]${item.skippedInactive.length > 0 ? ` keepInactive=[${item.skippedInactive.join(",")}]` : ""}${item.willSwitchToInherit ? " [-> inherit]" : ""}`
      );

      if (!apply) continue;

      try {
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
          if (error) throw new Error(error.message);
          totalCreated += item.toCreate.length;
        }

        for (const meta of item.toUpdateMeta) {
          const { error } = await db
            .from("purchasing_variants")
            .update({ display_size: meta.displaySize, sort_order: meta.sortOrder })
            .eq("id", meta.variantId);
          if (error) throw new Error(error.message);
        }

        if (item.willSwitchToInherit && hasSizeMode) {
          const { error } = await db
            .from("purchasing_products")
            .update({ size_mode: "inherit" })
            .eq("id", item.productId);
          if (error) throw new Error(error.message);
          totalSwitchedInherit++;
        }

        totalUpdatedProducts++;
      } catch (err) {
        totalFailed++;
        console.error(`    FAIL ${item.productName}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  console.log(`\nSummary (${apply ? "APPLIED" : "DRY-RUN"}):`);
  if (apply) {
    console.log(
      `  updatedProducts=${totalUpdatedProducts}, unchanged=${totalSkippedProducts}, createdVariants=${totalCreated}, switchedToInherit=${totalSwitchedInherit}, failed=${totalFailed}`
    );
  } else {
    console.log(`  No data written. Re-run with --apply to execute.`);
  }
  if (totalFailed > 0) process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
