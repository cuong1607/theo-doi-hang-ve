import type { Metadata } from "next";

import {
  listDistinctCatalogSizes,
  listPurchasingGroups,
  listPurchasingProducts,
} from "@/lib/purchasing/catalog/queries";
import { requirePurchasingPage } from "@/lib/purchasing/server";
import { PurchasingCatalogManager } from "@/components/purchasing/admin/catalog-manager";

export const metadata: Metadata = { title: "Danh mục mẫu — Gọi hàng" };
export const dynamic = "force-dynamic";

export default async function PurchasingCatalogPage() {
  await requirePurchasingPage("purchasing:manage");

  const [groups, productsRes, sizes] = await Promise.all([
    listPurchasingGroups({ includeInactive: true }),
    listPurchasingProducts({ page: 1, pageSize: 24, status: "active", allowInactive: true }),
    listDistinctCatalogSizes({ allowInactive: true }),
  ]);

  return (
    <PurchasingCatalogManager
      groups={groups}
      initialItems={productsRes.items}
      initialTotal={productsRes.total}
      initialSizes={sizes}
    />
  );
}
