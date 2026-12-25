import Link from "next/link";
import { notFound } from "next/navigation";
import { Unplug } from "lucide-react";

import { hasPermission } from "@/lib/auth/permissions";
import { requirePermission } from "@/lib/auth/session";
import { formatAdsRange, parseAdsDemo, parseAdsFilters, parseAdsTableQuery, queryCampaigns } from "@/lib/channels/shopee/ads/filters";
import { adsScopeSplit, buildPerformance, formatSeller } from "@/lib/channels/shopee/ads/performance";
import { AdsDataUnavailableError, FixtureAdsDashboardSource } from "@/lib/channels/shopee/ads/source";
import { RealAdsDashboardSource } from "@/lib/channels/shopee/ads/real-source";
import { loadAdsSyncOverview, type AdsShopSyncOverview } from "@/lib/channels/shopee/ads/schedule";
import { getAdsSyncConfig } from "@/lib/channels/shopee/ads/sync";
import { AdsAutoSyncPanel } from "@/components/ads/ads-auto-sync-panel";
import { formatDateTime } from "@/lib/ui/format";
import { AdsAccountRow } from "@/components/ads/ads-account-row";
import { AdsAlertsPanel } from "@/components/ads/ads-alerts-panel";
import { AdsAttributionPanel } from "@/components/ads/ads-attribution-panel";
import type { AdsDashboardData } from "@/lib/channels/shopee/ads/view-models";
import { getShopeeFlags } from "@/lib/feature-flags";
import { createAdminClient } from "@/lib/supabase/admin";
import { AdsCampaignTable } from "@/components/ads/ads-campaign-table";
import { AdsBudgetUsage, AdsEfficiencyCard } from "@/components/ads/ads-efficiency-card";
import { AdsPeriodControl } from "@/components/ads/ads-filter-bar";
import { AdsPageHeader } from "@/components/ads/ads-page-header";
import { AdsPerformancePanel } from "@/components/ads/ads-performance-panel";
import { AdsRefreshProvider, AdsSyncStatus } from "@/components/ads/ads-refresh";
import { AdsSection } from "@/components/ads/ads-section";
import { AdsErrorState } from "@/components/ads/ads-error-state";
import { AdsEmptyState } from "@/components/ads/ads-states";
import { AdsTopCampaigns } from "@/components/ads/ads-top-campaigns";
import { AdsIntradayChart } from "@/components/ads/ads-intraday-chart";

export const dynamic = "force-dynamic";

const PATH = "/shopee/ads";
const QUERY_KEYS = ["period", "from", "to", "shop", "status", "type", "q", "sort", "dir", "demo"] as const;

