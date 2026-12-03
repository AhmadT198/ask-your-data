import { applyStatus } from "@/core/summary/summary";
import { json, readJson, requireSession } from "@/lib/http";
import { actor } from "@/lib/session";

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await requireSession();
  if ("response" in g) return g.response;
  const id = Number((await ctx.params).id);
  const body = await readJson(req);
  if (!Number.isInteger(id) || !body || typeof body.to !== "string" || !Number.isInteger(body.version)) return json({ message: "Bad request." }, 400);
  const out = await applyStatus({ tenantId: g.session.tenantId, ticketId: id, to: body.to, seenVersion: body.version as number, actor: actor(g.session) });
  return json(out, out.kind === "stale" ? 409 : out.kind === "not_allowed" ? 422 : out.kind === "not_found" ? 404 : 200);
}
