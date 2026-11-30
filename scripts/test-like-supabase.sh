#!/usr/bin/env bash
# Runs the whole suite on a throwaway Postgres whose migration login is not a superuser, like Supabase's:
# it may create roles and databases and bypasses row-level security, and that's all.
set -euo pipefail
cd "$(dirname "$0")/.."
name=askyourdata-supatest
docker rm -f "$name" >/dev/null 2>&1 || true
docker run -d --rm --name "$name" -e POSTGRES_PASSWORD=postgres -p 127.0.0.1:5453:5432 postgres:17-alpine >/dev/null
trap 'docker rm -f "$name" >/dev/null' EXIT
until docker exec "$name" pg_isready -h localhost -U postgres -q; do sleep 0.5; done
docker exec "$name" psql -U postgres -q \
  -c "create role sb_admin login password 'sb' createrole createdb bypassrls" \
  -c "grant pg_monitor, pg_signal_backend to sb_admin" \
  -c "create role anon nologin" -c "create role authenticated nologin" -c "create role service_role nologin bypassrls"
TEST_PG=localhost:5453 TEST_ADMIN=postgresql://sb_admin:sb@localhost:5453/postgres EXPECT_HARDENED=0 npx vitest run "$@"
