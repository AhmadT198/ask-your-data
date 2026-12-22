// The demo session: which private copy (sandbox) the visitor has, and the company in it. Signed, httpOnly,
// 24 hours like the copy itself. Each copy also holds a second, hidden company for the isolation tests to
// attack; no session ever points at it.
import { jwtVerify, SignJWT } from "jose";
import { cookies } from "next/headers";
import { config } from "@/core/config";
import { asOutage, getPools } from "@/core/db/pools";

export const COOKIE = "fd_session";
export type Session = { sandbox: string; tenantId: string };

const key = () => new TextEncoder().encode(config().SESSION_SECRET);

export async function sign(s: Session): Promise<string> {
  return new SignJWT({ sb: s.sandbox, a: s.tenantId })
    .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("24h").sign(key());
}

export async function setSessionCookie(s: Session) {
  (await cookies()).set(COOKIE, await sign(s), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 24 * 3600,
  });
}

/**
 * The session, or null if there is none, it's forged or expired, or its copy has been deleted.
 * If the database can't be asked, this throws a BusyError: an outage is not a "no", and visitors
 * mustn't be told their copy is gone when it isn't.
 */
export async function getSession(): Promise<Session | null> {
  const raw = (await cookies()).get(COOKIE)?.value;
  if (!raw) return null;
  let p;
  try {
    p = (await jwtVerify(raw, key(), { algorithms: ["HS256"] })).payload;
  } catch {
    return null;
  }
  // Older cookies also name a second company and a role. Both are ignored.
  const s: Session = { sandbox: String(p.sb), tenantId: String(p.a) };
  let alive;
  try {
    alive = await getPools().app.query("select fd.sandbox_alive($1, $2) as ok", [s.tenantId, s.sandbox]);
  } catch (e) {
    throw asOutage(e);
  }
  return alive.rows[0]?.ok ? s : null;
}

/** Who the audit log names for something done in the web app. */
export const actor = () => "web:visitor";
export const userKey = (s: Session) => s.sandbox;
