// The three cards under the header (Seller Center: Tài khoản / Voucher /
// Phần thưởng). Ours only show what is really synced: today's numbers,
// campaigns to look at, data freshness. The Ads balance is NOT synced yet,
// so it is not shown (never an invented number).
import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { cn } from "cn";

import { ADS_ALERT_SEVERITY_LABEL, countAlerts } from "@/lib/channels/shopee/ads/alerts";
import { adsDeltaPercent, formatVndFull, type AdsMetricKey } from "@/lib/channels/shopee/ads/metrics";
import { ADS_SELLER_LABELS, formatSeller, todaySnapshot } from "@/lib/channels/shopee/ads/performance";
import type { AdsDashboardData } from "@/lib/channels/shopee/ads/view-models";
import { buildListHref } from "@/lib/ui/list-query";

import { AdsDelta } from "./ads-delta";

function Card({ title, action, children, className, slot }: { title: string; action?: React.ReactNode; children: React.ReactNode; className?: string; slot: string }) {
  return (
    <section data-slot={slot} data-refresh-dim className={cn("flex min-w-0 flex-col gap-4 rounded-md bg-card p-4 shadow-ads transition-opacity sm:p-6", className)}>
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-lg font-bold">{title}</h3>
        {action}
      </div>
      {children}
    </section>
  );
}

const MORE = "inline-flex shrink-0 items-center gap-0.5 rounded-sm text-sm text-info-text hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none";

export function AdsAccountRow({ data, pathname, query, connected, liveShops }: { data: AdsDashboardData; pathname: string; query: Record<string, string | undefined>; connected: number; liveShops: number }) {
  const today = todaySnapshot(data);
  const revenueDelta = today?.compare ? adsDeltaPercent(today.compare.current.revenue, today.compare.previous.revenue) : null;
  // same numbers as the "Cảnh báo chiến dịch" list below
  const counts = countAlerts(data.alerts);
  return (
    <div className="grid gap-4 lg:grid-cols-[1.1fr_1.1fr_0.8fr]">
      <Card slot="ads-today" title="Hôm nay" action={data.filters.preset === "today" ? undefined : <Link href={buildListHref(pathname, query, { period: "today", from: undefined, to: undefined })} scroll={false} className={MORE}>Xem hôm nay <ChevronRight aria-hidden="true" className="size-4" /></Link>}>
        {today ? (
          <dl className="space-y-4">
            {(["spend", "revenue"] as const satisfies readonly AdsMetricKey[]).map((k) => (
              <div key={k}>
                <dt className="text-sm text-muted-foreground">{ADS_SELLER_LABELS[k]} hôm nay</dt>
                <dd className="flex flex-wrap items-baseline gap-x-2">
                  <span className="text-lg font-bold tabular-nums">{formatSeller(k, today.metrics[k])}</span>
                  {today.compare ? (
                    <span className="text-xs text-muted-foreground">
                      {today.compare.label} <AdsDelta metric={k} value={today.compare.current[k]} previous={today.compare.previous[k]} revenueDelta={revenueDelta} />
                    </span>
                  ) : null}
                </dd>
              </div>
            ))}
          </dl>
        ) : (
          <p className="text-sm text-muted-foreground">{data.intraday?.status === "disabled" ? "Shop này chưa bật cập nhật theo giờ." : "Chưa có số liệu theo giờ của hôm nay."} Bấm “Xem hôm nay” để xem tổng trong ngày.</p>
        )}
      </Card>

      <Card slot="ads-attention" title="Chiến dịch cần chú ý" action={<span className="text-xs text-muted-foreground">Đang chạy</span>}>
        <ul className="divide-y divide-ads-border rounded-sm border border-ads-border px-4">
          {(["danger", "warning"] as const).map((k) => (
            <li key={k} data-attention={k} className="py-3">
              <p className="text-sm text-muted-foreground">{ADS_ALERT_SEVERITY_LABEL[k]}</p>
              <p className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="text-lg font-bold tabular-nums">
                  {counts[k].campaigns} <span className="text-sm font-normal">chiến dịch</span>
                </span>
                <span className="text-xs text-muted-foreground tabular-nums">Chi phí {formatVndFull(counts[k].spend)}</span>
              </p>
            </li>
          ))}
        </ul>
        <a href="#ads-alerts" className="mt-auto flex items-center justify-between rounded-sm bg-ads-primary/8 px-4 py-2 text-sm font-medium text-ads-primary-text hover:bg-ads-primary/12 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
          Xem cảnh báo và gợi ý <ChevronRight aria-hidden="true" className="size-4" />
        </a>
      </Card>

      <Card slot="ads-connection" title="Kết nối" action={<a href="#ads-sync" className={MORE}>Chi tiết <ChevronRight aria-hidden="true" className="size-4" /></a>}>
        <div>
          <p className="text-sm text-muted-foreground">Shop đang kết nối</p>
          <p className="text-lg font-bold tabular-nums">
            {connected} / {liveShops}
          </p>
        </div>
        <div>
          <p className="text-sm text-muted-foreground">Có số liệu đến ngày</p>
          <p className="text-lg font-bold tabular-nums">{data.sync.reportThrough ? data.sync.reportThrough.slice(0, 10).split("-").reverse().join("/") : "—"}</p>
        </div>
      </Card>
    </div>
  );
}
