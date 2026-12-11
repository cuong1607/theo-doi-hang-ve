import { requirePermission } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { createAdminClient } from "@/lib/supabase/admin";
import { getZaloWebhookConfig } from "@/lib/zalo/webhook-handler";
import { getSystemAssistantConfig } from "@/lib/ai-system/config";
import { Callout } from "@/components/patterns/callout";
import { PageContainer, PageHeader } from "@/components/patterns/page-header";
import { ZaloAgentPanel } from "./zalo-agent-panel";

export const dynamic = "force-dynamic";
export const metadata = { title: "Liên kết & quyền truy cập OA" };

export default async function OaAccessPage() {
  const auth = await requirePermission("ai_system:use");
  const db = createAdminClient();
  const canManageShops = hasPermission(auth.profile.role, "integration:manage");
  const [linkResult, accessResult] = await Promise.all([
    db.from("zalo_user_links").select("id, zalo_user_id, status, linked_at").eq("internal_user_id", auth.user.id).order("linked_at", { ascending: false }),
    db.from("ai_user_shop_access").select("shop_id").eq("internal_user_id", auth.user.id),
  ]);
  if (linkResult.error || accessResult.error) throw new Error("Không tải được quyền truy cập OA.");
  const ids = (accessResult.data ?? []).map((a) => String(a.shop_id));
  let shops: Array<{ id: string; shop_name: string }> = [];
  if (canManageShops || ids.length) {
    let q = db.from("shops").select("id, shop_name").eq("channel", "shopee").eq("is_active", true).order("shop_name");
    if (!canManageShops) q = q.in("id", ids);
    const result = await q;
    if (result.error) throw new Error("Không tải được danh sách shop được phép.");
    shops = result.data ?? [];
  }
  const ready = getZaloWebhookConfig().enabled && getSystemAssistantConfig().oaEnabled;
  return <PageContainer>
    <PageHeader title="Liên kết & quyền truy cập OA" description="Liên kết Zalo của bạn để hỏi dữ liệu nghiệp vụ theo quyền tài khoản hệ thống. Liên kết hiện có được giữ nguyên." />
    <Callout tone={ready ? "info" : "warning"} title={ready ? "OA sẵn sàng nhận câu hỏi" : "Hỏi đáp OA chưa bật"}>Hàng về, hóa đơn, công nợ và thanh toán dùng quyền nghiệp vụ hiện có. Dữ liệu Shopee chỉ trả lời cho shop được cấp quyền.</Callout>
    <ZaloAgentPanel links={(linkResult.data ?? []).map((l) => ({ id: String(l.id), zaloUserId: `…${String(l.zalo_user_id).slice(-4)}`, status: String(l.status), linkedAt: String(l.linked_at) }))} shops={shops.map((s) => ({ id: s.id, name: s.shop_name }))} grantedShopIds={ids} canManageShops={canManageShops} />
  </PageContainer>;
}
