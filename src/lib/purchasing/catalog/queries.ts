// ============================================================
// PHASE 03: Purchasing — shared Catalog Read Queries (server-only).
//
// Used by Admin Web, Staff catalog views, Phase 04 Calling Engine,
// and Phase 06 PWA Mobile. All callers must authorize via
// src/lib/purchasing/server.ts before calling these queries.
// ============================================================
import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import type { GroupSizeTemplate, ProductGroup, ProductVariant, PurchasingProduct } from "../types";
import { normalizePatternName } from "./normalizers";
import { isProductCallableWithoutSize } from "./sizeless";

function parseSizeMode(raw: unknown): "inherit" | "custom" | "none" {
  if (raw === "inherit" || raw === "none") return raw;
  return "custom";
}

export interface PurchasingGroupWithDetails extends ProductGroup {
  productCount: number;
  activeProductCount: number;
  inheritProductCount: number;
  customProductCount: number;
  noneProductCount: number;
  defaultSizes: GroupSizeTemplate[];
}

export interface PurchasingProductView extends PurchasingProduct {
  groupCode: string;
  groupName: string;
  groupIsActive: boolean;
  variants: ProductVariant[];
  /** True iff this product may be ordered directly by quantity without selecting a size. */
  allowOrderWithoutSize: boolean;
  thumbnailUrl: string | null;
  originalUrl: string | null;
}

export interface PurchasingOverviewStats {
  totalGroups: number;
  activeGroups: number;
  totalProducts: number;
  activeProducts: number;
  productsMissingImage: number;
  totalVariants: number;
}

export interface ListProductsParams {
  groupId?: string;
  size?: string;
  search?: string;
  status?: "active" | "inactive" | "all";
  sortBy?: "sort_order" | "name" | "updated_at";
  page?: number;
  pageSize?: number;
  /** Must be false for non-admin (Staff) callers. */
  allowInactive?: boolean;
}

