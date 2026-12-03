#!/usr/bin/env python3
"""Mutation checks: break one protection at a time in a copy of the project, and the test suite must fail.
A mutation that leaves every test green means no test proves that protection.

  scripts/mutate.py            all mutations
  scripts/mutate.py mcp ask    only those whose name contains one of the words
The copy lives in .tmp/mutate and uses its own database (fielddesk_mut); the project itself is never changed."""
import os, re, shutil, subprocess, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WORK = os.path.join(ROOT, ".tmp", "mutate")

# (name, file, text to find, replacement) -- or a list of (find, replace) pairs in place of the last two
M = [
  ("scope: signature not checked", "db/migrations/002_scope_and_rls.sql", "if sha256(fd_private.hmac_sha256(convert_to(parts[1] || '|' || parts[2], 'UTF8'), k)) <> sha256(decode(parts[3], 'hex')) then", "if false then"),
  ("scope: expiry not checked", "db/migrations/002_scope_and_rls.sql", "if parts[2]::bigint < extract(epoch from clock_timestamp()) then return null; end if;", ""),
  ("rls: lets everything through", "db/migrations/002_scope_and_rls.sql", "to fd_app, fd_query using (%I = (select fd.scope_tenant()))", "to fd_app, fd_query using (%I is not null)"),
  ("rls: not forced", "db/migrations/002_scope_and_rls.sql", "    execute format('alter table fd.%I force row level security', t);\n", ""),
  ("grants: fd_query reads message bodies", "db/migrations/002_scope_and_rls.sql", "grant select (id, ticket_id, author_kind, created_at) on fd.ticket_messages to fd_query;", "grant select on fd.ticket_messages to fd_query;"),
  ("activity: left open", "db/migrations/004_no_shared_activity.sql", "if not (select rolsuper from pg_roles where rolname = current_user) then", "if true then"),
  ("sandbox: no lock while counting", "db/migrations/003_functions.sql", "perform 1 from fd_private.sandbox_mutex for update;", ""),
  ("sandbox: null arguments allowed", "db/migrations/003_functions.sql", "if p_cap is null or p_ttl is null then", "if false then"),
  ("names: regex not escaped", "db/migrations/003_functions.sql", "regexp_replace(lower(split_part(t.name, ' ', 1)), '([^[:alnum:]])', '\\\\\\1', 'g')", "lower(split_part(t.name, ' ', 1))"),
  ("token: revoked still works", "db/migrations/003_functions.sql", "k.token_hash = p_hash and k.revoked_at is null", "k.token_hash = p_hash"),
  ("token: expired copy still works", "db/migrations/003_functions.sql", "and t.id = k.tenant_id and t.expires_at > now()", "and t.id = k.tenant_id"),
  ("runner: brand not checked", "src/core/sql/run.ts", "if (!isGuarded(q))", "if (false)"),
  ("runner: simple protocol", "src/core/sql/run.ts", 'queryMode: "extended"', 'queryMode: "simple"'),
  ("runner: no cost limit", "src/core/sql/run.ts", 'if (typeof cost !== "number" || cost > MAX_COST)', "if (false)"),
  ("runner: no time limit", "src/core/sql/run.ts", "set_config('statement_timeout', $2, true)", "$2::text"),
  ("runner: no output cap", "src/core/sql/run.ts", "if (bytes > MAX_BYTES)", "if (false)"),
  ("runner: not read-only", "src/core/sql/run.ts", [('await client.query("set transaction read only");', ""), ('s.rows[0]?.ro !== "on" ||', "")], None),
  ("runner: login not checked", "src/core/sql/run.ts", '|| s.rows[0]?.who !== "fd_query"', ""),
  ("pools: uncertain connection reused", "src/core/db/pools.ts", "client.release(discard)", "client.release()"),
  ("pools: app login not checked", "src/core/db/pools.ts", 'if (s.rows[0]?.who !== "fd_app")', "if (false)"),
  ("guard: function list ignored", "src/core/sql/guard.ts", "    if (ok) {\n", "    if (true) {\n"),
  ("guard: unknown fields accepted", "src/core/sql/guard.ts", "if (!fields.includes(k)) {", "if (false) {"),
  ("guard: rebuilt tree not compared", "src/core/sql/guard.ts", "if (skeleton(first.tree) !== skeleton(second.tree))", "if (false)"),
  ("guard: subquery operator unchecked", "src/core/sql/guard.ts", "if (v.operName === undefined) return;", "return;"),
  ("config: logins not checked", "src/core/config.ts", 'if (user(c.DATABASE_URL_APP) !== "fd_app" || user(c.DATABASE_URL_QUERY) !== "fd_query")', "if (false)"),
  ("mcp: any token shape reaches the database", "src/core/mcp/tokens.ts", "if (!token || !SHAPE.test(token)) return null;", "if (!token) return null;"),
  ("mcp: auth not required", "src/app/api/mcp/route.ts", "{ required: true }", "{ required: false }"),
  ("mcp: token's tenant ignored", "src/core/mcp/server.ts", "extra: { ...who } };", 'extra: { ...who, tenantId: "a0000000-0000-4000-8000-000000000001" } };'),
  ("mcp: no token limit", "src/core/mcp/server.ts", "if (stop) return text(stop, true);\n    try {", "try {"),
  ("mcp: blocked not logged as blocked", "src/core/mcp/server.ts", 'outcome: blocked ? "blocked" : "failed"', 'outcome: "failed"'),
  ("ask: no other-company check", "src/core/ask/ask.ts", "if (namesOther) {", "if (false) {"),
  ("ask: numbers not checked", "src/core/ask/ask.ts", "s && !numbersCheck(s.text, p.result, question)", "s"),
  ("ask: limits skipped", "src/core/ask/ask.ts", "await checkAsk({ tenantId: input.tenantId, user", "if (false) await checkAsk({ tenantId: input.tenantId, user"),
  ("chain: wrong answers retried on the next model", "src/core/llm/chain.ts", "if (!isServiceError(e)) throw e;", ""),
  ("status: seen version ignored", "src/core/summary/summary.ts", "if (row.version !== o.seenVersion) return", "if (false) return"),
  ("status: any change allowed", "src/core/summary/summary.ts", "if (!canMove(row.status, to)) return", "if (false) return"),
  ("status: row not locked", "src/core/summary/summary.ts", "from fd.tickets where id = $1 for update", "from fd.tickets where id = $1"),
  ("summary: impossible suggestion kept", "src/core/summary/summary.ts", "if (!canMove(ticket.status, s)) return", "if (false) return"),
  ("limits: fail open", "src/core/limits/limits.ts", "throw new LimitsDownError({ cause: e });\n  } finally", "return;\n  } finally"),
  ("plan: LIMIT 1 not widened", "src/core/ask/plan.ts", "if (/\\bORDER BY\\b/.test(q.sql) && /\\nLIMIT 1$/.test(q.sql))", "if (false)"),
  ("ask: hidden tie accepted", "src/core/ask/ask.ts", "&& !tieCheck(s.text, p.result)", ""),
  ("summary: one-word next step accepted", "src/core/summary/summary.ts", ".length >= 3,", ".length >= 1,"),
  ("summary: Scheduled without a booked visit", "src/core/summary/summary.ts", 'if (s === "scheduled" && !(ticket.scheduledFor', 'if (false && !(ticket.scheduledFor'),
  ("step8: cross-site writes allowed", "src/lib/http.ts", 'if (req.headers.get("sec-fetch-site") === "cross-site") return false;\n  const origin = req.headers.get("origin");\n  return !origin || originHost(origin) === req.headers.get("host");', "return true;"),
  ("step8: huge ticket ids reach Postgres", "src/lib/http.ts", "return n <= 2_147_483_647 ? n : null;", "return n;"),
  ("step8: IPv6 not grouped by /64", "src/core/limits/limits.ts", "if (!ip.includes(\":\")) return ip;", "return ip;"),
  ("step8: no token cap", "src/core/mcp/tokens.ts", "if (active.rows[0].n >= MAX_ACTIVE_TOKENS) throw new TooManyTokensError();", ""),
  ("step8: token cap without lock", "src/core/mcp/tokens.ts", '    await tx.query("select 1 from fd.tenant_limits where tenant_id = $1 for update", [tenantId]);\n', ""),
  ("step8: MCP network not limited", "src/app/api/mcp/route.ts", "await checkMcpNetwork(ipOf(req));", ""),
  ("step8: database outage looks like an answer", "src/core/db/pools.ts", "return outage ? new BusyError(code || msg, { cause: e }) : e;", "return e;"),
  ("step8: revoked key stops the chain", "src/core/llm/chain.ts", "[401, 403, 404, 408, 429].includes(e.statusCode)", "[408, 429].includes(e.statusCode)"),
  ("step8: no saved plan when models are down", "src/core/ask/ask.ts", "if (noModel && recordedAsk(me.slot, question)) {", "if (false) {"),
  ("step8: NUL kept", "src/lib/http.ts", 'export const storable = (s: string) => s.replace(/\\u0000/g, "").toWellFormed();', "export const storable = (s: string) => s;"),
  ("answer: row count counts as a known number", "src/core/ask/answer.ts", "const known: number[] = [];", "const known: number[] = [r.rows.length];"),
]

