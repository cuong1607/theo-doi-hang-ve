// ADS-WEEKLY-1: rows of "Việc tuần này" (rules: ads/rules.ts).
// READ-ONLY POLICY: advisory text and numbers only, no control that changes a campaign.
import { cn } from "cn";

import type { RuleAction } from "@/lib/channels/shopee/ads/rules";
import { formatSeller } from "@/lib/channels/shopee/ads/performance";
import type { WeeklySkipped, WeeklyTask } from "@/lib/channels/shopee/ads/weekly";
import { formatDate } from "@/lib/ui/format";

import { AdsProductThumb } from "./ads-product-thumb";

const TONE: Record<RuleAction, string> = {
  cut: "bg-danger-soft text-danger-text",
  raise_price: "bg-danger-soft text-danger-text",
  step_back: "bg-warning-soft text-warning-text",
  hold_fix_conversion: "bg-warning-soft text-warning-text",
  hold_at_cap: "bg-warning-soft text-warning-text",
  raise_roas: "bg-warning-soft text-warning-text",
  lower_roas: "bg-success-soft text-success-text",
  raise_budget: "bg-success-soft text-success-text",
  hold: "bg-muted text-muted-foreground",
  wait: "bg-muted text-muted-foreground",
  watch: "bg-muted text-muted-foreground",
  hold_protected: "bg-muted text-muted-foreground",
};

const percent = (v: number | null) => (v === null ? "—" : `${(v * 100).toFixed(1).replace(".", ",")}%`);

function change(t: WeeklyTask): string | null {
  const { newRoasTarget, newDailyBudget, priceIncreaseForTarget } = t.result;
  const parts = [
    newRoasTarget !== null ? `ROAS đặt ${formatSeller("roas", t.campaign.roasTarget)} → ${formatSeller("roas", newRoasTarget)}` : null,
    newDailyBudget !== null ? `Ngân sách ngày ${formatSeller("spend", t.campaign.dailyBudget)} → ${formatSeller("spend", newDailyBudget)}` : null,
    priceIncreaseForTarget !== null ? `Giá bán thêm khoảng ${percent(priceIncreaseForTarget)}` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : null;
}

function Task({ task }: { task: WeeklyTask }) {
  const { campaign: c, result: r } = task;
  const next = change(task);
  const figures: Array<[string, string]> = [
    ["Chi phí 7 ngày", formatSeller("spend", c.spend)],
    ["ROAS thực", formatSeller("roas", r.actualRoas)],
    ["ROAS hòa vốn", formatSeller("roas", r.breakevenRoas)],
    ["ROAS để lãi 11%", r.roasForTarget === null ? "Không đạt được" : formatSeller("roas", r.roasForTarget)],
    ["Lãi ước tính", task.profit === null ? "—" : `${percent(r.estimatedMargin)} (${formatSeller("spend", task.profit)})`],
    ["Xem lại từ", r.checkAfter ? formatDate(r.checkAfter) : "Theo lịch riêng"],
  ];
  return (
    <li data-slot="ads-weekly-task" data-action={r.action} data-weekly-campaign={c.id} className="grid gap-x-6 gap-y-3 py-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
      <div className="flex min-w-0 items-start gap-3">
        <AdsProductThumb src={c.imageUrl} thumbSrc={c.thumbnailUrl} alt="" size="lg" />
        <div className="min-w-0 space-y-1">
          <p className="line-clamp-2 text-sm leading-5 font-semibold" title={c.displayName}>
            {c.displayName}
          </p>
          <p className="truncate text-xs text-muted-foreground">
            {c.shopName}
            {c.itemIds.length === 1 ? ` · ${c.itemIds[0]}` : ` · ${c.itemIds.length} sản phẩm`}
          </p>
          <span className={cn("inline-flex rounded-sm px-1.5 py-0.5 text-xs font-medium", TONE[r.action])}>{r.label}</span>
        </div>
      </div>
      <div className="min-w-0 space-y-2 text-sm">
        {next ? <p className="font-semibold tabular-nums">{next}</p> : null}
        <p>{r.reason}</p>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1.5 text-xs sm:grid-cols-3 xl:grid-cols-6">
          {figures.map(([k, v]) => (
            <div key={k}>
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="font-medium tabular-nums">{v}</dd>
            </div>
          ))}
        </dl>
      </div>
    </li>
  );
}

export function AdsWeeklyTasks({ tasks }: { tasks: WeeklyTask[] }) {
  return (
    <ul className="divide-y divide-ads-border">
      {tasks.map((t) => (
        <Task key={t.campaign.id} task={t} />
      ))}
    </ul>
  );
}

export function AdsWeeklySkipped({ rows }: { rows: WeeklySkipped[] }) {
  return (
    <ul className="divide-y divide-ads-border text-sm">
      {rows.map(({ campaign: c, reason }) => (
        <li key={c.id} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 py-2">
          <span className="min-w-0 flex-1 basis-64 truncate" title={c.displayName}>
            {c.displayName} <span className="text-xs text-muted-foreground">{c.shopName}</span>
          </span>
          <span className="text-xs text-muted-foreground tabular-nums">
            {formatSeller("spend", c.spend)} · {reason}
          </span>
        </li>
      ))}
    </ul>
  );
}
