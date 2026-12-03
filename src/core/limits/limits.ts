// Rate limits in Upstash Redis (key prefix ayd:, the database is shared). If the limits can't be checked,
// AI calls stop: a failed check never means "allowed".
import { Ratelimit } from "@upstash/ratelimit";
import { Redis } from "@upstash/redis";
import { config } from "../config";

export type Scope = "user" | "tenant" | "ip" | "token" | "budget" | "write";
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
  write: (s) => `Too many changes in a short time. You can make more in ${wait(s)}.`,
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

/**
 * The key a network is limited under. An IPv6 visitor usually controls a whole /64, so that is one network.
 * No address at all (only possible off Vercel) shares one "unknown" bucket rather than skipping the limit.
 */
export function networkKey(ip: string | undefined): string {
  if (!ip) return "unknown";
  if (!ip.includes(":")) return ip;
  const [head = "", tail = ""] = ip.toLowerCase().split("::");
  const left = head ? head.split(":") : [];
  const right = tail ? tail.split(":") : [];
  const full = ip.includes("::") ? [...left, ...Array(Math.max(0, 8 - left.length - right.length)).fill("0"), ...right] : left;
  return `${full.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, "")).join(":")}::/64`;
}

export type AskLimits = { tenantId: string; user: string; ip?: string; perMinute: number; perDay: number; token?: { id: string; perMinute: number } };
export async function checkAsk(l: AskLimits) {
  if (l.token) await hit("token", l.token.perMinute, "1 m", l.token.id, "token");
  await hit("user", l.perMinute, "1 m", `${l.tenantId}:${l.user}`, "user");
  await hit("tenant", l.perDay, "1 d", l.tenantId, "tenant");
  if (l.ip) await hit("ip", 40, "1 h", networkKey(l.ip), "ip"); // web requests always pass one (see lib/http.ts networkOf)
}

/** Changes (status, tokens, limits) per visitor copy: far above a person clicking, stops a script filling the audit log. */
export async function checkWrite(sandbox: string) {
  await hit("write", 30, "1 m", sandbox, "write");
}

/** MCP requests per network, checked before a token is even looked up, so guessing tokens can't tie up the database. */
export async function checkMcpNetwork(ip: string | undefined) {
  await hit("mcp", 120, "1 m", networkKey(ip), "ip");
}

/** New private copies per network: far above a person, low enough to stop a script filling the database. */
export async function checkNewSandbox(ip: string | undefined) {
  await hit("sandbox", 20, "1 h", networkKey(ip), "ip");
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
