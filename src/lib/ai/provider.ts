import { createOpenAI } from "@ai-sdk/openai";
import { getAiConfig, getAppUrl, isAiConfigured } from "@/lib/env";

/**
 * Returns a Vercel AI SDK Chat Completions model configured for any
 * OpenAI-compatible provider (OpenAI, OpenRouter, Groq, Together, Fireworks, Ollama, etc.).
 *
 * IMPORTANT: Uses `.chat(model)` (Chat Completions API `/v1/chat/completions`)
 * instead of `provider(model)` (OpenAI Responses API `/v1/responses`), which
 * OpenRouter, Groq, and most OpenAI-compatible providers do not implement.
 */
export function getAiLanguageModel() {
  if (!isAiConfigured()) {
    return null;
  }

  const config = getAiConfig();
  const isOpenRouter =
    config.provider.toLowerCase() === "openrouter" ||
    config.baseUrl.toLowerCase().includes("openrouter.ai");

  const provider = createOpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    headers: isOpenRouter
      ? {
          "HTTP-Referer": getAppUrl(),
          "X-Title": "STRIDE AI",
        }
      : undefined,
  });

  return provider.chat(config.model);
}
