import type { AiProvider } from "./types";
import { rulesProvider } from "./rules";

// To plug in a real model later:
// 1. Create src/ai/<provider>.ts that implements AiProvider (e.g. a vision model
//    for readReceiptImage, speech-to-text for transcribeVoice, an LLM for
//    checkRequest and weeklySummary). Keep rulesProvider as the fallback.
// 2. Register it in the map below and set AI_PROVIDER=<provider> plus its API key.

const providers: Record<string, AiProvider> = {
  rules: rulesProvider,
};

export function getAi(): AiProvider {
  const key = process.env.AI_PROVIDER ?? "rules";
  return providers[key] ?? rulesProvider;
}

export type * from "./types";
