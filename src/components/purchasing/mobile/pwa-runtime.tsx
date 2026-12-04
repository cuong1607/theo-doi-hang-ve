"use client";

import { useEffect, useState } from "react";
import { Download, Info, Smartphone, WifiOff, X } from "lucide-react";

import { Button } from "@/components/ui/button";

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed"; platform: string }>;
}

export interface PwaEnvironmentState {
  isOnline: boolean;
  isStandalone: boolean;
  isIos: boolean;
  isInAppBrowser: boolean;
  canPromptInstall: boolean;
  promptInstall: () => Promise<"accepted" | "dismissed" | "unavailable">;
}

function detectPlatformFlags(): { isStandalone: boolean; isIos: boolean; isInAppBrowser: boolean } {
  if (typeof window === "undefined" || typeof navigator === "undefined") {
    return { isStandalone: false, isIos: false, isInAppBrowser: false };
  }
  const ua = navigator.userAgent || "";
  const isIos = /iPhone|iPad|iPod/i.test(ua);
  const isInAppBrowser = /Zalo|FBAN|FBAV|Messenger|Line\/|Instagram/i.test(ua);
  const isStandalone =
    window.matchMedia?.("(display-mode: standalone)")?.matches === true ||
    (navigator as { standalone?: boolean }).standalone === true;
  return { isStandalone, isIos, isInAppBrowser };
}

// Module-level shared store so both the top banner and the "Cá nhân" tab share the captured install prompt.
let deferredPromptGlobal: BeforeInstallPromptEvent | null = null;
const promptListeners = new Set<() => void>();

function notifyPromptListeners() {
  for (const fn of promptListeners) fn();
}

export function usePwaEnvironment(): PwaEnvironmentState {
  const [isOnline, setIsOnline] = useState(true);
  const [flags, setFlags] = useState({ isStandalone: false, isIos: false, isInAppBrowser: false });
  const [hasPrompt, setHasPrompt] = useState(false);

  useEffect(() => {
    const syncState = () => {
      setIsOnline(typeof navigator !== "undefined" ? navigator.onLine : true);
      setFlags(detectPlatformFlags());
      setHasPrompt(Boolean(deferredPromptGlobal));
    };

    const timer = setTimeout(syncState, 0);

    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      deferredPromptGlobal = e as BeforeInstallPromptEvent;
      notifyPromptListeners();
    };
    const onInstalled = () => {
      deferredPromptGlobal = null;
      setFlags((prev) => ({ ...prev, isStandalone: true }));
      notifyPromptListeners();
    };
    const onPromptChange = () => setHasPrompt(Boolean(deferredPromptGlobal));

    promptListeners.add(onPromptChange);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("beforeinstallprompt", onBeforeInstall);
    window.addEventListener("appinstalled", onInstalled);

    return () => {
      clearTimeout(timer);
      promptListeners.delete(onPromptChange);
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("beforeinstallprompt", onBeforeInstall);
      window.removeEventListener("appinstalled", onInstalled);
    };
  }, []);

  async function promptInstall(): Promise<"accepted" | "dismissed" | "unavailable"> {
    if (!deferredPromptGlobal) return "unavailable";
    try {
      await deferredPromptGlobal.prompt();
      const choice = await deferredPromptGlobal.userChoice;
      if (choice.outcome === "accepted") {
        deferredPromptGlobal = null;
        notifyPromptListeners();
      }
      return choice.outcome;
    } catch {
      return "unavailable";
    }
  }

  return {
    isOnline,
    isStandalone: flags.isStandalone,
    isIos: flags.isIos,
    isInAppBrowser: flags.isInAppBrowser,
    canPromptInstall: hasPrompt && !flags.isStandalone,
    promptInstall,
  };
}

/**
 * Registers the scoped Purchasing Service Worker (`/apps/purchasing/sw.js` with scope `/apps/purchasing/`)
 * and renders lightweight offline / in-app browser / Android install notices.
 */
