// Saved model output, for the public demo (AI_MODE=recorded or public) and for CI. Made by evals/run.ts from real runs.
import { readFileSync } from "node:fs";
import { join } from "node:path";

export type RecordedAsk = { sql: string; sentence: string; rowsHash: string; model: string; recordedAt: string };
export type RecordedSummary = { summary: string; nextStep: string; suggestedStatus: string | null; threadHash: string; model: string; recordedAt: string };

const dir = join(process.cwd(), "evals", "recordings");
const load = <T>(file: string): Record<string, T> => {
  try { return JSON.parse(readFileSync(join(dir, file), "utf8")); } catch { return {}; }
};
let asks: Record<string, RecordedAsk> | undefined;
let summaries: Record<string, RecordedSummary> | undefined;

export const normalize = (q: string) => q.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
export const recordedAsk = (slot: string, q: string) => (asks ??= load("ask.json"))[`${slot}:${normalize(q)}`];
export const recordedSummary = (slot: string, ticketId: number) => (summaries ??= load("summaries.json"))[`${slot}:${ticketId}`];
