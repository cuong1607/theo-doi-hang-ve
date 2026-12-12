// OA webhook wiring: authenticated conversation store, unified assistant, OA sender.
import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { sendZaloTextMessage } from "@/lib/zalo/messages";
import { getValidZaloAccessToken } from "@/lib/zalo/token";
import { getZaloWebhookConfig } from "@/lib/zalo/webhook-handler";
import { soleGmfAudience, sendGmfText } from "@/lib/zalo/gmf";
import { sharedGmfAccess } from "../ai-system/gmf-access.ts";

import { DisabledProductAnalyst } from "../product-analyst/provider.ts";
import { getSystemAssistantDeps } from "../ai-system/server.ts";
import { answerThroughChannel, oaAdapter } from "../ai-system/channels.ts";
import type { ConversationDeps, OutboundSender } from "./service.ts";
import { SupabaseConversationStore } from "./supabase-store.ts";

/** Zalo implementation of the generic outbound abstraction (sendTextMessage). */
export const zaloOutboundSender: OutboundSender = {
  async sendText(externalUserId, text, groupId) {
    if (groupId) {
      if (!getZaloWebhookConfig().gmfEnabled) return { ok: false, errorCode: "gmf_disabled" };
      const token = await getValidZaloAccessToken();
      return token.ok ? sendGmfText(token.accessToken, groupId, text) : { ok: false, errorCode: token.error.errorCode };
    }
    const res = await sendZaloTextMessage({ recipientId: externalUserId, text: text.slice(0, 2000) });
    if (res.success) return { ok: true, providerMessageId: res.providerMessageId ?? null };
    console.warn(JSON.stringify({ source: "conversation", event: "send_failed", channel: "zalo", errorCode: res.errorCode ?? "unknown" }));
    return { ok: false, errorCode: res.errorCode ?? "unknown" };
  },
};

export function getConversationDeps(): ConversationDeps {
  // OA business questions use the shared read-only assistant, never the old analyst.
  return {
    store: new SupabaseConversationStore(createAdminClient()),
    sender: zaloOutboundSender,
    analyst: new DisabledProductAnalyst(),
    oaAssistant: async ({ zaloUserId, question, groupId, history }) => {
      const deps = getSystemAssistantDeps();
      let groupScope;
      if (groupId) {
        const cfg = getZaloWebhookConfig();
        if (!cfg.gmfEnabled || !cfg.oaId) throw new Error("gmf_disabled");
        const token = await getValidZaloAccessToken();
        if (!token.ok) throw new Error("gmf_token_missing");
        const members = await soleGmfAudience(token.accessToken, groupId, cfg.oaId);
        const access = await sharedGmfAccess(deps.identityStore, members, zaloUserId, deps.registry.list(), async (userId) => {
          const { data, error } = await deps.db.from("ai_user_shop_access").select("shop_id").eq("internal_user_id", userId);
          if (error) throw new Error("gmf_shop_access_unavailable");
          return (data ?? []).map((r) => String(r.shop_id));
        });
        groupScope = { groupId, ...access };
      }
      const result = await answerThroughChannel(oaAdapter, deps, { zaloUserId, groupScope, history }, question);
      return result.ok ? result.output.parts : ["Trợ lý nghiệp vụ trên OA chưa được bật. Vui lòng liên hệ quản trị viên."];
    },
  };
}
