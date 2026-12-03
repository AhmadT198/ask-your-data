import { timingSafeEqual } from "node:crypto";
import { config } from "@/core/config";
import { asOutage, BusyError, getPools } from "@/core/db/pools";

// Daily (vercel.json): deletes visitor copies past their 24 hours. The real query also keeps the free
// Supabase project from pausing after 7 idle days.
export async function GET(req: Request) {
  const secret = config().CRON_SECRET;
  const given = Buffer.from(req.headers.get("authorization") ?? "");
  const want = Buffer.from(`Bearer ${secret}`);
  if (!secret || given.length !== want.length || !timingSafeEqual(given, want)) return Response.json({ message: "Not allowed." }, { status: 401 });
  try {
    const r = await getPools().app.query("select fd.delete_expired_sandboxes() as deleted");
    return Response.json({ deleted: r.rows[0].deleted }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    const o = asOutage(e);
    if (!(o instanceof BusyError)) throw e;
    return Response.json({ message: o.message }, { status: 503 });
  }
}
