import { createToken } from "@/core/mcp/tokens";
import { json, readJson, requireSession } from "@/lib/http";
import { actor } from "@/lib/session";

export async function POST(req: Request) {
  const g = await requireSession("admin");
  if ("response" in g) return g.response;
  const body = await readJson(req);
  const { token, info } = await createToken(g.session.tenantId, String(body?.name ?? ""), actor(g.session));
  return json({ token, info }); // the only time the token itself leaves the server
}
