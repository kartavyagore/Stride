import { createOpenAI } from "@ai-sdk/openai";
import { getAiConfig, isAiConfigured } from "@/lib/env";

/**
 * Returns a Vercel AI SDK model configured for any OpenAI-compatible provider
 * (OpenAI, OpenRouter, Groq, Together, Fireworks, Ollama, etc.).
 */
export function getAiLanguageModel() {
  if (!isAiConfigured()) {
    return null;
  }

  const config = getAiConfig();
  const provider = createOpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
  });

  return provider(config.model);
}