// The Ads dashboard, laid out like Seller Center's "Dịch vụ Hiển thị Shopee":
// header → 3 cards → "Hiệu quả" (cards + chart) → campaign list → deeper analysis → sync. Data comes from an AdsDashboardSource:
//   SHOPEE_ADS_DATA_SOURCE=fixture (default)  FixtureAdsDashboardSource
//     (?demo=empty|error|unsynced|large|slow switches fixture states for QA)
//   SHOPEE_ADS_DATA_SOURCE=real               RealAdsDashboardSource — canonical
//     Ads tables only (DB); "Làm mới dữ liệu" enqueues read-only sync jobs.
// The page never calls Shopee and the Ads module never writes to Shopee.
export default async function ShopeeAdsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const flags = getShopeeFlags();
  if (!flags.adsEnabled) notFound();
  const auth = await requirePermission("channel:view");
  const sp = await searchParams;
  const filters = parseAdsFilters(sp);
  const table = parseAdsTableQuery(sp);
  const real = flags.adsDataSource === "real";
  const demo = real ? null : parseAdsDemo(sp);
  const canManage = hasPermission(auth.profile.role, "channel:manage");
  const serverNow = new Date().toISOString();

  let data: AdsDashboardData | null = null;
  try {
    data = await (real ? new RealAdsDashboardSource(createAdminClient(), { margins: hasPermission(auth.profile.role, "cost:view") }) : new FixtureAdsDashboardSource({ scenario: demo })).load(filters);
  } catch (e) {
    if (!(e instanceof AdsDataUnavailableError)) throw e;
    console.warn(JSON.stringify({ source: "ads-dashboard", event: "load_failed", message: e.cause instanceof Error ? e.cause.message.slice(0, 200) : null }));
  }

  // Real connection state (shared OAuth) — the one live fact on this page.
  const { data: conns } = await createAdminClient()
    .from("shops")
    .select("id, shop_connections(connection_status)")
    .eq("channel", "shopee")
    .eq("data_source", "live")
    .eq("is_active", true);
  const liveShops = (conns ?? []) as Array<{ id: string; shop_connections: Array<{ connection_status: string }> | null }>;
  const connectedShops = liveShops.filter((s) => s.shop_connections?.[0]?.connection_status === "connected").length;

  const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
  const query = Object.fromEntries(QUERY_KEYS.map((k) => [k, one(sp[k])]));
  const sync = data?.sync ?? { state: "error" as const, lastSyncedAt: null, source: real ? ("shopee" as const) : ("fixture" as const) };
  // SHOPEE-ADS-2: background sync per shop (admins) — DB only
  let autoSync: AdsShopSyncOverview[] | null = null;
  if (real && canManage) {
    try {
      autoSync = await loadAdsSyncOverview(createAdminClient());
    } catch (e) {
      console.warn(JSON.stringify({ source: "ads-dashboard", event: "auto_sync_overview_failed", message: e instanceof Error ? e.message.slice(0, 200) : null }));
    }
  }

  return (
    <AdsRefreshProvider mode={real ? "real" : "fixture"} shop={data?.filters.shop ?? filters.shop} stamp={data?.sync.stamp ?? null}>
      <div data-ads-root className="ads-canvas space-y-4">
        <AdsPageHeader shops={data?.shops ?? []} shop={data?.filters.shop ?? filters.shop} canManage={canManage} sync={sync} serverNow={serverNow} />

        {!data ? (
          <AdsErrorState />
        ) : data.statusCounts.all === 0 && !table.q ? (
          <AdsSection title="Hiệu quả" actions={<AdsPeriodControl filters={filters} />}>
            {data.sync.state === "never" ? (
              <AdsEmptyState
                icon={Unplug}
                title="Chưa đồng bộ Ads"
                description={real ? "Chưa có dữ liệu quảng cáo nào trong hệ thống. Bấm “Làm mới dữ liệu” để đồng bộ (chỉ đọc) từ Shopee Ads." : "Chưa có dữ liệu quảng cáo nào được đồng bộ. Kiểm tra kết nối shop để sẵn sàng khi đồng bộ Ads được bật."}
                action={
                  <Link href="/settings/shopee" className="inline-flex h-8 items-center rounded-full border border-ads-border bg-card px-3 text-sm font-medium hover:bg-ads-surface-strong focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
                    Kiểm tra kết nối
                  </Link>
                }
              />
            ) : (
              <AdsEmptyState
                description="Thử chọn khoảng thời gian dài hơn hoặc bỏ bớt bộ lọc shop / loại chiến dịch."
                action={
                  <Link href={`${PATH}?period=30d${demo ? `&demo=${demo}` : ""}`} scroll={false} className="inline-flex h-8 items-center rounded-full border border-ads-border bg-card px-3 text-sm font-medium hover:bg-ads-surface-strong focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
                    Đổi khoảng thời gian
                  </Link>
                }
              />
            )}
          </AdsSection>
        ) : (
          <Dashboard data={data} table={table} query={query} real={real} connected={connectedShops} liveShops={liveShops.length} />
        )}

        <AdsSection
          id="ads-sync"
          title="Nguồn dữ liệu & kết nối"
          actions={
            canManage ? (
              <Link href="/settings/shopee" className="text-sm font-medium text-ads-primary-text hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
                Quản lý kết nối
              </Link>
            ) : undefined
          }
        >
          <div className="flex flex-col gap-3 text-sm sm:flex-row sm:items-center sm:justify-between">
            <AdsSyncStatus sync={sync} serverNow={serverNow} />
            <p className="text-muted-foreground">
              <span className="font-medium text-foreground tabular-nums">{connectedShops}</span> / {liveShops.length} shop Shopee đang kết nối (OAuth dùng chung, token tự làm mới).
            </p>
          </div>
          {real ? (
            <div className="mt-3 space-y-2" data-slot="ads-freshness">
              <ul className="grid gap-2 text-xs sm:grid-cols-3">
                {(sync.details ?? []).map((d) => (
                  <li key={d.key} data-freshness={d.key} data-stale={d.stale ? "true" : "false"} className="rounded-lg border border-ads-border bg-ads-surface px-3 py-2">
                    <p className="font-medium">
                      {d.label}
                      {d.stale && d.lastSuccessAt ? <span className="ml-1.5 text-warning-text">· chưa mới</span> : null}
                    </p>
                    <p className="text-muted-foreground tabular-nums">{d.lastSuccessAt ? `Đọc lúc ${formatDateTime(d.lastSuccessAt)}` : "Chưa đồng bộ"}</p>
                    {d.targetMinutes ? <p className="text-ads-muted">Mục tiêu ≤ {d.targetMinutes >= 60 ? `${d.targetMinutes / 60} giờ` : `${d.targetMinutes} phút`}</p> : null}
                    {d.lastErrorAt && <p className="text-danger-text">Lỗi lúc {formatDateTime(d.lastErrorAt)}{d.errorMessage ? ` — ${d.errorMessage.slice(0, 120)}` : ""}</p>}
                  </li>
                ))}
              </ul>
              <p className="text-xs text-ads-muted">
                Dữ liệu thật từ Shopee Ads (chỉ đọc){sync.reportThrough ? ` · có số liệu đến ngày ${formatAdsRange(sync.reportThrough, sync.reportThrough)}` : ""}.{" "}
                {sync.autoSync?.enabled ? "Đồng bộ nền tự động ~15 phút/lần, không cần mở trang." : "Chưa bật đồng bộ nền cho shop này — dữ liệu chỉ cập nhật khi bấm “Làm mới dữ liệu”."} Tổng quan lấy từ tổng quảng cáo cấp shop; bảng chiến dịch lấy từ từng chiến dịch sản phẩm.
              </p>
              {autoSync ? <AdsAutoSyncPanel rows={autoSync} globalEnabled={getAdsSyncConfig().autoSyncEnabled} hourlyGlobalEnabled={getAdsSyncConfig().hourlySyncEnabled} productGlobalEnabled={getAdsSyncConfig().productEnrichmentEnabled} serverNow={serverNow} /> : null}
            </div>
          ) : (
            <p className="mt-3 rounded-lg border border-dashed border-ads-border bg-ads-surface px-3 py-2 text-xs text-ads-muted">
              Đang hiển thị <strong className="font-medium">dữ liệu mẫu</strong> để hoàn thiện giao diện. Đồng bộ Ads thật được bật bằng cấu hình SHOPEE_ADS_DATA_SOURCE=real.
            </p>
          )}
        </AdsSection>
      </div>
    </AdsRefreshProvider>
  );
}

