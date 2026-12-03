import { revokeToken } from "@/core/mcp/tokens";
import { json, requireSession } from "@/lib/http";
import { actor } from "@/lib/session";

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const g = await requireSession("admin");
  if ("response" in g) return g.response;
  const id = (await ctx.params).id;
  if (!/^[0-9a-f-]{36}$/.test(id)) return json({ message: "There's no such token." }, 404);
  return (await revokeToken(g.session.tenantId, id, actor(g.session))) ? json({ ok: true }) : json({ message: "That token was already revoked." }, 404);
}
