import type { NextConfig } from "next";
import { ZALO_OA_REDIRECTS } from "./src/lib/zalo/oa-navigation.ts";

const nextConfig: NextConfig = {
  // Native image processing (used by Purchasing thumbnails & Phase 05 image renderer).
  serverExternalPackages: ["sharp", "@resvg/resvg-js"],
  outputFileTracingIncludes: {
    "/api/purchasing/generate-images": ["./src/lib/purchasing/image-generator/fonts/**/*"],
  },
  // Dev-only: lets a Cloudflare quick tunnel reach `next dev` (Shopee
  // sandbox OAuth rejects localhost redirect URLs). Ignored in production.
  allowedDevOrigins: ["*.trycloudflare.com"],
  // APP-SHELL-1 aliases: the long-term /apps/<app> URLs for apps whose landing
  // is an existing page (docs/app-shell-architecture.md). Temporary (307), so
  // the targets can move later without stale browser caches. The proxy still
  // runs its auth check on the target.
  async headers() {
    return [
      {
        source: "/apps/purchasing/sw.js",
        headers: [
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Service-Worker-Allowed", value: "/apps/purchasing/" },
          { key: "X-Content-Type-Options", value: "nosniff" },
        ],
      },
      {
        source: "/apps/purchasing/manifest.webmanifest",
        headers: [
          { key: "Content-Type", value: "application/manifest+json; charset=utf-8" },
          { key: "Cache-Control", value: "public, max-age=3600" },
        ],
      },
    ];
  },
  async redirects() {
    return [
      ...ZALO_OA_REDIRECTS,
      { source: "/apps/accounting", destination: "/dashboard", permanent: false },
      { source: "/apps/system", destination: "/users", permanent: false },
    ];
  },
};

export default nextConfig;
