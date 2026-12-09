import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loginWorks, syncPasswords } from "../db/migrate";
import { ADMIN_URL, TEST_DB } from "./env";

// Re-setting a password that already works gives it a new salt, and Supabase's pooler then refused the
// login for minutes (production, 2026-12-09). So a normal migration run must leave working passwords alone.
const urls = { fd_app: process.env.DATABASE_URL_APP!, fd_query: process.env.DATABASE_URL_QUERY! };
let admin: pg.Client;
// The stored verifier, when this login may read it (a Supabase-like admin can't; then only the return value is checked).
const verifiers = async () =>
  admin.query("select rolname, rolpassword from pg_authid where rolname in ('fd_app', 'fd_query') order by 1")
    .then((r) => JSON.stringify(r.rows), () => null);

beforeAll(async () => {
  admin = new pg.Client({ connectionString: ADMIN_URL.replace(/\/postgres$/, `/${TEST_DB}`) });
  await admin.connect();
});
afterAll(() => admin.end());

describe("database passwords on migrate", () => {
  it("a working login is detected, a wrong password is not", async () => {
    expect(await loginWorks(urls.fd_query)).toBe(true);
    expect(await loginWorks(urls.fd_query.replace(":query-local@", ":wrong@"))).toBe(false);
  });

  it("leaves passwords that already work untouched", async () => {
    const before = await verifiers();
    expect(await syncPasswords(admin, urls)).toEqual([]);
    expect(await verifiers()).toBe(before);
  });

  it("re-sets both when forced, and both logins still work after", async () => {
    expect(await syncPasswords(admin, urls, { force: true })).toEqual(["fd_app", "fd_query"]);
    expect(await loginWorks(urls.fd_app)).toBe(true);
    expect(await loginWorks(urls.fd_query)).toBe(true);
  });
});
