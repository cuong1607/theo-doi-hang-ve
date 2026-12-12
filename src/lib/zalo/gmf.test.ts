import assert from "node:assert/strict";
import { test } from "node:test";
import { soleGmfAudience, sendGmfText } from "./gmf.ts";
import { sharedGmfAccess } from "../ai-system/gmf-access.ts";
import { toolAccess } from "../ai-system/policy.ts";
import { createDefaultRegistry } from "../ai-system/tools/index.ts";
import type { IdentityStore } from "../ai-system/identity.ts";
import { handleZaloWebhookRequest, SenderRateLimiter } from "./webhook-handler.ts";
import { zaloWebhookMac } from "./webhook.ts";
import type { IncomingMessage, AcceptedMessage } from "../conversation/service.ts";

const groupId = "f414c8f76fa586fbdfb4";
const oaId = "123456";
function audienceFetch(over: { total?: number; members?: unknown[]; memberTotal?: number; status?: string } = {}): typeof fetch {
  return async (url) => Response.json({ error: 0, data: String(url).includes("getgroupsofoa")
    ? { total: over.total ?? 1, groups: [{ group_id: groupId, status: over.status ?? "enabled" }] }
    : { total: over.memberTotal ?? 3, members: over.members ?? [{ oa_id: oaId }, { user_id: "111" }, { user_id: "222" }] } });
}

test("GMF accepts only the sole enabled group with a complete membership list", async () => {
  assert.deepEqual(await soleGmfAudience("token", groupId, oaId, audienceFetch()), ["111", "222"]);
  await assert.rejects(soleGmfAudience("token", "another", oaId, audienceFetch()));
  await assert.rejects(soleGmfAudience("token", groupId, oaId, audienceFetch({ total: 2 })));
  await assert.rejects(soleGmfAudience("token", groupId, oaId, audienceFetch({ status: "disabled" })));
  await assert.rejects(soleGmfAudience("token", groupId, oaId, audienceFetch({ memberTotal: 101 })));
  await assert.rejects(soleGmfAudience("token", groupId, oaId, audienceFetch({ members: [{ oa_id: "untrusted-oa" }], memberTotal: 1 })));
});

const A = "00000000-0000-0000-0000-000000000001", B = "00000000-0000-0000-0000-000000000002";
test("restricted GMF member reads allow knowledge only and never grant business access", async () => {
  const restricted: typeof fetch = async (url) => String(url).includes("getgroupsofoa")
    ? audienceFetch()(url) : Response.json({ error: -501, message: "Restricted" });
  const members = await soleGmfAudience("token", groupId, oaId, restricted);
  assert.deepEqual(members, []);
  const registry = createDefaultRegistry();
  const access = await sharedGmfAccess({} as IdentityStore, members, "111", registry.list(), async () => { throw new Error("must not read grants"); });
  assert.deepEqual(access, { toolNames: [], shopIds: [] });
  const actor = { userId: A, role: "admin" as const, active: true };
  for (const tool of registry.list()) assert.equal(toolAccess(tool, actor, "group", access.toolNames).allowed, tool.sensitivity === "knowledge");
  // A restriction/error before verifying the sole group still fails closed.
  await assert.rejects(soleGmfAudience("token", "wrong-group", oaId, restricted));
  await assert.rejects(soleGmfAudience("token", groupId, oaId, async () => Response.json({ error: -501 })));
});
function identityStore(over: { unlinked?: boolean; roleB?: string; active?: boolean } = {}): IdentityStore {
  return { oaLink: async (id: string) => id === "111" ? { internalUserId: A } : over.unlinked ? null : { internalUserId: B }, profile: async (id: string) => ({ role: id === A ? "admin" : over.roleB ?? "admin", active: over.active ?? true }) } as IdentityStore;
}

test("GMF report access is the intersection of all roles and all shop grants", async () => {
  const registry = createDefaultRegistry(), debt = registry.get("get_supplier_payables")!;
  const access = await sharedGmfAccess(identityStore(), ["111", "222"], "111", registry.list(), async (id) => id === A ? ["s1", "s2"] : ["s2", "s3"]);
  assert.deepEqual(access.shopIds, ["s2"]); assert.ok(access.toolNames.includes("get_supplier_payables"));
  assert.equal(toolAccess(debt, { userId: A, role: "admin", active: true }, "group").allowed, false);
  assert.equal(toolAccess(debt, { userId: A, role: "admin", active: true }, "group", access.toolNames).allowed, true);
  for (const store of [identityStore({ unlinked: true }), identityStore({ roleB: "viewer" }), identityStore({ active: false })]) {
    assert.deepEqual(await sharedGmfAccess(store, ["111", "222"], "111", registry.list(), async () => ["s1"]), { toolNames: [], shopIds: [] });
  }
  const staff = await sharedGmfAccess(identityStore({ roleB: "staff" }), ["111", "222"], "111", registry.list(), async () => ["s1"]);
  assert.ok(!staff.toolNames.some((t) => t.startsWith("get_shopee") || t === "get_top_selling_products"));
  await assert.rejects(sharedGmfAccess(identityStore(), ["111"], "333", registry.list(), async () => []));
});

test("GMF transport sends only to a group recipient and never logs token content", async () => {
  let payload;
  const sent = await sendGmfText("secret", groupId, "📦 Báo cáo", async (url, init) => {
    assert.equal(String(url), "https://openapi.zalo.me/v3.0/oa/group/message");
    payload = JSON.parse(String(init?.body));
    return Response.json({ error: 0, data: { message_id: "sent1" } });
  });
  assert.deepEqual(payload, { recipient: { group_id: groupId }, message: { text: "📦 Báo cáo" } });
  assert.deepEqual(sent, { ok: true, providerMessageId: "sent1" });
  assert.equal((await sendGmfText("secret", groupId, "a".repeat(1901))).ok, false);
});

test("signed GMF webhook requires an explicit trigger, checks OA and ignores bot echoes", async () => {
  const now = new Date(), appId = "123", secret = "test-secret";
  const received: IncomingMessage[] = [];
  const run = async (text: string, event = "user_send_group_text", enabled = true, targetOa = oaId) => {
    const rawBody = JSON.stringify({ app_id: appId, event_name: event, sender: { id: "111" }, recipient: { id: groupId }, oa_id: targetOa, message: { text, msg_id: "m1" }, timestamp: String(now.getTime()) });
    return handleZaloWebhookRequest({ rawBody, signatureHeader: `mac=${zaloWebhookMac(appId, rawBody, String(now.getTime()), secret)}`, config: { enabled: true, gmfEnabled: enabled, appId, oaId, oaSecretKey: secret }, now }, { limiter: new SenderRateLimiter(), accept: async (m) => { received.push(m); return { message: m } as AcceptedMessage; } });
  };
  for (const result of [await run("ordinary chat"), await run("/ai test", "oa_send_group_text"), await run("/ai test", "user_send_group_text", false), await run("/ai test", "user_send_group_text", true, "wrong-oa")]) assert.ok("ignored" in result.body);
  assert.equal(received.length, 0);
  assert.equal((await run("/ai Công nợ NCC")).status, 200);
  assert.equal(received[0]?.groupId, groupId); assert.equal(received[0]?.text, "Công nợ NCC");
  await run(`[@${oaId}] Hôm nay hàng về những gì?`);
  assert.equal(received[1]?.text, "Hôm nay hàng về những gì?");
});
