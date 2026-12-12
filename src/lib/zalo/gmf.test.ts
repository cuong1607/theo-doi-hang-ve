import assert from "node:assert/strict";
import { test } from "node:test";
import { verifySoleGmfGroup, sendGmfText } from "./gmf.ts";
import { senderGmfAccess } from "../ai-system/gmf-access.ts";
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

test("GMF accepts only the sole enabled group and never reads member information", async () => {
  let calls = 0;
  await verifySoleGmfGroup("token", groupId, async (url) => {
    calls++;
    assert.ok(String(url).includes("getgroupsofoa"));
    return audienceFetch()(url);
  });
  assert.equal(calls, 1);
  await assert.rejects(verifySoleGmfGroup("token", "another", audienceFetch()));
  await assert.rejects(verifySoleGmfGroup("token", groupId, audienceFetch({ total: 2 })));
  await assert.rejects(verifySoleGmfGroup("token", groupId, audienceFetch({ status: "disabled" })));
  await assert.rejects(verifySoleGmfGroup("token", groupId, async () => Response.json({ error: -501 })));
});

const A = "00000000-0000-0000-0000-000000000001";
function identityStore(role = "admin", active = true, linked = true): IdentityStore {
  return {
    oaLink: async (id: string) => { assert.equal(id, "111"); return linked ? { internalUserId: A } : null; },
    profile: async () => ({ role, active }),
  } as IdentityStore;
}

test("GMF uses only the signed sender's role and shops, independent of other members", async () => {
  const registry = createDefaultRegistry();
  const access = await senderGmfAccess(identityStore(), "111", registry.list(), async (id) => { assert.equal(id, A); return ["s1", "s2"]; });
  assert.deepEqual(access.shopIds, ["s1", "s2"]);
  assert.ok(access.toolNames.includes("get_supplier_payables"));
  for (const tool of registry.list()) assert.equal(toolAccess(tool, { userId: A, role: "admin", active: true }, "group", access.toolNames).allowed, toolAccess(tool, { userId: A, role: "admin", active: true }, "private").allowed);
  for (const store of [identityStore("admin", true, false), identityStore("admin", false), identityStore("viewer")]) {
    assert.deepEqual(await senderGmfAccess(store, "111", registry.list(), async () => { throw new Error("must not read shops"); }), { toolNames: [], shopIds: [] });
  }
  const staff = await senderGmfAccess(identityStore("staff"), "111", registry.list(), async () => ["s3"]);
  for (const name of staff.toolNames) assert.equal(toolAccess(registry.get(name)!, { userId: A, role: "staff", active: true }, "private").allowed, true);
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
