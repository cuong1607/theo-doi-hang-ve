import Link from "next/link";
import { requirePermission } from "@/lib/auth/session";
import { getSystemAssistantConfig } from "@/lib/ai-system/config";
import { getZaloWebhookConfig } from "@/lib/zalo/webhook-handler";
import { getSystemAssistantDeps, systemUsageToday } from "@/lib/ai-system/server";
import { buildStatus } from "@/lib/ai-system/status";
import { PageContainer, PageHeader } from "@/components/patterns/page-header";
import { Callout } from "@/components/patterns/callout";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

export const dynamic = "force-dynamic";
export const metadata = { title: "Trợ lý nghiệp vụ trên Zalo OA" };

export default async function OaAssistantPage() {
  const auth = await requirePermission("ai_system:use");
  const deps = getSystemAssistantDeps();
  const status = buildStatus({ aiConfig: deps.aiConfig, config: deps.config, registry: deps.registry, actor: { userId: auth.user.id, role: auth.profile.role, active: true }, modelCallsToday: await systemUsageToday(deps, auth.user.id) });
  const enabled = getSystemAssistantConfig().oaEnabled && getZaloWebhookConfig().enabled;
  return <PageContainer>
    <PageHeader title="Trợ lý nghiệp vụ trên Zalo OA" description="Gửi câu hỏi trong Zalo và nhận câu trả lời ngay tại OA. Trang này quản lý và hướng dẫn sử dụng trợ lý." />
    <Callout tone={enabled ? "info" : "warning"} title={enabled ? "Hỏi đáp trên OA đã bật" : "Hỏi đáp trên OA chưa bật"}>Trợ lý chỉ đọc dữ liệu theo quyền tài khoản đã liên kết. Không tạo hóa đơn, thanh toán hay thay đổi quảng cáo.</Callout>
    <Callout tone="info" title="Báo cáo trực tiếp và phân tích AI">Các câu hỏi cơ bản về hàng về, công nợ, hóa đơn còn nợ, thanh toán, Shopee và định nghĩa chỉ số được hệ thống trả lời trực tiếp, không gọi API AI. Yêu cầu phân tích, so sánh, tìm nguyên nhân hoặc câu hỏi có chi tiết chưa nhận diện chắc mới dùng AI và tính vào hạn mức. Trong nhóm, /ai chỉ là cách gọi trợ lý, không ép dùng GPT.</Callout>
    <Callout tone={status.model.ready ? "info" : "warning"} title={`Mô hình: ${status.model.provider} · ${status.model.name ?? "chưa cấu hình"}`}>
      {status.model.ready ? "Cấu hình mô hình đã đủ; việc gọi AI còn theo chính sách dữ liệu và hạn mức." : "Chưa đủ cấu hình để gọi mô hình. Báo cáo theo quy tắc vẫn hoạt động."}
      {getZaloWebhookConfig().gmfEnabled ? " Trong nhóm GMF duy nhất, dùng /ai rồi nhập câu hỏi hoặc nhắc tên OA. Trợ lý kiểm tra tài khoản và quyền của người hỏi; câu trả lời hiển thị cho mọi thành viên trong nhóm." : " Hỏi đáp trong nhóm GMF chưa bật."}
    </Callout>
    <Card><CardHeader><CardTitle>Bắt đầu trong Zalo</CardTitle></CardHeader><CardContent><ol className="list-decimal space-y-3 pl-5 text-sm"><li>Mở <Link href="/apps/zalo/access" className="font-medium underline">Liên kết & quyền truy cập</Link> để tạo mã cho tài khoản của bạn.</li><li>Mở cuộc trò chuyện với OA đang kết nối trong Zalo, gửi <code>LINK &lt;mã&gt;</code>. Nếu đã liên kết thì bỏ qua bước này.</li><li>Nhắn câu hỏi nghiệp vụ. Câu trả lời được gửi về chính cuộc trò chuyện đó.</li></ol></CardContent></Card>
    <div className="grid gap-4 md:grid-cols-2">{status.tools.map((tool) => <Card key={tool.name}><CardHeader><CardTitle className="text-base">{tool.title}</CardTitle></CardHeader><CardContent><ul className="space-y-2 text-sm text-muted-foreground">{tool.examples.slice(0, 2).map((q) => <li key={q}>“{q}”</li>)}</ul></CardContent></Card>)}</div>
    <Callout tone="info" title="Dữ liệu và hạn mức">{status.dataToModel === "allowed" ? "Cách diễn đạt bằng AI được sử dụng trong phạm vi chính sách dữ liệu đã cho phép." : "Câu trả lời được tổng hợp trực tiếp từ số liệu hệ thống; dữ liệu nghiệp vụ chưa được gửi tới AI bên ngoài."} Hạn mức mô hình hôm nay: {status.usage.modelCallsToday}/{status.usage.perUserPerDay}. <Link href="/apps/zalo/history" className="underline">Xem lịch sử hỏi đáp trên OA</Link>.</Callout>
  </PageContainer>;
}
