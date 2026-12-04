import type { Metadata, Viewport } from "next";

import { PurchasingMobileShell } from "@/components/purchasing/mobile/mobile-shell";

export const metadata: Metadata = {
  title: "Gọi hàng",
  description: "Ứng dụng gọi hàng nhanh, sinh text và chia sẻ ảnh gọi hàng sang Zalo.",
  manifest: "/apps/purchasing/manifest.webmanifest",
  appleWebApp: {
    capable: true,
    statusBarStyle: "default",
    title: "Gọi hàng",
  },
  icons: {
    icon: [
      { url: "/icons/purchasing/icon-192.png", sizes: "192x192", type: "image/png" },
      { url: "/icons/purchasing/icon-512.png", sizes: "512x512", type: "image/png" },
    ],
    apple: [
      { url: "/icons/purchasing/apple-touch-icon-180.png", sizes: "180x180", type: "image/png" },
    ],
  },
};

export const viewport: Viewport = {
  themeColor: "#a82450",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function PurchasingMobileLayout({ children }: { children: React.ReactNode }) {
  return <PurchasingMobileShell>{children}</PurchasingMobileShell>;
}
