import { ask } from "@/core/ask/ask";
import { api, json, networkOf, readJson, requireSession } from "@/lib/http";
import { actor, userKey } from "@/lib/session";

export const maxDuration = 60;

export const POST = api(async (req: Request) => {
  const g = await requireSession();
  if ("response" in g) return g.response;
  const body = await readJson(req);
  if (!body || typeof body.question !== "string") return json({ message: "Type a question first." }, 400);
  const out = await ask({ tenantId: g.session.tenantId, actor: actor(), user: userKey(g.session), ip: await networkOf(), visitor: g.session.sandbox, question: body.question });
  return json(out, out.kind === "limited" ? 429 : 200);
});
