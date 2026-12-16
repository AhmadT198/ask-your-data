import { getPools } from "@/core/db/pools";

// Liveness plus a real database query. The keepalive workflow in the ops-agent repo pings this every
// 2 days so the free Supabase project doesn't pause after 7 idle days. Public: it reveals nothing.
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    await getPools().app.query("select 1");
    return Response.json({ ok: true }, { headers: { "cache-control": "no-store" } });
  } catch {
    return Response.json({ ok: false, error: "database unreachable" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
