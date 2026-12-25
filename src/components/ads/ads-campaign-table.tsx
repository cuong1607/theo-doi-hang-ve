"use client";

// Campaign list, laid out like Seller Center's "Danh sách Dịch vụ Hiển thị
// Sản phẩm": status pills, search, one info column (thumbnail, name, type,
// end date, status) and metric columns with the change vs the previous
// period underneath. Search / status / type / sort / page live in the URL and
// are applied on the server (queryCampaigns). Sticky header + first column on
// screens, row hover tint, and expandable rows: height + opacity animate
// via grid-template-rows (0fr → 1fr, no measuring, no layout jump); the
// detail is mounted on first open and `inert` while closed.
// ADS-3A.2: the campaign cell shows the advertised product (verified
// thumbnail / name / SKU from shopee_ads_products); unknown metadata falls
// back to the campaign name and a neutral icon — never blank, never invented.
import { Fragment, useId, useState } from "react";
import Link from "next/link";
import { ArrowDown, ArrowUp, ArrowUpDown, ChevronRight } from "lucide-react";
import { cn } from "cn";

import { ADS_STATUS_OPTIONS, ADS_TYPE_OPTIONS, type AdsSortColumn } from "@/lib/channels/shopee/ads/filters";
import { rowComparison, sameHoursLabel } from "@/lib/channels/shopee/ads/alerts";
import { ADS_METRIC_DEFS, adsDeltaPercent, formatInt, formatMetric, formatMetricDetailed, type AdsMetricKey } from "@/lib/channels/shopee/ads/metrics";
import { ADS_SELLER_LABELS, belowBreakEven, belowRoasTarget, formatSeller, spentWithoutOrder } from "@/lib/channels/shopee/ads/performance";
import { profitAfterAds } from "@/lib/channels/shopee/ads/campaign-margin";
import type { AdsAdvertisedProduct, AdsCampaignRow, AdsCampaignStatus, AdsCampaignType, AdsFilters } from "@/lib/channels/shopee/ads/view-models";
import { formatDate, formatDateTime } from "@/lib/ui/format";
import { buildListHref } from "@/lib/ui/list-query";
import { DataTablePagination } from "@/components/patterns/data-table-pagination";
import { FilterBar, FilterSelect, SearchInput, useFilterNav } from "@/components/patterns/filter-bar";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

import { OTHER_BASE_LABEL } from "@/lib/channels/shopee/margins/margin";
import { AdsDelta } from "./ads-delta";
import { AdsProgress } from "./ads-efficiency-card";
import { AdsProductThumb } from "./ads-product-thumb";
import { AdsEmptyState } from "./ads-states";
import { CAMPAIGN_STATUS } from "./metric-style";

const TYPE_LABEL = Object.fromEntries(ADS_TYPE_OPTIONS.map((o) => [o.value, o.label]));

/** Raw Shopee item_status → subtle label (NORMAL needs none; unknown values are shown raw). Never a campaign status. */
const PRODUCT_STATUS_LABEL: Record<string, string> = { UNLIST: "Đang ẩn", SELLER_DELETE: "Người bán đã xoá SP", SHOPEE_DELETE: "Shopee đã xoá SP", BANNED: "Bị khoá", REVIEWING: "Đang duyệt" };

function productStatusLabel(p: AdsAdvertisedProduct): string | null {
  if (!p.providerStatus || p.providerStatus === "NORMAL") return null;
  return PRODUCT_STATUS_LABEL[p.providerStatus] ?? p.providerStatus;
}

/** The row's display product: verified metadata only (fixture / pending rows keep the campaign name). */
function displayProduct(r: AdsCampaignRow): { name: string; product: AdsAdvertisedProduct | null } {
  if (r.shopLevel) return { name: r.name, product: null }; // Shopee picks the products: none of them stands for the campaign
  const product = r.topProducts[0] ?? null;
  return { name: product?.enrichment === "enriched" ? product.name : r.name, product };
}

