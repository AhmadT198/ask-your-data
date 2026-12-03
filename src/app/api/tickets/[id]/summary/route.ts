import { summarize } from "@/core/summary/summary";
import { clientIp, json, requireSession } from "@/lib/http";
import { actor, userKey } from "@/lib/session";

export const maxDuration = 90;

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await requireSession();
  if ("response" in g) return g.response;
  const id = Number((await ctx.params).id);
  if (!Number.isInteger(id) || id <= 0) return json({ message: "There's no such ticket." }, 404);
  const out = await summarize({ tenantId: g.session.tenantId, ticketId: id, actor: actor(g.session), user: userKey(g.session), ip: await clientIp() });
  return json(out, out.kind === "not_found" ? 404 : out.kind === "limited" ? 429 : 200);
}
