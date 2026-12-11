// One public home for all OA operations. Old URLs keep working as aliases.
export const ZALO_OA_REDIRECTS = [
  { source: "/settings/notifications", destination: "/apps/zalo/notifications", permanent: false },
  { source: "/settings/zalo-agent", destination: "/apps/zalo/access", permanent: false },
  { source: "/apps/accounting/assistant", destination: "/apps/zalo/assistant", permanent: false },
  { source: "/apps/shopee/ai", destination: "/apps/zalo/assistant", permanent: false },
  { source: "/apps/zalo/personal/:path*", destination: "/apps/zalo", permanent: false },
];

export function isRetiredPersonalApi(path: string): boolean {
  return ["/api/zalo-personal", "/api/internal/zalo-personal"].some((prefix) => path === prefix || path.startsWith(`${prefix}/`))
    || path === "/api/internal/ai-tasks/tick";
}
