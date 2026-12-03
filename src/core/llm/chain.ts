// Tries models in order. Only a service problem (quota, overload, timeout, no connection, an empty or broken
// reply) moves on to the next model. A wrong answer is never retried on another model to get a nicer one.
import { APICallError, type LanguageModel } from "ai";
import { config } from "../config";
import { model } from "./models";

export type Link = { spec: string; llm: LanguageModel };
/** The model answered, but not in a usable way: empty, cut off, or not in the agreed shape. */
export class ModelFailure extends Error {}
/** No model could answer. Says nothing about the question. */
export class AiUnavailable extends Error {
  constructor(readonly tried: { spec: string; why: string }[]) { super("The AI models can't be reached right now."); }
}

export function isServiceError(e: unknown): boolean {
  if (e instanceof ModelFailure) return true;
  // 401/403: the key was revoked or the trial ended; 404: the model was withdrawn (free models come and go).
  // None of those says anything about the question, so they move on like an outage does.
  if (APICallError.isInstance(e)) {
    // Google answers a bad key with 400 rather than 401.
    if (e.statusCode === 400 && /API[_ ]?KEY[_ ]?INVALID|API key not valid/i.test(`${e.message} ${e.responseBody ?? ""}`)) return true;
    return e.statusCode === undefined || [401, 403, 404, 408, 429].includes(e.statusCode) || e.statusCode >= 500;
  }
  const name = (e as { name?: string })?.name ?? "";
  if (/^(AbortError|TimeoutError|AI_RetryError|AI_NoContentGeneratedError|AI_NoOutputGeneratedError|AI_ToolChoiceViolationError|AI_NoSuchToolError|AI_InvalidToolInputError|AI_InvalidResponseDataError|AI_JSONParseError|AI_TypeValidationError)$/.test(name)) return true;
  return /fetch failed|ECONNRESET|ETIMEDOUT|ENOTFOUND|Cannot connect/i.test(String((e as Error)?.message ?? ""));
}

export function chainFromConfig(kind: "ask" | "summary" = "ask"): Link[] {
  const c = config();
  const keys = { nvidia: c.NVIDIA_API_KEY, google: c.GOOGLE_API_KEY, openrouter: c.OPENROUTER_API_KEY };
  return (kind === "summary" ? c.SUMMARY_LLM_CHAIN : c.LLM_CHAIN).split(",").map((s) => s.trim()).filter(Boolean)
    .filter((spec) => ({ nvidia: keys.nvidia, google: keys.google, openrouter: keys.openrouter })[spec.split(":")[0] as "nvidia"] ?? "x")
    .map((spec) => ({ spec, llm: model(spec, keys) }));
}

export async function withChain<T>(chain: Link[], work: (link: Link) => Promise<T>): Promise<{ value: T; model: string }> {
  const tried: { spec: string; why: string }[] = [];
  for (const link of chain) {
    try {
      return { value: await work(link), model: link.spec };
    } catch (e) {
      if (!isServiceError(e)) throw e;
      tried.push({ spec: link.spec, why: String((e as Error).message ?? e).slice(0, 160) });
    }
  }
  throw new AiUnavailable(tried);
}