/** Column → what the cell prints. Ratios and counts come with their previous-period change. */
const COLUMNS: Array<{ key: AdsSortColumn; label: string; hint?: string }> = [
  { key: "name", label: "Thông tin chiến dịch" },
  { key: "budget", label: "Ngân sách hàng ngày", hint: "“—” = Shopee trả về 0 hoặc chưa đặt (thường gặp ở chiến dịch không giới hạn ngân sách)." },
  { key: "roasTarget", label: "Mục tiêu ROAS", hint: "ROAS mục tiêu đang đặt trên Shopee." },
  ...(["spend", "revenue", "roas", "impressions", "clicks", "ctr", "orders", "itemsSold", "cpc", "acos"] as const).map((key) => ({ key, label: key === "spend" ? "Chi phí Dịch vụ" : ADS_SELLER_LABELS[key], hint: ADS_METRIC_DEFS[key].definition })),
];
const METRIC_COLUMNS = ["spend", "revenue", "roas", "impressions", "clicks", "ctr", "orders", "itemsSold", "cpc", "acos"] as const satisfies readonly AdsMetricKey[];

const BREAK_EVEN_HINT = "ROAS thấp hơn mức này là lỗ. Ước tính từ phí sàn, thuế, giá vốn, chi phí khác đã nhập và tỉ lệ đơn thất thu ở trang Kết quả kinh doanh. Nên giữ ROAS cao hơn ít nhất 20% vì doanh số quảng cáo còn gồm cả đơn bị hủy trước khi giao.";

function SortLink({ col, label, hint, sort, desc, pathname, query }: { col: AdsSortColumn; label: string; hint?: string; sort: AdsSortColumn; desc: boolean; pathname: string; query: Record<string, string | undefined> }) {
  const active = sort === col;
  const href = buildListHref(pathname, query, { sort: col, dir: active && desc ? "asc" : "desc", page: undefined });
  const Icon = active ? (desc ? ArrowDown : ArrowUp) : ArrowUpDown;
  return (
    <Link href={href} scroll={false} replace title={hint} className={cn("inline-flex items-center gap-1.5 rounded-sm transition-colors duration-(--ads-dur-fast) hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none", active && "font-semibold text-foreground")}>
      {label}
      <Icon aria-hidden="true" className={cn("size-3", active ? "text-ads-primary" : "opacity-40")} />
    </Link>
  );
}

function StatusPills({ value, counts }: { value: AdsCampaignStatus | "all"; counts: Record<string, number> }) {
  const { setParam } = useFilterNav();
  return (
    <div role="group" aria-label="Lọc theo trạng thái" className="flex w-full flex-wrap items-center gap-2">
      <span className="mr-1 text-sm text-muted-foreground">Trạng thái</span>
      {ADS_STATUS_OPTIONS.filter((o) => o.value === "all" || o.value === value || (counts[o.value] ?? 0) > 0).map((o) => {
        const active = value === o.value;
        return (
          <button
            key={o.value}
            type="button"
            aria-pressed={active}
            onClick={() => setParam("status", o.value)}
            className={cn(
              "inline-flex h-8 items-center gap-1.5 rounded-full border bg-card px-4 text-sm transition-colors duration-(--ads-dur-fast) focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
              active ? "border-ads-primary text-ads-primary-text" : "border-ads-border hover:border-ads-primary/50",
            )}
          >
            {o.value === "all" ? "Tất cả" : o.label}
            <span className="text-xs tabular-nums opacity-70">{counts[o.value] ?? 0}</span>
          </button>
        );
      })}
    </div>
  );
}

const STATUS_DOT: Record<AdsCampaignStatus, string> = { active: "text-success-text", paused: "text-warning-text", ended: "text-muted-foreground", closed: "text-muted-foreground", warning: "text-warning-text", unknown: "text-muted-foreground" };

function StatusLine({ status, raw }: { status: AdsCampaignStatus; raw?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-1.5 text-sm", STATUS_DOT[status])} title={raw ? `Shopee: ${raw}` : undefined}>
      <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
      {status === "unknown" && raw ? raw : CAMPAIGN_STATUS[status].label}
    </span>
  );
}

function endLabel(endAt: string | null | undefined): string | null {
  if (endAt === undefined) return null;
  return endAt === null ? "Không có ngày kết thúc" : `Kết thúc ${formatDate(endAt)}`;
}