def copy():
    shutil.rmtree(WORK, ignore_errors=True)
    shutil.copytree(ROOT, WORK, ignore=shutil.ignore_patterns("node_modules", ".next", ".env", ".git", ".tmp", ".claude"))
    os.symlink(os.path.join(ROOT, "node_modules"), os.path.join(WORK, "node_modules"))
    p = os.path.join(WORK, "tests", "env.ts"); s = open(p).read().replace('"fielddesk_test"', '"fielddesk_mut"'); open(p, "w").write(s)

def run():
    r = subprocess.run(["npx", "vitest", "run"], cwd=WORK, capture_output=True, text=True, timeout=400)
    out = re.sub(r"\x1b\[[0-9;]*m", "", r.stdout + r.stderr)
    m = re.search(r"Tests\s+(.*)", out)
    return r.returncode, (m[1] if m else out[-200:])

# A mutation only counts as caught if the same copy passes without it.
copy()
code, summary = run()
print("baseline", "|", summary, flush=True)
if code:
    sys.exit("the unmutated copy fails, so no mutation result would mean anything")

words = sys.argv[1:]
chosen = [m for m in M if not words or any(w in m[0] for w in words)]
survived = []
for name, f, a, b in chosen:
    copy()
    p = os.path.join(WORK, f); s = open(p).read()
    for x, y in (a if isinstance(a, list) else [(a, b)]):
        if x not in s: sys.exit(f"mutation '{name}' no longer matches {f}: update it")
        s = s.replace(x, y)
    open(p, "w").write(s)
    code, summary = run()
    print("caught  " if code else "SURVIVED", "|", name, "|", summary, flush=True)
    if not code: survived.append(name)
shutil.rmtree(WORK, ignore_errors=True)
subprocess.run(["docker", "exec", "askyourdata-postgres-1", "psql", "-U", "postgres", "-qc", "drop database if exists fielddesk_mut with (force)"], capture_output=True)
print(f"\n{len(chosen) - len(survived)}/{len(chosen)} caught", "· survived: " + ", ".join(survived) if survived else "")
sys.exit(1 if survived else 0)
