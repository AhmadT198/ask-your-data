import { config } from "@/core/config";

/** Cloudflare's bot check. Without a secret configured (local), it's skipped; production requires one (config.ts). */
export async function humanCheck(token: unknown, ip?: string): Promise<"ok" | "failed" | "unavailable"> {
  const secret = config().TURNSTILE_SECRET_KEY;
  if (!secret) return "ok";
  if (typeof token !== "string" || !token) return "failed";
  try {
    const body = new URLSearchParams({ secret, response: token, ...(ip ? { remoteip: ip } : {}) });
    const r = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", { method: "POST", body, signal: AbortSignal.timeout(5000) });
    return (await r.json()).success ? "ok" : "failed";
  } catch {
    return "unavailable"; // a failed check isn't a "no": the visitor is told to try again
  }
}
