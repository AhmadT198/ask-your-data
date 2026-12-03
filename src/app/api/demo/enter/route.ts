import { checkNewSandbox, LimitedError, LimitsDownError } from "@/core/limits/limits";
import { BusyError } from "@/core/db/pools";
import { createSandbox, DemoFullError } from "@/core/sandbox";
import { api, clientIp, json, readJson } from "@/lib/http";
import { getSession, setSessionCookie } from "@/lib/session";
import { humanCheck } from "@/lib/turnstile";

/** Enter the demo as one of the two companies. Reuses this visitor's copy if it still exists. */
export const POST = api(async (req: Request) => {
  const body = await readJson(req);
  if (!body || (body.slot !== "a" && body.slot !== "b")) return json({ message: "Choose a company to enter as." }, 400);
  const slot = body.slot;
  let existing;
  try {
    existing = await getSession();
  } catch (e) {
    if (e instanceof BusyError) return json({ message: e.message }, 503);
    throw e;
  }
  if (existing) {
    await setSessionCookie({ sandbox: existing.sandbox, a: existing.a, b: existing.b, slot, role: existing.role });
    return json({ ok: true, reused: true });
  }
  const ip = await clientIp();
  const human = await humanCheck(body.turnstile, ip);
  if (human === "failed") return json({ message: "The bot check didn't pass. Please try it again." }, 403);
  if (human === "unavailable") return json({ message: "The bot check couldn't be reached. Please try again in a moment." }, 503);
  try {
    await checkNewSandbox(ip);
    const s = await createSandbox();
    await setSessionCookie({ ...s, slot, role: "admin" });
    return json({ ok: true, reused: false });
  } catch (e) {
    if (e instanceof LimitedError) return json({ message: `Too many new demo copies from your network. Try again in ${Math.ceil(e.retryAfterS / 60)} minutes.` }, 429);
    if (e instanceof DemoFullError || e instanceof LimitsDownError || e instanceof BusyError) return json({ message: e.message }, 503);
    throw e;
  }
});
