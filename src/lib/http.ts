import { headers } from "next/headers";
import { NextResponse } from "next/server";
import { getSession, type Session } from "./session";

export const json = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { "cache-control": "no-store" } });

/** The visitor's address as the edge saw it. Only used for rate limits. */
export async function clientIp(): Promise<string | undefined> {
  const h = await headers();
  return h.get("x-real-ip") ?? h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? undefined;
}

type Guarded = { session: Session } | { response: NextResponse };
export async function requireSession(role?: "admin"): Promise<Guarded> {
  const session = await getSession();
  if (!session) return { response: json({ message: "Your demo session has ended. Open the demo again to get a fresh copy." }, 401) };
  if (role === "admin" && session.role !== "admin") return { response: json({ message: "Only an admin can do this. Switch to the admin role to try it." }, 403) };
  return { session };
}

/** Same-origin JSON only: stops another site from posting a form into this one with the visitor's cookie. */
export async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  if (!req.headers.get("content-type")?.includes("application/json")) return null;
  const origin = req.headers.get("origin");
  if (origin && new URL(origin).host !== req.headers.get("host")) return null;
  try {
    const b = await req.json();
    return b && typeof b === "object" && !Array.isArray(b) ? b : null;
  } catch {
    return null;
  }
}