function MiniTrend({ points }: { points: AdsCampaignRow["trend"] }) {
  if (points.length < 2) return <p className="text-xs text-muted-foreground">Chưa đủ dữ liệu để vẽ xu hướng.</p>;
  const W = 260;
  const H = 64;
  const max = Math.max(1, ...points.flatMap((p) => [p.spend, p.revenue]));
  const path = (k: "spend" | "revenue") => points.map((p, i) => `${i ? "L" : "M"}${((i / (points.length - 1)) * W).toFixed(1)},${(H - 4 - (p[k] / max) * (H - 8)).toFixed(1)}`).join(" ");
  return (
    <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" className="h-16 w-full" role="img" aria-label="Xu hướng chi tiêu và doanh số Broad của chiến dịch">
      <path d={`${path("revenue")} L${W},${H} L0,${H} Z`} style={{ fill: "var(--metric-revenue)", opacity: 0.14 }} />
      <path d={path("revenue")} fill="none" strokeWidth="2" vectorEffect="non-scaling-stroke" style={{ stroke: "var(--metric-revenue)" }} />
      <path d={path("spend")} fill="none" strokeWidth="2" strokeDasharray="4 3" vectorEffect="non-scaling-stroke" style={{ stroke: "var(--metric-spend)" }} />
    </svg>
  );
}

/** The shop-level campaign can advertise the whole shop. */
const MAX_DETAIL_PRODUCTS = 10;

const SAME_HOUR_METRICS = ["spend", "revenue", "orders", "roas", "impressions", "clicks"] as const satisfies readonly AdsMetricKey[];

/** Today vs the same completed hours of yesterday, for this campaign. */
function SameHours({ row }: { row: AdsCampaignRow }) {
  const c = row.sameHours?.compare;
  if (row.shopLevel) return <p className="text-xs text-muted-foreground lg:col-span-3">Shopee không cung cấp số theo giờ cho chiến dịch cấp Shop.</p>;
  if (!c) return <p className="text-xs text-muted-foreground lg:col-span-3">Chưa đủ số liệu theo giờ để so hôm nay với hôm qua.</p>;
  const revenueDelta = adsDeltaPercent(c.today.revenue, c.yesterday.revenue);
  return (
    <div data-slot="ads-same-hours" className="space-y-2 lg:col-span-3">
      <p className="text-xs font-medium text-muted-foreground">Hôm nay so với cùng giờ hôm qua ({sameHoursLabel(c.throughHour)})</p>
      <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3 lg:grid-cols-6">
        {SAME_HOUR_METRICS.map((k) => (
          <div key={k} className="rounded-lg bg-ads-surface-strong px-2.5 py-2">
            <dt className="text-muted-foreground">{k === "spend" ? "Chi phí" : ADS_SELLER_LABELS[k]}</dt>
            <dd className="text-sm font-semibold tabular-nums">{formatSeller(k, c.today[k])}</dd>
            <dd className="text-muted-foreground tabular-nums">
              <AdsDelta metric={k} value={c.today[k]} previous={c.yesterday[k]} revenueDelta={revenueDelta} /> · hôm qua {formatSeller(k, c.yesterday[k])}
            </dd>
          </div>
        ))}
      </dl>
      <p className="text-[11px] text-muted-foreground">Đơn quảng cáo có thể về trễ, nên đơn, doanh số và ROAS hôm nay thường thấp hơn số cuối cùng.</p>
    </div>
  );
}

