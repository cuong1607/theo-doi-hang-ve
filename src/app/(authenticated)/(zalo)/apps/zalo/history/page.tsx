import { requirePermission } from "@/lib/auth/session";
import { ownOaHistory } from "@/lib/zalo/oa-dashboard";
import { formatDateTime } from "@/lib/ui/format";
import { PageContainer, PageHeader } from "@/components/patterns/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { StatusBadge } from "@/components/patterns/status-badge";

export const dynamic = "force-dynamic";
export const metadata = { title: "Lịch sử hỏi đáp OA" };
const labels: Record<string, string> = { pending: "Đang xử lý", replied: "Đã trả lời", sent: "Đã gửi", ignored: "Bỏ qua", failed: "Thất bại" };

export default async function OaHistoryPage() {
  const auth = await requirePermission("ai_system:use");
  const rows = await ownOaHistory(auth.user.id);
  return <PageContainer>
    <PageHeader title="Lịch sử hỏi đáp OA" description="100 tin gần nhất trong hội thoại OA đã liên kết với tài khoản của bạn. Tin từ Zalo cá nhân được giữ riêng, không chuyển vào đây." />
    {!rows.length && <Card><CardContent className="py-8 text-center text-sm text-muted-foreground">Chưa có hội thoại OA của bạn. Liên kết tài khoản rồi gửi câu hỏi cho OA trong Zalo.</CardContent></Card>}
    {rows.map((r) => <Card key={r.id}><CardHeader className="flex-row items-center justify-between gap-3"><div><CardTitle className="text-sm">{r.direction === "inbound" ? "Câu hỏi trên OA" : "Trả lời từ OA"}</CardTitle><p className="mt-1 text-xs text-muted-foreground">{formatDateTime(r.created_at)}</p></div><StatusBadge tone={r.processing_status === "failed" ? "danger" : r.processing_status === "pending" ? "warning" : "neutral"}>{labels[r.processing_status] ?? "Đã ghi nhận"}</StatusBadge></CardHeader><CardContent><p className="whitespace-pre-wrap break-words text-sm">{r.text}</p></CardContent></Card>)}
  </PageContainer>;
}
