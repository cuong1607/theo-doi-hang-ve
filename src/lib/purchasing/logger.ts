// ============================================================
// PHASE 07 (P7.17): Purchasing — Secret-Safe Structured Logger
//
// Emits compact single-line JSON for Vercel Runtime Logs.
// NEVER logs passwords, tokens, cookies, service keys, or stack traces.
// ============================================================
import { randomUUID } from "node:crypto";

export type PurchasingLogLevel = "info" | "warn" | "error";

export type PurchasingLogCategory =
  | "catalog"
  | "import"
  | "size_sync"
  | "calling"
  | "storage"
  | "image_render"
  | "font"
  | "api";

export interface PurchasingLogPayload {
  correlationId?: string;
  route: string;
  category: PurchasingLogCategory;
  errorCode?: string;
  durationMs?: number;
  jobCount?: number;
  successCount?: number;
  failureCount?: number;
  message?: string;
}

export function createCorrelationId(): string {
  return randomUUID().slice(0, 8);
}

export function logPurchasingEvent(level: PurchasingLogLevel, payload: PurchasingLogPayload): void {
  const entry = {
    ts: new Date().toISOString(),
    module: "purchasing",
    level,
    correlationId: payload.correlationId ?? createCorrelationId(),
    route: payload.route,
    category: payload.category,
    ...(payload.errorCode ? { errorCode: payload.errorCode } : {}),
    ...(typeof payload.durationMs === "number" ? { durationMs: Math.round(payload.durationMs) } : {}),
    ...(typeof payload.jobCount === "number" ? { jobCount: payload.jobCount } : {}),
    ...(typeof payload.successCount === "number" ? { successCount: payload.successCount } : {}),
    ...(typeof payload.failureCount === "number" ? { failureCount: payload.failureCount } : {}),
    ...(payload.message ? { message: payload.message.slice(0, 240) } : {}),
  };

  const line = JSON.stringify(entry);
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.info(line);
}