function Dashboard({ data, table, query, real, connected, liveShops }: { data: AdsDashboardData; table: ReturnType<typeof parseAdsTableQuery>; query: Record<string, string | undefined>; real: boolean; connected: number; liveShops: number }) {
  const { current: cur, budget, budgetUse } = data.overview;
  const paged = queryCampaigns(data.campaigns, table);
  const split = adsScopeSplit(cur, data.overview.outsideProductCampaigns);

  return (
    <>
      <AdsAccountRow data={data} pathname={PATH} query={query} connected={connected} liveShops={liveShops} />

      <AdsSection id="ads-trend" title="Hiệu quả" actions={<AdsPeriodControl filters={data.filters} />}>
        {data.sync.todayPartial && (
          <p role="status" data-slot="ads-today-partial" className="mb-4 rounded-sm bg-warning-soft px-3 py-2 text-sm text-warning-text">
            Hôm nay — dữ liệu có thể chưa hoàn tất.
          </p>
        )}
        {data.dataFrom && data.filters.preset !== "today" && data.dataFrom > data.previousRange.from ? (
          <p role="status" data-slot="ads-data-from" className="mb-4 rounded-sm bg-warning-soft px-3 py-2 text-sm text-warning-text">
            Hệ thống chỉ có đủ số liệu quảng cáo từ ngày {formatAdsRange(data.dataFrom, data.dataFrom)}. {data.dataFrom > data.filters.from ? "Kỳ đang xem thiếu những ngày trước đó và không so được với kỳ trước." : "Kỳ trước chưa đủ số liệu nên không hiện so sánh."}
          </p>
        ) : null}
        <AdsPerformancePanel perf={buildPerformance(data)} current={cur} />
        {split ? (
          <p data-slot="ads-scope-split" className="mt-3 text-sm text-muted-foreground">
            Số trên là tổng mọi quảng cáo của shop. Các chiến dịch trong danh sách bên dưới: chi phí {formatSeller("spend", split.listed.spend)}, ROAS {formatSeller("roas", split.listed.roas)}. Chưa có trong danh sách: chi phí {formatSeller("spend", split.missing.spend)}, doanh số {formatSeller("revenue", split.missing.revenue)}.
          </p>
        ) : null}
      </AdsSection>

      {/* ADS-ALERTS-1: rules on real numbers, advisory only */}
      <AdsSection id="ads-alerts" title="Cảnh báo chiến dịch" description="Chỉ xét chiến dịch đang chạy. Đây là dấu hiệu từ số liệu để kiểm tra thêm, không phải kết luận nguyên nhân.">
        <AdsAlertsPanel alerts={data.alerts} campaignHours={data.campaignHours} pathname={PATH} query={query} />
      </AdsSection>

      <AdsSection id="ads-campaigns" title="Danh sách Dịch vụ Hiển thị Sản phẩm" description={`${data.statusCounts.all} chiến dịch có hoạt động trong kỳ${data.filters.preset === "today" && data.campaignHours === "ok" ? ". Tỉ lệ % dưới mỗi số so các giờ đã xong với cùng giờ hôm qua." : ""}`}>
        <AdsCampaignTable
          rows={paged.rows}
          total={paged.total}
          page={paged.page}
          size={table.size}
          sort={table.sort}
          desc={table.desc}
          q={table.q}
          status={data.filters.status}
          type={data.filters.type}
          statusCounts={data.statusCounts}
          pathname={PATH}
          query={query}
          preset={data.filters.preset}
          showMargin={data.margins === "ok"}
        />
        {data.margins && data.margins !== "ok" ? (
          <p data-slot="ads-margins-missing" className="mt-3 text-sm text-muted-foreground">
            {data.margins === "empty" ? "Chưa có ROAS hòa vốn cho shop đang xem. " : "Chưa đọc được số liệu lãi. "}
            <Link href="/shopee/margins" className="text-info-text hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
              {data.margins === "empty" ? "Tải file Đơn hàng của Salework" : "Mở trang Phí sàn & lãi"}
            </Link>
          </p>
        ) : null}
      </AdsSection>

      {real && data.intraday ? (
        // ADS-3A.1: intraday breakdown of TODAY (shop hourly facts); the KPIs above stay daily facts
        <AdsSection id="ads-intraday" title="Hôm nay theo giờ" description={`00h → ${String(data.intraday.currentHour).padStart(2, "0")}h, dữ liệu cấp shop`}>
          <AdsIntradayChart data={data.intraday} serverNow={data.generatedAt} />
        </AdsSection>
      ) : null}

      {real ? (
        // Broad vs Direct + the shop-vs-campaigns remainder
        <AdsSection id="ads-attribution" title="Broad & Direct" description="Cách Shopee quy doanh số cho quảng cáo. “Doanh số” và “Lượt chuyển đổi” ở trên là Broad.">
          <AdsAttributionPanel current={cur} outside={data.overview.outsideProductCampaigns} />
        </AdsSection>
      ) : null}

      <div className="grid gap-4 xl:grid-cols-2">
        <AdsSection id="ads-top" title="Chiến dịch nổi bật">
          <AdsTopCampaigns rows={data.campaigns} pathname={PATH} query={query} />
        </AdsSection>
        <AdsSection id="ads-efficiency" title="So với mục tiêu tham khảo">
          <div className="grid gap-2.5 sm:grid-cols-2">
            <AdsEfficiencyCard metric="roas" value={cur.roas} />
            <AdsEfficiencyCard metric="acos" value={cur.acos} />
            <AdsEfficiencyCard metric="ctr" value={cur.ctr} />
            <AdsEfficiencyCard metric="cpc" value={cur.cpc} />
            <AdsEfficiencyCard metric="conversionRate" value={cur.conversionRate} />
            <AdsBudgetUsage spend={budgetUse?.spend ?? cur.spend} budget={budget} campaigns={budgetUse?.campaigns} unknown={budgetUse?.unknown} />
          </div>
        </AdsSection>
      </div>
    </>
  );
}
