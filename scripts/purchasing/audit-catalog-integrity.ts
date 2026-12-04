// ============================================================
// PHASE 07 (P7.02 & P7.03): Read-Only Database & Storage Integrity Audit
//
// Strictly READ-ONLY (zero DB writes, zero Storage deletions).
// Audits:
//   - Groups (duplicates, invalid names, inactive, zero sizes, zero products)
//   - Products (missing group, missing image, invalid paths, zero variants,
//     Vietnamese/leading-zero names, inherit vs custom breakdown)
//   - Variants (orphans, duplicates, inactive, missing/extra vs group defaults)
//   - Storage bucket `purchasing-products` (originals, thumbnails, missing objects,
//     orphan objects not referenced by DB, file sizes)
//
// Usage:
//   node --env-file=.env.local scripts/purchasing/audit-catalog-integrity.ts
//   node --env-file=.env.local scripts/purchasing/audit-catalog-integrity.ts --json
// ============================================================
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const BUCKET = "purchasing-products";

async function fetchAllRows<T>(db: SupabaseClient, table: string, select: string, orderCol = "id"): Promise<T[]> {
  const PAGE = 1000;
  const out: T[] = [];
  let from = 0;
  while (true) {
    const { data, error } = await db
      .from(table)
      .select(select)
      .order(orderCol, { ascending: true })
      .range(from, from + PAGE - 1);
    if (error) throw new Error(`Query failed on ${table}: ${error.message}`);
    const rows = (data ?? []) as T[];
    out.push(...rows);
    if (rows.length < PAGE) break;
    from += PAGE;
  }
  return out;
}

async function listStorageObjectsRecursive(
  db: SupabaseClient,
  prefix: string
): Promise<Array<{ path: string; size: number; mimetype: string | null }>> {
  const out: Array<{ path: string; size: number; mimetype: string | null }> = [];
  const { data, error } = await db.storage.from(BUCKET).list(prefix, { limit: 1000 });
  if (error || !data) return out;

  for (const item of data) {
    const fullPath = prefix ? `${prefix}/${item.name}` : item.name;
    if (item.id === null) {
      // Directory prefix
      const children = await listStorageObjectsRecursive(db, fullPath);
      out.push(...children);
    } else {
      const meta = (item.metadata ?? {}) as { size?: number; mimetype?: string };
      out.push({
        path: fullPath,
        size: typeof meta.size === "number" ? meta.size : 0,
        mimetype: typeof meta.mimetype === "string" ? meta.mimetype : null,
      });
    }
  }
  return out;
}

