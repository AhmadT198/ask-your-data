// Loads the two template companies. Visitors never see these rows: they get copies.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { pgConfig } from "../src/core/db/tls";
import { importRows } from "../src/core/sources/load";
import { PRICE_LIST_MAP } from "../src/core/sources/mappings";
import { readRows } from "../src/core/sources/spreadsheet";
import { generate, type Company } from "./seed/generate";
import { PRICE_FILES } from "./seed/price-list";

/** Deletes and reloads the templates. Needs the admin login. */
export async function seed(admin: pg.Client) {
  const bulk = async (table: string, cols: string[], rows: unknown[][]) => {
    for (let i = 0; i < rows.length; i += 500) {
      const chunk = rows.slice(i, i + 500);
      const values = chunk.map((row, r) => `(${row.map((_, c) => `$${r * cols.length + c + 1}`).join(",")})`).join(",");
      await admin.query(`insert into fd.${table} (${cols.join(",")}) values ${values}`, chunk.flat());
    }
  };
  await admin.query("begin");
  try {
    await admin.query("delete from fd.tenants where sandbox_id is null");
    for (const c of [generate("a"), generate("b")]) await load(c, bulk, admin);
    // The sample price lists come in the way a client's would: from the spreadsheet, through the importer.
    for (const slot of ["a", "b"] as const) {
      const name = PRICE_FILES[slot];
      const rows = readRows(readFileSync(join(import.meta.dirname, "samples", name)), name, PRICE_LIST_MAP);
      await importRows(admin, { slot, map: PRICE_LIST_MAP, rows, source: { name, kind: name.endsWith(".csv") ? "CSV" : "Excel" } });
    }
    await admin.query("commit");
    // The cost check in src/core/sql/run.ts relies on the planner knowing how big these are.
    await admin.query("analyze fd.tickets, fd.ticket_messages, fd.customers, fd.technicians, fd.price_list");
  } catch (e) {
    await admin.query("rollback");
    throw e;
  }
}

async function load(c: Company, bulk: (t: string, cols: string[], rows: unknown[][]) => Promise<void>, admin: pg.Client) {
  await admin.query("insert into fd.tenants (id, slot, name, trade) values ($1,$2,$3,$4)", [c.id, c.slot, c.name, c.trade]);
  await admin.query("insert into fd.tenant_limits (tenant_id) values ($1)", [c.id]);
  await bulk("users", ["tenant_id", "id", "name", "email", "role"], c.users.map((u) => [c.id, u.id, u.name, u.email, u.role]));
  await bulk("technicians", ["tenant_id", "id", "name", "team", "hired_on", "active"], c.technicians.map((t) => [c.id, t.id, t.name, t.team, t.hiredOn, t.active]));
  await bulk("customers", ["tenant_id", "id", "name", "kind", "city", "email", "phone", "created_at"],
    c.customers.map((x) => [c.id, x.id, x.name, x.kind, x.city, x.email, x.phone, x.createdAt]));
  await bulk("tickets", ["tenant_id", "id", "customer_id", "technician_id", "subject", "category", "priority", "status", "created_at",
    "scheduled_for", "closed_at", "invoice_total", "updated_at"],
    c.tickets.map((t) => [c.id, t.id, t.customerId, t.technicianId, t.subject, t.category, t.priority, t.status, t.createdAt, t.scheduledFor,
      t.closedAt, t.invoiceTotal, t.updatedAt]));
  await bulk("ticket_messages", ["tenant_id", "id", "ticket_id", "author_kind", "author_name", "body", "created_at"],
    c.messages.map((m) => [c.id, m.id, m.ticketId, m.kind, m.author, m.body, m.at]));
}

if (process.argv[1] === import.meta.filename) {
  const url = process.env.DATABASE_URL_ADMIN;
  if (!url) throw new Error("DATABASE_URL_ADMIN is not set");
  const admin = new pg.Client(pgConfig(url));
  await admin.connect();
  try {
    await seed(admin);
    console.log("templates loaded");
  } finally {
    await admin.end();
  }
}