export function PurchasingPwaRuntime() {
  const pwa = usePwaEnvironment();
  const [dismissedBanner, setDismissedBanner] = useState(false);

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      !("serviceWorker" in navigator) ||
      !window.isSecureContext
    ) {
      return;
    }
    navigator.serviceWorker
      .register("/apps/purchasing/sw.js", {
        scope: "/apps/purchasing/",
        updateViaCache: "none",
      })
      .catch(() => {
        // Non-fatal: app works normally without SW (e.g., private browsing or restricted WebView)
      });
  }, []);

  return (
    <>
      {!pwa.isOnline && (
        <div
          role="status"
          className="sticky top-0 z-50 flex items-center justify-center gap-2 bg-amber-600 px-3 py-2 text-xs font-medium text-white"
        >
          <WifiOff className="size-3.5 shrink-0" />
          <span>Đang mất kết nối mạng. Danh mục và sinh ảnh cần có mạng để hoạt động.</span>
        </div>
      )}

      {!dismissedBanner && pwa.isInAppBrowser && !pwa.isStandalone && (
        <div
          role="note"
          className="flex items-start justify-between gap-2 border-b bg-amber-50 px-3 py-2 text-xs text-amber-950 dark:bg-amber-950/50 dark:text-amber-200"
        >
          <div className="flex items-start gap-2">
            <Info className="mt-0.5 size-3.5 shrink-0" />
            <span>
              Bạn đang mở trong trình duyệt nội bộ (Zalo/Facebook). Nên chọn{" "}
              <strong>Mở bằng trình duyệt</strong> (Chrome trên Android hoặc Safari trên iPhone) để cài
              ứng dụng và chia sẻ nhiều ảnh mượt hơn.
            </span>
          </div>
          <button
            type="button"
            onClick={() => setDismissedBanner(true)}
            aria-label="Đóng thông báo"
            className="shrink-0 rounded p-1 hover:bg-black/10"
          >
            <X className="size-3.5" />
          </button>
        </div>
      )}

      {!dismissedBanner && pwa.canPromptInstall && (
        <div className="flex items-center justify-between gap-2 border-b bg-primary/10 px-3 py-2 text-xs">
          <div className="flex items-center gap-2 min-w-0">
            <Smartphone className="size-4 shrink-0 text-primary" />
            <span className="truncate font-medium">Cài ứng dụng Gọi hàng lên màn hình chính</span>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <Button
              type="button"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={() => void pwa.promptInstall()}
            >
              <Download className="mr-1 size-3" /> Cài đặt
            </Button>
            <button
              type="button"
              onClick={() => setDismissedBanner(true)}
              aria-label="Đóng gợi ý cài đặt"
              className="rounded p-1 text-muted-foreground hover:bg-black/5"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>
      )}
    </>
  );
}

/** Detailed install guidance card shown inside the Mobile "Cá nhân" tab. */
export function PwaInstallCard() {
  const pwa = usePwaEnvironment();
  const [installMsg, setInstallMsg] = useState<string | null>(null);

  if (pwa.isStandalone) {
    return (
      <div className="rounded-xl border bg-emerald-50/70 p-3.5 text-xs text-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200">
        <div className="font-semibold">Đang chạy dưới dạng ứng dụng (PWA)</div>
        <p className="mt-1 opacity-90">
          Bạn đang mở ứng dụng Gọi hàng từ màn hình chính điện thoại.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2.5 rounded-xl border bg-card p-3.5 text-xs">
      <div className="flex items-center gap-2 font-semibold text-sm">
        <Smartphone className="size-4 text-primary" />
        <span>Cài đặt lên màn hình chính</span>
      </div>

      {pwa.canPromptInstall ? (
        <div className="space-y-2">
          <p className="text-muted-foreground">
            Cài ứng dụng Gọi hàng để mở nhanh như app, toàn màn hình và không tốn dung lượng.
          </p>
          <Button
            type="button"
            size="sm"
            className="w-full"
            onClick={async () => {
              const outcome = await pwa.promptInstall();
              if (outcome === "accepted") setInstallMsg("Đã bắt đầu cài đặt ứng dụng.");
              else if (outcome === "dismissed") setInstallMsg("Bạn có thể cài lại bất cứ lúc nào.");
            }}
          >
            <Download className="mr-1.5 size-3.5" /> Cài ứng dụng Gọi hàng
          </Button>
          {installMsg && <p className="text-muted-foreground">{installMsg}</p>}
        </div>
      ) : pwa.isIos ? (
        <ol className="list-decimal space-y-1 pl-4 text-muted-foreground leading-relaxed">
          <li>Mở trang này bằng trình duyệt <strong>Safari</strong> trên iPhone.</li>
          <li>Chạm biểu tượng <strong>Chia sẻ (Share)</strong> ở thanh dưới cùng.</li>
          <li>Cuộn xuống chọn <strong>Thêm vào Màn hình chính (Add to Home Screen)</strong>.</li>
          <li>Bấm <strong>Thêm (Add)</strong> để hoàn tất.</li>
        </ol>
      ) : (
        <ol className="list-decimal space-y-1 pl-4 text-muted-foreground leading-relaxed">
          <li>Mở trang này bằng trình duyệt <strong>Chrome</strong> trên Android (hoặc Safari trên iPhone).</li>
          <li>Chạm biểu tượng menu <strong>⋮</strong> ở góc trên phải Chrome.</li>
          <li>Chọn <strong>Cài đặt ứng dụng</strong> hoặc <strong>Thêm vào màn hình chính</strong>.</li>
        </ol>
      )}
    </div>
  );
}
