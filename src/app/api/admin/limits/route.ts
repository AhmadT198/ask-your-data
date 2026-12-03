import { setLimits } from "@/core/data/admin";
import { checkWrite } from "@/core/limits/limits";
import { api, json, readJson, requireSession } from "@/lib/http";
import { actor } from "@/lib/session";

export const POST = api(async (req: Request) => {
  const g = await requireSession("admin");
  if ("response" in g) return g.response;
  const body = await readJson(req);
  if (!body) return json({ message: "Bad request." }, 400);
  await checkWrite(g.session.sandbox);
  try {
    await setLimits(g.session.tenantId, Number(body.perMinute), Number(body.perDay), actor(g.session));
    return json({ ok: true });
  } catch (e) {
    if (e instanceof RangeError) return json({ message: e.message }, 422);
    throw e;
  }
});
