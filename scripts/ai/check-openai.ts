// One bounded, stateless model probe. No database, OA sends or business data.
import { OpenAiProvider } from "../../src/lib/ai-assistant/openai-provider.ts";
import { AiProviderError } from "../../src/lib/ai-assistant/provider.ts";

try {
  const provider = new OpenAiProvider({ apiKey: process.env.OPENAI_API_KEY, model: process.env.OPENAI_MODEL ?? "gpt-6-luna" });
  const result = await provider.generate({ system: "Return the requested Vietnamese greeting as JSON.", user: "Chào người dùng nội bộ bằng một câu ngắn.", responseSchema: { type: "object", properties: { greeting: { type: "string" } }, required: ["greeting"] }, maxOutputTokens: 500, timeoutMs: 20_000 });
  const value = JSON.parse(result.text);
  if (typeof value.greeting !== "string" || !value.greeting.trim()) throw new AiProviderError("invalid_response", "invalid probe output");
  console.log(JSON.stringify({ ok: true, provider: provider.name, model: provider.model, usage: result.usage }));
} catch (error) {
  console.log(JSON.stringify({ ok: false, reason: error instanceof AiProviderError ? error.category : "invalid_response" }));
  process.exitCode = 1;
}
