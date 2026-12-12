import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { oaHistoryFilter } from "./oa-history-scope.ts";

/** Only the authenticated session user's OA conversations; no Personal history. */
export async function ownOaConversations(userId: string) {
  const db = createAdminClient();
  const links = await db.from("zalo_user_links").select("zalo_user_id, linked_at")
    .eq("internal_user_id", userId).eq("status", "active");
  if (links.error) throw new Error("Không tải được liên kết OA của bạn.");
  if (!links.data?.length) return [];
  const { data, error } = await db.from("ai_conversations")
    .select("id, external_user_id").eq("channel", "zalo").eq("internal_user_id", userId)
    .or(links.data.flatMap((l) => [`external_user_id.eq.${l.zalo_user_id}`, `external_user_id.like.gmf:*:${l.zalo_user_id}`]).join(",")).limit(50);
  if (error) throw new Error("Không tải được hội thoại OA của bạn.");
  return (data ?? []).map((r) => ({ id: String(r.id), linkedAt: String(links.data!.find((l) => l.zalo_user_id === String(r.external_user_id).split(":").at(-1))!.linked_at) }));
}

export async function ownOaHistory(userId: string) {
  const scopes = await ownOaConversations(userId);
  if (!scopes.length) return [];
  const filter = oaHistoryFilter(scopes);
  const { data, error } = await createAdminClient().from("ai_messages")
    .select("id, direction, text, processing_status, created_at")
    .eq("channel", "zalo").or(filter)
    .order("created_at", { ascending: false }).limit(100);
  if (error) throw new Error("Không tải được lịch sử OA của bạn.");
  return (data ?? []) as Array<{ id: string; direction: string; text: string; processing_status: string; created_at: string }>;
}

export async function ownOaLinks(userId: string) {
  const { data, error } = await createAdminClient().from("zalo_user_links")
    .select("id, status").eq("internal_user_id", userId);
  if (error) throw new Error("Không tải được trạng thái liên kết OA.");
  return data ?? [];
}