/** MARGIN-1: is this campaign earning after ads? */
function MarginDetail({ row }: { row: AdsCampaignRow }) {
  const g = row.margin;
  if (!g) return <p className="text-xs text-muted-foreground lg:col-span-3">Sản phẩm này chưa có số liệu ở trang Kết quả kinh doanh.</p>;
  const profit = profitAfterAds(g, row.metrics.revenue, row.metrics.spend);
  const cells: Array<[string, string, string?]> = [
    ["Lãi trước quảng cáo", `${formatMetric("acos", g.marginPct)} giá trị bán`],
    ["Đơn thất thu", formatMetric("acos", g.lostPct)],
    ["Chi phí khác", g.other ? `${formatMetric("acos", g.other.pct)} ${OTHER_BASE_LABEL[g.other.base]}` : "Chưa nhập"],
    ["ROAS hòa vốn", g.breakEvenRoas === null ? "Không có lãi" : formatSeller("roas", g.breakEvenRoas)],
    ["Lãi ước tính sau quảng cáo", `${profit < 0 ? "−" : ""}${formatSeller("spend", Math.round(Math.abs(profit)))}`, profit < 0 ? "text-danger-text" : undefined],
  ];
  return (
    <div data-slot="ads-margin" className="space-y-2 lg:col-span-3">
      <p className="text-xs font-medium text-muted-foreground">
        Lãi trong kỳ, theo đơn đặt {formatDate(g.from)} – {formatDate(g.to)}
      </p>
      <dl className="grid grid-cols-2 gap-2 text-xs lg:grid-cols-5">
        {cells.map(([k, v, tone]) => (
          <div key={k} className="rounded-lg bg-ads-surface-strong px-2.5 py-2">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className={cn("text-sm font-semibold tabular-nums", tone)}>{v}</dd>
          </div>
        ))}
      </dl>
      {g.note ? <p className="text-[11px] text-warning-text">{g.note}, nên con số này chỉ để tham khảo.</p> : null}
    </div>
  );
}

