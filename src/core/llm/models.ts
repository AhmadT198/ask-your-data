// The models, by "provider:model". A chain is a list of these, tried in order.
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

export function model(spec: string, keys: { nvidia: string; google: string; openrouter?: string }): LanguageModel {
  const i = spec.indexOf(":");
  const provider = spec.slice(0, i), id = spec.slice(i + 1);
  if (provider === "google") return createGoogleGenerativeAI({ apiKey: keys.google })(id);
  if (provider === "nvidia") return createOpenAICompatible({ name: "nvidia", baseURL: "https://integrate.api.nvidia.com/v1", apiKey: keys.nvidia })(id);
  // OpenRouter's free ":free" models; its API is OpenAI-compatible.
  if (provider === "openrouter") return createOpenAICompatible({ name: "openrouter", baseURL: "https://openrouter.ai/api/v1", apiKey: keys.openrouter ?? "" })(id);
  throw new Error(`unknown model provider: ${provider}`);
}
