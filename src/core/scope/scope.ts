// The signed tenant scope that row-level security checks. See db/migrations/002_scope_and_rls.sql.
import { createHmac } from "node:crypto";

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const SCOPE_TTL_S = 60; // far longer than any transaction here runs

export function signScope(tenantId: string, secret: string, now = Date.now()): string {
  if (!UUID.test(tenantId)) throw new Error("not a tenant id");
  const body = `${tenantId}|${Math.floor(now / 1000) + SCOPE_TTL_S}`;
  return `${body}|${createHmac("sha256", secret).update(body).digest("hex")}`;
}
