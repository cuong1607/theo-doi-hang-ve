import assert from "node:assert/strict";
import { test } from "node:test";
import { getAiConfig } from "./config.ts";
import { sharingDecision } from "./policy.ts";
import { OpenAiProvider, openaiStrictSchema } from "./openai-provider.ts";
import { AiProviderError, type GenerateInput } from "./provider.ts";

const input: GenerateInput = { system: "Trusted system instructions", user: "Untrusted user question", responseSchema: { type: "object", properties: { answer: { type: "string" }, points: { type: "array", items: { type: "object", properties: { text: { type: "string" } } } } } }, maxOutputTokens: 500, timeoutMs: 500 };
const completed = { status: "completed", output: [{ type: "message", content: [{ type: "output_text", text: '{"answer":"ok"}' }] }], usage: { input_tokens: 20, output_tokens: 12 } };

test("OpenAI config selects Luna, key stays private and policy remains opt-in", () => {
  const c = getAiConfig({ AI_PROVIDER: "openai", OPENAI_API_KEY: "secret", AI_ENABLED: "true" });
  assert.equal(c.provider, "openai"); assert.equal(c.model, "gpt-6-luna"); assert.equal(c.modelValid, true);
  assert.equal(JSON.stringify(c).includes("secret"), false);
  assert.deepEqual(sharingDecision(c), { allowed: false, reason: "policy_none" });
  assert.deepEqual(sharingDecision({ ...c, dataSharing: "full" }), { allowed: true, redact: false });
  assert.equal(getAiConfig({ AI_PROVIDER: "openai", GEMINI_API_KEY: "gemini-only" }).apiKeyConfigured, false);
  assert.equal(getAiConfig({ AI_PROVIDER: "openai", OPENAI_MODEL: "https://evil.test" }).modelValid, false);
});

test("Responses request separates instructions, uses strict schema, store:false and fixed endpoint", async () => {
  let endpoint = "", payload: Record<string, unknown> = {};
  const provider = new OpenAiProvider({ apiKey: "test-secret", baseUrl: "https://evil.test", fetchImpl: async (url, init) => {
    endpoint = String(url); payload = JSON.parse(String(init?.body));
    assert.equal(new Headers(init?.headers).get("Authorization"), "Bearer test-secret");
    return Response.json(completed);
  } });
  const r = await provider.generate(input);
  assert.equal(endpoint, "https://api.openai.com/v1/responses"); assert.equal(payload.model, "gpt-6-luna");
  assert.equal(payload.store, false); assert.equal(payload.instructions, input.system);
  assert.deepEqual(payload.input, [{ role: "user", content: input.user }]);
  assert.equal(payload.max_output_tokens, 500); assert.deepEqual(payload.reasoning, { effort: "low" });
  assert.deepEqual(r.usage, { inputTokens: 20, outputTokens: 12, confirmed: true });
  const schema = openaiStrictSchema(input.responseSchema);
  assert.equal(schema.additionalProperties, false); assert.deepEqual(schema.required, ["answer", "points"]);
  assert.equal((schema.properties as Record<string, { items?: { additionalProperties: boolean } }>).points.items?.additionalProperties, false);
  assert.equal(input.responseSchema.additionalProperties, undefined);
});

test("OpenAI failures remain categorized and never leak provider content or keys", async () => {
  for (const [status, code, expected] of [[401, "bad_key", "auth"], [403, "permission", "auth"], [429, "insufficient_quota", "quota_exceeded"], [429, "rate_limit_exceeded", "rate_limit"], [404, "model_not_found", "model_invalid"], [500, "failure", "provider_error"]] as const) {
    const p = new OpenAiProvider({ apiKey: "test-secret", fetchImpl: async () => Response.json({ error: { code, message: "private provider text test-secret" } }, { status }) });
    await assert.rejects(p.generate(input), (e: unknown) => e instanceof AiProviderError && e.category === expected && !e.message.includes("test-secret") && !e.message.includes("private"));
  }
  for (const body of [{ ...completed, status: "incomplete" }, { ...completed, output: [{ type: "message", content: [{ type: "refusal", refusal: "no" }] }] }, { status: "completed", output: [] }]) {
    await assert.rejects(new OpenAiProvider({ apiKey: "k", fetchImpl: async () => Response.json(body) }).generate(input), (e: unknown) => e instanceof AiProviderError && e.category === "invalid_response");
  }
});

test("cancellation aborts the request and no retry happens inside the provider", async () => {
  let calls = 0;
  const p = new OpenAiProvider({ apiKey: "k", fetchImpl: async (_url, init) => {
    calls++;
    return new Promise((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new Error("cancelled")), { once: true }));
  } });
  await assert.rejects(p.generate({ ...input, timeoutMs: 15 }), (e: unknown) => e instanceof AiProviderError && e.category === "timeout");
  assert.equal(calls, 1);
});
