import { test } from "node:test";
import assert from "node:assert/strict";
import { ZALO_OA_REDIRECTS, isRetiredPersonalApi } from "./oa-navigation.ts";
import { oaHistoryFilter } from "./oa-history-scope.ts";
import { getSystemAssistantConfig } from "../ai-system/config.ts";
import { rulesPlan } from "../ai-system/planner.ts";

test("one OA module keeps old links as aliases and stops personal ingestion/replies", () => {
  assert.equal(ZALO_OA_REDIRECTS.find((r) => r.source === "/settings/notifications")?.destination, "/apps/zalo/notifications");
  assert.equal(ZALO_OA_REDIRECTS.find((r) => r.source === "/apps/accounting/assistant")?.destination, "/apps/zalo/assistant");
  assert.equal(ZALO_OA_REDIRECTS.find((r) => r.source === "/apps/zalo/personal/:path*")?.destination, "/apps/zalo");
  for (const path of ["/api/zalo-personal/connections", "/api/internal/zalo-personal/events", "/api/internal/zalo-personal/reply/tick", "/api/internal/ai-tasks/tick"]) assert.ok(isRetiredPersonalApi(path));
  for (const path of ["/api/zalo/webhook", "/api/zalo/oauth/start", "/api/notifications/test-all", "/api/internal/shopee/sync-worker", "/api/zalo-personal-other"]) assert.equal(isRetiredPersonalApi(path), false);
});

test("existing OA switch enables its system assistant while explicit disabled remains disabled", () => {
  assert.equal(getSystemAssistantConfig({ ZALO_CONVERSATION_ENABLED: "true" }).oaEnabled, true);
  assert.equal(getSystemAssistantConfig({ ZALO_CONVERSATION_ENABLED: "true", AI_SYSTEM_OA_ENABLED: "false" }).oaEnabled, false);
  assert.equal(getSystemAssistantConfig({}).oaEnabled, false);
});

test("NCC invoices are never mistaken for retired Shopee order listings", () => {
  for (const q of ["Hóa đơn nào chưa thanh toán?", "Danh sách hóa đơn chưa trả", "Mã hóa đơn HD-001 đã trả chưa?"]) {
    const p = rulesPlan(q, new Date());
    assert.equal(p.kind, "call");
    if (p.kind === "call") assert.ok(p.calls.some((c) => c.tool === "get_invoices"));
  }
  assert.equal(rulesPlan("Danh sách đơn Shopee", new Date()).kind, "unsupported");
});

test("OA history always applies each link's start time; malformed scope fails closed", () => {
  const id = "00000000-0000-0000-0000-000000000001";
  const f = oaHistoryFilter([{ id, linkedAt: "2026-12-11T10:00:00+07:00" }]);
  assert.ok(f.includes(`conversation_id.eq.${id}`) && f.includes("created_at.gte.2026-12-11T03:00:00.000Z"));
  assert.throws(() => oaHistoryFilter([]));
  assert.throws(() => oaHistoryFilter([{ id: "1),internal_user_id.neq.none", linkedAt: "2026-12-11" }]));
  assert.throws(() => oaHistoryFilter([{ id, linkedAt: "not-a-date" }]));
});
