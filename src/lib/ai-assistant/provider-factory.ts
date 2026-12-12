import type { AiConfig } from "./config.ts";
import { FakeAiProvider, type FakeScript } from "./fake-provider.ts";
import { GeminiProvider } from "./gemini-provider.ts";
import { OpenAiProvider } from "./openai-provider.ts";

/** Called only by server wiring; never pass env or keys to a Client Component. */
export function createTextProvider(config: AiConfig, script: FakeScript) {
  if (config.provider === "fake") return new FakeAiProvider(script, "fake-demo");
  if (config.provider === "openai") return new OpenAiProvider({ apiKey: process.env.OPENAI_API_KEY, model: config.model, baseUrl: config.openaiBaseUrl });
  return new GeminiProvider({ apiKey: process.env.GEMINI_API_KEY, model: config.model, baseUrl: config.geminiBaseUrl });
}
