import { hasPermission } from "../auth/permissions.ts";
import { resolveOaIdentity, type IdentityStore } from "./identity.ts";
import { toolAccess } from "./policy.ts";
import type { SystemToolDefinition } from "./types.ts";

/** Business data may be shared only when EVERY group member is linked and allowed. */
export async function sharedGmfAccess(store: IdentityStore, members: string[], senderId: string, tools: readonly SystemToolDefinition<unknown>[], shopsOf: (userId: string) => Promise<string[]>) {
  // Missing membership never becomes permission to query internal reports.
  if (!members.length) return { toolNames: [] as string[], shopIds: [] as string[] };
  if (!members.includes(senderId)) throw new Error("gmf_sender_not_member");
  const identities = await Promise.all(members.map((id) => resolveOaIdentity(store, id)));
  if (identities.some((i) => i.status !== "resolved" || !hasPermission(i.actor.role, "ai_system:use"))) return { toolNames: [] as string[], shopIds: [] as string[] };
  const actors = identities.map((i) => { if (i.status !== "resolved") throw new Error("gmf_unlinked"); return i.actor; });
  const shops = await Promise.all(actors.map((a) => shopsOf(a.userId)));
  const common = [...new Set(shops[0] ?? [])].filter((id) => shops.every((ids) => ids.includes(id)));
  const toolNames = tools.filter((t) => actors.every((a) => toolAccess(t, a, "private").allowed) && (t.module !== "shopee" || (common.length > 0 && actors.every((a) => a.role === "admin")))).map((t) => t.name);
  return { toolNames, shopIds: common };
}
