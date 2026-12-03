import { checkWrite } from "@/core/limits/limits";
import { createToken, TooManyTokensError } from "@/core/mcp/tokens";
import { api, json, readJson, requireSession } from "@/lib/http";
import { actor } from "@/lib/session";

export const POST = api(async (req: Request) => {
  const g = await requireSession("admin");
  if ("response" in g) return g.response;
  const body = await readJson(req);
  if (!body) return json({ message: "Bad request." }, 400);
  await checkWrite(g.session.sandbox);
  try {
    const { token, info } = await createToken(g.session.tenantId, String(body.name ?? ""), actor(g.session));
    return json({ token, info }); // the only time the token itself leaves the server
  } catch (e) {
    if (e instanceof TooManyTokensError) return json({ message: e.message }, 409);
    throw e;
  }
});
