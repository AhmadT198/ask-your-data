// The demo session: which private copy (sandbox) the visitor has, which of its two companies they're looking
// at, and which role they're trying out. Signed, httpOnly, 24 hours like the copy itself.
import { jwtVerify, SignJWT } from "jose";
import { cookies } from "next/headers";
import { config } from "@/core/config";
import { getPools } from "@/core/db/pools";

export const COOKIE = "fd_session";
export type Role = "admin" | "member";
export type Session = { sandbox: string; a: string; b: string; slot: "a" | "b"; role: Role; tenantId: string; userId: number };

const key = () => new TextEncoder().encode(config().SESSION_SECRET);

export async function sign(s: Omit<Session, "tenantId" | "userId">): Promise<string> {
  return new SignJWT({ sb: s.sandbox, a: s.a, b: s.b, slot: s.slot, role: s.role })
    .setProtectedHeader({ alg: "HS256" }).setIssuedAt().setExpirationTime("24h").sign(key());
}

export async function setSessionCookie(s: Omit<Session, "tenantId" | "userId">) {
  (await cookies()).set(COOKIE, await sign(s), {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 24 * 3600,
  });
}

/** The session, or null if there is none, it's forged, or its copy has been deleted. */
export async function getSession(): Promise<Session | null> {
  const raw = (await cookies()).get(COOKIE)?.value;
  if (!raw) return null;
  try {
    const { payload: p } = await jwtVerify(raw, key(), { algorithms: ["HS256"] });
    const slot = p.slot === "b" ? "b" : "a";
    const s = { sandbox: String(p.sb), a: String(p.a), b: String(p.b), slot, role: p.role === "member" ? "member" : "admin" } as const;
    const tenantId = slot === "a" ? s.a : s.b;
    const alive = await getPools().app.query("select fd.sandbox_alive($1, $2) as ok", [tenantId, s.sandbox]);
    if (!alive.rows[0]?.ok) return null;
    // Demo users from the seed: 1 is the company's admin, 2 a dispatcher.
    return { ...s, tenantId, userId: s.role === "admin" ? 1 : 2 };
  } catch {
    return null;
  }
}

export const actor = (s: Session) => `web:${s.role === "admin" ? "admin" : "dispatcher"}`;
export const userKey = (s: Session) => `${s.sandbox}:${s.slot}:${s.userId}`;
