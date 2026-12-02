// A stand-in model: each call gets the next reply from the list.
import { MockLanguageModelV4 } from "ai/test";
import type { Link } from "@/core/llm/chain";

type Reply = { tool: string; input: object } | { text: string } | { error: Error & { statusCode?: number } } | "empty";
const usage = { inputTokens: { total: 100, noCache: 100, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 20, text: 20, reasoning: 0 } };

export function fake(spec: string, replies: Reply[]): Link & { calls: () => number } {
  let i = 0;
  const llm = new MockLanguageModelV4({
    modelId: spec,
    doGenerate: async () => {
      const r = replies[Math.min(i++, replies.length - 1)]!;
      if (typeof r === "object" && "error" in r) throw r.error;
      const content = r === "empty" ? [] : "tool" in r
        ? [{ type: "tool-call" as const, toolCallId: `c${i}`, toolName: r.tool, input: JSON.stringify(r.input) }]
        : [{ type: "text" as const, text: r.text }];
      return { content, finishReason: { unified: r !== "empty" && "tool" in r ? "tool-calls" : "stop", raw: undefined }, usage, warnings: [] };
    },
  });
  return { spec, llm, calls: () => i };
}
export const sqlReply = (sql: string) => ({ tool: "run_readonly_query", input: { sql } });
export const httpError = (status: number) => {
  const e = Object.assign(new Error(`HTTP ${status}`), { statusCode: status, name: "AI_APICallError" });
  return { error: e };
};
