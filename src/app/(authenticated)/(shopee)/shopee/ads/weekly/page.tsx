import Link from "next/link";
import { notFound } from "next/navigation";
import { CircleCheck } from "lucide-react";
import { cn } from "cn";

import { requirePermission } from "@/lib/auth/session";
import { formatAdsRange } from "@/lib/channels/shopee/ads/filters";
import { formatMetric } from "@/lib/channels/shopee/ads/metrics";
import { formatSeller } from "@/lib/channels/shopee/ads/performance";
import { DEFAULT_VALUE_RATIO } from "@/lib/channels/shopee/ads/weekly";
import { loadWeeklyReport, type WeeklyReport } from "@/lib/channels/shopee/ads/weekly-source";
import { OTHER_BASE_LABEL } from "@/lib/channels/shopee/margins/margin";
import { getShopeeFlags } from "@/lib/feature-flags";
import { formatAdsWeeklyMessages } from "@/lib/notifications/ads-report-message";
import { createAdminClient } from "@/lib/supabase/admin";
import { AdsErrorState } from "@/components/ads/ads-error-state";
import { AdsSection } from "@/components/ads/ads-section";
import { AdsWeeklySkipped, AdsWeeklyTasks } from "@/components/ads/ads-weekly-list";
import { Callout } from "@/components/patterns/callout";

export const dynamic = "force-dynamic";

const PATH = "/shopee/ads/weekly";

