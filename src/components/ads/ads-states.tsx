// SHOPEE-ADS-UI-1 section states: tinted-shimmer skeletons (calm, low
// contrast, not grey-only) and a friendly empty state with a CTA. Server-
// renderable (icons can be passed in); the error card is ads-error-state.tsx.
import { SearchX, Sparkles, type LucideIcon } from "lucide-react";
import { cn } from "cn";

export function AdsSkeletonBlock({ className }: { className?: string }) {
  return <div aria-hidden="true" className={cn("ads-shimmer rounded-lg", className)} />;
}

/** Whole dashboard placeholder — same blocks as the real page (no jump on arrival). */
export function AdsDashboardSkeleton() {
  return (
    <div data-ads-root className="ads-canvas space-y-4" role="status" aria-live="polite" aria-busy="true">
      <span className="sr-only">Đang tải dữ liệu quảng cáo…</span>
      <div className="flex flex-wrap items-center justify-between gap-4 rounded-md bg-card p-4 shadow-ads sm:px-6 sm:py-5">
        <AdsSkeletonBlock className="h-8 w-72" />
        <AdsSkeletonBlock className="h-9 w-64" />
      </div>
      <div className="grid gap-4 lg:grid-cols-[1.1fr_1.1fr_0.8fr]">
        {Array.from({ length: 3 }).map((_, i) => (
          <div key={i} className="rounded-md bg-card p-4 shadow-ads sm:p-6">
            <AdsSkeletonBlock className="h-7 w-40" />
            <AdsSkeletonBlock className="mt-5 h-28" />
          </div>
        ))}
      </div>
      <div className="rounded-md bg-card p-4 shadow-ads sm:p-6">
        <AdsSkeletonBlock className="mb-5 h-8 w-40" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 lg:gap-4">
          {Array.from({ length: 8 }).map((_, i) => (
            <AdsSkeletonBlock key={i} className="h-24" />
          ))}
        </div>
        <AdsSkeletonBlock className="mt-6 h-64" />
      </div>
      <div className="rounded-md bg-card p-4 shadow-ads sm:p-6">
        <AdsSkeletonBlock className="h-96" />
      </div>
    </div>
  );
}

export function AdsEmptyState({
  title = "Chưa có dữ liệu quảng cáo trong khoảng thời gian này.",
  description,
  icon,
  action,
  compact = false,
  variant = "no-data",
}: {
  title?: React.ReactNode;
  description?: React.ReactNode;
  icon?: LucideIcon;
  action?: React.ReactNode;
  compact?: boolean;
  variant?: "no-data" | "no-results";
}) {
  const Icon = icon ?? (variant === "no-results" ? SearchX : Sparkles);
  return (
    <div data-slot="ads-empty-state" data-variant={variant} className={cn("animate-ads-pop flex h-full flex-col items-center justify-center gap-2 px-4 text-center", compact ? "py-8" : "py-14")}>
      <div className="relative mb-1">
        <span aria-hidden="true" className="absolute inset-0 -m-2 rounded-full bg-ads-primary/10 blur-md" />
        <div className="relative flex size-12 items-center justify-center rounded-md border border-ads-border bg-ads-surface-strong">
          <Icon aria-hidden="true" className="size-5 text-ads-primary" />
        </div>
      </div>
      <p className="font-medium">{title}</p>
      {description && <p className="max-w-md text-sm text-muted-foreground">{description}</p>}
      {action && <div className="pt-2">{action}</div>}
    </div>
  );
}
