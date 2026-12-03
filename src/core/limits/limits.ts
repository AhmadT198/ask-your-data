// Rate limits in Upstash Redis (key prefix ayd:, the database is shared). If the limits can't be checked,
// AI calls stop: a failed check never means "allowed".
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { config } from "../config";

export type Scope = "user" | "tenant" | "ip" | "token" | "budget";
export class LimitedError extends Error {
  constructor(readonly scope: Scope, readonly retryAfterS: number) {
    super(MESSAGES[scope](retryAfterS));
  }
}
export class LimitsDownError extends Error {
  constructor(options?: ErrorOptions) { super("Usage limits can't be checked right now, so AI features are paused. Browsing still works. Please try again in a few minutes.", options); }
}
const wait = (s: number) => (s < 90 ? `${s} seconds` : s < 5400 ? `${Math.ceil(s / 60)} minutes` : `${Math.round(s / 3600)} hours`);
const MESSAGES: Record<Scope, (s: number) => string> = {
  user: (s) => `You're asking faster than the limit allows. You can ask again in ${wait(s)}.`,
  tenant: (s) => `Your company has used today's questions. More are available in ${wait(s)}.`,
  ip: (s) => `Too many questions from your network. You can ask again in ${wait(s)}.`,
  token: (s) => `This MCP token has reached its limit. It can be used again in ${wait(s)}.`,
  budget: (s) => `Today's AI budget for the demo is used up. It resets in ${wait(s)}. The video shows the full flow.`,
};

let redis: Redis | undefined;
const client = () => (redis ??= new Redis({ url: config().UPSTASH_REDIS_REST_URL, token: config().UPSTASH_REDIS_REST_TOKEN, retry: { retries: 1 } }));
const limiters = new Map<string, Ratelimit>();
function limiter(name: string, n: number, window: `${number} ${"s" | "m" | "h" | "d"}`) {
  const key = `${name}:${n}:${window}`;
  let l = limiters.get(key);
  // The library's own timeout lets a request through when Redis is slow, so it is turned off; ours fails closed.
  if (!l) limiters.set(key, (l = new Ratelimit({ redis: client(), limiter: Ratelimit.slidingWindow(n, window), prefix: `${config().REDIS_PREFIX}:rl:${name}`, timeout: 0, analytics: false, ephemeralCache: false })));
  return l;
}
async function hit(name: string, n: number, window: `${number} ${"s" | "m" | "h" | "d"}`, id: string, scope: Scope) {
  let timer: NodeJS.Timeout | undefined;
  try {
    const r = await Promise.race([
      limiter(name, n, window).limit(id),
      new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), 2000); }),
    ]);
    if (!r.success) throw new LimitedError(scope, Math.max(1, Math.ceil((r.reset - Date.now()) / 1000)));
  } catch (e) {
    if (e instanceof LimitedError) throw e;
    throw new LimitsDownError({ cause: e });
  } finally { clearTimeout(timer); }
}

export type AskLimits = { tenantId: string; user: string; ip?: string; perMinute: number; perDay: number; token?: { id: string; perMinute: number } };
export async function checkAsk(l: AskLimits) {
  if (l.token) await hit("token", l.token.perMinute, "1 m", l.token.id, "token");
  await hit("user", l.perMinute, "1 m", `${l.tenantId}:${l.user}`, "user");
  await hit("tenant", l.perDay, "1 d", l.tenantId, "tenant");
  if (l.ip) await hit("ip", 40, "1 h", l.ip, "ip");
}

/** New private copies per network: far above a person, low enough to stop a script filling the database. */
export async function checkNewSandbox(ip: string) {
  await hit("sandbox", 20, "1 h", ip, "ip");
}

/** Counts model calls against one daily budget for the whole app, in UTC days. */
export async function spendLlmCalls(n: number) {
  const budget = config().DAILY_LLM_CALLS;
  const now = new Date();
  const key = `${config().REDIS_PREFIX}:llm:${now.toISOString().slice(0, 10)}`;
  let used: number;
  try {
    used = await client().incrby(key, n);
    if (used === n) await client().expire(key, 2 * 86_400);
  } catch (e) { throw new LimitsDownError({ cause: e }); }
  if (used > budget) {
    const midnight = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    throw new LimitedError("budget", Math.ceil((midnight - now.getTime()) / 1000));
  }
}
/** For tests and for the usage page. */
export const redisClient = client;
