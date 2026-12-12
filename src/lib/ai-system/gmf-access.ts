import { resolveOaIdentity, type IdentityStore } from "./identity.ts";
import { toolAccess } from "./policy.ts";
import type { SystemToolDefinition } from "./types.ts";

/** Owner-approved GMF policy: authorize the signed sender, not other readers. */
export async function senderGmfAccess(store: IdentityStore, senderId: string, tools: readonly SystemToolDefinition<unknown>[], shopsOf: (userId: string) => Promise<string[]>) {
  const identity = await resolveOaIdentity(store, senderId);
  if (identity.status !== "resolved") return { toolNames: [] as string[], shopIds: [] as string[] };
  const actor = identity.actor;
  const toolNames = tools.filter((t) => toolAccess(t, actor, "private").allowed).map((t) => t.name);
  const shopIds = toolNames.length ? [...new Set(await shopsOf(actor.userId))] : [];
  return { toolNames, shopIds };
}
