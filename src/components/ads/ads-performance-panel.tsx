"use client";

// "Hiệu quả" (Seller Center layout): 8 metric cards that switch chart lines
// on / off, "Thêm chỉ số" for 4 more, and one line chart below.
//
// Scale: Shopee draws every metric on its own hidden scale. We do the same
// but say so: with 2–4 metrics each line is indexed to its own peak (100%) —
// shapes are comparable, heights are not — and the tooltip / table carry the
// real numbers. With ONE metric the axis shows real values.
// Colours: 4 validated slots; a metric keeps its slot while it is selected.
import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, CircleHelp } from "lucide-react";
import { cn } from "cn";

import { ADS_METRIC_DEFS, adsDeltaPercent, formatAxis, type AdsMetricKey } from "@/lib/channels/shopee/ads/metrics";
import { ADS_CHART_SLOTS, ADS_DEFAULT_SLOTS, ADS_EXTRA_METRICS, ADS_MAIN_METRICS, ADS_SELLER_LABELS, formatSeller, toggleChartMetric, type AdsPerformance } from "@/lib/channels/shopee/ads/performance";
import type { AdsMetricValues } from "@/lib/channels/shopee/ads/view-models";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

import { AdsDelta } from "./ads-delta";
import { AdsEmptyState } from "./ads-states";

const SLOT_COLOR = ["var(--ads-series-1)", "var(--ads-series-2)", "var(--ads-series-3)", "var(--ads-series-4)"];

function MetricCard({ metric, value, compare, color, full, onToggle }: { metric: AdsMetricKey; value: number | null; compare: AdsPerformance["compare"]; color: string | null; full: boolean; onToggle: () => void }) {
  const label = ADS_SELLER_LABELS[metric];
  const revenueDelta = compare ? adsDeltaPercent(compare.current.revenue, compare.previous.revenue) : null;
  return (
    <div
      data-slot="ads-metric-card"
      data-metric={metric}
      data-selected={color ? "true" : "false"}
      className={cn("relative min-w-0 overflow-hidden rounded-sm border border-ads-border bg-card px-3 pt-4 pb-3 sm:px-4 transition-shadow duration-(--ads-dur-fast)", color ? "shadow-ads" : "hover:shadow-ads")}
    >
      <span aria-hidden="true" className="absolute inset-x-0 top-0 h-1" style={{ background: color ?? "transparent" }} />
      {/* the whole card is the switch; the "?" sits above it */}
      <button
        type="button"
        aria-pressed={!!color}
        aria-label={`${label}: ${color ? "đang hiện trên biểu đồ" : "hiện trên biểu đồ"}`}
        title={!color && full ? `Biểu đồ hiện tối đa ${ADS_CHART_SLOTS} chỉ số — bỏ bớt một chỉ số trước` : undefined}
        onClick={onToggle}
        className="absolute inset-0 cursor-pointer rounded-sm focus-visible:ring-2 focus-visible:ring-ring/60 focus-visible:outline-none focus-visible:ring-inset"
      />
      <div className="flex items-center gap-1 text-[13px] sm:text-sm">
        <span className="truncate">{label}</span>
        <Tooltip>
          <TooltipTrigger render={<button type="button" aria-label={`Định nghĩa ${label}`} className="relative z-10 rounded-full p-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none" />}>
            <CircleHelp aria-hidden="true" className="size-3.5" />
          </TooltipTrigger>
          <TooltipContent>{ADS_METRIC_DEFS[metric].definition}</TooltipContent>
        </Tooltip>
      </div>
      <p data-value={value ?? ""} className="mt-0.5 truncate text-[15px] font-bold tracking-tight tabular-nums sm:text-xl sm:tracking-normal" title={formatSeller(metric, value)}>
        {formatSeller(metric, value)}
      </p>
      {compare ? (
        <p className="truncate text-xs text-muted-foreground">
          <AdsDelta metric={metric} value={compare.current[metric]} previous={compare.previous[metric]} revenueDelta={revenueDelta} /> {compare.label}
        </p>
      ) : null}
    </div>
  );
}

