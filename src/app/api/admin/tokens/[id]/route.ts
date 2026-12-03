import { checkWrite } from "@/core/limits/limits";
import { revokeToken } from "@/core/mcp/tokens";
import { api, json, requireSession } from "@/lib/http";
import { actor } from "@/lib/session";

export const DELETE = api(async (_req: Request, ctx: { params: Promise<{ id: string }> }) => {
  const g = await requireSession("admin");
  if ("response" in g) return g.response;
  const id = (await ctx.params).id;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)) return json({ message: "There's no such token." }, 404);
  await checkWrite(g.session.sandbox);
  return (await revokeToken(g.session.tenantId, id, actor(g.session))) ? json({ ok: true }) : json({ message: "That token was already revoked." }, 404);
});
