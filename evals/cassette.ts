// Records what each model returned, and plays it back without a model. Playback proves our code turns the
// same model output into the same answer; only a live run says anything about the model.
import { wrapLanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import type { Link } from "../src/core/llm/chain";

type Generated = { content: unknown[]; finishReason: unknown; usage: unknown };
export type Cassette = { links: { spec: string; calls: Generated[] }[]; recordedAt: string; seconds: number };

export function recorder(chain: Link[]) {
  const links = chain.map((l) => ({ spec: l.spec, calls: [] as Generated[] }));
  const wrapped: Link[] = chain.map((l, i) => ({
    spec: l.spec,
    llm: wrapLanguageModel({
      model: l.llm as Parameters<typeof wrapLanguageModel>[0]["model"],
      middleware: {
        specificationVersion: "v4",
        wrapGenerate: async ({ doGenerate }) => {
          const r = await doGenerate();
          links[i]!.calls.push(JSON.parse(JSON.stringify({ content: r.content, finishReason: r.finishReason, usage: r.usage })));
          return r;
        },
      },
    }),
  }));
  return { chain: wrapped, cassette: (seconds: number): Cassette => ({ links: links.filter((l) => l.calls.length), recordedAt: new Date().toISOString(), seconds }) };
}

export function player(c: Cassette): Link[] {
  return c.links.map((l) => {
    let i = 0;
    return {
      spec: l.spec,
      llm: new MockLanguageModelV4({
        modelId: l.spec,
        doGenerate: async () => {
          const r = l.calls[i++];
          if (!r) throw new Error(`the recording for ${l.spec} has no reply ${i}: the code now asks the model more often than when it was recorded`);
          return { ...(r as object), warnings: [] } as never;
        },
      }),
    };
  });
}
