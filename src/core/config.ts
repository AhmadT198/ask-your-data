// Every setting the server needs, read once. Missing or weak secrets stop the app instead of weakening it.
import { z } from "zod";

const secret = z.string().min(32, "must be at least 32 characters");
const Env = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL_APP: z.url(),
  DATABASE_URL_QUERY: z.url(),
  SCOPE_SECRET: secret.max(64),
  SESSION_SECRET: secret,
  UPSTASH_REDIS_REST_URL: z.url(),
  UPSTASH_REDIS_REST_TOKEN: z.string().min(1),
  REDIS_PREFIX: z.string().regex(/^[a-z0-9:-]{1,40}$/).default("ayd"), // the Redis database is shared with other apps
  NVIDIA_API_KEY: z.string().default(""),
  GOOGLE_API_KEY: z.string().default(""),
  OPENROUTER_API_KEY: z.string().default(""),
  // provider:model, tried in order. Measured 2026-12-02: Lightning 10/10 in ~4 s, Ultra 10/10 in ~5 s, Flash-Lite 8/10 in <1 s.
  LLM_CHAIN: z.string().default("nvidia:nvidia/nemotron-3.5-lightning-30b-a3b,nvidia:nvidia/nemotron-3-ultra-550b-a55b,google:gemini-3.5-flash-lite"),
  // Summaries judge a ticket's status, where Ultra is much better (22/27 vs 15/27 on the hard kinds, 2026-12-03) and its
  // ~13 s doesn't matter much: public visitors see recorded summaries. Ultra times out now and then, so Lightning follows.
  SUMMARY_LLM_CHAIN: z.string().default("nvidia:nvidia/nemotron-3-ultra-550b-a55b,nvidia:nvidia/nemotron-3.5-lightning-30b-a3b,google:gemini-3.5-flash-lite"),
  // live: models answer everything (local work). recorded: saved answers only. public: saved answers, plus a few
  // live custom questions per visitor on the free tiers (the owner's decision, 2026-12-22). Setting recorded is the off switch.
  AI_MODE: z.enum(["live", "recorded", "public"]).default("live"),
  DAILY_LLM_CALLS: z.coerce.number().int().min(0).default(400),
  TURNSTILE_SECRET_KEY: z.string().default(""),
  NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.string().default(""),
  // Vercel sends it as a bearer token on its cron calls; the cleanup route refuses anything else.
  CRON_SECRET: z.string().default(""),
});
export type Config = z.infer<typeof Env>;
export type AiMode = Config["AI_MODE"];

export function parseConfig(env: Record<string, string | undefined>): Config {
  const parsed = Env.safeParse(env);
  if (!parsed.success) {
    // Names and reasons only, never the values
    throw new Error("Bad configuration: " + parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; "));
  }
  const c = parsed.data;
  const user = (u: string) => new URL(u).username.split(".")[0]; // Supabase's pooler adds ".<project>" to the login
  if (user(c.DATABASE_URL_APP) !== "fd_app" || user(c.DATABASE_URL_QUERY) !== "fd_query") {
    throw new Error("Bad configuration: DATABASE_URL_APP must log in as fd_app and DATABASE_URL_QUERY as fd_query (AI-written SQL never uses the app's login)");
  }
  if (c.SCOPE_SECRET === c.SESSION_SECRET) throw new Error("Bad configuration: SCOPE_SECRET and SESSION_SECRET must differ (one leaking mustn't give the other)");
  if (env.VERCEL_ENV) { // any deployment, previews included (the app is built for Vercel; elsewhere set VERCEL_ENV too)
    for (const k of ["DATABASE_URL_APP", "DATABASE_URL_QUERY"] as const) {
      if (!/[?&]sslmode=(require|verify-full|verify-ca)/.test(c[k])) throw new Error(`Bad configuration: ${k} must set sslmode`);
    }
    for (const k of ["SCOPE_SECRET", "SESSION_SECRET"] as const) {
      if (c[k].startsWith("local-only")) throw new Error(`Bad configuration: ${k} is the local default`);
    }
    if (c.AI_MODE === "live") throw new Error("Bad configuration: deployments use AI_MODE=recorded or public; live has no limit on questions per visitor");
    const keys: Record<string, string> = { nvidia: c.NVIDIA_API_KEY, google: c.GOOGLE_API_KEY, openrouter: c.OPENROUTER_API_KEY };
    if (c.AI_MODE === "public" && !c.LLM_CHAIN.split(",").some((m) => keys[m.trim().split(":")[0]!])) {
      throw new Error("Bad configuration: AI_MODE=public needs a key for at least one model in LLM_CHAIN");
    }
    if (!c.TURNSTILE_SECRET_KEY) throw new Error("Bad configuration: TURNSTILE_SECRET_KEY is required in production");
    if (c.CRON_SECRET.length < 32) throw new Error("Bad configuration: CRON_SECRET (32+ characters) is required in production");
  }
  return c;
}

let cached: Config | undefined;
export const config = () => (cached ??= parseConfig(process.env));
