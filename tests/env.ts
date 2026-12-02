// The tests' own database and settings, the same on a laptop and in CI. Nothing here is a real secret.
const host = process.env.TEST_PG ?? "localhost:5452";
// TEST_ADMIN: a second way to run the suite, with a migration login that isn't a superuser, like Supabase's
export const ADMIN_URL = process.env.TEST_ADMIN ?? `postgresql://postgres:postgres@${host}/postgres`;
export const TEST_DB = "fielddesk_test";
export const SCOPE_SECRET = "test-only-scope-secret-0123456789abcdef";
Object.assign(process.env, {
  NODE_ENV: "test",
  DATABASE_URL_APP: `postgresql://fd_app:app-local@${host}/${TEST_DB}`,
  DATABASE_URL_QUERY: `postgresql://fd_query:query-local@${host}/${TEST_DB}`,
  SCOPE_SECRET,
  SESSION_SECRET: "test-only-session-secret-0123456789abcdef",
  UPSTASH_REDIS_REST_URL: process.env.TEST_REDIS ?? "http://localhost:8089",
  UPSTASH_REDIS_REST_TOKEN: "local-dev-token",
  // Each test file counts its own limits and budget: shared counters made results depend on earlier runs.
  REDIS_PREFIX: `ayd-test:${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
});
