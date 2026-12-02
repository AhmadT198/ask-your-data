// Ticket statuses, and which changes are allowed. Code decides this; a model only suggests.
export const STATUSES = ["new", "scheduled", "in_progress", "waiting_parts", "waiting_customer", "completed", "cancelled"] as const;
export type Status = (typeof STATUSES)[number];
export const LABEL: Record<Status, string> = {
  new: "New", scheduled: "Scheduled", in_progress: "In progress", waiting_parts: "Waiting for parts",
  waiting_customer: "Waiting for customer", completed: "Completed", cancelled: "Cancelled",
};
const NEXT: Record<Status, Status[]> = {
  new: ["scheduled", "in_progress", "waiting_customer", "cancelled"],
  scheduled: ["in_progress", "waiting_parts", "waiting_customer", "completed", "cancelled"],
  in_progress: ["scheduled", "waiting_parts", "waiting_customer", "completed", "cancelled"],
  waiting_parts: ["in_progress", "scheduled", "cancelled"],
  waiting_customer: ["new", "scheduled", "in_progress", "completed", "cancelled"],
  completed: ["in_progress"], // reopened
  cancelled: ["new"], // reopened
};
export const canMove = (from: Status, to: Status) => NEXT[from].includes(to);
export const isStatus = (s: unknown): s is Status => typeof s === "string" && (STATUSES as readonly string[]).includes(s);
