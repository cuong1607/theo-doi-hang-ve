// "+12,4%" under a number (Seller Center style). Colour is SEMANTIC
// (adsDeltaTone): cost per click ↑ is red, spend ↑ is neutral. The sign is
// always written and the judgement is spelled out for screen readers.
import { cn } from "cn";

import { adsDeltaPercent, adsDeltaTone, formatDelta, type AdsMetricKey } from "@/lib/channels/shopee/ads/metrics";

import { DELTA_LABEL } from "./metric-style";

const TEXT = { good: "text-success-text", bad: "text-danger-text", warning: "text-warning-text", neutral: "text-muted-foreground" } as const;

export function AdsDelta({ metric, value, previous, revenueDelta, className }: { metric: AdsMetricKey; value: number | null; previous: number | null; revenueDelta?: number | null; className?: string }) {
  const delta = adsDeltaPercent(value, previous);
  const tone = adsDeltaTone(metric, delta, { revenueDelta });
  return (
    <span data-delta-tone={tone} className={cn("text-xs tabular-nums", TEXT[tone], className)}>
      {delta === null ? "-" : formatDelta(delta)}
      {DELTA_LABEL[tone] ? <span className="sr-only"> ({DELTA_LABEL[tone]})</span> : null}
    </span>
  );
}
