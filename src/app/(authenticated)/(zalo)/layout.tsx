import { AppShell } from "@/components/app-shell/app-shell";

// Unified OA shell. Pages and actions independently check permissions.
export default function ZaloLayout({ children }: { children: React.ReactNode }) {
  return <AppShell app="zalo">{children}</AppShell>;
}
