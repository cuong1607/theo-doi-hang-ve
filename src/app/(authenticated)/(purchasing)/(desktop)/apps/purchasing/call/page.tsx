import type { Metadata } from "next";
import Link from "next/link";

import {
  listDistinctCatalogSizes,
  listPurchasingGroups,
  listPurchasingProducts,
} from "@/lib/purchasing/catalog/queries";
import { requirePurchasingPage } from "@/lib/purchasing/server";
import { PurchasingCallWorkspace } from "@/components/purchasing/calling/call-workspace";

export const metadata: Metadata = { title: "Tạo đơn gọi hàng" };
export const dynamic = "force-dynamic";

export default async function PurchasingCallPage() {
  const { user } = await requirePurchasingPage("purchasing:call");

  const [groups, productsRes, sizes] = await Promise.all([
    listPurchasingGroups({ includeInactive: false }),
    listPurchasingProducts({ page: 1, pageSize: 24, status: "active", allowInactive: false }),
    listDistinctCatalogSizes({ allowInactive: false }),
  ]);

  return (
    <><div className="px-6 pt-4"><Link href="/apps/purchasing/shopee" className="text-sm font-medium underline">Chạy thử gọi hàng Bali To / Cừu To từ Shopee → GMF (quản trị viên)</Link></div><PurchasingCallWorkspace
      mode="desktop"
      userId={user.id}
      groups={groups}
      initialItems={productsRes.items}
      initialTotal={productsRes.total}
      initialSizes={sizes}
    /></>
  );
}
