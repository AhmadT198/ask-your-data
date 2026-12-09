// Applies db/migrations/*.sql in order, once each, then sets the scope key and any of the two logins'
// passwords that don't work yet, from the environment. Runs as the admin login; nothing else in the project uses it.
//   pnpm db:migrate                      normal run
//   pnpm db:migrate -- --set-passwords   also re-set passwords that already work
import { createHash, createHmac, pbkdf2Sync, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import pg from "pg";
import { pgConfig } from "../src/core/db/tls";

const need = (name: string) => {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set`);
  return v;
};
const passwordOf = (url: string) => decodeURIComponent(new URL(url).password);

/** What Postgres itself would store for a password, so the password never appears in a statement or a log. */
export function scramVerifier(password: string, salt = randomBytes(16), n = 4096) {
  const salted = pbkdf2Sync(password.normalize("NFKC"), salt, n, 32, "sha256");
  const mac = (m: string) => createHmac("sha256", salted).update(m).digest();
  const stored = createHash("sha256").update(mac("Client Key")).digest("base64");
  return `SCRAM-SHA-256$${n}:${salt.toString("base64")}$${stored}:${mac("Server Key").toString("base64")}`;
}

/** Returns the warnings the migrations raised. They are never only notices: each is something to decide about. */
export async function migrate(admin: pg.Client, log: (m: string) => void = () => {}): Promise<string[]> {
  const warnings: string[] = [];
  const onNotice = (n: { severity?: string; message?: string }) => { if (n.severity === "WARNING") warnings.push(n.message ?? ""); };
  admin.on("notice", onNotice);
  await admin.query("create schema if not exists fd_migrations");
  await admin.query("create table if not exists fd_migrations.applied (name text primary key, sha256 text not null, at timestamptz not null default now())");
  await admin.query("select pg_advisory_lock(hashtext('fd_migrations'))"); // two deploys at once
  try {
    const dir = join(import.meta.dirname, "migrations");
    for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
      const sql = readFileSync(join(dir, name), "utf8");
      const sha = createHash("sha256").update(sql).digest("hex");
      const done = await admin.query<{ sha256: string }>("select sha256 from fd_migrations.applied where name = $1", [name]);
      if (done.rows[0] && done.rows[0].sha256 !== sha) throw new Error(`${name} changed after it was applied. Add a new migration instead.`);
      if (done.rows[0]) continue;
      await admin.query("begin");
      try {
        await admin.query(sql);
        await admin.query("insert into fd_migrations.applied (name, sha256) values ($1, $2)", [name, sha]);
        await admin.query("commit");
      } catch (e) {
        await admin.query("rollback");
        throw new Error(`${name}: ${(e as Error).message}`, { cause: e });
      }
      log(`applied ${name}`);
    }
  } finally {
    await admin.query("select pg_advisory_unlock(hashtext('fd_migrations'))");
    admin.off("notice", onNotice);
  }
  return warnings;
}

/** Sets both passwords and the scope key unconditionally (a fresh database, as in the tests). */
export async function setSecrets(admin: pg.Client, v: { app: string; query: string; scope: string }) {
  await setScopeKey(admin, v.scope);
  for (const [role, password] of [["fd_app", v.app], ["fd_query", v.query]] as const) {
    if (!password) throw new Error(`the connection string for ${role} has no password`);
    await admin.query(`alter role ${role} password ${pg.escapeLiteral(scramVerifier(password))}`);
  }
}

/** Whether this connection string logs in now. Only a refused password counts as "no"; any other error is thrown. */
export async function loginWorks(url: string): Promise<boolean> {
  const c = new pg.Client(pgConfig(url));
  try {
    await c.connect();
    await c.query("select 1");
    return true;
  } catch (e) {
    if ((e as { code?: string }).code === "28P01") return false;
    throw e;
  } finally {
    await c.end().catch(() => {});
  }
}

type Role = "fd_app" | "fd_query";
/** Sets the passwords of the logins that don't work yet (or of both, with force). Returns the roles it set.
 *  Re-setting a working password gives it a new salt, and Supabase's pooler then refused that login for
 *  minutes (2026-12-09), so a normal run leaves working passwords alone. */
export async function syncPasswords(admin: pg.Client, urls: Record<Role, string>, o: { force?: boolean } = {}): Promise<Role[]> {
  const roles: Role[] = [];
  for (const role of ["fd_app", "fd_query"] as const) {
    if (o.force || !(await loginWorks(urls[role]))) roles.push(role);
  }
  for (const role of roles) {
    const password = passwordOf(urls[role]);
    if (!password) throw new Error(`the connection string for ${role} has no password`);
    await admin.query(`alter role ${role} password ${pg.escapeLiteral(scramVerifier(password))}`);
  }
  return roles;
}

export async function setScopeKey(admin: pg.Client, scope: string) {
  const key = Buffer.from(scope, "utf8");
  if (key.length < 32 || key.length > 64) throw new Error("SCOPE_SECRET must be 32 to 64 bytes");
  await admin.query("insert into fd_private.scope_key (key) values ($1) on conflict (only_row) do update set key = excluded.key", [key]);
}

if (process.argv[1] === import.meta.filename) {
  const admin = new pg.Client(pgConfig(need("DATABASE_URL_ADMIN")));
  await admin.connect();
  try {
    const warnings = await migrate(admin, console.log);
    // --set-passwords: re-set both even if they work (after changing them in the env). Expect the pooler to
    // refuse the logins for a few minutes afterwards.
    const set = await syncPasswords(admin, { fd_app: need("DATABASE_URL_APP"), fd_query: need("DATABASE_URL_QUERY") },
      { force: process.argv.includes("--set-passwords") });
    console.log(set.length ? `passwords set: ${set.join(", ")}` : "passwords already work; left unchanged");
    await setScopeKey(admin, need("SCOPE_SECRET"));
    for (const w of warnings) console.warn(`WARNING: ${w}`);
    console.log(warnings.length ? "database is up to date, with the warnings above" : "database is up to date");
  } finally {
    await admin.end();
  }
}
