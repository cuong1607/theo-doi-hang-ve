// Ads page header (Seller Center layout): title · data freshness on the left,
// shop · settings · refresh on the right. Shopee's "Tạo chiến dịch mới" has no
// counterpart here: this module is read-only.
import Link from "next/link";
import { Settings } from "lucide-react";
import { cn } from "cn";

import type { AdsShopOption, AdsSyncStatus as AdsSyncStatusVM } from "@/lib/channels/shopee/ads/view-models";
import { buttonVariants } from "@/components/ui/button";

import { AdsShopFilter } from "./ads-filter-bar";
import { AdsRefreshButton, AdsSyncStatus } from "./ads-refresh";

export function AdsPageHeader({ shops, shop, canManage, sync, serverNow }: { shops: AdsShopOption[]; shop: string; canManage: boolean; sync: AdsSyncStatusVM; serverNow: string }) {
  return (
    <header data-slot="ads-hero" className="ads-gradient-hero animate-ads-rise flex flex-col gap-4 rounded-md p-4 shadow-ads sm:px-6 sm:py-5 lg:flex-row lg:items-center lg:justify-between">
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <h2 className="text-xl font-bold tracking-tight sm:text-2xl">Dịch vụ Hiển thị Shopee</h2>
        <span aria-hidden="true" className="hidden h-5 w-px bg-ads-border sm:block" />
        <AdsSyncStatus sync={sync} serverNow={serverNow} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <AdsShopFilter shops={shops} value={shop} />
        {/* Internal connection settings only — never edits Shopee campaigns (read-only policy). */}
        {canManage && (
          <Link href="/settings/shopee" title="Cấu hình kết nối Shopee (nội bộ) — quảng cáo chỉ đọc" className={cn(buttonVariants({ variant: "outline" }), "h-9 rounded-sm border-ads-border bg-card")}>
            <Settings aria-hidden="true" /> Cấu hình
          </Link>
        )}
        <AdsRefreshButton className="h-9 rounded-sm px-4" />
      </div>
    </header>
  );
}
