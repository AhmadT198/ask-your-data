import { api, json, readJson, requireSession } from "@/lib/http";
import { setSessionCookie } from "@/lib/session";

/** Switch company (within this visitor's copy) or role. */
export const POST = api(async (req: Request) => {
  const g = await requireSession();
  if ("response" in g) return g.response;
  const body = await readJson(req);
  if (!body) return json({ message: "Bad request." }, 400);
  const s = g.session;
  const slot = body.slot === "a" || body.slot === "b" ? body.slot : s.slot;
  const role = body.role === "admin" || body.role === "member" ? body.role : s.role;
  await setSessionCookie({ sandbox: s.sandbox, a: s.a, b: s.b, slot, role });
  return json({ ok: true });
});
