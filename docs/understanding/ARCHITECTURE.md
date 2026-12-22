# Ask Your Data: architecture map

**What it is.** A portfolio demo set in an invented service company, Demo Company 1, whose people and customers only have numbered names. It has three AI features: a one-click summary of a ticket, an **Ask** panel that turns a plain-English question into one SQL query and shows the number, a chart and the SQL, and the same tools served over **MCP** to Claude Desktop. A question can only read, and only the asker's own rows, and the **database** enforces this, not a prompt. That holds even when the SQL was written by a model or by a hostile MCP client. A second company, Demo Company 2, sits hidden in the same database: no session can open it, and the isolation tests attack it (its people are numbered from 101, so a leak is easy to see).

**How a request flows, end to end.**
1. A visitor passes Turnstile once and gets a private copy of the data for 24 hours.
2. Each click is a Next.js route. The route checks origin and session, then calls the **core** (`src/core`).
3. The core checks rate limits in Upstash, asks a model (or replays a recording), and passes any SQL through a **guard** that parses it with Postgres's own parser.
4. The SQL then runs as a read-only login. There, **row-level security** checks a signed, expiring tenant scope.
5. Every outcome is written to the company's own audit log.

Overview diagram: [overview.html](overview.html) (open it in a browser).

```
Browser ─HTTPS+cookie─┐                    ┌─ Upstash Redis (limits, fails closed)
                      ├─ Next.js routes ── core ─┼─ Model chain (NIM → Gemini) or recordings
Claude Desktop ─MCP───┘   src/app/api/*   src/core├─ SQL guard ──► Postgres as fd_query (read-only, RLS)
                                                  └─ Postgres as fd_app (tickets, audit, tokens; RLS)
```

**Confidence tags.** Facts are read from code unless marked. **[INFERRED]** means deduced, with the reason given; **[AMBIGUOUS]** means not settled. File references are `path:line` against the working tree described in the footer.

---

## Subsystems

### 1. Isolation core: the database and the code that talks to it
- **Purpose:** make "one company, its own rows" true for every query, including SQL the app didn't write.
- **Key files:**
  - `db/migrations/001_roles_and_tables.sql`: four roles and nine tables;
  - `002_scope_and_rls.sql`: the signed scope, RLS, column grants;
  - `src/core/db/pools.ts`: two pools, `asTenant`, `inTransaction`;
  - `src/core/scope/scope.ts`: signs the scope.
