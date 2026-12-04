/* ============================================================
 * PHASE 06: Purchasing PWA — Scoped Service Worker
 *
 * Scope: /apps/purchasing/ ONLY (never affects accounting, Shopee, Zalo AI, or /login).
 *
 * Strict Security & Privacy Rules:
 *   1. NEVER cache /api/*, auth endpoints, private product images,
 *      generated calling images, RSC payloads, or authenticated HTML.
 *   2. NEVER cache any response with Set-Cookie or Cache-Control: private/no-store.
 *   3. Pre-cache ONLY static public offline page & app icons.
 *   4. NEVER force-reload active pages mid-call / mid-share.
 *   5. Clean up ONLY caches belonging to `purchasing-pwa-*`.
 * ============================================================ */

const CACHE_PREFIX = "purchasing-pwa-";
const CACHE_VERSION = "v1";
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;
const OFFLINE_URL = "/apps/purchasing/offline.html";

const PRECACHE_URLS = [
  OFFLINE_URL,
  "/icons/purchasing/icon-192.png",
  "/icons/purchasing/icon-512.png",
  "/icons/purchasing/apple-touch-icon-180.png",
];

function isSafeStaticAsset(pathname) {
  return (
    pathname === OFFLINE_URL ||
    pathname.startsWith("/icons/purchasing/")
  );
}

function isCacheableResponse(response) {
  if (!response || !response.ok || response.status !== 200 || response.type !== "basic") {
    return false;
  }
  if (response.headers.has("set-cookie")) {
    return false;
  }
  const cacheControl = (response.headers.get("cache-control") || "").toLowerCase();
  if (cacheControl.includes("no-store") || cacheControl.includes("private")) {
    return false;
  }
  return true;
}

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(PRECACHE_URLS))
  );
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    )
  );
});

self.addEventListener("message", (event) => {
  if (event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;

  // Never intercept APIs, auth routes, RSC requests, or anything outside safe static/navigation
  if (
    url.pathname.startsWith("/api/") ||
    url.pathname.startsWith("/login") ||
    url.pathname.startsWith("/account-disabled") ||
    url.pathname.startsWith("/forbidden") ||
    request.headers.has("rsc") ||
    request.headers.has("next-router-state-tree") ||
    request.headers.has("authorization")
  ) {
    return;
  }

  // Safe static assets (icons & static offline page): cache-first
  if (isSafeStaticAsset(url.pathname)) {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((networkRes) => {
          if (isCacheableResponse(networkRes)) {
            const copy = networkRes.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, copy));
          }
          return networkRes;
        });
      })
    );
    return;
  }

  // Navigation inside /apps/purchasing/: ALWAYS network-only (never cache authenticated HTML).
  // Serve static offline.html ONLY when network fails completely.
  if (request.mode === "navigate" && url.pathname.startsWith("/apps/purchasing")) {
    event.respondWith(
      fetch(request).catch(async () => {
        const cachedOffline = await caches.match(OFFLINE_URL);
        if (cachedOffline) return cachedOffline;
        return new Response("Không có kết nối mạng. Vui lòng thử lại.", {
          status: 503,
          headers: { "Content-Type": "text/plain; charset=utf-8" },
        });
      })
    );
  }
});
