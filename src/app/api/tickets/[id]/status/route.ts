import { checkWrite } from "@/core/limits/limits";
import { applyStatus } from "@/core/summary/summary";
import { api, json, readJson, requireSession, ticketId } from "@/lib/http";
import { actor } from "@/lib/session";

export const POST = api(async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const g = await requireSession();
  if ("response" in g) return g.response;
  const id = ticketId((await ctx.params).id);
  const body = await readJson(req);
  if (id === null || !body || typeof body.to !== "string" || !Number.isSafeInteger(body.version)) return json({ message: "Bad request." }, 400);
  await checkWrite(g.session.sandbox);
  const out = await applyStatus({ tenantId: g.session.tenantId, ticketId: id, to: body.to, seenVersion: body.version as number, actor: actor(g.session) });
  return json(out, out.kind === "stale" ? 409 : out.kind === "not_allowed" ? 422 : out.kind === "not_found" ? 404 : 200);
});
