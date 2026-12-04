// ============================================================
// PHASE 02: Purchasing — server auth & feature-flag gate helpers.
//
// Reuses src/lib/auth/session.ts (no custom auth). Every Purchasing
// page, API route and Server Action gates through these helpers.
// ============================================================
import "server-only";

import { notFound } from "next/navigation";
import { NextResponse } from "next/server";

import type { Permission } from "@/lib/auth/permissions";
import {
  authorizeAction,
  authorizeRoute,
  requirePermission,
  type ActionAuthResult,
  type ActiveAuth,
} from "@/lib/auth/session";
import { isPurchasingEnabled } from "./config";

/** Pages: feature flag off -> 404; unauthenticated -> /login; missing permission -> /forbidden. */
export async function requirePurchasingPage(permission: Permission = "purchasing:view"): Promise<ActiveAuth> {
  if (!isPurchasingEnabled()) notFound();
  return requirePermission(permission);
}

/** Route Handlers: feature flag off -> 404 JSON; unauthenticated -> 401; missing permission -> 403. */
export async function authorizePurchasingApi(
  permission: Permission = "purchasing:view"
): Promise<{ ok: true; auth: ActiveAuth } | { ok: false; response: NextResponse }> {
  if (!isPurchasingEnabled()) {
    return {
      ok: false,
      response: NextResponse.json(
        { success: false, errorCode: "not_enabled", errorMessage: "Module Gọi hàng chưa được kích hoạt." },
        { status: 404, headers: { "Cache-Control": "no-store" } }
      ),
    };
  }
  return authorizeRoute(permission);
}

/** Server Actions: feature flag off -> friendly 403-like failure; otherwise delegates to authorizeAction. */
export async function authorizePurchasingAction(permission: Permission = "purchasing:call"): Promise<ActionAuthResult> {
  if (!isPurchasingEnabled()) {
    return { ok: false, status: 403, message: "Module Gọi hàng chưa được kích hoạt." };
  }
  return authorizeAction(permission);
}
