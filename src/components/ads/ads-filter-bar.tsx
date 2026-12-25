"use client";

// Ads page filters (Seller Center layout). Everything lives in the URL
// (?period=&from=&to=&shop=) and is re-validated on the server:
//   AdsShopFilter     page header — applies to the whole page
//   AdsPeriodControl  "Hiệu quả" header — one date box, like Shopee
// Status / type / search belong to the campaign list (ads-campaign-table).
import { useOptimistic, useTransition } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { CalendarDays, ChevronDown, Loader2 } from "lucide-react";
import { cn } from "cn";

import { PERIOD_PRESETS, type PeriodPreset } from "@/lib/analytics/periods";
import { ADS_PRESET_LABELS, formatAdsRange } from "@/lib/channels/shopee/ads/filters";
import type { AdsFilters, AdsShopOption } from "@/lib/channels/shopee/ads/view-models";
import { FilterBar, FilterDate, useFilterNav } from "@/components/patterns/filter-bar";
import { Button } from "@/components/ui/button";
import { DropdownMenu, DropdownMenuContent, DropdownMenuRadioGroup, DropdownMenuRadioItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

/** Params that reset when the period changes (table paging) or are period-only. */
const PERIOD_RESET = ["page", "from", "to"];

/** URL updates for the period box (same rules as FilterBar: replace, no scroll, transition). */
function usePeriodNav(value: PeriodPreset) {
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [active, setActive] = useOptimistic(value);
  const setPeriod = (p: PeriodPreset) => {
    const sp = new URLSearchParams(params.toString());
    for (const k of PERIOD_RESET) sp.delete(k);
    sp.set("period", p);
    startTransition(() => {
      setActive(p);
      router.replace(`${pathname}?${sp}`, { scroll: false });
    });
  };
  return { active, setPeriod, pending };
}

export function AdsPeriodControl({ filters }: { filters: AdsFilters }) {
  const { active, setPeriod, pending } = usePeriodNav(filters.preset);
  const range = formatAdsRange(filters.from, filters.to);
  return (
    <div data-slot="ads-period" className="flex flex-wrap items-center justify-end gap-2">
      <span role="status" className="text-xs text-muted-foreground">
        {pending ? (
          <span className="inline-flex items-center gap-1">
            <Loader2 aria-hidden="true" className="size-3.5 animate-spin" /> Đang cập nhật…
          </span>
        ) : null}
      </span>
      {filters.preset === "custom" && (
        <FilterBar filterKeys={["from", "to"]} className="w-auto">
          <FilterDate paramKey="from" value={filters.from} label="Từ ngày" className="rounded-sm" />
          <FilterDate paramKey="to" value={filters.to} label="Đến ngày" className="rounded-sm" />
        </FilterBar>
      )}
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button variant="outline" className="h-9 min-w-60 justify-start rounded-sm border-ads-border bg-card font-normal" aria-label={`Khoảng thời gian: ${ADS_PRESET_LABELS[active]}, ${range}`} />}>
          <CalendarDays aria-hidden="true" className="text-muted-foreground" />
          <span>{ADS_PRESET_LABELS[active]}</span>
          <span className="text-muted-foreground tabular-nums">{pending ? "" : range}</span>
          <ChevronDown aria-hidden="true" className="ml-auto opacity-60" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-60">
          <DropdownMenuRadioGroup value={active} onValueChange={(v) => setPeriod(v as PeriodPreset)}>
            {PERIOD_PRESETS.map((p) => (
              <DropdownMenuRadioItem key={p} value={p} closeOnClick>
                {ADS_PRESET_LABELS[p]}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/);
  return (parts.length > 1 ? parts[0][0] + parts[parts.length - 1][0] : name.slice(0, 2)).toUpperCase();
}

/** Small initial-avatar (no invented brand images). */
function ShopAvatar({ name, index }: { name: string; index: number }) {
  const tones = ["bg-ads-primary/15 text-ads-primary-text", "bg-ads-secondary/15 text-ads-secondary-text", "bg-ads-accent/15 text-ads-accent-text"];
  return (
    <span aria-hidden="true" className={cn("inline-flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold", index < 0 ? "bg-muted text-muted-foreground" : tones[index % tones.length])}>
      {index < 0 ? "∗" : initials(name)}
    </span>
  );
}

function ShopSelect({ shops, value }: { shops: AdsShopOption[]; value: string }) {
  const { setParam } = useFilterNav();
  const items = [{ value: "all", label: "Tất cả shop" }, ...shops.map((s) => ({ value: s.id, label: s.name }))];
  return (
    <Select value={value || "all"} onValueChange={(v) => setParam("shop", String(v))} items={items}>
      <SelectTrigger className="h-9 w-full rounded-sm border-ads-border bg-card sm:w-auto sm:min-w-52" aria-label="Shop">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((o, i) => (
          <SelectItem key={o.value} value={o.value}>
            <span className="inline-flex items-center gap-2">
              <ShopAvatar name={o.label} index={i - 1} />
              {o.label}
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

export function AdsShopFilter({ shops, value }: { shops: AdsShopOption[]; value: string }) {
  return (
    <FilterBar filterKeys={["shop"]} className="w-auto">
      <ShopSelect shops={shops} value={value} />
    </FilterBar>
  );
}