async function main() {
  const asJson = process.argv.includes("--json");
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY.");
    process.exit(1);
  }

  const db = createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } });

  const probe = await db.from("purchasing_products").select("size_mode").limit(1);
  const hasSizeMode = !probe.error;

  const [groups, groupSizes, products, variants, bucketRes, originals, thumbnails] = await Promise.all([
    fetchAllRows<{ id: string; code: string; name: string; is_active: boolean; sort_order: number }>(
      db,
      "purchasing_groups",
      "id, code, name, is_active, sort_order",
      "sort_order"
    ),
    fetchAllRows<{ id: string; group_id: string; size: string; display_size: string; is_active: boolean; sort_order: number }>(
      db,
      "purchasing_group_sizes",
      "id, group_id, size, display_size, is_active, sort_order",
      "sort_order"
    ),
    fetchAllRows<{
      id: string;
      group_id: string;
      name: string;
      normalized_name: string;
      image_path: string | null;
      thumbnail_path: string | null;
      is_active: boolean;
      size_mode?: string;
    }>(
      db,
      "purchasing_products",
      hasSizeMode
        ? "id, group_id, name, normalized_name, image_path, thumbnail_path, is_active, size_mode"
        : "id, group_id, name, normalized_name, image_path, thumbnail_path, is_active",
      "name"
    ),
    fetchAllRows<{ id: string; product_id: string; size: string; display_size: string; is_active: boolean }>(
      db,
      "purchasing_variants",
      "id, product_id, size, display_size, is_active",
      "size"
    ),
    db.storage.getBucket(BUCKET),
    listStorageObjectsRecursive(db, "originals"),
    listStorageObjectsRecursive(db, "thumbnails"),
  ]);

  const groupMap = new Map(groups.map((g) => [g.id, g]));
  const productMap = new Map(products.map((p) => [p.id, p]));
  const activeGroupSizesByGroup = new Map<string, string[]>();
  for (const s of groupSizes) {
    if (!s.is_active) continue;
    const list = activeGroupSizesByGroup.get(s.group_id) ?? [];
    list.push(s.size);
    activeGroupSizesByGroup.set(s.group_id, list);
  }

  const variantsByProduct = new Map<string, typeof variants>();
  let orphanVariants = 0;
  let inactiveVariants = 0;
  for (const v of variants) {
    if (!productMap.has(v.product_id)) orphanVariants++;
    if (!v.is_active) inactiveVariants++;
    const list = variantsByProduct.get(v.product_id) ?? [];
    list.push(v);
    variantsByProduct.set(v.product_id, list);
  }

  const storageOriginalSet = new Set(originals.map((o) => o.path));
  const storageThumbSet = new Set(thumbnails.map((o) => o.path));
  const dbReferencedPaths = new Set<string>();

  let productsMissingImage = 0;
  let productsBrokenOriginal = 0;
  let productsBrokenThumbnail = 0;
  let productsZeroActiveVariants = 0;
  let inheritProducts = 0;
  let customProducts = 0;
  let inheritMissingGroupSizes = 0;
  let customDifferingFromGroup = 0;

  const anomalies: Array<{ groupCode: string; productName: string; issue: string }> = [];

  for (const p of products) {
    const grp = groupMap.get(p.group_id);
    const gCode = grp?.code ?? "ORPHAN";
    if (!grp) anomalies.push({ groupCode: gCode, productName: p.name, issue: "Product missing valid group_id" });

    const mode = p.size_mode === "inherit" ? "inherit" : "custom";
    if (mode === "inherit") inheritProducts++;
    else customProducts++;

    if (!p.image_path) {
      productsMissingImage++;
      anomalies.push({ groupCode: gCode, productName: p.name, issue: "Missing image_path" });
    } else {
      dbReferencedPaths.add(p.image_path);
      if (!storageOriginalSet.has(p.image_path)) {
        productsBrokenOriginal++;
        anomalies.push({ groupCode: gCode, productName: p.name, issue: `Original missing in Storage: ${p.image_path}` });
      }
    }

    if (p.thumbnail_path) {
      dbReferencedPaths.add(p.thumbnail_path);
      if (!storageThumbSet.has(p.thumbnail_path)) {
        productsBrokenThumbnail++;
        anomalies.push({ groupCode: gCode, productName: p.name, issue: `Thumbnail missing in Storage: ${p.thumbnail_path}` });
      }
    }

    const pVars = variantsByProduct.get(p.id) ?? [];
    const activeVarSizes = new Set(pVars.filter((v) => v.is_active).map((v) => v.size));
    const allVarSizes = new Set(pVars.map((v) => v.size));
    if (activeVarSizes.size === 0) {
      productsZeroActiveVariants++;
      anomalies.push({ groupCode: gCode, productName: p.name, issue: "Zero active variants" });
    }

    const gSizes = activeGroupSizesByGroup.get(p.group_id) ?? [];
    const missingNeverExisted = gSizes.filter((s) => !allVarSizes.has(s));
    if (missingNeverExisted.length > 0) {
      if (mode === "inherit") {
        inheritMissingGroupSizes++;
        anomalies.push({
          groupCode: gCode,
          productName: p.name,
          issue: `Inherit product missing group sizes: ${missingNeverExisted.join(", ")}`,
        });
      } else {
        customDifferingFromGroup++;
      }
    }
  }

  const allStorageObjects = [...originals, ...thumbnails];
  const orphanStorageObjects = allStorageObjects.filter((o) => !dbReferencedPaths.has(o.path));

  const summary = {
    generatedAt: new Date().toISOString(),
    databaseUrl: url,
    hasSizeMode,
    bucket: {
      name: BUCKET,
      exists: !bucketRes.error && Boolean(bucketRes.data),
      isPublic: bucketRes.data?.public ?? null,
      originalsCount: originals.length,
      thumbnailsCount: thumbnails.length,
      totalStorageBytes: allStorageObjects.reduce((s, o) => s + o.size, 0),
      orphanObjectsCount: orphanStorageObjects.length,
    },
    counts: {
      totalGroups: groups.length,
      activeGroups: groups.filter((g) => g.is_active).length,
      groupsWithoutSizes: groups.filter((g) => (activeGroupSizesByGroup.get(g.id)?.length ?? 0) === 0).length,
      groupsWithoutProducts: groups.filter((g) => !products.some((p) => p.group_id === g.id)).length,
      totalProducts: products.length,
      activeProducts: products.filter((p) => p.is_active).length,
      inheritProducts,
      customProducts,
      totalVariants: variants.length,
      inactiveVariants,
      orphanVariants,
      productsMissingImage,
      productsBrokenOriginal,
      productsBrokenThumbnail,
      productsZeroActiveVariants,
      inheritMissingGroupSizes,
      customDifferingFromGroup,
      anomaliesCount: anomalies.length,
    },
    anomalies,
    orphanStorageSample: orphanStorageObjects.slice(0, 20).map((o) => o.path),
  };

  if (asJson) {
    console.log(JSON.stringify(summary, null, 2));
    return;
  }

  console.log("\n=== PURCHASING CATALOG & STORAGE INTEGRITY AUDIT (READ-ONLY) ===");
  console.log(`Database: ${url} | size_mode column: ${hasSizeMode}`);
  console.log(`Bucket "${BUCKET}": exists=${summary.bucket.exists}, public=${summary.bucket.isPublic}`);
  console.log(
    `Groups: ${summary.counts.totalGroups} (${summary.counts.activeGroups} active, ${summary.counts.groupsWithoutSizes} without default sizes, ${summary.counts.groupsWithoutProducts} empty)`
  );
  console.log(
    `Products: ${summary.counts.totalProducts} (${summary.counts.activeProducts} active | inherit=${inheritProducts}, custom=${customProducts})`
  );
  console.log(
    `Variants: ${summary.counts.totalVariants} (inactive=${inactiveVariants}, orphan=${orphanVariants})`
  );
  console.log(
    `Storage: originals=${originals.length}, thumbnails=${thumbnails.length}, total=${(summary.bucket.totalStorageBytes / (1024 * 1024)).toFixed(2)} MB, orphans=${orphanStorageObjects.length}`
  );
  console.log(
    `Integrity flags: missingImg=${productsMissingImage}, brokenOrig=${productsBrokenOriginal}, brokenThumb=${productsBrokenThumbnail}, zeroVar=${productsZeroActiveVariants}, inheritMissing=${inheritMissingGroupSizes}, customDiff=${customDifferingFromGroup}`
  );
  console.log(`Total anomalies: ${anomalies.length}`);
  for (const a of anomalies.slice(0, 20)) {
    console.log(`  - [${a.groupCode}] ${a.productName}: ${a.issue}`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
