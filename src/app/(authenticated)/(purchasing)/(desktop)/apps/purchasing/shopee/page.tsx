import type { Metadata } from "next";
import { requirePurchasingPage } from "@/lib/purchasing/server";
import { ShopeeCallPanel } from "@/components/purchasing/shopee-call-panel";
import { PageContainer, PageHeader } from "@/components/patterns/page-header";
import { recentCallRuns } from "@/lib/purchasing/shopee-call/server";
export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Gọi hàng từ Shopee" };
export default async function Page() {
  await requirePurchasingPage("purchasing:manage");
  return <PageContainer><PageHeader title="Gọi hàng từ Shopee" description="Chạy thử text Bali To / Cừu To, gửi nhóm GMF và chống gọi trùng." /><ShopeeCallPanel initialRuns={await recentCallRuns()} /></PageContainer>;
}
