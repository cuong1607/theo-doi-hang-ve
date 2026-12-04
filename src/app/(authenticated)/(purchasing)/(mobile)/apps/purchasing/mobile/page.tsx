import type { Metadata } from "next";

import { hasPermission } from "@/lib/auth/permissions";
import { displayLogin } from "@/lib/auth/login-identifier";
import {
  listDistinctCatalogSizes,
  listPurchasingGroups,
  listPurchasingProducts,
} from "@/lib/purchasing/catalog/queries";
import { requirePurchasingPage } from "@/lib/purchasing/server";
import { PurchasingCallWorkspace } from "@/components/purchasing/calling/call-workspace";

export const metadata: Metadata = { title: "Gọi hàng" };
export const dynamic = "force-dynamic";

export default async function PurchasingMobilePage() {
  const { user, profile } = await requirePurchasingPage("purchasing:call");

  const [groups, productsRes, sizes] = await Promise.all([
    listPurchasingGroups({ includeInactive: false }),
    listPurchasingProducts({ page: 1, pageSize: 20, status: "active", allowInactive: false }),
    listDistinctCatalogSizes({ allowInactive: false }),
  ]);

  const userInfo = {
    displayName: profile.full_name || displayLogin(user.email ?? "") || "Người dùng",
    email: displayLogin(user.email ?? ""),
    role: profile.role,
  };

  return (
    <PurchasingCallWorkspace
      mode="mobile"
      userId={user.id}
      groups={groups}
      initialItems={productsRes.items}
      initialTotal={productsRes.total}
      initialSizes={sizes}
      userInfo={userInfo}
      canManageCatalog={hasPermission(profile.role, "purchasing:manage")}
    />
  );
}
