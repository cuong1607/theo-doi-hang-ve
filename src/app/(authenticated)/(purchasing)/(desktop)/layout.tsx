import { AppShell } from "@/components/app-shell/app-shell";

export default function PurchasingDesktopLayout({ children }: { children: React.ReactNode }) {
  return <AppShell app="purchasing">{children}</AppShell>;
}
