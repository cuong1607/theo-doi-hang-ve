"use client";

// FEES-2: the four Salework-style cards and the daily chart. Real values on one
// axis (all VND). Colours are the validated Ads chart slots, one per figure.
import { useEffect, useRef, useState } from "react";
import { ChartColumn, ChartLine, CircleHelp, HandCoins, Package, Receipt, TrendingUp, type LucideIcon } from "lucide-react";
import { cn } from "cn";

import { shareOf, type BusinessTotals } from "@/lib/channels/shopee/margins/business";
import { formatAxis } from "@/lib/channels/shopee/ads/metrics";
import { formatCurrency, formatDate } from "@/lib/ui/format";
import { AdsEmptyState } from "@/components/ads/ads-states";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

type Key = "value" | "revenue" | "cost" | "profit";
const SERIES: Array<{ key: Key; label: string; color: string; icon: LucideIcon }> = [
  { key: "value", label: "Tổng giá trị sản phẩm", color: "var(--ads-series-4)", icon: Package },
  { key: "revenue", label: "Doanh thu", color: "var(--ads-series-1)", icon: HandCoins },
  { key: "cost", label: "Chi phí", color: "var(--ads-series-2)", icon: Receipt },
  { key: "profit", label: "Lợi nhuận", color: "var(--ads-series-3)", icon: TrendingUp },
];

const pct = (v: number | null) => (v === null ? "—" : `${(v * 100).toLocaleString("vi-VN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}%`);
const count = (n: number) => `${n.toLocaleString("vi-VN")} đơn`;

interface Item {
  label: string;
  value: number;
  /** Shown in brackets. */
  note?: string;
  help: string;
}

function cardItems(t: BusinessTotals): Record<Key, Item[]> {
  const ofValue = (v: number) => pct(shareOf(v, t.value));
  const ofRevenue = (v: number) => pct(shareOf(v, t.revenue));
  return {
    value: [
      { label: "Phí nền tảng", value: t.platform, note: ofValue(t.platform), help: "Hoa hồng, phí dịch vụ, phí thanh toán, phí xử lý đơn và thuế Shopee khấu trừ." },
      { label: "Phí tiếp thị liên kết", value: t.affiliate, note: ofValue(t.affiliate), help: "Hoa hồng trả cho người tiếp thị liên kết." },
      { label: "Voucher cửa hàng", value: t.voucher, note: ofValue(t.voucher), help: "Voucher và hoàn xu do shop chịu." },
      { label: "Chênh lệch phí vận chuyển", value: t.shipping, note: ofValue(t.shipping), help: "Phần phí vận chuyển shop phải chịu, sau khi trừ tiền khách trả và Shopee trợ giá." },
      { label: "Hoàn tiền", value: t.refund, note: pct(shareOf(t.refund, t.value + t.refund)), help: "Tiền hàng đã hoàn cho khách. Không nằm trong tổng ở trên." },
      { label: "Đã hủy", value: t.cancelled, note: pct(shareOf(t.cancelled, t.value + t.cancelled)), help: `Giá trị của ${count(t.ordersCancelled)} đã hủy. Không nằm trong tổng ở trên.` },
    ],
    revenue: [
      { label: "Hoàn thành", value: t.revenueDone, note: count(t.ordersDone), help: "Đơn Shopee đã trả tiền. Đây là số tiền thật." },
      { label: "Chờ xử lý", value: t.revenueWait, note: count(t.ordersWait), help: "Đơn Shopee chưa trả tiền. Ước tính theo tỉ lệ phí gần đây của shop." },
    ],
    cost: [
      { label: "Giá vốn", value: t.goods, note: ofRevenue(t.goods), help: "Giá vốn theo mã hàng, xem ở tab Giá vốn. Phần trăm tính trên doanh thu." },
      { label: "Quảng cáo", value: t.ads, note: ofRevenue(t.ads), help: "Chi phí Shopee Ads theo ngày. Phần trăm tính trên doanh thu." },
      { label: "Khác", value: t.other, note: ofRevenue(t.other), help: "Theo % doanh thu đã điền ở tab Chi phí khác. Nếu để trống %, đây là tổng các khoản lương, mặt bằng, đóng gói… đã nhập ở đó." },
    ],
    profit: [
      { label: "Hoàn thành", value: t.profitDone, help: "Đơn đã trả tiền, trừ giá vốn, toàn bộ tiền quảng cáo và chi phí theo tháng trong kỳ. Kỳ mới thường âm vì Shopee chưa trả tiền hết." },
      { label: "Dự kiến", value: t.profitWait, help: "Đơn chưa trả tiền, trừ giá vốn và chi phí theo đơn. Chưa trừ các đơn có thể bị hoàn." },
    ],
  };
}

