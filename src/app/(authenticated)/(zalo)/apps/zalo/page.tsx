import Link from "next/link";
import { ArrowRight, Bell, Bot, Link2, MessagesSquare } from "lucide-react";
import { requirePermission } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getZaloConnectionStatus } from "@/lib/zalo/token";
import { getZaloWebhookConfig } from "@/lib/zalo/webhook-handler";
import { ownOaLinks } from "@/lib/zalo/oa-dashboard";
import { getSystemAssistantConfig } from "@/lib/ai-system/config";
import { PageContainer, PageHeader } from "@/components/patterns/page-header";
import { Callout } from "@/components/patterns/callout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/patterns/status-badge";

export const dynamic = "force-dynamic";
export const metadata = { title: "Zalo OA" };

export default async function ZaloOaPage() {
  const auth = await requirePermission("app:zalo");
  const [connection, links] = await Promise.all([getZaloConnectionStatus(), ownOaLinks(auth.user.id)]);
  const linked = links.some((l) => l.status === "active");
  const ready = getZaloWebhookConfig().enabled && getSystemAssistantConfig().oaEnabled;
  const entries = [
    { title: "Trợ lý nghiệp vụ", description: "Nhắn cho OA để hỏi hàng về, hàng còn thiếu, công nợ, hóa đơn, thanh toán và Shopee.", href: "/apps/zalo/assistant", icon: Bot },
    { title: "Liên kết & quyền truy cập", description: "Liên kết Zalo của bạn với tài khoản hệ thống và xem phạm vi dữ liệu được hỏi.", href: "/apps/zalo/access", icon: Link2 },
    { title: "Lịch sử hỏi đáp", description: "Xem câu hỏi, câu trả lời và trạng thái xử lý của chính bạn trên OA.", href: "/apps/zalo/history", icon: MessagesSquare },
    ...(hasPermission(auth.profile.role, "notification:manage") ? [{ title: "Kết nối & báo cáo", description: "Quản lý OA, người nhận báo cáo, thông báo hàng về, thanh toán và lịch sử gửi.", href: "/apps/zalo/notifications", icon: Bell }] : []),
  ];
  return <PageContainer>
    <PageHeader title="Zalo OA" description="Một nơi cho trợ lý nghiệp vụ, báo cáo và thông báo. Bạn đặt câu hỏi trong cuộc trò chuyện với Official Account trên Zalo." />
    <div className="grid gap-4 sm:grid-cols-3">
      {[{ title: "Kết nối OA", ok: connection.connected && connection.tokenStatus === "valid", text: connection.connected ? connection.tokenStatus === "valid" ? "Đang kết nối" : "Cần kiểm tra kết nối" : "Chưa kết nối" }, { title: "Hỏi đáp trên OA", ok: ready, text: ready ? "Đã bật" : "Chưa bật" }, { title: "Tài khoản của bạn", ok: linked, text: linked ? "Đã liên kết" : "Chưa liên kết" }].map((s) => <Card key={s.title}><CardHeader><CardTitle className="text-sm">{s.title}</CardTitle></CardHeader><CardContent><StatusBadge tone={s.ok ? "success" : "warning"}>{s.text}</StatusBadge></CardContent></Card>)}
    </div>
    {!linked && <Callout tone="info" title="Liên kết tài khoản trước khi hỏi dữ liệu"><Link href="/apps/zalo/access" className="underline">Tạo mã liên kết</Link>, sau đó gửi mã cho OA trong Zalo. Người chưa liên kết không được xem số liệu nội bộ.</Callout>}
    <div className="grid gap-4 md:grid-cols-2">{entries.map((e) => <Link key={e.href} href={e.href} className="group rounded-xl border bg-card p-5 transition-colors hover:bg-accent/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><div className="mb-3 flex items-center justify-between"><e.icon className="size-6 text-primary" /><ArrowRight className="size-4 text-muted-foreground group-hover:text-primary" /></div><h2 className="font-semibold">{e.title}</h2><p className="mt-2 text-sm text-muted-foreground">{e.description}</p></Link>)}</div>
  </PageContainer>;
}
