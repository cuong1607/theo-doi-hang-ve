import type { Metadata } from "next";
import { requirePurchasingPage } from "@/lib/purchasing/server";
import { ShopeeCallPanel } from "@/components/purchasing/shopee-call-panel";
import { PageContainer, PageHeader } from "@/components/patterns/page-header";
import { recentCallRuns } from "@/lib/purchasing/shopee-call/server";
import { callAutomationStatus } from "@/lib/purchasing/shopee-call/automation";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Gọi hàng từ Shopee" };
export default async function Page() {
  await requirePurchasingPage("purchasing:manage");
  const [runs, automation] = await Promise.all([recentCallRuns(), callAutomationStatus()]);
  return <PageContainer><PageHeader title="Gọi hàng từ Shopee" description="Text Bali To / Cừu To theo lịch, gửi nhóm GMF và chống gọi trùng trong ngày." /><ShopeeCallPanel initialRuns={runs} initialAutomation={automation} /></PageContainer>;
}
