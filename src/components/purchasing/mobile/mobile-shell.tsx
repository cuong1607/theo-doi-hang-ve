import { redirect } from "next/navigation";

import { canAccessApp } from "@/lib/apps/registry";
import { isPurchasingEnabled } from "@/lib/purchasing/config";
import { shellUser } from "@/components/app-shell/app-shell";

import { PurchasingPwaRuntime } from "./pwa-runtime";

/**
 * PHASE 06: Lightweight Mobile Shell for `/apps/purchasing/mobile`.
 *
 * - Enforces the same Purchasing app access & feature flag checks as `AppShell`.
 * - Renders ZERO desktop sidebar or desktop shell header on mobile.
 * - Mounts the scoped Purchasing PWA Service Worker registrar & offline/install notices.
 */
export async function PurchasingMobileShell({ children }: { children: React.ReactNode }) {
  const user = await shellUser();
  if (!canAccessApp(user.role, "purchasing")) redirect("/forbidden");
  if (!isPurchasingEnabled()) redirect("/forbidden");

  return (
    <div
      data-app="purchasing"
      data-purchasing-mobile-shell="true"
      className="min-h-dvh w-full max-w-[100vw] overflow-x-clip bg-background text-foreground"
    >
      <PurchasingPwaRuntime />
      <main className="mx-auto w-full max-w-2xl">{children}</main>
    </div>
  );
}
