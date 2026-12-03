import { asOutage, getPools } from "./db/pools";

export const SANDBOX_TTL = "24 hours";
export const SANDBOX_CAP = 150; // measured: ~1.4 MB each, so about 215 MB of Supabase's 500 MB

export class DemoFullError extends Error {
  constructor() { super("The demo is full right now: every private copy is in use. Copies are freed after 24 hours. The video shows the whole flow meanwhile."); }
}

export async function createSandbox(): Promise<{ sandbox: string; a: string; b: string }> {
  try {
    await getPools().app.query("select fd.delete_expired_sandboxes()"); // tidy up a little on every entry
    const r = await getPools().app.query("select * from fd.create_sandbox($1::interval, $2)", [SANDBOX_TTL, SANDBOX_CAP]);
    return { sandbox: r.rows[0].sandbox, a: r.rows.find((x) => x.tenant_slot === "a").tenant, b: r.rows.find((x) => x.tenant_slot === "b").tenant };
  } catch (e) {
    if ((e as { code?: string }).code === "FD001") throw new DemoFullError();
    throw asOutage(e);
  }
}
