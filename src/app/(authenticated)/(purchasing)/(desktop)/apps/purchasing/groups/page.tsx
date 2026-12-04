import type { Metadata } from "next";

import { listPurchasingGroups } from "@/lib/purchasing/catalog/queries";
import { requirePurchasingPage } from "@/lib/purchasing/server";
import { PurchasingGroupsManager } from "@/components/purchasing/admin/groups-manager";

export const metadata: Metadata = { title: "Nhóm & kích thước — Gọi hàng" };
export const dynamic = "force-dynamic";

export default async function PurchasingGroupsPage() {
  await requirePurchasingPage("purchasing:manage");
  const groups = await listPurchasingGroups({ includeInactive: true });
  return <PurchasingGroupsManager initialGroups={groups} />;
}