function Help({ label, text }: { label: string; text: string }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<button type="button" aria-label={`Giải thích: ${label}`} className="shrink-0 rounded-full p-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none" />}>
        <CircleHelp aria-hidden="true" className="size-3.5" />
      </TooltipTrigger>
      <TooltipContent>{text}</TooltipContent>
    </Tooltip>
  );
}

export function BusinessCards({ totals }: { totals: BusinessTotals }) {
  const items = cardItems(totals);
  const head: Partial<Record<Key, string>> = { cost: pct(shareOf(totals.cost, totals.revenue)), profit: pct(shareOf(totals.profit, totals.revenue)) };
  return (
    <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
      {SERIES.map(({ key, label, color, icon: Icon }) => (
        <section key={key} data-card={key} aria-label={label} className="min-w-0 rounded-md border border-ads-border bg-card p-4 shadow-ads">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-bold">{label}</h2>
            <span className="flex items-center gap-2">
              {head[key] ? <span className="text-sm font-semibold tabular-nums">({head[key]})</span> : null}
              <span className="flex size-8 items-center justify-center rounded-md bg-ads-surface-strong">
                <Icon aria-hidden="true" className="size-4" style={{ color }} />
              </span>
            </span>
          </div>
          <p className="mt-1 text-2xl font-bold tracking-tight tabular-nums" style={{ color }}>
            {formatCurrency(totals[key])}
          </p>
          <ul className="mt-3 space-y-1.5 text-[13px]">
            {items[key].map((i) => (
              <li key={i.label} className="flex flex-wrap items-center gap-x-1">
                <span className="text-muted-foreground">{i.label}:</span>
                <span className="inline-flex items-center gap-1 whitespace-nowrap">
                  <span className="font-semibold tabular-nums">
                    {formatCurrency(i.value)}
                    {i.note ? ` (${i.note})` : ""}
                  </span>
                  <Help label={i.label} text={i.help} />
                </span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

const PAD = { l: 52, r: 12, t: 12, b: 26 };
const H = 280;

function step(range: number): number {
  const p = 10 ** Math.floor(Math.log10(range / 4 || 1));
  return [1, 2, 2.5, 5, 10].map((n) => n * p).find((s) => range / s <= 5) ?? 10 * p;
}

export function BusinessChart({ days }: { days: Array<{ day: string; totals: BusinessTotals }> }) {
  const [mode, setMode] = useState<"line" | "bar">("line");
  const [at, setAt] = useState<number | null>(null);
  const [W, setW] = useState(1000);
  const wrap = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!wrap.current) return;
    const ro = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(wrap.current);
    return () => ro.disconnect();
  }, []);
  if (!days.some((d) => d.totals.value || d.totals.cost)) return <AdsEmptyState compact title="Chưa có đơn hàng trong khoảng thời gian này." description="Thử chọn khoảng thời gian dài hơn." />;

  const n = days.length;
  const all = days.flatMap((d) => SERIES.map((s) => d.totals[s.key]));
  const s = step(Math.max(...all, 0) - Math.min(...all, 0) || 1);
  const lo = Math.floor(Math.min(...all, 0) / s) * s;
  const hi = Math.ceil(Math.max(...all, 0) / s) * s || s;
  const ticks = Array.from({ length: Math.round((hi - lo) / s) + 1 }, (_, i) => lo + i * s);
  const innerW = W - PAD.l - PAD.r;
  const y = (v: number) => PAD.t + ((hi - v) / (hi - lo)) * (H - PAD.t - PAD.b);
  const slot = innerW / n;
  const x = (i: number) => PAD.l + slot * (i + 0.5);
  const barW = Math.max(1.5, Math.min(18, (slot * 0.8) / SERIES.length - 2));
  const every = Math.max(1, Math.ceil(n / (W < 640 ? 5 : 12)));
  const active = at !== null && at < n ? at : null;
  // one day has no line: bars show it
  const bars = mode === "bar" || n === 1;
  const label = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}`;

  return (
    <figure data-slot="business-chart" data-mode={bars ? "bar" : "line"} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Kiểu biểu đồ" className="flex gap-1">
          {(["line", "bar"] as const).map((m) => {
            const Icon = m === "line" ? ChartLine : ChartColumn;
            return (
              <button key={m} type="button" aria-pressed={mode === m} aria-label={m === "line" ? "Biểu đồ đường" : "Biểu đồ cột"} onClick={() => setMode(m)} className={cn("flex size-8 items-center justify-center rounded-md focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none", mode === m ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted")}>
                <Icon aria-hidden="true" className="size-4" />
              </button>
            );
          })}
        </div>
        <ul aria-label="Chú thích" className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {SERIES.map((l) => (
            <li key={l.key} className="inline-flex items-center gap-2">
              <span aria-hidden="true" className="size-2 rounded-full" style={{ background: l.color }} />
              {l.label}
            </li>
          ))}
        </ul>
      </div>
      <div
        ref={wrap}
        tabIndex={0}
        role="group"
        aria-label="Biểu đồ theo ngày. Dùng phím mũi tên để xem từng ngày."
        onBlur={() => setAt(null)}
        onKeyDown={(e) => {
          if (e.key === "Escape") return setAt(null);
          const to = ({ ArrowRight: active === null ? n - 1 : Math.min(n - 1, active + 1), ArrowLeft: active === null ? n - 1 : Math.max(0, active - 1), Home: 0, End: n - 1 } as Record<string, number>)[e.key];
          if (to === undefined) return;
          e.preventDefault();
          setAt(to);
        }}
        className="relative rounded-sm focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        style={{ height: H }}
      >
        <svg
          width="100%"
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-label="Giá trị sản phẩm, doanh thu, chi phí và lợi nhuận theo ngày"
          className="block touch-pan-y select-none"
          onPointerMove={(e) => setAt(Math.min(n - 1, Math.max(0, Math.floor((e.clientX - e.currentTarget.getBoundingClientRect().left - PAD.l) / slot))))}
          onPointerLeave={() => setAt(null)}
        >
          {active !== null ? <rect x={PAD.l + slot * active} y={PAD.t} width={slot} height={H - PAD.t - PAD.b} className="fill-muted-foreground/10" /> : null}
          {ticks.map((t) => (
            <g key={t}>
              <line x1={PAD.l} x2={W - PAD.r} y1={y(t)} y2={y(t)} strokeWidth={1} className={Math.abs(t) < s / 2 ? "stroke-muted-foreground/50" : "stroke-ads-border"} />
              <text x={PAD.l - 8} y={y(t) + 3.5} textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                {formatAxis(t)}
              </text>
            </g>
          ))}
          {days.map((d, i) =>
            i % every === 0 ? (
              <text key={d.day} x={x(i)} y={H - 6} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                {label(d.day)}
              </text>
            ) : null,
          )}
          {SERIES.map((l, k) => (
            <g key={l.key} data-series={l.key}>
              {bars ? (
                days.map((d, i) => {
                  const v = d.totals[l.key];
                  return <rect key={d.day} x={x(i) + (k - SERIES.length / 2) * (barW + 2) + 1} y={Math.min(y(v), y(0))} width={barW} height={Math.abs(y(v) - y(0))} rx={Math.min(2, barW / 2)} style={{ fill: l.color }} />;
                })
              ) : (
                <path d={days.map((d, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(d.totals[l.key]).toFixed(1)}`).join("")} fill="none" strokeWidth={2} strokeLinejoin="round" strokeLinecap="round" style={{ stroke: l.color }} />
              )}
              {!bars && active !== null ? <circle cx={x(active)} cy={y(days[active].totals[l.key])} r={4.5} strokeWidth={2} style={{ fill: l.color, stroke: "var(--card)" }} /> : null}
            </g>
          ))}
        </svg>
        {active !== null ? (
          <div className="pointer-events-none absolute top-2 z-10 min-w-60 rounded-sm border border-ads-border bg-popover px-3 py-2 text-xs shadow-lg" style={x(active) > W / 2 ? { right: W - x(active) + slot / 2 + 8 } : { left: x(active) + slot / 2 + 8 }}>
            <p className="mb-1 font-medium">{formatDate(days[active].day)}</p>
            {SERIES.map((l) => (
              <p key={l.key} className="flex items-center justify-between gap-4 tabular-nums">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <span aria-hidden="true" className="size-2 rounded-full" style={{ background: l.color }} />
                  {l.label}
                </span>
                <span className="font-medium">{formatCurrency(days[active].totals[l.key])}</span>
              </p>
            ))}
          </div>
        ) : null}
        <p className="sr-only" aria-live="polite">
          {active !== null ? `${formatDate(days[active].day)}: ${SERIES.map((l) => `${l.label} ${formatCurrency(days[active].totals[l.key])}`).join(", ")}` : ""}
        </p>
      </div>
      <figcaption>
        <details className="text-xs text-muted-foreground">
          <summary className="w-fit cursor-pointer hover:text-foreground">Xem số liệu dạng bảng</summary>
          <div className="mt-2 max-h-72 overflow-auto rounded-sm border border-ads-border">
            <table className="w-full text-right tabular-nums">
              <thead className="sticky top-0 bg-ads-surface-strong">
                <tr>
                  <th className="px-3 py-1.5 text-left font-medium">Ngày</th>
                  {SERIES.map((l) => (
                    <th key={l.key} className="px-3 py-1.5 font-medium">
                      {l.label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="text-foreground">
                {days.map((d) => (
                  <tr key={d.day} className="border-t border-ads-border">
                    <td className="px-3 py-1 text-left">{formatDate(d.day)}</td>
                    {SERIES.map((l) => (
                      <td key={l.key} className="px-3 py-1">
                        {formatCurrency(d.totals[l.key])}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </figcaption>
    </figure>
  );
}