- **Owns:**
  - roles: `fd_owner` (owns tables, no login), `fd_cloner` (owns the few cross-tenant functions), `fd_app` (the app's login), `fd_query` (the AI-SQL login) (`001:6-11`);
  - tables: `tenants`, `users`, `technicians`, `customers`, `tickets`, `ticket_messages`, `audit_log`, `mcp_tokens`, `tenant_limits`.
- **How it works:**
  - `signScope` makes `tenant|expiry|HMAC` with a 60 s lifetime (`scope.ts:5-11`).
  - `fd.scope_tenant()` checks it with a key in `fd_private`, a schema no login can read (`002:23-44`). Any mismatch returns null, so no rows.
  - A policy `tenant_only` on every table compares against that tenant, with RLS forced for the owner too (`002:56-71`).
  - `fd_query` gets `SELECT` on listed columns only: no `tenant_id`, emails, phones or message bodies (`002:75-79`).
- **Depends on:** `SCOPE_SECRET` (config), Supabase pooler TLS (`src/core/db/tls.ts`).

### 2. SQL guard and runner: what model-written SQL may do
- **Purpose:** reduce any SQL text to one checked `SELECT` and run it under hard caps.
- **Key files:**
  - `src/core/sql/guard.ts`: parse with libpg-query, allowlists, rebuild;
  - `src/core/sql/run.ts`: the read-only transaction;
  - `src/core/sql/schema.ts`: the entity list shown to models. Columns marked `listValues` also show their real values (`src/core/ask/values.ts`), so models don't guess category names.
  - `src/core/sources/`: brings spreadsheets in. `spreadsheet.ts` reads and checks, `mappings.ts` says which column goes where, `google.ts` fetches a shared sheet, `load.ts` swaps the rows in one transaction. Run by `scripts/import.ts` and `db/seed.ts`, never by the site.
  - `db/migrations/006_price_list.sql`: imported rows are stored once, on the template company. `fd.source_tenant()` lets every visitor's copy of that company read them, and no login can change them.
- **How it works:**
  - `guard()` refuses empty or over-long input, parses, checks the tree, deparses, then re-checks the rebuilt text and compares skeletons (`guard.ts:309-322`).
  - Only that rebuilt text can run. `runGuarded` refuses any object the guard didn't produce (`run.ts:38`, `guard.ts:299`).
  - **Per query:** read-only transaction, scope plus timeouts set per transaction, a login check (`session_user` must be `fd_query`), a planner cost cap, a cursor, then row, cell and byte caps (`run.ts:44-91`; caps at `run.ts:8-16`).
- **Owns:** the `GuardedSql` type, `GuardError` with refusal kinds `scope | write | shape`, and `QueryError`.

### 3. Ask: question → SQL → answer
- **Purpose:** answer one question about the visitor's company with a sentence, key number, chart, table and the SQL.
- **Key files:** `src/core/ask/ask.ts` (orchestration), `plan.ts` (model tool loop), `answer.ts` (chart, number and sentence checks), `suggestions.ts` (the chips).
- **Lookup check:** the first rows are shown as the answer, so a query that only finds an id or a name (`onlyLooksUp`, `plan.ts`) is sent back to the model instead of being shown.
- **Name checks:** `answer.ts` matches names whole, so "Demo Technician 1" isn't found in "Demo Technician 10", and a number inside a name is no evidence for a count.
- **Owns:** the `AskOutcome` union (`ask.ts:22`).
- **Depends on:** limits, the model chain, recordings, guard and runner, audit, `fd.names_other_tenant`.

### 4. Ticket summaries and status changes
- **Purpose:** summarize a ticket thread, suggest a legal next status, and apply it only if the ticket hasn't changed.
- **Key files:**
  - `src/core/summary/summary.ts`: `getTicket`, `summarize`, `applyStatus`;
  - `src/core/summary/status.ts`: allowed moves.
- **Owns:** the ticket `version` handshake. The status changes only if `version` equals the version the person saw, and the change and its audit entry share one transaction (`summary.ts:133-146`).

### 5. MCP server
- **Purpose:** give Claude Desktop the same four tools the app uses.
- **Key files:**
  - `src/app/api/mcp/route.ts`: a network limit before the token lookup (`route.ts:11-20`);
  - `src/core/mcp/server.ts`: `authenticate` and `registerTools`;
  - `src/core/mcp/tokens.ts`: hashed tokens, cap of 10 active per company.
- **Tools:** `list_entities`, `run_readonly_query` (guard → `runGuarded`, `server.ts:65-77`), `get_ticket`, `summarize_ticket` (calls the same `summarize`, `server.ts:111-118`).

### 6. Web layer: routes, session and pages
- **Purpose:** turn HTTP into core calls safely.
- **Key files:**
  - `src/lib/http.ts`: `api()` wrapper, `sameOrigin`, `readJson`, `ticketId`;
  - `src/lib/session.ts`: signed JWT cookie holding the copy and its company, then `fd.sandbox_alive`. There are no roles: every visitor sees the admin pages;
  - `src/lib/page.ts`, `src/app/**`, `src/components/**`.
- **What it does:**
  - `api()` refuses cross-site writes. It maps `LimitedError` to 429 with Retry-After, and `BusyError` or `LimitsDownError` to 503 (`http.ts:63-74`).
  - `getSession` returns null only for a missing, forged or expired cookie or a deleted copy. A database outage throws instead (`getSession`).
  - Client components call: `/api/demo/enter` (EnterDemo), `/api/ask` (AskProvider), `/api/admin/limits` (LimitsForm), `/api/admin/tokens` (McpConnect). These are [EXTRACTED] from `fetch` calls. SummaryCard calls the ticket summary and status routes [INFERRED from its name and those routes; not grepped].

### 7. Visitor copies (sandboxes)
- **Purpose:** each visitor gets a private, writable copy of the data (and of the hidden second company, for the isolation tests).
- **Key files:** `src/core/sandbox.ts`, `db/migrations/003_functions.sql` (`create_sandbox`, `delete_expired_sandboxes`, `sandbox_alive`), `src/app/api/cron/cleanup/route.ts`.
- **How it works:**
  - The copy runs under `fd_cloner`, with a cap of 150 copies kept under a row lock (`003:14-45`).
  - Expired copies are deleted 40 at a time: on each entry (`sandbox.ts:12`) and by the daily cron (`vercel.json`, 03:17 UTC).

### 8. Limits and budget
- **Purpose:** stop abuse and cap what the models can cost.
- **Key file:** `src/core/limits/limits.ts`.
- **What it limits:**
  - per token, user, company per day, and network per hour (`checkAsk`, `:65-70`);
  - writes per copy (`:73`);
  - MCP requests per network (`:78`);
  - new copies per network (`:83`);
  - a daily model-call budget for the whole app (`:88-101`);
  - custom questions in the public demo: 3 per copy and 10 a day per network (`reserveCustom`). Taking one is a single Redis script, so two at once can't both take the last; it is given back if the models are down or no query works.
- **Fails closed:** a Redis error or a check slower than 2 s becomes `LimitsDownError`, never "allowed" (`:36-47`).

### 9. Models and recordings
- **Key files:**
  - `src/core/llm/chain.ts`: tries models in order; only service errors move on (`:15-27`, `:37-48`);
  - `src/core/llm/models.ts`;
  - `src/core/recorded/store.ts`: recordings keyed by `slot:normalized question` or `slot:ticket` (`:15-17`).
- **Modes (`AI_MODE`):**
  - `live`: models answer everything. Local work only; a Vercel deployment refuses to start with it.
  - `recorded`: saved plans only, but **their SQL runs live** through the guard on the visitor's copy (`answerRecorded`). This is the off switch for spending.
  - `public`: suggested questions and summaries stay recorded; any other question goes live, up to the allowance above (`askCustom`). It uses the free NVIDIA and Gemini tiers (the owner's decision, 2026-12-22). On Vercel it starts only with a key for at least one model in `LLM_CHAIN`.

### 10. Evals, tests and ops scripts
- **Evals:**
  - `evals/questions.ts`: 38 questions, with answers computed in TypeScript from the seed;
  - `evals/run.ts`: `--mode replay` (recorded model replies) or `--mode live` (which rewrites `evals/recordings/`; `EVAL_AT_ONCE` runs several side by side);
  - `evals/cassettes/**`.
- **Tests:**
  - `tests/*.test.ts` (Vitest; isolation tests run with the guard switched off via `unguardedForTests`, `guard.ts:301`);
  - `e2e/app.spec.ts` (Playwright);
  - `scripts/test-like-supabase.sh` (a migration login that isn't a superuser);
  - `scripts/mutate.py` (mutation checks).
- **Ops:**
  - `scripts/prod-env.py` builds `.env.prod` (renamed from `.env.production` on 2026-12-09, see risk 2);
  - `scripts/prod-isolation.ts` runs the isolation attacks through the real Supabase pooler;
  - `db/migrate.ts` and `db/seed.ts`. `migrate.ts` re-sets a login's password only if that login fails, or with `--set-passwords`: re-setting a working one made Supabase's pooler refuse it for minutes (2026-12-09).

---

## Hub components (understand these first; change them carefully)

| Hub | Why everything flows through it | What breaks if it changes |
|---|---|---|
| `asTenant` / `inTransaction` (`pools.ts:52-95`) | Every app read and write, audit entry and limit read runs inside it. It sets the scope and refuses any login but `fd_app` (`:92`) | Scope not set → zero rows everywhere. A connection returned dirty → the next company's request runs on it (it discards uncertain connections, `:54`, `:80`) |
| `fd.scope_tenant()` (`002:23-44`) | Every RLS policy calls it | Any bug is a cross-tenant leak or a total outage. Covered by isolation tests and `prod-isolation.ts` |
| `guard()` + `runGuarded()` | The only door for SQL written outside the codebase: Ask, recordings, MCP | Loosening the allowlist lets new SQL shapes through. Layers 2–4 still hold, by design and by test |
| `ask()` (`ask.ts:28`) | The web Ask route and the evals call it. MCP has its own tool layer around the same guard and runner | Outcome kinds are what the UI and tests switch on |
| `config()` (`config.ts`) | Read at server start (`src/instrumentation.ts:3`) and by every module | Missing or weak secrets stop the server on purpose. On Vercel it refuses `live` mode, and requires a model key in public mode, Turnstile, sslmode and a cron secret (`:52` on) |

---

## Key flows

### A. Typed or chip question in the web app (live mode)
1. `POST /api/ask` → `api()` checks origin → `requireSession` → `ask()` (`src/app/api/ask/route.ts:7-13`)
2. Normalize, length check (`ask.ts:26-32`) → `checkAsk` limits (`:35`)
3. `fd.names_other_tenant(question)` as `fd_app`. If true, return **Protected** and log `blocked` (`:49-53`; function in `005_shared_first_word.sql`)
4. Mode switch (`:58-66`): recorded goes to step 8. Public does too for a suggested question; for any other it first takes one custom question from the allowance
5. `withChain` tries each model. Each attempt is charged 2 budget calls first (`:62-65`) → `plan()` gives the model up to 3 tool steps (`plan.ts:38-81`)
6. Model SQL → `guard()` → `ORDER BY … LIMIT 1` widened to 10 so ties show → `runGuarded` as `fd_query` → the model marks each query `final` or not: rows of a first step go back to it and are never shown. Lookups, peeks at a table, `LEFT JOIN` with `count(*)` and labour rates read from part prices also go back (`plan.ts`). `guard()` sorts missing values last
7. A second model call writes one sentence. The highest and lowest are worked out in code and given to it. Code keeps the sentence only if it reads as one, every number is in the rows, ties are named, the "most" or "least" is the right row, and a short list is complete; otherwise it uses a template (`answerLive` in `ask.ts`, checks in `answer.ts`). Audit `ok`, return the chart and key number built by code
8. *Recorded or no model:* look up the saved plan → guard → run live → reuse the saved sentence only if the rows hash matches (`ask.ts:111-123`). If every model is down or the budget is spent, chips still get this path (`:94-98`)

### B. Entering the demo
`POST /api/demo/enter` → if a valid session exists, reuse it → otherwise Turnstile (`enter/route.ts:25-27`) → `checkNewSandbox(ip)` → `createSandbox` (tidy expired copies, then `fd.create_sandbox`) → signed cookie. "Demo full" (`FD001`) → 503 with a message (`sandbox.ts:16`).

### C. Summarize, then apply status
`summarize()`:
1. `getTicket` as `fd_app`.
2. Limits.
3. In recorded and public mode, the saved summary is used only if the thread hash still matches (`summary.ts:95-102`). Live: chain with `write_summary` as a forced tool, 1 budget call per attempt (`:106-110`).
4. A suggested status is dropped if the move isn't legal (`:76`).

`applyStatus()`: `select … for update` → `already` / `stale` (version differs) / `not_allowed` → update and audit in one transaction (`:133-146`).

### D. Claude Desktop query
`POST /api/mcp` → `checkMcpNetwork(ip)` before any token work (`route.ts:11-19`) → `withMcpAuth` → `authenticate` hashes the bearer and looks up the token and its company (`server.ts:18-22`, `fd.mcp_token_tenant` in `003`) → `run_readonly_query` → limits → `guard` → `runGuarded` → markdown table with the "only · read-only" badge (`server.ts:65-77`).

---

## Data

| Entity | Lives in | Notes |
|---|---|---|
| Templates (2 companies) | `fd.tenants` rows with `sandbox_id is null` | Loaded by `db/seed.ts` from the deterministic generator `db/seed/generate.ts` and text in `db/seed/content.ts` |
| Visitor copies | `fd.tenants` rows sharing a `sandbox_id`, with `expires_at` | Full copies of all tenant tables (`003:29-44`). About 1.4 MB each (`sandbox.ts:4`) |
| Tickets, messages, customers, technicians, users | `fd.*` keyed `(tenant_id, id)` | Ticket ids are equal across copies; RLS tells them apart |
| Audit log | `fd.audit_log` | Insert-only for `fd_app` (`002:85`) |
| MCP tokens | `fd.mcp_tokens` | SHA-256 hash and a 4-character hint only |
| Scope key | `fd_private.scope_key` | Readable only by `fd_owner` through `scope_tenant` |
| Rate-limit counters, daily budget | Upstash, prefix `ayd:` | The database is shared with the Ops Agent project |
| Recordings | `evals/recordings/{ask,summaries}.json` | Shipped with the app and read from disk at runtime |
| "Today" | `src/core/demo.ts` (`AS_OF = 2026-11-16`) | Fixed, so recorded answers stay true |

---

## External dependencies and what happens when each is down

These behaviours were checked in the step-8 outage drills on 2026-12-03; the drill logs are in `.tmp/drills/`, which is not in git.

| Service | Used for | When it's down |
|---|---|---|
| Supabase Postgres (eu-west-1, transaction pooler :6543 for the app logins) | Everything | APIs return 503 "can't be reached". Pages show `src/app/error.tsx`. The landing page still loads (`page.tsx` catches the session error) |
| Upstash Redis | Limits and budget | Browsing works. AI features are paused with a clear message. New entries get 503 (fails closed) |
| NVIDIA NIM / Google Gemini / OpenRouter | Live AI | The chain moves to the next model. With all down, chips use saved plans and typed questions get "can't be reached". A custom question that gets no answer isn't used up |
| Cloudflare Turnstile | Entry only | 503 "bot check couldn't be reached" (`enter/route.ts:27`) |
| Vercel cron | Daily cleanup | Copies are still tidied on each new entry (`sandbox.ts:12`) |

---

## Surprises and risks

1. **The per-company query cap lives in process memory.** `inFlight` is a `Map` (`run.ts:35`), so "two queries at once per company" holds per server instance. On Vercel, several instances can each allow two. [INFERRED from Vercel's serverless model] The real safety net is the `fd_query` connection limit of 10 (`001:10`) and the pool size of 4 (`pools.ts:17`).
2. **Fixed 2026-12-09: the production env file was loaded by Next.js.** It was called `.env.production`, which Next.js loads on every local `pnpm build` or `pnpm start`, so a local build connected to the production database (2026-12-04, nothing written). It is now `.env.prod`, which Next.js never loads; `scripts/prod-env.py` and `scripts/prod-isolation.ts` use the new name.
3. **`evals/run.ts` opens the admin connection without `pgConfig`**, so it would fail TLS against Supabase. This is harmless today because evals run only locally and in CI. [INFERRED]
4. **Migration 004's hardening does nothing on Supabase.** The migration login isn't a superuser, so revoking `pg_stat_activity` and similar raises `NOT_HARDENED` (`004:9-12`). There, the guard is the only barrier for those catalog reads. `prod-isolation.ts` checks that the guard refuses them.
5. **The cross-company name check is a courtesy layer, not a security one.** Since migration 005 (uncommitted), a shared first word ("Demo") no longer counts, so "company 2's customers" isn't marked **Protected**. It still returns only the asker's rows, because RLS decides that.
6. **An answer can fail because of auditing.** `auditNow` failing fails the whole request (`audit.ts:18`): "nothing is answered unlogged". This is deliberate, but it makes the audit insert part of the critical path.
7. **An applied migration still contains the old company name** in a comment (`003:78`). It can't be edited: `db/migrate.ts` refuses to run if an applied file's hash changes.
8. **The isolation checks against production are manual.** CI runs isolation tests on a local Postgres twice: with a superuser, and with a login like Supabase's. The real-pooler check (`scripts/prod-isolation.ts`) runs only when someone runs it.

---

## Open questions

- **[AMBIGUOUS] Should `docs/` be published in the public repo?** The user removed `.claude/` from history but asked to keep `.github/`. This folder is uncommitted until they say.
- **[AMBIGUOUS] Does the per-instance query cap (risk 1) matter at the expected traffic?** It would be settled by measuring concurrent Vercel instances under load, or by moving the cap to Redis.
- **[AMBIGUOUS] How SummaryCard calls its routes** wasn't read line by line. Reading `src/components/SummaryCard.tsx` would settle it.

## Suggested next questions

1. "Path: model SQL → a row of the other company. Which layers would each have to fail?"
2. "Explain `fd.scope_tenant` and why the HMAC is compared by hash."
3. "What exactly does the guard allow? Walk through `checkTree` with a real question."
4. "How do recordings stay honest when a visitor changes tickets?" (`rowsHash`, `threadHash`)
5. "What stops a visitor from spending the whole AI budget?"

---

*Mapped 2026-12-04 from commit `0d80fe1`, plus the uncommitted rename to Demo Company 1/2 and migration `005_shared_first_word.sql`. Scope: `src/`, `db/`, `evals/` (not the cassette JSON), `scripts/`, `tests/` and `e2e/` structure, CI, `infra/`. I didn't read every line of `guard.ts` (322 lines; I read its entry points and constants), the UI components beyond their `fetch` calls, or `tokens.ts` line by line. Partly refreshed 2026-12-22 for the one-company demo, `public` mode and generic names; line numbers in the parts not touched then may have moved. Refresh the parts touched by `git diff 0d80fe1` when the structure changes.*
