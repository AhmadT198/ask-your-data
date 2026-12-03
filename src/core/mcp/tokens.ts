// MCP tokens: shown once, stored only as a hash, revocable, and dead when the visitor's copy expires.
import { createHash, randomBytes } from "node:crypto";
import { audit } from "../audit/audit";
import { asTenant, getPools } from "../db/pools";

const hash = (token: string) => createHash("sha256").update(token).digest();
const SHAPE = /^fdk_[A-Za-z0-9_-]{43}$/;

export type TokenInfo = { id: string; name: string; hint: string; createdAt: string; lastUsedAt: string | null; revokedAt: string | null };

export const MAX_ACTIVE_TOKENS = 10;
export class TooManyTokensError extends Error {
  constructor() { super(`A company can have up to ${MAX_ACTIVE_TOKENS} active MCP tokens. Revoke one to create another.`); }
}

export async function createToken(tenantId: string, name: string, actor: string): Promise<{ token: string; info: TokenInfo }> {
  const clean = name.replace(/\s+/g, " ").trim().slice(0, 60) || "Claude Desktop";
  const token = `fdk_${randomBytes(32).toString("base64url")}`;
  return asTenant(tenantId, async (tx) => {
    // Locks the company's row so two requests at once can't both pass the count.
    await tx.query("select 1 from fd.tenant_limits where tenant_id = $1 for update", [tenantId]);
    const active = await tx.query("select count(*)::int as n from fd.mcp_tokens where revoked_at is null");
    if (active.rows[0].n >= MAX_ACTIVE_TOKENS) throw new TooManyTokensError();
    const r = await tx.query(
      "insert into fd.mcp_tokens (tenant_id, name, token_hash, hint) values ($1, $2, $3, $4) returning id, name, hint, created_at, last_used_at, revoked_at",
      [tenantId, clean, hash(token), token.slice(-4)]);
    await audit(tx, tenantId, { actor, action: "token_created", outcome: "ok", detail: { name: clean, hint: token.slice(-4) } });
    return { token, info: row(r.rows[0]) };
  });
}

export async function listTokens(tenantId: string): Promise<TokenInfo[]> {
  return asTenant(tenantId, async (tx) => (await tx.query("select id, name, hint, created_at, last_used_at, revoked_at from fd.mcp_tokens order by created_at desc")).rows.map(row));
}

export async function revokeToken(tenantId: string, id: string, actor: string): Promise<boolean> {
  return asTenant(tenantId, async (tx) => {
    const r = await tx.query("update fd.mcp_tokens set revoked_at = now() where id = $1 and revoked_at is null returning name, hint", [id]);
    if (r.rowCount) await audit(tx, tenantId, { actor, action: "token_revoked", outcome: "ok", detail: { name: r.rows[0].name, hint: r.rows[0].hint } });
    return !!r.rowCount;
  });
}

/** Which tenant a token belongs to, or null. A malformed token never reaches the database. */
export async function verifyToken(token: string | undefined): Promise<{ tenantId: string; tokenId: string; name: string } | null> {
  if (!token || !SHAPE.test(token)) return null;
  const r = await getPools().app.query("select tenant, token_id, token_name from fd.mcp_token_tenant($1)", [hash(token)]);
  const x = r.rows[0];
  return x ? { tenantId: x.tenant, tokenId: x.token_id, name: x.token_name } : null;
}

const row = (r: Record<string, unknown>): TokenInfo => ({
  id: String(r.id), name: String(r.name), hint: String(r.hint), createdAt: (r.created_at as Date).toISOString(),
  lastUsedAt: r.last_used_at ? (r.last_used_at as Date).toISOString() : null, revokedAt: r.revoked_at ? (r.revoked_at as Date).toISOString() : null,
});
