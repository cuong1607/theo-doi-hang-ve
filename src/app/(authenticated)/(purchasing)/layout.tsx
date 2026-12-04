// PHASE 06: Purchasing route group root.
// Desktop admin routes live in `(desktop)` (AppShell with sidebar);
// Mobile PWA route `/apps/purchasing/mobile` lives in `(mobile)` (PurchasingMobileShell, no desktop sidebar).
export default function PurchasingRootLayout({ children }: { children: React.ReactNode }) {
  return children;
}
