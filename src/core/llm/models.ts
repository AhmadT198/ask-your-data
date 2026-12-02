// The models, by "provider:model". A chain is a list of these, tried in order.
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";

export function model(spec: string, keys: { nvidia: string; google: string }): LanguageModel {
  const i = spec.indexOf(":");
  const provider = spec.slice(0, i), id = spec.slice(i + 1);
  if (provider === "google") return createGoogleGenerativeAI({ apiKey: keys.google })(id);
  if (provider === "nvidia") return createOpenAICompatible({ name: "nvidia", baseURL: "https://integrate.api.nvidia.com/v1", apiKey: keys.nvidia })(id);
  throw new Error(`unknown model provider: ${provider}`);
}