const PAD = { l: 44, r: 16, t: 14, b: 26 };

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const p = Math.pow(10, Math.floor(Math.log10(v)));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
}

/** Consecutive points only: a missing point is a gap in the line, not a 0. */
function segments(pts: Array<[number, number] | null>): Array<Array<[number, number]>> {
  const out: Array<Array<[number, number]>> = [[]];
  for (const p of pts) {
    if (p) out[out.length - 1].push(p);
    else if (out[out.length - 1].length) out.push([]);
  }
  return out.filter((s) => s.length);
}

/** Horizontal tangents: smooth, and never overshoots a value. */
function smooth(pts: Array<[number, number]>): string {
  return pts.map(([x, y], i) => (i === 0 ? `M${x},${y}` : `C${(pts[i - 1][0] + x) / 2},${pts[i - 1][1]} ${(pts[i - 1][0] + x) / 2},${y} ${x},${y}`)).join(" ");
}

interface Line {
  key: AdsMetricKey;
  color: string;
}

function PerformanceChart({ perf, lines }: { perf: AdsPerformance; lines: Line[] }) {
  const id = useId();
  const wrap = useRef<HTMLDivElement>(null);
  const [W, setWidth] = useState(960);
  const [active, setActive] = useState<number | null>(null);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setWidth(Math.max(280, Math.round(e.contentRect.width))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const { points, granularity } = perf;
  const H = W < 640 ? 210 : 260;
  const innerW = W - PAD.l - PAD.r;
  const innerH = H - PAD.t - PAD.b;
  const cx = (i: number) => PAD.l + (points.length > 1 ? (innerW * i) / (points.length - 1) : innerW / 2);
  const val = (i: number, k: AdsMetricKey) => points[i].metrics?.[k] ?? null;
  const peak = (k: AdsMetricKey) => Math.max(0, ...points.map((_, i) => val(i, k) ?? 0));
  const indexed = lines.length > 1;
  const single = lines[0];
  const pct = !indexed && ADS_METRIC_DEFS[single.key].format.startsWith("pct");
  const max = Object.fromEntries(lines.map((l) => [l.key, indexed ? peak(l.key) || 1 : niceMax(peak(l.key) * 1.05)])) as Record<AdsMetricKey, number>;
  const y = (v: number, k: AdsMetricKey) => PAD.t + innerH - (Math.max(0, v) / max[k]) * innerH;
  const ticks = [0, 0.25, 0.5, 0.75, 1];
  const tick = (f: number) => (indexed ? `${f * 100}%` : pct ? `${(f * max[single.key] * 100).toFixed(1).replace(".", ",")}%` : formatAxis(f * max[single.key]));
  const every = Math.max(1, Math.ceil(points.length / (W < 640 ? 5 : 9)));
  const hasData = points.length > 1 && points.some((p) => p.metrics && (p.metrics.impressions > 0 || p.metrics.spend > 0 || p.metrics.revenue > 0));
  const at = active !== null && active < points.length ? active : null;
  const pointLabel = (i: number) => `${points[i].label}${points[i].partial ? " (đang diễn ra)" : ""}`;

  if (!hasData) {
    return (
      <AdsEmptyState
        compact
        title={points.length === 1 ? "Kỳ đang xem chỉ có một mốc số liệu." : "Chưa có dữ liệu quảng cáo trong khoảng thời gian này."}
        description={points.length === 1 ? "Chọn từ 2 ngày trở lên để xem đường xu hướng." : "Thử chọn khoảng thời gian dài hơn."}
      />
    );
  }

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") return setActive(null);
    const last = points.length - 1;
    const to = ({ ArrowRight: at === null ? last : Math.min(last, at + 1), ArrowLeft: at === null ? last : Math.max(0, at - 1), Home: 0, End: last } as Record<string, number>)[e.key];
    if (to === undefined) return;
    e.preventDefault();
    setActive(to);
  };

  return (
    <figure data-slot="ads-trend-chart" data-indexed={indexed} className="space-y-2">
      <ul aria-label="Chú thích" className="flex flex-wrap justify-end gap-x-5 gap-y-1 text-sm">
        {lines.map((l) => (
          <li key={l.key} className="inline-flex items-center gap-2">
            <span aria-hidden="true" className="size-2 rounded-full" style={{ background: l.color }} />
            {ADS_SELLER_LABELS[l.key]}
          </li>
        ))}
      </ul>
      <div
        ref={wrap}
        tabIndex={0}
        role="group"
        aria-label={`Biểu đồ ${granularity === "hour" ? "theo giờ" : granularity === "week" ? "theo tuần" : "theo ngày"}. Dùng phím mũi tên để xem từng mốc.`}
        onKeyDown={onKey}
        onBlur={() => setActive(null)}
        className="relative rounded-sm focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"
        style={{ height: H }}
      >
        <svg
          width="100%"
          height={H}
          viewBox={`0 0 ${W} ${H}`}
          role="img"
          aria-labelledby={`${id}-t`}
          className="block touch-pan-y select-none"
          onPointerMove={(e) => {
            const r = e.currentTarget.getBoundingClientRect();
            const i = Math.round(((e.clientX - r.left - PAD.l) / innerW) * (points.length - 1));
            setActive(Math.min(points.length - 1, Math.max(0, i)));
          }}
          onPointerLeave={() => setActive(null)}
        >
          <title id={`${id}-t`}>{`Hiệu quả: ${lines.map((l) => ADS_SELLER_LABELS[l.key]).join(", ")}`}</title>
          {ticks.map((f) => (
            <g key={f}>
              <line x1={PAD.l} x2={W - PAD.r} y1={PAD.t + innerH * (1 - f)} y2={PAD.t + innerH * (1 - f)} strokeWidth={1} className={f === 0 ? "stroke-muted-foreground/40" : "stroke-ads-border"} />
              <text x={PAD.l - 8} y={PAD.t + innerH * (1 - f) + 3.5} textAnchor="end" className="fill-muted-foreground text-[11px] tabular-nums">
                {tick(f)}
              </text>
            </g>
          ))}
          {points.map((p, i) =>
            i % every === 0 ? (
              <text key={p.key} x={cx(i)} y={H - 6} textAnchor="middle" className="fill-muted-foreground text-[11px]">
                {p.label}
              </text>
            ) : null,
          )}
          {at !== null && <line x1={cx(at)} x2={cx(at)} y1={PAD.t} y2={PAD.t + innerH} strokeWidth={1} className="stroke-muted-foreground/50" />}
          {lines.map((l) => (
            <g key={l.key} data-line={l.key}>
              {segments(points.map((_, i) => (val(i, l.key) === null ? null : [cx(i), y(val(i, l.key)!, l.key)]))).map((s, i) =>
                s.length > 1 ? (
                  <path key={i} d={smooth(s)} fill="none" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" style={{ stroke: l.color }} />
                ) : (
                  <circle key={i} cx={s[0][0]} cy={s[0][1]} r={3} style={{ fill: l.color }} />
                ),
              )}
              {at !== null && val(at, l.key) !== null && <circle cx={cx(at)} cy={y(val(at, l.key)!, l.key)} r={4.5} strokeWidth={2} style={{ fill: l.color, stroke: "var(--card)" }} />}
            </g>
          ))}
        </svg>
        {at !== null && (
          <div
            data-slot="ads-chart-tooltip"
            className="pointer-events-none absolute top-2 z-10 min-w-52 rounded-sm border border-ads-border bg-popover px-3 py-2 text-xs shadow-lg"
            style={cx(at) > W / 2 ? { right: W - cx(at) + 12 } : { left: cx(at) + 12 }}
          >
            <p className="mb-1 font-medium">{pointLabel(at)}</p>
            {lines.map((l) => (
              <p key={l.key} className="flex items-center justify-between gap-4 tabular-nums">
                <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                  <span aria-hidden="true" className="size-2 rounded-full" style={{ background: l.color }} />
                  {ADS_SELLER_LABELS[l.key]}
                </span>
                <span className="font-medium">{points[at].metrics ? formatSeller(l.key, val(at, l.key)) : "Chưa có số liệu"}</span>
              </p>
            ))}
          </div>
        )}
        <p className="sr-only" aria-live="polite">
          {at !== null ? `${pointLabel(at)}: ${lines.map((l) => `${ADS_SELLER_LABELS[l.key]} ${formatSeller(l.key, val(at, l.key))}`).join(", ")}` : ""}
        </p>
      </div>
      <figcaption className="flex flex-wrap items-start justify-between gap-2 text-xs text-muted-foreground">
        <details className="min-w-0 flex-1">
          <summary className="w-fit cursor-pointer hover:text-foreground">Xem số liệu dạng bảng</summary>
          <div className="mt-2 max-h-64 overflow-auto rounded-sm border border-ads-border">
            <table className="w-full text-right tabular-nums">
              <thead className="sticky top-0 bg-ads-surface-strong">
                <tr>
                  <th className="px-3 py-1.5 text-left font-medium">Mốc</th>
                  {lines.map((l) => (
                    <th key={l.key} className="px-3 py-1.5 font-medium">
                      {ADS_SELLER_LABELS[l.key]}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="text-foreground">
                {points.map((p, i) => (
                  <tr key={p.key} className="border-t border-ads-border">
                    <td className="px-3 py-1 text-left">{pointLabel(i)}</td>
                    {lines.map((l) => (
                      <td key={l.key} className="px-3 py-1">
                        {formatSeller(l.key, val(i, l.key))}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
        {indexed && <span>Mỗi đường tính theo mức cao nhất của chính nó (100%). Rê chuột để xem số thật.</span>}
      </figcaption>
    </figure>
  );
}

export function AdsPerformancePanel({ perf, current }: { perf: AdsPerformance; current: AdsMetricValues }) {
  const [slots, setSlots] = useState(ADS_DEFAULT_SLOTS);
  const [more, setMore] = useState(false);
  const lines = slots.flatMap((key, i) => (key ? [{ key, color: SLOT_COLOR[i] }] : []));
  const metrics: readonly AdsMetricKey[] = more ? [...ADS_MAIN_METRICS, ...ADS_EXTRA_METRICS] : ADS_MAIN_METRICS;
  // collapsing also takes the hidden metrics off the chart (a line without its card could not be switched off)
  const collapse = () => {
    const kept = slots.map((m) => (m && (ADS_EXTRA_METRICS as readonly AdsMetricKey[]).includes(m) ? null : m));
    setSlots(kept.some(Boolean) ? kept : ADS_DEFAULT_SLOTS);
    setMore(false);
  };
  return (
    <div className="space-y-5" data-slot="ads-performance">
      <div role="group" aria-label="Chỉ số — bấm để hiện trên biểu đồ" className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
        {metrics.map((k) => {
          const i = slots.indexOf(k);
          return <MetricCard key={k} metric={k} value={current[k]} compare={perf.compare} color={i >= 0 ? SLOT_COLOR[i] : null} full={lines.length >= ADS_CHART_SLOTS} onToggle={() => setSlots((s) => toggleChartMetric(s, k))} />;
        })}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-muted-foreground">
        <span>
          Bấm vào ô chỉ số để hiện trên biểu đồ ({lines.length}/{ADS_CHART_SLOTS})
        </span>
        <button type="button" aria-expanded={more} onClick={() => (more ? collapse() : setMore(true))} className="inline-flex items-center gap-1 rounded-sm hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
          {more ? "Thu gọn chỉ số" : "Thêm chỉ số"}
          <ChevronDown aria-hidden="true" className={cn("size-4 transition-transform", more && "rotate-180")} />
        </button>
      </div>
      <PerformanceChart perf={perf} lines={lines} />
    </div>
  );
}