export interface PaginatedProductsResult {
  items: PurchasingProductView[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export function buildAssetProxyUrl(
  productId: string,
  type: "thumb" | "original",
  updatedAt: string
): string {
  const v = encodeURIComponent(updatedAt);
  return `/api/purchasing/assets/${productId}?type=${type}&v=${v}`;
}

export async function getPurchasingOverviewStats(): Promise<PurchasingOverviewStats> {
  const supabase = createAdminClient();
  const [groupsRes, productsRes, variantsRes] = await Promise.all([
    supabase.from("purchasing_groups").select("id, is_active"),
    supabase.from("purchasing_products").select("id, is_active, image_path"),
    supabase.from("purchasing_variants").select("id", { count: "exact", head: true }).eq("is_active", true),
  ]);

  const groups = groupsRes.data ?? [];
  const products = productsRes.data ?? [];

  return {
    totalGroups: groups.length,
    activeGroups: groups.filter((g) => g.is_active).length,
    totalProducts: products.length,
    activeProducts: products.filter((p) => p.is_active).length,
    productsMissingImage: products.filter((p) => p.is_active && !p.image_path).length,
    totalVariants: variantsRes.count ?? 0,
  };
}

export async function listPurchasingGroups(opts: {
  search?: string;
  includeInactive?: boolean;
} = {}): Promise<PurchasingGroupWithDetails[]> {
  const supabase = createAdminClient();
  const includeInactive = opts.includeInactive === true;

  let groupQuery = supabase
    .from("purchasing_groups")
    .select("id, code, name, sort_order, is_active, created_at, updated_at")
    .order("sort_order", { ascending: true })
    .order("code", { ascending: true });

  if (!includeInactive) {
    groupQuery = groupQuery.eq("is_active", true);
  }

  const [groupsRes, sizesRes, productsRes] = await Promise.all([
    groupQuery,
    supabase
      .from("purchasing_group_sizes")
      .select("id, group_id, size, display_size, sort_order, is_active, created_at, updated_at")
      .order("sort_order", { ascending: true })
      .order("size", { ascending: true }),
    supabase.from("purchasing_products").select("group_id, is_active, size_mode"),
  ]);

  if (groupsRes.error) throw new Error(`Lỗi tải danh sách nhóm: ${groupsRes.error.message}`);

  const sizesByGroup = new Map<string, GroupSizeTemplate[]>();
  for (const row of sizesRes.data ?? []) {
    if (!includeInactive && !row.is_active) continue;
    const list = sizesByGroup.get(row.group_id) ?? [];
    list.push({
      id: row.id,
      groupId: row.group_id,
      size: row.size,
      displaySize: row.display_size,
      sortOrder: row.sort_order,
      isActive: row.is_active,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    });
    sizesByGroup.set(row.group_id, list);
  }

  const counts = new Map<string, { total: number; active: number; inherit: number; custom: number; none: number }>();
  for (const p of productsRes.data ?? []) {
    const cur = counts.get(p.group_id) ?? { total: 0, active: 0, inherit: 0, custom: 0, none: 0 };
    cur.total += 1;
    if (p.is_active) cur.active += 1;
    if (p.size_mode === "inherit") cur.inherit += 1;
    else if (p.size_mode === "none") cur.none += 1;
    else cur.custom += 1;
    counts.set(p.group_id, cur);
  }

  const q = opts.search?.trim();
  const qFold = q ? normalizePatternName(q) : "";

  const result: PurchasingGroupWithDetails[] = [];
  for (const g of groupsRes.data ?? []) {
    if (qFold) {
      const codeFold = normalizePatternName(g.code);
      const nameFold = normalizePatternName(g.name);
      if (!codeFold.includes(qFold) && !nameFold.includes(qFold)) continue;
    }
    const c = counts.get(g.id) ?? { total: 0, active: 0, inherit: 0, custom: 0, none: 0 };
    result.push({
      id: g.id,
      code: g.code,
      name: g.name,
      sortOrder: g.sort_order,
      isActive: g.is_active,
      createdAt: g.created_at,
      updatedAt: g.updated_at,
      productCount: c.total,
      activeProductCount: c.active,
      inheritProductCount: c.inherit,
      customProductCount: c.custom,
      noneProductCount: c.none,
      defaultSizes: sizesByGroup.get(g.id) ?? [],
    });
  }

  return result;
}

export async function listPurchasingProducts(params: ListProductsParams = {}): Promise<PaginatedProductsResult> {
  const supabase = createAdminClient();
  const allowInactive = params.allowInactive === true;
  const effectiveStatus: "active" | "inactive" | "all" = allowInactive ? (params.status ?? "active") : "active";
  const page = Math.max(1, Math.floor(params.page ?? 1));
  const pageSize = Math.min(100, Math.max(1, Math.floor(params.pageSize ?? 24)));

  const [groupsRes, groupSizesRes, productsRes] = await Promise.all([
    supabase.from("purchasing_groups").select("id, code, name, sort_order, is_active"),
    supabase.from("purchasing_group_sizes").select("group_id").eq("is_active", true),
    (() => {
      let q = supabase
        .from("purchasing_products")
        .select("id, group_id, name, normalized_name, image_path, thumbnail_path, sort_order, is_active, size_mode, created_at, updated_at");
      if (params.groupId) q = q.eq("group_id", params.groupId);
      if (effectiveStatus === "active") q = q.eq("is_active", true);
      else if (effectiveStatus === "inactive") q = q.eq("is_active", false);
      return q;
    })(),
  ]);

  if (productsRes.error) throw new Error(`Lỗi tải danh mục mẫu: ${productsRes.error.message}`);

  const groupsWithActiveSizes = new Set((groupSizesRes.data ?? []).map((s) => s.group_id));

  // Fetch ALL variants (active + inactive) chunked by product_id so we NEVER hit PostgREST's 1,000-row cap
  // AND can accurately distinguish "0 variants ever" vs "all variants manually inactive".
  const allProductIds = (productsRes.data ?? []).map((p) => p.id);
  const variantsByProduct = new Map<string, ProductVariant[]>();
  const variantCountsByProduct = new Map<string, { total: number; active: number }>();
  const CHUNK = 100;
  for (let i = 0; i < allProductIds.length; i += CHUNK) {
    const slice = allProductIds.slice(i, i + CHUNK);
    const { data: vRows, error: vErr } = await supabase
      .from("purchasing_variants")
      .select("id, product_id, size, display_size, sort_order, is_active, created_at, updated_at")
      .in("product_id", slice)
      .order("sort_order", { ascending: true })
      .order("size", { ascending: true });
    if (vErr) throw new Error(`Lỗi tải kích thước mẫu: ${vErr.message}`);
    for (const v of vRows ?? []) {
      const cnt = variantCountsByProduct.get(v.product_id) ?? { total: 0, active: 0 };
      cnt.total += 1;
      if (v.is_active) cnt.active += 1;
      variantCountsByProduct.set(v.product_id, cnt);

      if (!allowInactive && !v.is_active) continue;
      const list = variantsByProduct.get(v.product_id) ?? [];
      list.push({
        id: v.id,
        productId: v.product_id,
        size: v.size,
        displaySize: v.display_size,
        sortOrder: v.sort_order,
        isActive: v.is_active,
        createdAt: v.created_at,
        updatedAt: v.updated_at,
      });
      variantsByProduct.set(v.product_id, list);
    }
  }

  const groupMap = new Map(
    (groupsRes.data ?? []).map((g) => [g.id, { code: g.code, name: g.name, sortOrder: g.sort_order, isActive: g.is_active }])
  );

  const qFold = params.search?.trim() ? normalizePatternName(params.search.trim()) : "";
  const sizeFilter = params.size?.trim() ?? "";

  const filtered: Array<PurchasingProductView & { _groupSort: number }> = [];
  for (const p of productsRes.data ?? []) {
    const grp = groupMap.get(p.group_id);
    if (!grp) continue;
    if (!allowInactive && !grp.isActive) continue;

    const variants = variantsByProduct.get(p.id) ?? [];
    if (sizeFilter) {
      const hasSize = variants.some((v) => (allowInactive ? true : v.isActive) && v.size === sizeFilter);
      if (!hasSize) continue;
    }

    if (qFold) {
      const nameFold = normalizePatternName(p.name);
      const codeFold = normalizePatternName(grp.code);
      const grpNameFold = normalizePatternName(grp.name);
      if (!nameFold.includes(qFold) && !codeFold.includes(qFold) && !grpNameFold.includes(qFold)) {
        continue;
      }
    }

    const resolvedSizeMode = parseSizeMode(p.size_mode);
    const vCounts = variantCountsByProduct.get(p.id) ?? { total: 0, active: 0 };

    filtered.push({
      id: p.id,
      groupId: p.group_id,
      groupCode: grp.code,
      groupName: grp.name,
      groupIsActive: grp.isActive,
      name: p.name,
      normalizedName: p.normalized_name,
      imagePath: p.image_path,
      thumbnailPath: p.thumbnail_path,
      thumbnailUrl: p.thumbnail_path
        ? buildAssetProxyUrl(p.id, "thumb", p.updated_at)
        : p.image_path
          ? buildAssetProxyUrl(p.id, "original", p.updated_at)
          : null,
      originalUrl: p.image_path ? buildAssetProxyUrl(p.id, "original", p.updated_at) : null,
      sortOrder: p.sort_order,
      isActive: p.is_active,
      sizeMode: resolvedSizeMode,
      allowOrderWithoutSize: isProductCallableWithoutSize({
        sizeMode: resolvedSizeMode,
        totalVariantCount: vCounts.total,
        activeVariantCount: vCounts.active,
        groupHasActiveDefaultSizes: groupsWithActiveSizes.has(p.group_id),
      }),
      variants,
      createdAt: p.created_at,
      updatedAt: p.updated_at,
      _groupSort: grp.sortOrder,
    });
  }

  const sortBy = params.sortBy ?? "sort_order";
  filtered.sort((a, b) => {
    if (sortBy === "updated_at") {
      return b.updatedAt.localeCompare(a.updatedAt);
    }
    if (sortBy === "name") {
      return a.name.localeCompare(b.name, "vi");
    }
    return (
      a._groupSort - b._groupSort ||
      a.groupCode.localeCompare(b.groupCode, "vi") ||
      a.sortOrder - b.sortOrder ||
      a.name.localeCompare(b.name, "vi")
    );
  });

  const total = filtered.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const safePage = Math.min(page, totalPages);
  const start = (safePage - 1) * pageSize;
  const items: PurchasingProductView[] = filtered.slice(start, start + pageSize).map((item) => {
    const { _groupSort, ...rest } = item;
    void _groupSort;
    return rest;
  });

  return { items, total, page: safePage, pageSize, totalPages };
}

export async function getPurchasingProductById(
  productId: string,
  opts: { allowInactive?: boolean } = {}
): Promise<PurchasingProductView | null> {
  const supabase = createAdminClient();
  const allowInactive = opts.allowInactive === true;

  const { data: p, error } = await supabase
    .from("purchasing_products")
    .select("id, group_id, name, normalized_name, image_path, thumbnail_path, sort_order, is_active, size_mode, created_at, updated_at")
    .eq("id", productId)
    .maybeSingle();

  if (error || !p) return null;
  if (!allowInactive && !p.is_active) return null;

  const [grpRes, grpSizeRes, varRes] = await Promise.all([
    supabase.from("purchasing_groups").select("id, code, name, is_active").eq("id", p.group_id).maybeSingle(),
    supabase
      .from("purchasing_group_sizes")
      .select("id", { count: "exact", head: true })
      .eq("group_id", p.group_id)
      .eq("is_active", true),
    supabase
      .from("purchasing_variants")
      .select("id, product_id, size, display_size, sort_order, is_active, created_at, updated_at")
      .eq("product_id", p.id)
      .order("sort_order", { ascending: true })
      .order("size", { ascending: true }),
  ]);

  const grp = grpRes.data;
  if (!grp) return null;
  if (!allowInactive && !grp.is_active) return null;

  const allVars = varRes.data ?? [];
  const totalVariantCount = allVars.length;
  const activeVariantCount = allVars.filter((v) => v.is_active).length;
  const resolvedSizeMode = parseSizeMode(p.size_mode);

  const variants: ProductVariant[] = allVars
    .filter((v) => (allowInactive ? true : v.is_active))
    .map((v) => ({
      id: v.id,
      productId: v.product_id,
      size: v.size,
      displaySize: v.display_size,
      sortOrder: v.sort_order,
      isActive: v.is_active,
      createdAt: v.created_at,
      updatedAt: v.updated_at,
    }));

  return {
    id: p.id,
    groupId: p.group_id,
    groupCode: grp.code,
    groupName: grp.name,
    groupIsActive: grp.is_active,
    name: p.name,
    normalizedName: p.normalized_name,
    imagePath: p.image_path,
    thumbnailPath: p.thumbnail_path,
    thumbnailUrl: p.thumbnail_path
      ? buildAssetProxyUrl(p.id, "thumb", p.updated_at)
      : p.image_path
        ? buildAssetProxyUrl(p.id, "original", p.updated_at)
        : null,
    originalUrl: p.image_path ? buildAssetProxyUrl(p.id, "original", p.updated_at) : null,
    sortOrder: p.sort_order,
    isActive: p.is_active,
    sizeMode: resolvedSizeMode,
    allowOrderWithoutSize: isProductCallableWithoutSize({
      sizeMode: resolvedSizeMode,
      totalVariantCount,
      activeVariantCount,
      groupHasActiveDefaultSizes: (grpSizeRes.count ?? 0) > 0,
    }),
    variants,
    createdAt: p.created_at,
    updatedAt: p.updated_at,
  };
}

export async function listDistinctCatalogSizes(opts: {
  groupId?: string;
  allowInactive?: boolean;
} = {}): Promise<string[]> {
  const supabase = createAdminClient();
  const allowInactive = opts.allowInactive === true;

  let allowedProductIds: Set<string> | null = null;
  if (opts.groupId) {
    const { data: prodRows } = await supabase
      .from("purchasing_products")
      .select("id")
      .eq("group_id", opts.groupId);
    allowedProductIds = new Set((prodRows ?? []).map((p) => p.id));
    if (allowedProductIds.size === 0) return [];
  }

  // Paginate so distinct sizes never truncate at 1,000 variants
  const set = new Set<string>();
  const PAGE = 1000;
  let from = 0;
  while (true) {
    let query = supabase
      .from("purchasing_variants")
      .select("size, product_id")
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1);
    if (!allowInactive) query = query.eq("is_active", true);
    const { data, error } = await query;
    if (error) break;
    const rows = data ?? [];
    for (const v of rows) {
      if (allowedProductIds && !allowedProductIds.has(v.product_id)) continue;
      set.add(v.size);
    }
    if (rows.length < PAGE) break;
    from += PAGE;
  }

  return Array.from(set).sort((a, b) => a.localeCompare(b, "vi"));
}
