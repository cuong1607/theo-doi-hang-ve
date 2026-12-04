import type { Metadata } from "next";

import { listPurchasingGroups } from "@/lib/purchasing/catalog/queries";
import { requirePurchasingPage } from "@/lib/purchasing/server";
import { PurchasingImportWizard } from "@/components/purchasing/admin/import-wizard";

export const metadata: Metadata = { title: "Import hàng loạt — Gọi hàng" };
export const dynamic = "force-dynamic";

export default async function PurchasingImportPage() {
  await requirePurchasingPage("purchasing:import");
  const groups = await listPurchasingGroups({ includeInactive: true });
  return <PurchasingImportWizard existingGroups={groups} />;
}
