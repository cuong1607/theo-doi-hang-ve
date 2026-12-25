import Link from "next/link";
import { notFound } from "next/navigation";
import { FileSpreadsheet } from "lucide-react";
import { cn } from "cn";

import { requirePermission } from "@/lib/auth/session";
import { addDays, daysBetween, vnToday } from "@/lib/analytics/periods";
import { parseAdsFilters } from "@/lib/channels/shopee/ads/filters";
import { DEFAULT_RULES_CONFIG } from "@/lib/channels/shopee/ads/rules";
import { businessReport, OTHER_COST_DAYS, shareOf, type BusinessReport, type OperatingCost, type OtherCostRates } from "@/lib/channels/shopee/margins/business";
import { marginOf, OTHER_BASE_LABEL, type OtherRate } from "@/lib/channels/shopee/margins/margin";
import { loadBusinessDays, loadCostCoverage, loadFeeOverview, loadLatestMargins, loadOperatingCosts, loadOtherCostPct, loadOtherCostRates, type CostCoverage, type CostSource, type FeeOverview, type FeeShopStatus, type MissingCost, type StoredShopMargins } from "@/lib/channels/shopee/margins/store";
import { getShopeeFlags } from "@/lib/feature-flags";
import { createAdminClient } from "@/lib/supabase/admin";
import { formatCurrency, formatDate, formatDateTime } from "@/lib/ui/format";
import { AdsPeriodControl, AdsShopFilter } from "@/components/ads/ads-filter-bar";
import { AdsSection } from "@/components/ads/ads-section";
import { AdsEmptyState } from "@/components/ads/ads-states";
import { Callout } from "@/components/patterns/callout";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

import { BusinessCards, BusinessChart } from "./business-panel";
import { FeeButtons, MissingCosts } from "./fee-panel";
import { percent, roas } from "./format";
import { MarginUpload } from "./margin-upload";
import { OtherCosts } from "./other-costs";

export const dynamic = "force-dynamic";

const PATH = "/shopee/margins";
const TABS = [
  { key: "overview", label: "Kết quả kinh doanh" },
  { key: "products", label: "Thống kê sản phẩm" },
  { key: "costs", label: "Giá vốn" },
  { key: "other", label: "Chi phí khác" },
  { key: "source", label: "Kết nối phí Shopee" },
] as const;
type Tab = (typeof TABS)[number]["key"];
const MAX_DAYS = 92;
const link = "text-info-text hover:underline focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none";