function CampaignDetail({ row, showMargin }: { row: AdsCampaignRow; showMargin: boolean }) {
  const used = row.periodBudget ? row.metrics.spend / row.periodBudget : 0;
  return (
    <div className="sticky left-0 grid w-[min(100cqw,72rem)] gap-4 p-4 lg:grid-cols-[1.2fr_1fr_1.2fr]">
      <SameHours row={row} />
      {showMargin ? <MarginDetail row={row} /> : null}
      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">Xu hướng trong kỳ</p>
        <MiniTrend points={row.trend} />
        <p className="flex gap-3 text-[11px] text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <span aria-hidden="true" className="h-0.5 w-3 rounded bg-metric-revenue" /> Doanh số Broad
          </span>
          <span className="inline-flex items-center gap-1">
            <span aria-hidden="true" className="h-0.5 w-3 rounded border-t-2 border-dashed border-metric-spend" /> Chi tiêu
          </span>
        </p>
      </div>
      <div className="space-y-3">
        <div className="space-y-1.5">
          <p className="text-xs font-medium text-muted-foreground">Ngân sách đã dùng (ngân sách/ngày × số ngày có chi tiêu)</p>
          {row.periodBudget ? (
            <>
              <AdsProgress value={used} barClass={used >= 0.95 ? "bg-metric-acos" : used >= 0.8 ? "bg-metric-cpc" : "ads-gradient-primary"} label={`Ngân sách đã dùng — ${row.name}`} delay={60} />
              <p className="text-xs tabular-nums">
                <span className="font-semibold">{Math.round(used * 100)}%</span> <span className="text-muted-foreground">· {formatMetricDetailed("spend", row.metrics.spend)} / {formatMetricDetailed("spend", row.periodBudget)}</span>
              </p>
            </>
          ) : (
            <p className="text-xs text-muted-foreground">Chưa có ngân sách/ngày.</p>
          )}
        </div>
        <dl className="grid grid-cols-3 gap-2 text-xs">
          {(
            [
              ["Hiển thị", formatInt(row.metrics.impressions)],
              ["Lượt nhấp", formatInt(row.metrics.clicks)],
              ["CVR Broad", formatMetric("conversionRate", row.metrics.conversionRate)],
              ["Doanh số Direct", row.shopLevel ? "—" : formatMetric("directRevenue", row.metrics.directRevenue)],
              ["Chuyển đổi Direct", formatInt(row.metrics.directOrders)],
              ["ROAS Direct", row.shopLevel ? "—" : formatMetric("directRoas", row.metrics.directRoas)],
              ...(row.roasTarget ? ([["ROAS mục tiêu (Shopee)", formatMetric("roas", row.roasTarget)]] as const) : []),
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="rounded-lg bg-ads-surface-strong px-2 py-1.5">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="font-semibold tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div className="space-y-2">
        <p className="text-xs font-medium text-muted-foreground">Sản phẩm được quảng cáo</p>
        <ul className="space-y-1.5">
          {row.topProducts.length === 0 && <li className="text-xs text-muted-foreground">—</li>}
          {row.topProducts.slice(0, MAX_DETAIL_PRODUCTS).map((p) => {
            const status = productStatusLabel(p);
            return (
              <li key={p.itemId ?? p.name} data-product={p.itemId} data-enrichment={p.enrichment} className="flex items-center gap-2.5 rounded-lg border border-ads-border bg-card px-2.5 py-1.5 text-xs">
                <AdsProductThumb src={p.imageUrl} thumbSrc={p.thumbnailUrl} alt={p.name} size="lg" />
                <span className="min-w-0 flex-1 space-y-0.5">
                  <span className="line-clamp-2 font-medium" title={p.name}>
                    {p.name}
                  </span>
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
                    {p.itemId ? (
                      <span>
                        ID <span className="font-mono">{p.itemId}</span>
                      </span>
                    ) : null}
                    {p.sku ? (
                      <span>
                        SKU <span className="font-mono">{p.sku}</span>
                      </span>
                    ) : null}
                    {status ? (
                      <span className="rounded-full bg-muted px-1.5 py-px" title={`Trạng thái sản phẩm trên Shopee: ${p.providerStatus}`}>
                        {status}
                      </span>
                    ) : null}
                    {p.enrichment === "pending" ? <span>Đang chờ bổ sung thông tin sản phẩm</span> : null}
                  </span>
                  <span className="block text-muted-foreground tabular-nums">
                    {p.revenue === null ? "—" : formatMetric("revenue", p.revenue)} · {p.orders === null ? "—" : `${formatInt(p.orders)} đơn`}
                  </span>
                </span>
              </li>
            );
          })}
          {row.topProducts.length > MAX_DETAIL_PRODUCTS ? <li className="text-xs text-muted-foreground">và {row.topProducts.length - MAX_DETAIL_PRODUCTS} sản phẩm khác</li> : null}
        </ul>
        {!row.shopLevel && row.topProducts[0]?.enrichment === "enriched" && row.topProducts[0].name !== row.name ? (
          <p className="text-[11px] text-muted-foreground">
            Tên chiến dịch: <span className="text-foreground">{row.name}</span>
          </p>
        ) : null}
        {row.provider && (
          <p className="text-[11px] text-muted-foreground">
            Shopee: trạng thái <span className="font-mono">{row.provider.status}</span> · giá thầu <span className="font-mono">{row.provider.biddingMethod ?? "—"}</span> · vị trí <span className="font-mono">{row.provider.placement ?? "—"}</span> · ID <span className="font-mono">{row.provider.campaignId}</span>
            {row.settingsReadAt ? <> · ngân sách, mục tiêu, trạng thái đọc lúc {formatDateTime(row.settingsReadAt)}</> : null}
          </p>
        )}
      </div>
    </div>
  );
}

export function AdsCampaignTable({
  rows,
  total,
  page,
  size,
  sort,
  desc,
  q,
  status,
  type,
  statusCounts,
  pathname,
  query,
  preset,
  showMargin = false,
}: {
  rows: AdsCampaignRow[];
  total: number;
  page: number;
  size: number;
  sort: AdsSortColumn;
  desc: boolean;
  q: string;
  status: AdsCampaignStatus | "all";
  type: AdsCampaignType | "all";
  statusCounts: Record<string, number>;
  pathname: string;
  /** Current URL query (filters + q / sort / dir; no page / size). */
  query: Record<string, string | undefined>;
  /** "Hôm nay" compares the same completed hours instead of the previous period. */
  preset: AdsFilters["preset"];
  /** Break-even column and margin detail: only for viewers allowed to see costs, once a file is uploaded. */
  showMargin?: boolean;
}) {
  const id = useId();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [mounted, setMounted] = useState<ReadonlySet<string>>(new Set());
  const toggle = (rowId: string) => {
    setMounted((m) => (m.has(rowId) ? m : new Set(m).add(rowId)));
    setOpen((o) => {
      const n = new Set(o);
      if (n.has(rowId)) n.delete(rowId);
      else n.add(rowId);
      return n;
    });
  };
  const filtered = Boolean(q) || status !== "all" || type !== "all";

  return (
    <div className="space-y-3" data-slot="ads-campaign-table">
      <FilterBar filterKeys={["q", "status", "type"]}>
        <StatusPills value={status} counts={statusCounts} />
        <SearchInput paramKey="q" defaultValue={q} placeholder="Tìm tên chiến dịch, tên sản phẩm, mã sản phẩm, SKU" label="Tìm chiến dịch" className="sm:w-[27rem] [&_input]:h-9 [&_input]:rounded-sm" />
        <FilterSelect paramKey="type" value={type} options={ADS_TYPE_OPTIONS} label="Loại chiến dịch" className="h-9 rounded-sm sm:min-w-52" />
      </FilterBar>

      {total === 0 ? (
        <AdsEmptyState
          variant={filtered ? "no-results" : "no-data"}
          title={filtered ? "Không có chiến dịch nào khớp bộ lọc." : "Chưa có dữ liệu quảng cáo trong khoảng thời gian này."}
          description={filtered ? "Thử từ khóa khác hoặc bỏ bớt bộ lọc." : "Chọn khoảng thời gian khác để xem chiến dịch."}
          action={
            <Link href={filtered ? buildListHref(pathname, { ...query, q: undefined, status: undefined, type: undefined, page: undefined }) : buildListHref(pathname, { ...query, period: "30d", from: undefined, to: undefined })} scroll={false} className="inline-flex h-8 items-center rounded-full border border-ads-border bg-card px-3 text-sm font-medium transition-colors hover:bg-ads-surface-strong focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
              {filtered ? "Xóa bộ lọc" : "Đổi khoảng thời gian"}
            </Link>
          }
        />
      ) : (
        <>
          {/* @container: the expanded detail is as wide as the visible area, not the whole table */}
          <div className="@container">
          <Table stickyHeader className="min-w-[1430px] md:min-w-[1560px]">
            <TableHeader className="bg-ads-surface-strong">
              <TableRow>
                {COLUMNS.map((c) => (
                  <Fragment key={c.key}>
                    <TableHead className={cn("h-14 bg-ads-surface-strong text-sm font-normal", c.key === "name" && "pl-11 md:sticky md:left-0 md:z-20")} aria-sort={sort === c.key ? (desc ? "descending" : "ascending") : undefined}>
                      <SortLink col={c.key} label={c.label} hint={c.hint} sort={sort} desc={desc} pathname={pathname} query={query} />
                    </TableHead>
                    {showMargin && c.key === "roasTarget" ? (
                      <TableHead className="h-14 bg-ads-surface-strong text-sm font-normal" title={BREAK_EVEN_HINT}>
                        ROAS hòa vốn
                      </TableHead>
                    ) : null}
                  </Fragment>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => {
                const isOpen = open.has(r.id);
                const detailId = `${id}-${r.id}`;
                const shown = displayProduct(r);
                const extraProducts = r.topProducts.length - (r.shopLevel ? 0 : 1);
                const cmp = rowComparison(r, preset);
                const revenueDelta = cmp ? adsDeltaPercent(cmp.current.revenue, cmp.previous.revenue) : null;
                const end = endLabel(r.endAt);
                const cellBg = isOpen ? "bg-ads-surface" : "bg-card group-hover:bg-ads-surface";
                return (
                  <Fragment key={r.id}>
                    <TableRow data-campaign={r.id} data-open={isOpen || undefined} className={cn("group [&>td]:align-top", isOpen && "border-b-0")}>
                      <TableCell className={cn("w-[17rem] max-w-[17rem] min-w-[17rem] py-4 whitespace-normal md:w-[25rem] md:max-w-[25rem] md:min-w-[19rem] transition-colors md:sticky md:left-0 md:z-[1]", cellBg)}>
                        <div className="flex items-start gap-2">
                          <button
                            type="button"
                            aria-expanded={isOpen}
                            aria-controls={detailId}
                            aria-label={`${isOpen ? "Thu gọn" : "Xem chi tiết"} ${shown.name}`}
                            onClick={() => toggle(r.id)}
                            className="flex size-7 shrink-0 items-center justify-center rounded-sm text-muted-foreground transition-colors duration-(--ads-dur-fast) hover:bg-ads-primary/10 hover:text-ads-primary-text focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
                          >
                            <ChevronRight aria-hidden="true" className={cn("size-4 transition-transform duration-(--ads-dur-normal) ease-ads", isOpen && "rotate-90")} />
                          </button>
                          <AdsProductThumb src={shown.product?.imageUrl} thumbSrc={shown.product?.thumbnailUrl} alt="" size="xl" />
                          <div className="min-w-0 space-y-0.5">
                            <p className="line-clamp-2 leading-5 font-semibold" title={shown.name === r.name ? r.name : `${shown.name}\nChiến dịch: ${r.name}`}>
                              <span data-slot="campaign-name">{shown.name}</span>
                              {extraProducts > 0 ? <span className="ml-1.5 rounded-sm bg-muted px-1.5 text-[11px] font-normal text-muted-foreground">{r.shopLevel ? "" : "+"}{extraProducts} SP</span> : null}
                            </p>
                            <p className="truncate text-xs text-muted-foreground" title={`${r.shopName} · ${TYPE_LABEL[r.type]}${shown.product?.sku ? ` · SKU ${shown.product.sku}` : ""}`}>
                              {r.shopName} · {TYPE_LABEL[r.type]}
                              {shown.product?.sku ? <span className="font-mono"> · {shown.product.sku}</span> : null}
                            </p>
                            {end ? <p className="text-xs text-muted-foreground">{end}</p> : null}
                            <StatusLine status={r.status} raw={r.provider?.status} />
                          </div>
                        </div>
                      </TableCell>
                      <TableCell className={cn("py-4", cellBg)}>{formatSeller("spend", r.dailyBudget)}</TableCell>
                      <TableCell className={cn("py-4", cellBg)}>{formatSeller("roas", r.roasTarget || null)}</TableCell>
                      {showMargin ? (
                        <TableCell data-col="breakEven" className={cn("py-4", cellBg)}>
                          {r.margin ? r.margin.breakEvenRoas === null ? <span className="text-danger-text">Không có lãi</span> : formatSeller("roas", r.margin.breakEvenRoas) : "—"}
                          {r.margin && !r.margin.reliable ? (
                            <p className="text-xs text-muted-foreground" title={r.margin.note ?? undefined}>
                              Tham khảo
                            </p>
                          ) : null}
                        </TableCell>
                      ) : null}
                      {METRIC_COLUMNS.map((k) => (
                        <TableCell key={k} data-col={k} className={cn("py-4", cellBg)}>
                          <p className={cn(k === "orders" && spentWithoutOrder(r) && "font-medium text-danger-text")}>{formatSeller(k, r.metrics[k])}</p>
                          {k === "roas" && preset !== "today" && belowBreakEven(r) ? <p className="text-xs text-danger-text">Dưới hòa vốn</p> : k === "roas" && belowRoasTarget(r) ? <p className="text-xs text-warning-text">Dưới mục tiêu</p> : null}
                          {cmp ? <AdsDelta metric={k} value={cmp.current[k]} previous={cmp.previous[k]} revenueDelta={revenueDelta} /> : null}
                        </TableCell>
                      ))}
                    </TableRow>
                    <tr className={cn(isOpen ? "border-b" : "border-0")} data-detail-for={r.id}>
                      <td colSpan={COLUMNS.length + (showMargin ? 1 : 0)} className="p-0">
                        <div
                          id={detailId}
                          inert={!isOpen}
                          className={cn("grid transition-[grid-template-rows,opacity] duration-(--ads-dur-slow) ease-ads", isOpen ? "grid-rows-[1fr] opacity-100" : "grid-rows-[0fr] opacity-0")}
                        >
                          <div className="min-h-0 overflow-clip bg-ads-surface">{mounted.has(r.id) && <CampaignDetail row={r} showMargin={showMargin} />}</div>
                        </div>
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
          </div>
          <DataTablePagination pathname={pathname} query={query} page={page} pageSize={size} total={total} />
        </>
      )}
    </div>
  );
}
