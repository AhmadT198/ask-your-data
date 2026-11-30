// What questions may be asked about. The database grants say the same thing a second time
// (db/migrations/002_scope_and_rls.sql); tests/isolation.test.ts checks that the two agree.
export type Column = { name: string; type: string; about: string };
export type Entity = { name: string; about: string; columns: Column[] };

export const ENTITIES: Entity[] = [
  {
    name: "tickets", about: "One service request from a customer.",
    columns: [
      { name: "id", type: "int", about: "ticket number" },
      { name: "customer_id", type: "int", about: "customers.id" },
      { name: "technician_id", type: "int", about: "technicians.id; null until assigned" },
      { name: "subject", type: "text", about: "short title typed by the desk" },
      { name: "category", type: "text", about: "kind of equipment; sometimes null" },
      { name: "priority", type: "text", about: "low, normal, high, urgent" },
      { name: "status", type: "text", about: "new, scheduled, in_progress, waiting_parts, waiting_customer, completed, cancelled. Open means not completed and not cancelled" },
      { name: "created_at", type: "timestamptz", about: "when it was reported (UTC)" },
      { name: "scheduled_for", type: "timestamptz", about: "latest booked visit; null if none" },
      { name: "closed_at", type: "timestamptz", about: "when it was completed; null for every other status. 'Closed' means completed" },
      { name: "invoice_total", type: "numeric", about: "US dollars; null if not invoiced" },
    ],
  },
  {
    name: "customers", about: "People and businesses served by this company.",
    columns: [
      { name: "id", type: "int", about: "" },
      { name: "name", type: "text", about: "may contain stray spaces or different capitals" },
      { name: "kind", type: "text", about: "home or business" },
      { name: "city", type: "text", about: "sometimes null" },
      { name: "created_at", type: "timestamptz", about: "customer since" },
    ],
  },
  {
    name: "technicians", about: "Field staff of this company.",
    columns: [
      { name: "id", type: "int", about: "" },
      { name: "name", type: "text", about: "" },
      { name: "team", type: "text", about: "" },
      { name: "hired_on", type: "date", about: "" },
      { name: "active", type: "boolean", about: "false: no longer works here" },
    ],
  },
  {
    name: "ticket_messages", about: "Messages on a ticket. The text itself is not available to queries; use get_ticket.",
    columns: [
      { name: "id", type: "int", about: "" },
      { name: "ticket_id", type: "int", about: "tickets.id" },
      { name: "author_kind", type: "text", about: "customer, dispatcher, technician, system" },
      { name: "created_at", type: "timestamptz", about: "" },
    ],
  },
];

export const TABLES = new Map(ENTITIES.map((e) => [e.name, new Set(e.columns.map((c) => c.name))]));
export const COLUMN_NAMES = new Set(ENTITIES.flatMap((e) => e.columns.map((c) => c.name)));
