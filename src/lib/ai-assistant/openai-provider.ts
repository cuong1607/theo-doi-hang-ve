import { localOnly } from "./config.ts";
import { AiProviderError, estimateTokens, type AiTextProvider, type GenerateInput, type GenerateResult } from "./provider.ts";

export const OPENAI_MODEL_PATTERN = /^gpt-[a-z0-9][a-z0-9.-]{1,62}$/;

/** OpenAI strict schemas require closed objects, recursively, including array items. */
export function openaiStrictSchema(schema: Record<string, unknown>): Record<string, unknown> {
  const copy = structuredClone(schema);
  function visit(value: unknown): void {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { value.forEach(visit); return; }
    const object = value as Record<string, unknown>;
    if (object.type === "object") {
      object.additionalProperties = false;
      object.required = Object.keys((object.properties ?? {}) as object);
    }
    Object.values(object).forEach(visit);
  }
  visit(copy);
  return copy;
}

/** Stateless Responses API, fixed production endpoint, bounded tokens and no SDK retries. */
export class OpenAiProvider implements AiTextProvider {
  readonly name = "openai";
  readonly model: string;
  private readonly apiKey: string;
  private readonly endpoint: string;
  private readonly fetchImpl: typeof fetch;

  constructor(opts: { apiKey?: string; model?: string | null; baseUrl?: string | null; fetchImpl?: typeof fetch }) {
    if (!opts.apiKey?.trim()) throw new AiProviderError("config_missing", "openai key missing");
    this.model = opts.model ?? "gpt-6-luna";
    if (!OPENAI_MODEL_PATTERN.test(this.model)) throw new AiProviderError("model_invalid", "openai model invalid");
    this.apiKey = opts.apiKey.trim();
    this.endpoint = `${localOnly(opts.baseUrl ?? undefined) ?? "https://api.openai.com"}/v1/responses`;
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async generate(input: GenerateInput): Promise<GenerateResult> {
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(), input.timeoutMs);
    const signal = input.signal ? AbortSignal.any([timeout.signal, input.signal]) : timeout.signal;
    try {
      const response = await this.fetchImpl(this.endpoint, {
        method: "POST", signal,
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${this.apiKey}` },
        body: JSON.stringify({ model: this.model, store: false,
          instructions: input.system, input: [{ role: "user", content: input.user }],
          reasoning: { effort: "low" }, max_output_tokens: input.maxOutputTokens,
          text: { format: { type: "json_schema", name: "assistant_response", strict: true, schema: openaiStrictSchema(input.responseSchema) } },
        }),
      });
      // Never propagate provider text, request body or credentials into error logs.
      const body = await response.json().catch(() => null) as {
        error?: { code?: string }; status?: string; output?: Array<{ type?: string; content?: Array<{ type?: string; text?: string }> }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      } | null;
      if (!response.ok) {
        if ([401, 403].includes(response.status)) throw new AiProviderError("auth", "openai auth");
        if (response.status === 429) throw new AiProviderError(body?.error?.code === "insufficient_quota" ? "quota_exceeded" : "rate_limit", "openai limit");
        if (response.status === 404 || body?.error?.code === "model_not_found") throw new AiProviderError("model_invalid", "openai model unavailable");
        throw new AiProviderError(response.status >= 500 ? "provider_error" : "invalid_response", "openai request failed", response.status >= 500);
      }
      if (body?.status !== "completed") throw new AiProviderError("invalid_response", "openai incomplete");
      const content = (body.output ?? []).filter((o) => o.type === "message").flatMap((o) => o.content ?? []);
      if (content.some((c) => c.type === "refusal")) throw new AiProviderError("invalid_response", "openai refusal");
      const text = content.filter((c) => c.type === "output_text").map((c) => c.text ?? "").join("").trim();
      if (!text) throw new AiProviderError("invalid_response", "openai empty");
      const usage = body.usage;
      const reported = typeof usage?.input_tokens === "number" && typeof usage?.output_tokens === "number";
      return { text, usage: reported ? { inputTokens: usage!.input_tokens!, outputTokens: usage!.output_tokens!, confirmed: true } : { inputTokens: estimateTokens(input.system + input.user), outputTokens: estimateTokens(text), confirmed: false }, finishReason: "completed" };
    } catch (error) {
      if (error instanceof AiProviderError) throw error;
      if (signal.aborted) throw new AiProviderError("timeout", "openai aborted");
      throw new AiProviderError("network", "openai network", true);
    } finally { clearTimeout(timer); }
  }
}
