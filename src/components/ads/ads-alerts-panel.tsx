"use client";

// ADS-ALERTS-1: campaigns to look at, most serious first (rules: alerts.ts).
// READ-ONLY POLICY: advisory text only. The one link shows the campaign in
// the list below; nothing here can change a campaign.
import { useState } from "react";
import Link from "next/link";
import { ChevronDown, CircleCheck, Info, OctagonAlert, TriangleAlert, type LucideIcon } from "lucide-react";
import { cn } from "cn";

import { ADS_ALERT_LABELS, ADS_ALERT_SEVERITY_LABEL } from "@/lib/channels/shopee/ads/alerts";
import { formatVndFull } from "@/lib/channels/shopee/ads/metrics";
import type { AdsAlert, AdsAlertRule, AdsAlertSeverity, AdsDashboardData } from "@/lib/channels/shopee/ads/view-models";
import { buildListHref } from "@/lib/ui/list-query";

import { AdsProductThumb } from "./ads-product-thumb";
import { ALERT_STYLE } from "./metric-style";

const ICON: Record<AdsAlertSeverity, LucideIcon> = { danger: OctagonAlert, warning: TriangleAlert, info: Info };
const FIRST = 5;

function AlertRow({ alert, href }: { alert: AdsAlert; href: string }) {
  const Icon = ICON[alert.severity];
  return (
    <li data-slot="ads-alert" data-severity={alert.severity} data-alert-campaign={alert.campaignId} className="grid gap-x-6 gap-y-3 py-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)_auto]">
      <div className="flex min-w-0 items-start gap-3">
        <AdsProductThumb src={alert.imageUrl} thumbSrc={alert.thumbnailUrl} alt="" size="lg" />
        <div className="min-w-0 space-y-0.5">
          <p className="line-clamp-2 text-sm leading-5 font-semibold" title={alert.displayName === alert.campaignName ? alert.campaignName : `${alert.displayName}\nChiến dịch: ${alert.campaignName}`}>
            {alert.displayName}
          </p>
          <p className="truncate text-xs text-muted-foreground">{alert.shopName}</p>
          <p className="text-xs text-muted-foreground tabular-nums">Chi phí trong kỳ {formatVndFull(alert.spend)}</p>
          <span className={cn("inline-flex items-center gap-1 rounded-sm px-1.5 py-0.5 text-xs font-medium", ALERT_STYLE[alert.severity].badge)}>
            <Icon aria-hidden="true" className="size-3.5" />
            {ADS_ALERT_SEVERITY_LABEL[alert.severity]}
          </span>
        </div>
      </div>
      <ul className="min-w-0 space-y-2.5">
        {alert.signals.map((s) => (
          <li key={s.rule} data-rule={s.rule} className="text-sm">
            <p className="flex items-start gap-2 font-medium">
              <span aria-hidden="true" className={cn("mt-1.5 size-1.5 shrink-0 rounded-full", ALERT_STYLE[s.severity].dot)} />
              {s.title}
            </p>
            <p className="pl-3.5 tabular-nums">{s.detail}</p>
            <p className="pl-3.5 text-xs leading-5 text-muted-foreground">Gợi ý: {s.suggestion}</p>
          </li>
        ))}
      </ul>
      <Link href={href} scroll className="self-start justify-self-start rounded-sm text-sm whitespace-nowrap text-info-text hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none lg:justify-self-end">
        Xem số liệu
      </Link>
    </li>
  );
}

export function AdsAlertsPanel({ alerts, campaignHours, pathname, query }: { alerts: AdsAlert[]; campaignHours: AdsDashboardData["campaignHours"]; pathname: string; query: Record<string, string | undefined> }) {
  const [picked, setPicked] = useState<AdsAlertRule | null>(null);
  const [all, setAll] = useState(false);
  const counts = new Map<AdsAlertRule, number>();
  for (const a of alerts) for (const s of a.signals) counts.set(s.rule, (counts.get(s.rule) ?? 0) + 1);
  // a refresh can clear the picked kind: fall back to the whole list
  const rule = picked && counts.has(picked) ? picked : null;
  const shown = rule ? alerts.filter((a) => a.signals.some((s) => s.rule === rule)) : alerts;
  const visible = all ? shown : shown.slice(0, FIRST);
  const pick = (r: AdsAlertRule | null) => {
    setPicked(r);
    setAll(false);
  };
  const chip = (active: boolean) => cn("inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-3.5 text-sm transition-colors duration-(--ads-dur-fast) focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none", active ? "border-ads-primary text-ads-primary-text" : "border-ads-border hover:border-ads-primary/50");

  return (
    <div data-slot="ads-alerts" data-hours={campaignHours}>
      {alerts.length === 0 ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <CircleCheck aria-hidden="true" className="size-4 text-success-text" /> Không có chiến dịch đang chạy nào vượt ngưỡng cảnh báo.
        </p>
      ) : (
        <>
          <div role="group" aria-label="Lọc theo loại cảnh báo" className="flex flex-wrap gap-2">
            <button type="button" aria-pressed={!rule} onClick={() => pick(null)} className={chip(!rule)}>
              Tất cả <span className="text-xs tabular-nums opacity-70">{alerts.length}</span>
            </button>
            {(Object.keys(ADS_ALERT_LABELS) as AdsAlertRule[])
              .filter((r) => counts.has(r))
              .map((r) => (
                <button key={r} type="button" aria-pressed={rule === r} onClick={() => pick(r)} className={chip(rule === r)}>
                  {ADS_ALERT_LABELS[r]} <span className="text-xs tabular-nums opacity-70">{counts.get(r)}</span>
                </button>
              ))}
          </div>
          <ul className="mt-2 divide-y divide-ads-border">
            {visible.map((a) => (
              <AlertRow key={a.campaignId} alert={a} href={`${buildListHref(pathname, query, { q: a.campaignName, status: undefined, type: undefined, page: undefined })}#ads-campaigns`} />
            ))}
          </ul>
          {shown.length > FIRST ? (
            <button type="button" aria-expanded={all} onClick={() => setAll(!all)} className="inline-flex items-center gap-1 rounded-sm text-sm text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
              {all ? "Thu gọn" : `Xem thêm ${shown.length - FIRST} chiến dịch`}
              <ChevronDown aria-hidden="true" className={cn("size-4 transition-transform", all && "rotate-180")} />
            </button>
          ) : null}
        </>
      )}
      {campaignHours !== "ok" ? (
        <p data-slot="ads-alerts-no-hours" className="mt-4 rounded-sm bg-ads-surface px-3 py-2 text-xs text-muted-foreground">
          {campaignHours === "empty" ? "Hôm nay chưa có số liệu theo giờ của từng chiến dịch, nên chưa có cảnh báo trong ngày." : "Chưa đọc được số liệu theo giờ của từng chiến dịch, nên chưa có cảnh báo trong ngày."}
        </p>
      ) : null}
    </div>
  );
}