// ADS-WEEKLY-1 (docs/shopee-ads-weekly.md): what the weekly rules say about each
// running campaign. Margins are cost data, so the page follows cost:view.
// READ-ONLY: a list to work through in Seller Center; nothing here changes a campaign.
export default async function AdsWeeklyPage({ searchParams }: { searchParams: Promise<{ shop?: string | string[] }> }) {
  const flags = getShopeeFlags();
  if (!flags.adsEnabled) notFound();
  await requirePermission("cost:view");
  const { shop } = await searchParams;

  let report: WeeklyReport | null = null;
  if (flags.adsDataSource === "real") {
    try {
      report = await loadWeeklyReport(createAdminClient(), { shop: String(shop ?? "") });
    } catch (e) {
      console.warn(JSON.stringify({ source: "ads-weekly", event: "load_failed", message: e instanceof Error ? e.message.slice(0, 200) : null }));
    }
  }
  const active = report?.shops.find((s) => s.id === shop)?.id ?? null;
  const noFile = report?.shops.filter((s) => !s.margins && (!active || s.id === active)) ?? [];
  const otherCosts = report?.otherCosts.filter((o) => !active || o.shopId === active) ?? [];
  const shopName = new Map(report?.shops.map((s) => [s.id, s.name]));
  const link = "rounded-sm text-info-text hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none";

  return (
    <div data-ads-root className="ads-canvas space-y-4">
      <header>
        <h1 className="text-xl font-semibold">Việc tuần này</h1>
        <p className="text-sm text-muted-foreground">Gợi ý theo bộ luật tuần, mục tiêu lãi ròng 11%. Hệ thống chỉ đọc số liệu, bạn tự đổi trên Shopee.</p>
      </header>
      {!report ? (
        <AdsErrorState />
      ) : (
        <>
          <nav aria-label="Chọn shop" className="flex flex-wrap gap-2">
            {[{ id: null, name: "Tất cả shop" }, ...report.shops].map((s) => (
              <Link key={s.id ?? "all"} href={s.id ? `${PATH}?shop=${s.id}` : PATH} aria-current={active === s.id ? "page" : undefined} className={cn("inline-flex h-8 items-center rounded-full border bg-card px-3.5 text-sm focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none", active === s.id ? "border-ads-primary text-ads-primary-text" : "border-ads-border hover:border-ads-primary/50")}>
                {s.name}
              </Link>
            ))}
          </nav>
          {report.marginsUnavailable ? (
            <Callout tone="warning">Chưa đọc được số liệu lãi, nên chưa xét được chiến dịch nào.</Callout>
          ) : noFile.length ? (
            <Callout tone="warning">
              Chưa có phí và giá vốn của {noFile.map((s) => s.name).join(", ")}, nên chưa xét được các chiến dịch này.{" "}
              <Link href="/shopee/margins" className={link}>
                Mở trang Kết quả kinh doanh
              </Link>
            </Callout>
          ) : null}
          {report.history !== "ok" ? (
            <Callout tone="warning">
              {report.history === "unavailable" ? "Chưa có nhật ký đổi cấu hình (cần chạy migration 00092)." : "Nhật ký đổi cấu hình chưa đủ 7 ngày."} Chiến dịch bạn vừa đổi trong 7 ngày qua có thể vẫn được gợi ý. Hãy bỏ qua những chiến dịch đó.
            </Callout>
          ) : null}

          <AdsSection id="weekly-act" title={`Cần xử lý (${report.plan.act.length})`} description={`Số liệu ${formatAdsRange(report.range.from, report.range.to)}, chiến dịch chi nhiều xếp trước.`}>
            {report.plan.act.length ? (
              <AdsWeeklyTasks tasks={report.plan.act} />
            ) : (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <CircleCheck aria-hidden="true" className="size-4 text-success-text" /> {report.plan.rest.length ? "Không có chiến dịch nào cần đổi trong tuần này." : "Chưa có chiến dịch nào đủ số liệu để xét."}
              </p>
            )}
          </AdsSection>
          {report.plan.rest.length ? (
            <AdsSection id="weekly-rest" title={`Chưa cần đổi (${report.plan.rest.length})`}>
              <details>
                <summary className="cursor-pointer text-sm text-muted-foreground">Đang chờ, chưa đủ click, đã đạt mục tiêu hoặc theo mùa</summary>
                <AdsWeeklyTasks tasks={report.plan.rest} />
              </details>
            </AdsSection>
          ) : null}
          {report.plan.skipped.length ? (
            <AdsSection id="weekly-skipped" title={`Chưa xét được (${report.plan.skipped.length})`} description={`Chi phí 7 ngày: ${formatSeller("spend", report.plan.skipped.reduce((s, x) => s + x.campaign.spend, 0))}`}>
              <details>
                <summary className="cursor-pointer text-sm text-muted-foreground">Xem lý do từng chiến dịch</summary>
                <AdsWeeklySkipped rows={report.plan.skipped} />
              </details>
            </AdsSection>
          ) : null}
          <AdsSection id="weekly-how" title="Cách tính">
            <ul className="list-disc space-y-1 pl-5 text-sm text-muted-foreground">
              <li>Lãi ước tính = tiền Shopee trả − giá vốn − chi phí khác − quảng cáo (gồm 8% VAT).</li>
              {otherCosts.length ? (
                <li data-slot="weekly-other-costs">
                  Chi phí khác: {otherCosts.map((o) => `${shopName.get(o.shopId)} ${formatMetric("acos", o.rate.pct)} ${OTHER_BASE_LABEL[o.rate.base]}${o.typed ? "" : " (mức tạm tính)"}`).join(", ")}.{" "}
                  <Link href="/shopee/margins?tab=other" className={link}>
                    Xem chi phí khác
                  </Link>
                </li>
              ) : null}
              <li>ROAS hòa vốn ở đây cao hơn cột “ROAS hòa vốn” ở trang Quảng cáo, vì đã trừ thêm VAT, phần doanh số bị hủy{otherCosts.some((o) => !o.typed) ? " và chi phí khác tạm tính" : ""}.</li>
              <li>
                Doanh số Shopee báo còn gồm đơn bị hủy, nên được nhân với hệ số {String(DEFAULT_VALUE_RATIO).replace(".", ",")}. Khi số liệu quảng cáo phủ đủ thời gian của số liệu lãi, hệ số được đo riêng từng sản phẩm ({report.plan.act.concat(report.plan.rest).filter((t) => t.valueRatio.source === "measured").length} chiến dịch đang dùng số đo riêng).
              </li>
              <li>Tên có chữ Tết, Noel hoặc Giáng sinh được coi là chiến dịch theo mùa và không áp luật tuần.</li>
            </ul>
          </AdsSection>
          <AdsSection id="weekly-zalo" title="Báo cáo Zalo sáng thứ Hai">
            <details>
              <summary className="cursor-pointer text-sm text-muted-foreground">Xem trước nội dung tin với số liệu hiện tại</summary>
              <pre data-slot="ads-weekly-message" className="mt-3 rounded-md bg-ads-surface p-3 font-sans text-sm whitespace-pre-wrap">{formatAdsWeeklyMessages(report).join("\n\n———\n\n")}</pre>
            </details>
          </AdsSection>
        </>
      )}
    </div>
  );
}
