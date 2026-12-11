// OA webhook wiring: authenticated conversation store, unified assistant, OA sender.
import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { sendZaloTextMessage } from "@/lib/zalo/messages";

import { DisabledProductAnalyst } from "../product-analyst/provider.ts";
import { getSystemAssistantDeps } from "../ai-system/server.ts";
import { answerThroughChannel, oaAdapter } from "../ai-system/channels.ts";
import type { ConversationDeps, OutboundSender } from "./service.ts";
import { SupabaseConversationStore } from "./supabase-store.ts";

/** Zalo implementation of the generic outbound abstraction (sendTextMessage). */
export const zaloOutboundSender: OutboundSender = {
  async sendText(externalUserId, text) {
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
    oaAssistant: async ({ zaloUserId, question }) => {
      const result = await answerThroughChannel(oaAdapter, getSystemAssistantDeps(), { zaloUserId }, question);
      return result.ok ? result.output.parts : ["Trợ lý nghiệp vụ trên OA chưa được bật. Vui lòng liên hệ quản trị viên."];
    },
  };
}
