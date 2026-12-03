import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { BusyError } from "@/core/db/pools";
import { LimitedError, LimitsDownError } from "@/core/limits/limits";
import { getSession, type Session } from "./session";

export const json = (body: unknown, status = 200) => {
  const retry = (body as { retryAfterS?: unknown } | null)?.retryAfterS;
  const headers: Record<string, string> = { "cache-control": "no-store" };
  if (status === 429 && typeof retry === "number") headers["retry-after"] = String(Math.ceil(retry));
  return NextResponse.json(body, { status, headers });
};

/** Text Postgres can store: no NUL characters, no unpaired UTF-16 halves (they become U+FFFD). */
export const storable = (s: string) => s.replace(/\u0000/g, "").toWellFormed();

/** The visitor's address as the edge saw it. Only used for rate limits. */
export async function clientIp(): Promise<string | undefined> {
  const h = await headers();
  return h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? undefined;
}

/** The address for rate limits: never missing, so a request without one shares a bucket instead of skipping it. */
export async function networkOf(): Promise<string> {
  return (await clientIp()) ?? "unknown";
}

type Guarded = { session: Session } | { response: NextResponse };
export async function requireSession(role?: "admin"): Promise<Guarded> {
  let session: Session | null;
  try {
    session = await getSession();
  } catch (e) {
    if (e instanceof BusyError) return { response: json({ message: e.message }, 503) };
    throw e;
  }
  if (!session) return { response: json({ message: "Your demo session has ended. Open the demo again to get a fresh copy." }, 401) };
  if (role === "admin" && session.role !== "admin") return { response: json({ message: "Only an admin can do this. Switch to the admin role to try it." }, 403) };
  return { session };
}

/** The host of an Origin header, or null for "null" (sandboxed frames, file pages) and anything unparseable. */
function originHost(origin: string): string | null {
  try { return new URL(origin).host; } catch { return null; }
}

/**
 * False when a browser says the request came from another site. Browsers send Origin on every POST and DELETE
 * (and Sec-Fetch-Site on all of them), so a cross-site form or fetch carrying the visitor's cookie is stopped;
 * a request with neither header isn't from a browser, so it has no visitor's cookie to ride on.
 */
export function sameOrigin(req: Request): boolean {
  if (req.headers.get("sec-fetch-site") === "cross-site") return false;
  const origin = req.headers.get("origin");
  return !origin || originHost(origin) === req.headers.get("host");
}

type Handler<C> = (req: Request, ctx: C) => Promise<Response>;
/**
 * Every web API route goes through this: changes only from this site, and an outage (database, limits store)
 * or a limit becomes a clear message instead of a 500.
 */
export function api<C>(handler: Handler<C>): Handler<C> {
  return async (req, ctx) => {
    if (req.method !== "GET" && !sameOrigin(req)) return json({ message: "Changes can only be made from the demo's own pages." }, 403);
    try {
      return await handler(req, ctx);
    } catch (e) {
      if (e instanceof LimitedError) return json({ message: e.message, retryAfterS: e.retryAfterS }, 429);
      if (e instanceof BusyError || e instanceof LimitsDownError) return json({ message: e.message }, 503);
      throw e;
    }
  };
}

/** A ticket id from the URL: a whole number Postgres's integer can hold, else null. */
export function ticketId(raw: string): number | null {
  if (!/^[1-9][0-9]{0,9}$/.test(raw)) return null;
  const n = Number(raw);
  return n <= 2_147_483_647 ? n : null;
}

/** JSON objects only, up to 16 KB. Anything else is null. */
export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  if (!req.headers.get("content-type")?.includes("application/json")) return null;
  if (!sameOrigin(req)) return null;
  if (Number(req.headers.get("content-length") ?? 0) > 16_384) return null;
  try {
    const b = JSON.parse(await req.text(), (_k, v) => (typeof v === "string" ? storable(v) : v));
    return b && typeof b === "object" && !Array.isArray(b) ? b : null;
  } catch {
    return null;
  }
}