// Laid out like Salework Finance (docs/shopee-fee-sync.md):
//   overview  value → revenue → cost → profit of the period (FEES-2)
//   products  margin before ads and break-even ROAS per product (MARGIN-1)
//   costs     cost price per SKU          other   wages, rent, packing
//   source    fees read from Shopee (FEES-1)
// Costs are on this page, so it follows cost:view (admins).
export default async function ShopeeMarginsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!getShopeeFlags().adsEnabled) notFound();
  await requirePermission("cost:view");
  const query = await searchParams;
  const tab: Tab = TABS.find((t) => t.key === query.tab)?.key ?? "overview";
  const filters = parseAdsFilters(query);
  const db = createAdminClient();
  const { data, error } = await db.from("shops").select("id, shop_name").eq("channel", "shopee").eq("data_source", "live").eq("is_active", true).order("shop_name");
  if (error) throw new Error(`shops: ${error.message}`);
  const shops = ((data ?? []) as Array<{ id: string; shop_name: string }>).map((s) => ({ id: s.id, name: s.shop_name }));

  let stored: StoredShopMargins[] | null = null;
  try {
    stored = await loadLatestMargins(db, shops.map((s) => s.id));
  } catch (e) {
    console.warn(JSON.stringify({ source: "shopee-margins", event: "load_failed", message: e instanceof Error ? e.message.slice(0, 200) : null }));
  }
  // FEES-1: the uploaded file next to the numbers from Shopee, and the read status
  let fees: FeeOverview | null = null;
  let files: StoredShopMargins[] = [];
  if (stored) {
    try {
      const fromShopee = stored.filter((m) => m.source === "shopee").map((m) => m.shopId);
      [fees, files] = await Promise.all([loadFeeOverview(db, shops.map((s) => s.id)), loadLatestMargins(db, fromShopee, "salework")]);
    } catch (e) {
      console.warn(JSON.stringify({ source: "shopee-margins", event: "fees_unavailable", message: e instanceof Error ? e.message.slice(0, 200) : null }));
    }
  }
  const fileOf = new Map(files.map((m) => [m.shopId, marginOf(m.products)]));
  const byShop = new Map((stored ?? []).map((m) => [m.shopId, m]));
  const shop = shops.some((s) => s.id === filters.shop) ? filters.shop : "all";
  const names = new Map(shops.map((s) => [s.id, s.name]));
  const from = daysBetween(filters.from, filters.to) > MAX_DAYS ? addDays(filters.to, 1 - MAX_DAYS) : filters.from;
  let report: BusinessReport | null = null;
  let otherCosts: OperatingCost[] = [];
  let revenuePct: number | null = null;
  if (tab === "overview" && fees) {
    try {
      otherCosts = await loadOperatingCosts(db);
      revenuePct = await loadOtherCostPct(db);
      report = businessReport(await loadBusinessDays(db, shops.map((s) => s.id), from, filters.to), otherCosts, shop === "all" ? null : shop, revenuePct);
    } catch (e) {
      console.warn(JSON.stringify({ source: "shopee-margins", event: "business_failed", message: e instanceof Error ? e.message.slice(0, 200) : null }));
    }
  }
  if (tab === "other" && fees) {
    otherCosts = await loadOperatingCosts(db);
    revenuePct = await loadOtherCostPct(db);
  }
  let coverage: CostCoverage | null = null;
  if (tab === "costs" && fees) {
    try {
      coverage = await loadCostCoverage(db, shops.map((s) => s.id));
    } catch (e) {
      console.warn(JSON.stringify({ source: "shopee-margins", event: "cost_coverage_unavailable", message: e instanceof Error ? e.message.slice(0, 200) : null }));
    }
  }
  // the break-even ROAS of the other tabs carries the other costs
  const other = tab !== "overview" && fees ? await loadOtherCostRates(db, shops.map((s) => s.id)) : null;
  const otherRate = (id: string) => other?.rates.get(id);
  const href = (to: Tab) => {
    const q = new URLSearchParams();
    for (const k of ["period", "from", "to", "shop"]) if (typeof query[k] === "string") q.set(k, query[k]);
    if (to !== "overview") q.set("tab", to);
    return q.size ? `${PATH}?${q}` : PATH;
  };
  const open = shop !== "all" ? byShop.get(shop) : stored?.toSorted((a, b) => b.importedAt.localeCompare(a.importedAt))[0];

  return (
    <div data-ads-root className="ads-canvas space-y-4">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-semibold">Kết quả kinh doanh</h1>
        <div className="flex flex-wrap items-center gap-2">
          {tab === "overview" || tab === "products" ? <AdsShopFilter shops={shops} value={shop} /> : null}
          {tab === "overview" ? <AdsPeriodControl filters={filters} /> : null}
        </div>
      </header>
      <nav aria-label="Phần của trang" className="flex gap-1 overflow-x-auto">
        {TABS.map((t) => (
          <Link key={t.key} href={href(t.key)} scroll={false} aria-current={tab === t.key ? "page" : undefined} className={cn("rounded-md px-4 py-2 text-sm whitespace-nowrap focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none focus-visible:ring-inset", tab === t.key ? "bg-success-soft font-semibold text-success-text" : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
            {t.label}
          </Link>
        ))}
      </nav>
      {stored && !fees ? <Callout tone="warning">Chưa đọc được phí và giá vốn. Cơ sở dữ liệu có thể chưa chạy bản cập nhật 00093.</Callout> : null}
      {!stored ? <Callout tone="warning">Chưa đọc được số liệu đã lưu. Cơ sở dữ liệu có thể chưa chạy bản cập nhật 00091.</Callout> : null}

      {tab === "overview" && report ? <Overview report={report} names={names} clipped={from !== filters.from} href={href} /> : null}
      {tab === "overview" && fees && !report ? <Callout tone="danger">Chưa tính được kết quả kinh doanh. Hãy tải lại trang sau ít phút.</Callout> : null}

      {tab === "source" && fees ? (
        <AdsSection title="Phí tự lấy từ Shopee" description="Mỗi sáng 5 giờ, hệ thống đọc phí của các đơn Shopee đã trả tiền rồi tính lại lãi. Chỉ đọc, không lưu thông tin khách.">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Shop</TableHead>
                <TableHead>Tình trạng</TableHead>
                <TableHead className="text-right">Thao tác</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shops.map((s) => {
                const f = fees.shops.get(s.id)!;
                return (
                  <TableRow key={s.id} data-fee-shop={s.id}>
                    <TableCell>{s.name}</TableCell>
                    <TableCell className="whitespace-normal">{feeStatus(f)}</TableCell>
                    <TableCell>
                      <FeeButtons shopId={s.id} shopName={s.name} enabled={f.enabled} busy={isRunning(f)} />
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </AdsSection>
      ) : null}

      {tab === "costs" && fees ? <Costs coverage={coverage} missing={fees.missing} /> : null}
      {tab === "costs" ? (
        <AdsSection title="File Salework (không bắt buộc)" description="Dùng cho shop chưa tự lấy phí từ Shopee, và cho mã hàng mà Kế toán chưa có giá vốn.">
          <details data-slot="salework-file">
            <summary className="cursor-pointer text-sm font-medium">Tải file lên</summary>
            <div className="mt-3 space-y-4">
              <p className="text-sm text-muted-foreground">Salework Tài chính → Báo cáo kết quả kinh doanh → tab Đơn hàng → Xuất excel. Nên lấy 30 ngày, kết thúc cách đây khoảng 2 tuần.</p>
              <MarginUpload shops={shops} otherRates={Object.fromEntries(other?.rates ?? [])} />
            </div>
          </details>
        </AdsSection>
      ) : null}

      {tab === "other" && fees ? (
        <AdsSection title="Chi phí khác" description="Lương, mặt bằng, đóng gói… được trừ vào lợi nhuận, và làm tăng ROAS hòa vốn ở trang Quảng cáo và Việc tuần này.">
          <OtherCosts items={otherCosts} shops={shops} currentMonth={vnToday().slice(0, 7)} revenuePct={revenuePct} />
          {other && revenuePct === null ? <OtherCostShare other={other} names={names} /> : null}
        </AdsSection>
      ) : null}

      {tab === "source" && stored ? (
        <AdsSection title="Số liệu đang dùng" description="Ưu tiên phí lấy từ Shopee; shop chưa bật thì dùng file tải lên gần nhất. Số “file” là số trong file Salework, để đối chiếu.">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Shop</TableHead>
                <TableHead>Nguồn</TableHead>
                <TableHead>Đơn đặt trong</TableHead>
                <TableHead className="text-right">Phí sàn & thuế</TableHead>
                <TableHead className="text-right">Giá vốn</TableHead>
                <TableHead className="text-right">Lãi trước quảng cáo</TableHead>
                <TableHead className="text-right">Đơn thất thu</TableHead>
                <TableHead className="text-right">ROAS hòa vốn</TableHead>
                <TableHead>Cập nhật</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {shops.map((s) => {
                const m = byShop.get(s.id);
                const total = m ? marginOf(m.products, otherRate(s.id)) : null;
                const file = fileOf.get(s.id);
                return (
                  <TableRow key={s.id} data-shop={s.id}>
                    <TableCell>
                      {m ? (
                        <Link href={`${PATH}?tab=products&shop=${s.id}`} className={link}>
                          {s.name}
                        </Link>
                      ) : (
                        s.name
                      )}
                    </TableCell>
                    <TableCell>{m ? (m.source === "shopee" ? "Shopee" : "File Salework") : "—"}</TableCell>
                    <TableCell className="tabular-nums">{m ? `${formatDate(m.from)} – ${formatDate(m.to)}` : <span className="text-muted-foreground">Chưa có số liệu</span>}</TableCell>
                    <TableCell className="text-right tabular-nums">{percent(total?.feePct)}{file ? <FileValue v={file.feePct} /> : null}</TableCell>
                    <TableCell className="text-right tabular-nums">{percent(total?.costPct)}{file ? <FileValue v={file.costPct} /> : null}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{percent(total?.marginPct)}{file ? <FileValue v={file.marginPct} /> : null}</TableCell>
                    <TableCell className="text-right tabular-nums">{percent(m ? m.ordersLost / (m.ordersDone + m.ordersLost) : null)}</TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{roas(total?.breakEvenRoas)}</TableCell>
                    <TableCell className="text-xs text-muted-foreground tabular-nums">{m ? formatDateTime(m.importedAt) : "—"}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </AdsSection>
      ) : null}

      {tab !== "products" ? null : open ? (
        <ProductTable margins={open} other={otherRate(open.shopId)} shopName={shops.find((s) => s.id === open.shopId)?.name ?? open.shopName} />
      ) : stored ? (
        <AdsSection title="Lãi theo sản phẩm">
          <AdsEmptyState icon={FileSpreadsheet} title="Chưa có số liệu" description="Tải file Đơn hàng của Salework hoặc bật tự lấy phí để xem lãi và ROAS hòa vốn của từng sản phẩm." />
        </AdsSection>
      ) : null}
    </div>
  );
}

const SOURCES: Array<{ source: CostSource; label: string }> = [
  { source: "accounting", label: "Kế toán" },
  { source: "accounting_base", label: "Kế toán, theo mã gốc" },
  { source: "manual", label: "Nhập tay ở đây" },
  { source: "salework", label: "File Salework" },
  { source: null, label: "Chưa có giá vốn" },
];

/** FEES-3: cost prices read from accounting; this page never changes them. */
function Costs({ coverage, missing }: { coverage: CostCoverage | null; missing: MissingCost[] }) {
  const items = coverage?.unmatched ?? missing;
  const total = coverage?.sources.reduce((a, s) => a + s.value, 0) ?? 0;
  const none = items.filter((i) => !("source" in i) || i.source === null).length;
  return (
    <AdsSection
      title="Giá vốn lấy từ Kế toán"
      description={
        <>
          Lấy theo lần nhập hàng gần nhất, đã gồm VAT nếu có, giống trang{" "}
          <Link href="/inventory/costs" className={link}>
            Giá vốn sản phẩm
          </Link>
          . Trang này chỉ đọc, không sửa phiếu nhập hay công nợ.
        </>
      }
    >
      <div className="space-y-4">
        {!coverage ? <Callout tone="warning">Chưa lấy được giá vốn từ Kế toán. Cơ sở dữ liệu có thể chưa chạy bản cập nhật 00094.</Callout> : null}
        {coverage && total > 0 ? (
          <Table data-slot="cost-sources">
            <TableHeader>
              <TableRow>
                <TableHead>Nguồn giá vốn</TableHead>
                <TableHead className="text-right">Mã hàng đã bán 30 ngày</TableHead>
                <TableHead className="text-right">Phần giá trị bán</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {SOURCES.map(({ source, label }) => {
                const s = coverage.sources.find((x) => x.source === source);
                return (
                  <TableRow key={label}>
                    <TableCell>{label}</TableCell>
                    <TableCell className="text-right tabular-nums">{(s?.skus ?? 0).toLocaleString("vi-VN")}</TableCell>
                    <TableCell className="text-right tabular-nums">{percent((s?.value ?? 0) / total)}</TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : null}
        {coverage && !total ? <p className="text-sm text-muted-foreground">Chưa có đơn hàng nào trong 30 ngày qua.</p> : null}
        {items.length ? (
          <details data-slot="missing-costs" open={none > 0 && items.length <= 10}>
            <summary className="cursor-pointer text-sm font-medium">
              {coverage ? "Mã hàng không trùng đúng mã trong Kế toán" : "Mã hàng chưa có giá vốn"} ({items.length >= 200 ? "200 mã bán nhiều nhất" : items.length.toLocaleString("vi-VN")})
            </summary>
            <div className="mt-2 space-y-2">
              <p className="text-sm text-muted-foreground">Mã có tên họa tiết sau dấu cách thì lấy giá của mã gốc trong Kế toán. Họa tiết nào giá khác thì nhập giá riêng ở đây. Giá nhập ở đây chỉ dùng cho trang này, không ghi sang Kế toán.</p>
              <MissingCosts items={items} />
            </div>
          </details>
        ) : null}
      </div>
    </AdsSection>
  );
}

function Overview({ report, names, clipped, href }: { report: BusinessReport; names: Map<string, string>; clipped: boolean; href: (tab: Tab) => string }) {
  const list = (ids: string[]) => ids.map((id) => names.get(id)).join(", ");
  const { totals } = report;
  const noCost = shareOf(totals.noCostValue, totals.value) ?? 0;
  return (
    <>
      {clipped ? <Callout tone="info">Trang này xem tối đa {MAX_DAYS} ngày, nên chỉ tính {MAX_DAYS} ngày cuối.</Callout> : null}
      {report.noFees.length ? (
        <Callout tone="warning">
          Chưa tính {list(report.noFees)} vì chưa có phí.{" "}
          <Link href={href("source")} className={link}>
            Bật tự lấy phí
          </Link>
        </Callout>
      ) : null}
      {report.noOrders.length ? (
        <Callout tone="info">
          Không có đơn nào trong kỳ: {list(report.noOrders)}. Nếu shop vẫn bán, hãy bật lấy đơn hàng ở{" "}
          <Link href="/shopee/product-analytics" className={link}>
            Phân tích sản phẩm
          </Link>
          .
        </Callout>
      ) : null}
      {noCost >= 0.005 ? (
        <Callout tone="warning">
          {percent(noCost)} giá trị bán chưa có giá vốn, nên lợi nhuận đang cao hơn thực tế.{" "}
          <Link href={href("costs")} className={link}>
            Nhập giá vốn
          </Link>
        </Callout>
      ) : null}
      <BusinessCards totals={totals} />
      <AdsSection title="Theo ngày" description="Tính theo ngày khách đặt đơn.">
        <BusinessChart days={report.days} />
      </AdsSection>
      {report.shops.length > 1 ? (
        <AdsSection title="Theo shop">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Shop</TableHead>
                <TableHead className="text-right">Đơn</TableHead>
                <TableHead className="text-right">Giá trị sản phẩm</TableHead>
                <TableHead className="text-right">Doanh thu</TableHead>
                <TableHead className="text-right">Giá vốn</TableHead>
                <TableHead className="text-right">Quảng cáo</TableHead>
                <TableHead className="text-right">Chi phí khác</TableHead>
                <TableHead className="text-right">Lợi nhuận</TableHead>
                <TableHead className="text-right">Lợi nhuận / doanh thu</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.shops.map(({ shopId, totals: t }) => (
                <TableRow key={shopId} data-business-shop={shopId}>
                  <TableCell>{names.get(shopId)}</TableCell>
                  <TableCell className="text-right tabular-nums">{(t.ordersDone + t.ordersWait).toLocaleString("vi-VN")}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(t.value)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(t.revenue)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(t.goods)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(t.ads)}</TableCell>
                  <TableCell className="text-right tabular-nums">{formatCurrency(t.other)}</TableCell>
                  <TableCell className={cn("text-right font-semibold tabular-nums", t.profit < 0 && "text-danger-text")}>{formatCurrency(t.profit)}</TableCell>
                  <TableCell className="text-right tabular-nums">{percent(shareOf(t.profit, t.revenue))}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </AdsSection>
      ) : null}
    </>
  );
}

const RUNNING = new Set(["pending", "running", "retry"]);
const isRunning = (f: FeeShopStatus) => f.enabled && !!f.job && RUNNING.has(f.job.status);

function feeStatus(f: FeeShopStatus) {
  if (!f.enabled) return <span className="text-muted-foreground">Đang tắt</span>;
  if (isRunning(f)) {
    const { status, orders, error, updatedAt, nextAttemptAt, slow } = f.job!;
    const read = `${orders.toLocaleString("vi-VN")} đơn`;
    return (
      <>
        {status === "retry" ? (
          <span className="text-warning-text">
            Đã đọc {read}, lần gọi gần nhất bị lỗi: {error ?? "không rõ"}
            {nextAttemptAt ? ` Tự thử lại lúc ${formatDateTime(nextAttemptAt)}.` : null}
          </span>
        ) : (
          `${status === "pending" ? "Đang chờ tới lượt" : "Đang đọc"}: ${read}. Lần đầu có thể mất vài giờ.`
        )}
        <span className="block text-xs text-muted-foreground">
          {updatedAt ? `Cập nhật lúc ${formatDateTime(updatedAt)}` : null}
          {slow ? ` · Đang đọc từng đơn, chậm hơn (${slow})` : null}
        </span>
      </>
    );
  }
  if (f.job?.status === "failed") return <span className="text-danger-text">Lần đọc gần nhất bị lỗi: {f.job.error ?? "không rõ"}</span>;
  return f.syncedTo ? `Đủ đơn đã trả tiền đến ${formatDateTime(f.syncedTo)}` : "Đang chờ lượt đọc đầu tiên";
}

function FileValue({ v }: { v: number }) {
  return <span className="block text-xs font-normal text-muted-foreground">file {percent(v)}</span>;
}

/** How much of each ₫ sold the typed-in costs take: the number the break-even ROAS uses. */
function OtherCostShare({ other, names }: { other: OtherCostRates; names: Map<string, string> }) {
  const base = `Khi chưa tính được tỉ lệ, trang Quảng cáo không trừ chi phí khác, còn Việc tuần này tạm dùng ${percent(DEFAULT_RULES_CONFIG.otherCostRatio)}.`;
  if (other.problem === "none") return <p className="mt-4 text-sm text-muted-foreground">Chưa có khoản nào cho tháng này. {base}</p>;
  if (other.problem) {
    const why = { no_sales: `Chưa có đơn hàng của ${other.shops.map((id) => names.get(id)).join(", ")}, nên chưa chia được khoản chung.`, short: "Chưa đủ 14 ngày đơn hàng để tính tỉ lệ.", failed: "Chưa tính được tỉ lệ chi phí khác. Hãy tải lại trang sau ít phút." }[other.problem];
    return (
      <Callout tone="warning" className="mt-4">
        {why} {base}
      </Callout>
    );
  }
  return (
    <div data-slot="other-cost-share" className="mt-6 space-y-2">
      <p className="text-sm font-medium">Chi phí khác trên giá trị bán, theo đơn của {OTHER_COST_DAYS} ngày qua</p>
      <dl className="flex flex-wrap gap-2 text-sm">
        {[...other.rates].map(([id, v]) => (
          <div key={id} data-share={id} className="rounded-md bg-ads-surface-strong px-3 py-2">
            <dt className="text-xs text-muted-foreground">{names.get(id)}</dt>
            <dd className="font-semibold tabular-nums">{percent(v.pct)}</dd>
          </div>
        ))}
      </dl>
      <p className="text-xs text-muted-foreground">Tỉ lệ này thay cho mức {percent(DEFAULT_RULES_CONFIG.otherCostRatio)} tạm tính ở Việc tuần này, nên hãy nhập đủ các khoản hoặc điền % ở trên. Nhập thiếu thì ROAS hòa vốn sẽ thấp hơn thực tế.</p>
    </div>
  );
}

function ProductTable({ margins, other, shopName }: { margins: StoredShopMargins; other: OtherRate | undefined; shopName: string }) {
  return (
    <AdsSection title={`Lãi theo sản phẩm – ${shopName}`} description={`Đơn có nhiều sản phẩm được chia theo giá bán của từng món. ROAS hòa vốn đã cộng tỉ lệ đơn thất thu (giao không thành, trả hàng, hoàn tiền)${other ? `, cùng chi phí khác bằng ${percent(other.pct)} ${OTHER_BASE_LABEL[other.base]}` : ""}. Dưới 20 đơn hoặc thiếu giá vốn thì chỉ để tham khảo.`}>
      <Table stickyHeader>
        <TableHeader>
          <TableRow>
            <TableHead>Sản phẩm</TableHead>
            <TableHead className="text-right">Đơn</TableHead>
            <TableHead className="text-right">Giá trị bán</TableHead>
            <TableHead className="text-right">Phí sàn & thuế</TableHead>
            <TableHead className="text-right">Giá vốn</TableHead>
            <TableHead className="text-right">Lãi trước quảng cáo</TableHead>
            <TableHead className="text-right">Đơn thất thu</TableHead>
            <TableHead className="text-right">ROAS hòa vốn</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {margins.products.map((p) => {
            const m = marginOf([p], other);
            return (
              <TableRow key={p.itemId} data-item={p.itemId} className={cn(m && !m.reliable && "text-muted-foreground")}>
                <TableCell className="max-w-[26rem] whitespace-normal">
                  <p className="line-clamp-2" title={p.name}>
                    {p.name}
                  </p>
                  <p className="font-mono text-xs text-muted-foreground">{p.itemId}</p>
                </TableCell>
                <TableCell className="text-right tabular-nums">{p.orders.toLocaleString("vi-VN")}</TableCell>
                <TableCell className="text-right tabular-nums">{formatCurrency(p.grossValue)}</TableCell>
                <TableCell className="text-right tabular-nums">{percent(m?.feePct)}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {percent(m?.costPct)}
                  {m?.missingCost ? <p className="text-xs text-warning-text">Thiếu giá vốn</p> : null}
                </TableCell>
                <TableCell className={cn("text-right font-medium tabular-nums", m && m.marginPct <= 0 && "text-danger-text")}>{percent(m?.marginPct)}</TableCell>
                <TableCell className="text-right tabular-nums">{percent(m?.lostPct)}</TableCell>
                <TableCell className="text-right font-medium tabular-nums">{m && m.breakEvenRoas === null ? <span className="text-danger-text">Không có lãi</span> : roas(m?.breakEvenRoas)}</TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
    </AdsSection>
  );
}
