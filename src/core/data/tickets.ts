import { asTenant } from "../db/pools";
import type { Status } from "../summary/status";

export type TicketRow = { id: number; subject: string; customer: string; technician: string | null; status: Status; priority: string; updatedAt: string };
export const PAGE = 50;

export async function listTickets(tenantId: string, o: { status?: string; q?: string; page?: number }): Promise<{ rows: TicketRow[]; total: number; counts: Record<string, number> }> {
  const page = Math.max(1, o.page ?? 1);
  const where: string[] = [];
  const args: unknown[] = [];
  if (o.status === "open") where.push("k.status not in ('completed', 'cancelled')");
  else if (o.status) { args.push(o.status); where.push(`k.status = $${args.length}`); }
  if (o.q?.trim()) {
    args.push(`%${o.q.trim().replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    where.push(`(k.subject ilike $${args.length} or c.name ilike $${args.length} or k.id::text = trim('%' from $${args.length}))`);
  }
  const cond = where.length ? `where ${where.join(" and ")}` : "";
  return asTenant(tenantId, async (tx) => {
    const rows = await tx.query(
      `select k.id, k.subject, trim(c.name) as customer, n.name as technician, k.status, k.priority, k.updated_at
       from fd.tickets k join fd.customers c on c.id = k.customer_id left join fd.technicians n on n.id = k.technician_id
       ${cond} order by k.updated_at desc, k.id desc limit ${PAGE} offset ${(page - 1) * PAGE}`, args);
    const total = await tx.query(`select count(*)::int as n from fd.tickets k join fd.customers c on c.id = k.customer_id ${cond}`, args);
    const counts = await tx.query("select status, count(*)::int as n from fd.tickets group by status");
    return {
      rows: rows.rows.map((r) => ({ id: r.id, subject: r.subject, customer: r.customer, technician: r.technician, status: r.status, priority: r.priority, updatedAt: r.updated_at.toISOString() })),
      total: total.rows[0].n,
      counts: Object.fromEntries(counts.rows.map((r) => [r.status, r.n])),
    };
  });
}
