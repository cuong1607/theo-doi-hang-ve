// ============================================================
// PHASE 06.2 (HOTFIX-01): Read-Only Group Size Audit Script
//
// Strictly READ-ONLY (zero INSERT/UPDATE/DELETE).
// Compares `purchasing_group_sizes` (active defaults) against actual
// `purchasing_variants` across ALL groups and products.
//
// Usage:
//   node --env-file=.env.local scripts/purchasing/audit-group-sizes.ts
//   node --env-file=.env.local scripts/purchasing/audit-group-sizes.ts --group=ARAP,BACAU
//   node --env-file=.env.local scripts/purchasing/audit-group-sizes.ts --json
// ============================================================
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const PRIORITY_GROUPS = ["ARAP", "BACAU", "BALI", "CARO", "CCSILI", "CHUICHAN"];

async function fetchAllRows<T>(
  db: SupabaseClient,
  table: string,
  select: string,
  orderCol = "id"
): Promise<T[]> {
  const PAGE = 1000;
  const out: T[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await db
      .from(table)
      .select(select)
      .order(orderCol, { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Audit query failed on ${table}: ${error.message}`);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) break;
    from += PAGE;
  }
  return out;
}

interface GroupRow {
  id: string;
  code: string;
  name: string;
  is_active: boolean;
  sort_order: number;
}

interface GroupSizeRow {
  id: string;
  group_id: string;
  size: string;
  display_size: string;
  sort_order: number;
  is_active: boolean;
}

interface ProductRow {
  id: string;
  group_id: string;
  name: string;
  is_active: boolean;
  size_mode?: string;
}

interface VariantRow {
  id: string;
  product_id: string;
  size: string;
  display_size: string;
  sort_order: number;
  is_active: boolean;
}

async function main() {
  const args = process.argv.slice(2);
  const asJson = args.includes("--json");
  const groupArg = args.find((a) => a.startsWith("--group="));
  const filterCodes = groupArg
    ? new Set(
        groupArg
          .slice("--group=".length)
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean)
      )
    : null;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
    process.exit(1);
  }

  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

  // Probe whether size_mode column exists yet (safe before & after migration 00084)
  let hasSizeMode = true;
  const probe = await db.from("purchasing_products").select("size_mode").limit(1);
  if (probe.error) hasSizeMode = false;

  const [groups, groupSizes, products, variants] = await Promise.all([
    fetchAllRows<GroupRow>(db, "purchasing_groups", "id, code, name, is_active, sort_order", "sort_order"),
    fetchAllRows<GroupSizeRow>(db, "purchasing_group_sizes", "id, group_id, size, display_size, sort_order, is_active", "sort_order"),
    fetchAllRows<ProductRow>(
      db,
      "purchasing_products",
      hasSizeMode ? "id, group_id, name, is_active, size_mode" : "id, group_id, name, is_active",
      "name"
    ),
    fetchAllRows<VariantRow>(db, "purchasing_variants", "id, product_id, size, display_size, sort_order, is_active", "sort_order"),
  ]);

  const sizesByGroup = new Map<string, GroupSizeRow[]>();
  for (const s of groupSizes) {
    const list = sizesByGroup.get(s.group_id) ?? [];
    list.push(s);
    sizesByGroup.set(s.group_id, list);
  }

  const productsByGroup = new Map<string, ProductRow[]>();
  for (const p of products) {
    const list = productsByGroup.get(p.group_id) ?? [];
    list.push(p);
    productsByGroup.set(p.group_id, list);
  }

  const variantsByProduct = new Map<string, VariantRow[]>();
  for (const v of variants) {
    const list = variantsByProduct.get(v.product_id) ?? [];
    list.push(v);
    variantsByProduct.set(v.product_id, list);
  }

  const report = groups
    .filter((g) => (!filterCodes ? true : filterCodes.has(g.code)))
    .map((g) => {
      const gSizes = (sizesByGroup.get(g.id) ?? []).filter((s) => s.is_active);
      const activeGroupSizeSet = new Set(gSizes.map((s) => s.size));
      const gProducts = productsByGroup.get(g.id) ?? [];

      const productAudit = gProducts.map((p) => {
        const pVars = variantsByProduct.get(p.id) ?? [];
        const activeVars = pVars.filter((v) => v.is_active);
        const inactiveVars = pVars.filter((v) => !v.is_active);
        const activeVarSet = new Set(activeVars.map((v) => v.size));
        const inactiveVarSet = new Set(inactiveVars.map((v) => v.size));

        const missingNeverExisted = gSizes
          .filter((s) => !activeVarSet.has(s.size) && !inactiveVarSet.has(s.size))
          .map((s) => s.size);
        const missingButInactive = gSizes
          .filter((s) => !activeVarSet.has(s.size) && inactiveVarSet.has(s.size))
          .map((s) => s.size);
        const extraActiveSizes = activeVars
          .filter((v) => !activeGroupSizeSet.has(v.size))
          .map((v) => v.size);

        return {
          productId: p.id,
          name: p.name,
          isActive: p.is_active,
          sizeMode: p.size_mode ?? "legacy (no column)",
          activeVariantSizes: activeVars.map((v) => v.size),
          inactiveVariantSizes: inactiveVars.map((v) => v.size),
          missingNeverExisted,
          missingButInactive,
          extraActiveSizes,
          hasZeroActiveSizes: activeVars.length === 0,
        };
      });

      return {
        groupId: g.id,
        code: g.code,
        name: g.name,
        isActive: g.is_active,
        isPriority: PRIORITY_GROUPS.includes(g.code),
        totalProducts: gProducts.length,
        activeProducts: gProducts.filter((p) => p.is_active).length,
        activeDefaultSizes: gSizes.map((s) => s.size),
        productsMissingSizes: productAudit.filter((p) => p.missingNeverExisted.length > 0).length,
        productsWithInactiveGroupSizes: productAudit.filter((p) => p.missingButInactive.length > 0).length,
        productsWithExtraCustomSizes: productAudit.filter((p) => p.extraActiveSizes.length > 0).length,
        productsWithZeroActiveSizes: productAudit.filter((p) => p.hasZeroActiveSizes).length,
        products: productAudit,
      };
    });

  if (asJson) {
    console.log(JSON.stringify({ generatedAt: new Date().toISOString(), hasSizeMode, groups: report }, null, 2));
    return;
  }

  console.log(`\n=== PURCHASING GROUP SIZE AUDIT (READ-ONLY) ===`);
  console.log(`Database: ${url}`);
  console.log(`Total groups: ${report.length} | Total products: ${products.length} | Total variants: ${variants.length}`);
  console.log(`Schema size_mode column present: ${hasSizeMode}\n`);

  for (const g of report) {
    const tag = g.isPriority ? "[PRIORITY]" : "          ";
    const status = g.isActive ? "ACTIVE" : "HIDDEN";
    console.log(
      `${tag} ${g.code.padEnd(14)} (${status}) | products=${String(g.totalProducts).padStart(3)} | defaultSizes=${String(g.activeDefaultSizes.length).padStart(2)} | missing=${String(g.productsMissingSizes).padStart(3)} | inactiveMatch=${String(g.productsWithInactiveGroupSizes).padStart(2)} | extra=${String(g.productsWithExtraCustomSizes).padStart(2)} | zeroSize=${String(g.productsWithZeroActiveSizes).padStart(2)}`
    );
    if (g.activeDefaultSizes.length > 0) {
      console.log(`           defaultSizes: ${g.activeDefaultSizes.join(", ")}`);
    }
    const flagged = g.products.filter(
      (p) =>
        p.missingNeverExisted.length > 0 ||
        p.missingButInactive.length > 0 ||
        p.extraActiveSizes.length > 0 ||
        p.hasZeroActiveSizes
    );
    for (const p of flagged.slice(0, 15)) {
      console.log(
        `             - ${p.name} [${p.sizeMode}] active=[${p.activeVariantSizes.join(",")}] missing=[${p.missingNeverExisted.join(",")}] inactive=[${p.inactiveVariantSizes.join(",")}] extra=[${p.extraActiveSizes.join(",")}]`
      );
    }
    if (flagged.length > 15) {
      console.log(`             ... and ${flagged.length - 15} more flagged products`);
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
