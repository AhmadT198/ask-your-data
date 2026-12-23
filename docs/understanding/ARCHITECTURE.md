# Ask Your Data: architecture map

**What it is.** A portfolio demo set in an invented service company, Demo Company 1, whose people and customers only have numbered names. It has three AI features: an **Ask** page that turns a plain-English question into one SQL query and shows a sentence, a chart or table and the SQL; a one-click summary of a ticket; and the same tools served over **MCP** to Claude Desktop. The data is a company database plus a price list that came from an Excel file. A question can only read, and only the asker's own rows, and the **database** enforces this, not a prompt. That holds even when the SQL was written by a model or by a hostile MCP client. A second company, Demo Company 2, sits hidden in the same database: no session can open it, and the isolation tests attack it (its people are numbered from 101, so a leak is easy to see).

**How a request flows, end to end.**
1. A visitor passes Turnstile once and gets a private copy of the data for 24 hours.
2. Each click is a Next.js route. The route checks origin and session, then calls the **core** (`src/core`).
3. The core checks rate limits in Upstash, replays a saved query or asks a model for one, and passes the SQL through a **guard** that parses it with Postgres's own parser.
4. The SQL then runs as a read-only login. There, **row-level security** checks a signed, expiring tenant scope.
5. Answers, refusals and changes are written to the company's own audit log (some early exits aren't; see risk 7).

**Diagrams** (open them in a browser):

| File | Shows |
|---|---|
| [system-design.html](system-design.html) | The whole system: what runs where, and which login each part uses |
| [overview.html](overview.html) | The path of a request through the code |
| [ask-flow.html](ask-flow.html) | One question, with every place it can stop or go back |

**Confidence tags.** Facts are read from code unless marked. **[INFERRED]** means deduced, with the reason given; **[AMBIGUOUS]** means not settled. File references are `path:line` against the working tree described in the footer.

---

## Subsystems

### 1. Isolation core: the database and the code that talks to it
- **Purpose:** make "one company, its own rows" true for every query, including SQL the app didn't write.
- **Key files:**
  - `db/migrations/001_roles_and_tables.sql`: four roles and nine tables;
  - `002_scope_and_rls.sql`: the signed scope, RLS, column grants;
  - `006_price_list.sql`: the two tables for imported data, with their own policy;
  - `src/core/db/pools.ts`: two pools, `asTenant`, `inTransaction`;
  - `src/core/scope/scope.ts`: signs the scope.
- **Owns:**
  - roles: `fd_owner` (owns tables, no login), `fd_cloner` (owns the few cross-tenant functions, no login), `fd_app` (the app's login), `fd_query` (the AI-SQL login) (`001:6-11`);
  - 11 tables: `tenants`, `users`, `technicians`, `customers`, `tickets`, `ticket_messages`, `audit_log`, `mcp_tokens`, `tenant_limits`, `price_list`, `source_imports`.
- **How it works:**
  - `signScope` makes `tenant|expiry|HMAC` with a 60 s lifetime (`scope.ts:5-11`).
  - `fd.scope_tenant()` checks it with a key in `fd_private`, a schema no login can read (`002:23-44`). Any mismatch returns null, so no rows.
  - A policy `tenant_only` on the first nine tables compares against that tenant, with RLS forced for the owner too (`002:56-71`).
  - The two imported-data tables have a read-only policy, `own_company`, that compares against `fd.source_tenant()` instead: the template the visitor's copy was made from (`006:39-53`).
  - `fd_query` gets `SELECT` on listed columns only: no `tenant_id`, emails, phones or message bodies (`002:74-79`, `006:56`).
- **Depends on:** `SCOPE_SECRET` (config), Supabase pooler TLS (`src/core/db/tls.ts`).

### 2. SQL guard and runner: what model-written SQL may do
- **Purpose:** reduce any SQL text to one checked `SELECT` and run it under hard caps.
- **Key files:**
  - `src/core/sql/guard.ts`: parse with libpg-query, allowlists, rebuild;
  - `src/core/sql/run.ts`: the read-only transaction;
  - `src/core/sql/schema.ts`: the entity list shown to models and to MCP clients.
- **How it works:**
  - `guard()` refuses empty or over-long input, parses, checks the tree, makes descending sorts put missing values last (`missingLast`), deparses, then re-checks the rebuilt text and compares skeletons (`guard.ts:319-333`).
  - Only that rebuilt text can run. `runGuarded` refuses any object the guard didn't produce (`run.ts:38`, `guard.ts:309`).
  - **Per query:** read-only transaction, scope plus timeouts set per transaction, a login check (`session_user` must be `fd_query`, `run.ts:54`), a planner cost cap (`run.ts:68`), a cursor, then row, cell and byte caps (`run.ts:69-90`; caps at `run.ts:8-16`).
- **Owns:** the `GuardedSql` type, `GuardError` with refusal kinds `scope | write | shape`, and `QueryError`.

### 3. Ask: question → SQL → answer
- **Purpose:** answer one question about the visitor's company with a sentence, a chart or table, and the SQL.
- **Key files:**
  - `src/core/ask/ask.ts`: orchestration;
  - `plan.ts`: the model's tool loop, at most 3 steps;
  - `values.ts`: the real words in the ticket and price-list categories, given to the model so it doesn't guess them;
  - `answer.ts`: chart, key number, and every check on the sentence;
  - `suggestions.ts`: the eight suggested questions.
- **Checks on the query, after it has run (`plan.ts:101-127`):**

| Check | What it catches | What happens |
|---|---|---|
| `final: false` | The model says it was only a first step | Its rows go back to the model, never to the visitor |
| `looksAround` | The first rows of a table, with no condition or total | Asked once; the same query again is accepted |
| `mixesLabour` | Part prices read as hourly labour rates | Asked once; the same query again is accepted |
| `countsEmptyRows` | `LEFT JOIN` with `count(*)`, which counts nobody's tickets as 1 | Sent back as an error |
| `onlyLooksUp` | A query that only finds an id or a name | Sent back as an error |

- **Checks on the sentence (`ask.ts:130-132`, functions in `answer.ts`):** it must read as a sentence, every number must be in the rows, ties must be named, "most" or "least" must be the right row, and a short list must be complete. If any fails, `templateSentence` writes a plain one from the rows. The chart and key number are always built by code.
- **Owns:** the `AskOutcome` union (`ask.ts:22`).
- **Depends on:** limits, the model chain, recordings, guard and runner, audit, `namesOtherCompany` (`src/core/tenant.ts`).

### 4. Spreadsheets as a data source
- **Purpose:** let a question use an Excel file, a CSV file or a Google Sheet shared by link.
- **Key files (`src/core/sources/`):**
  - `spreadsheet.ts`: reads the file and refuses anything it would have to guess about;
  - `mappings.ts`: which column goes where;
  - `google.ts`: downloads a shared sheet as CSV;
  - `load.ts`: swaps the old rows for the new ones in one transaction.
- **How it works:**
  - It runs from a command, never from the site: `pnpm data:import` (`scripts/import.ts`), and `db/seed.ts` for the sample. Both use the admin login.
  - Rows are stored once, on the template company. Every visitor's copy reads the same rows, and neither site login can change them (`006:55-57`).
  - It is a copy, so answers are as fresh as the last import. `src/core/data/sources.ts` names the source on an answer (`answerSource`) and fills **Admin → Data sources**, which shows the import date.

### 5. Ticket summaries and status changes
- **Purpose:** summarize a ticket thread, suggest a legal next status, and apply it only if the ticket hasn't changed.
- **Key files:**
  - `src/core/summary/summary.ts`: `getTicket`, `summarize`, `applyStatus`;
  - `src/core/summary/status.ts`: allowed moves.
- **Owns:** the ticket `version` handshake. The status changes only if `version` equals the version the person saw, and the change and its audit entry share one transaction (`summary.ts:137-149`).

### 6. MCP server
- **Purpose:** give Claude Desktop tools over the same core code.
- **Key files:**
  - `src/app/api/mcp/route.ts`: a network limit before the token lookup (`route.ts:11-20`);
  - `src/core/mcp/server.ts`: `authenticate` and `registerTools`;
  - `src/core/mcp/tokens.ts`: hashed tokens, cap of 10 active per company.
- **Tools:** `list_entities`, `run_readonly_query` (guard → `runGuarded`, `server.ts:65-92`), `get_ticket`, `summarize_ticket` (calls the same `summarize`, `server.ts:111-121`). Claude writes the SQL itself, so this path never calls this app's models for a query.

### 7. Web layer: routes, session and pages
- **Purpose:** turn HTTP into core calls safely.
- **Key files:**
  - `src/lib/http.ts`: `api()` wrapper, `sameOrigin`, `readJson`, `ticketId`;
  - `src/lib/session.ts`: signed JWT cookie holding the copy and its company, then `fd.sandbox_alive`. There are no roles: every visitor sees the admin pages;
  - `src/lib/page.ts`, `src/app/**`, `src/components/**`.
- **What it does:**
  - `api()` refuses cross-site writes. It maps `LimitedError` to 429, and `BusyError` or `LimitsDownError` to 503 (`http.ts:62-73`).
  - `getSession` returns null only for a missing, forged or expired cookie or a deleted copy. A database outage throws instead.

| Route | Called by |
|---|---|
| `/api/demo/enter` | `EnterDemo.tsx` |
| `/api/ask` | `AskProvider.tsx` |
| `/api/tickets/[id]/summary` and `/status` | `SummaryCard.tsx:24`, `:36` |
| `/api/admin/limits` | `LimitsForm.tsx` |
| `/api/admin/tokens` and `/tokens/[id]` | `McpConnect.tsx` |
| `/api/mcp` | Claude Desktop |
| `/api/cron/cleanup` | Vercel's daily cron |
| `/api/health` | A keep-alive job in another repo, every 2 days, so the free database doesn't pause (from the file's comment; that repo wasn't read) |

- **The Ask page:** `AskChat.tsx` keeps the question box right after the newest answer, so it never covers one. When the visitor scrolls by hand, it sticks to the bottom of the screen. `AnswerCard.tsx` shows a table with bars inside it when an answer has two or more number columns.

### 8. Visitor copies (sandboxes)
- **Purpose:** each visitor gets a private, writable copy of the data (and of the hidden second company, for the isolation tests).
- **Key files:** `src/core/sandbox.ts`, `db/migrations/003_functions.sql` (`create_sandbox`, `delete_expired_sandboxes`, `sandbox_alive`), `src/app/api/cron/cleanup/route.ts`.
- **How it works:**
  - The copy runs under `fd_cloner`, with a cap of 150 copies kept under a row lock (`003:14-45`). The price list isn't copied.
  - Expired copies are deleted 40 at a time: on each entry (`sandbox.ts:12`) and by the daily cron (`vercel.json`, 03:17 UTC).

### 9. Limits and budget
- **Purpose:** stop abuse and cap what the models can cost.
- **Key file:** `src/core/limits/limits.ts`.
- **What it limits:**
  - per token, user, company per day, and network per hour (`checkAsk`, `:65-70`);
  - writes per copy (`:73`);
  - MCP requests per network (`:78`);
  - new copies per network (`:83`);
  - a daily model-call budget for the whole app (`:88-101`);
  - custom questions in the public demo: 3 per copy and 10 a day per network (`reserveCustom`, `:132-141`). Taking one is a single Redis script, so two at once can't both take the last; it is given back if the models are down or no query works.
- **Fails closed:** a Redis error or a rate-limit check slower than 2 s becomes `LimitsDownError`, never "allowed" (`:36-48`).

### 10. Models and recordings
- **Key files:**
  - `src/core/llm/chain.ts`: tries models in order; only service errors move on (`isServiceError`, `withChain`);
  - `src/core/llm/models.ts`;
  - `src/core/recorded/store.ts`: recordings keyed by `slot:normalized question` or `slot:ticket` (`:15-17`).
- **Order (`config.ts:18-21`):** questions go to Nemotron Lightning, then Nemotron Ultra, then Gemini Flash-Lite. Summaries start with Ultra.
- **Modes (`AI_MODE`):**
  - `public`, for the live site: suggested questions and summaries are recorded; any other question goes live, up to the allowance above (`askCustom`). It uses the free NVIDIA and Gemini tiers (the owner's decision, 2026-12-22). On Vercel it starts only with a key for at least one model in `LLM_CHAIN`.
  - `recorded`: saved plans only. This is the off switch for spending.
  - `live`: models answer everything. Local work only; a Vercel deployment refuses to start with it.
- **A recorded question still runs its SQL live**, through the guard, on the visitor's copy (`answerRecorded`, `ask.ts:155-173`).
- **What a model provider sees:** the question, the table descriptions and category names, and up to 15 rows of a result (`ask.ts:186`, `plan.ts:118`). In live mode, summaries send the ticket's thread. All of it is invented data here; with real data, this matters.

### 11. Evals, tests and ops scripts
- **Evals:**
  - `evals/questions.ts`: 38 questions, with answers computed in TypeScript from the seed;
  - `evals/run.ts`: `--mode replay` (recorded model replies) or `--mode live` (which rewrites `evals/recordings/`; `EVAL_AT_ONCE` runs several side by side);
  - `evals/cassettes/**`.
- **Tests:**
  - `tests/*.test.ts` (Vitest; isolation tests run with the guard switched off via `unguardedForTests`, `guard.ts:311`);
  - `e2e/app.spec.ts` (Playwright, 21 tests);
  - `scripts/test-like-supabase.sh` (a migration login that isn't a superuser);
  - `scripts/mutate.py` (mutation checks).
- **CI (`.github/workflows/ci.yml`):** type check, both database test runs, eval replay, build, browser tests. `evals.yml` runs the live evals.
- **Ops:**
  - `scripts/prod-env.py` builds `.env.prod`;
  - `scripts/prod-isolation.ts` runs the isolation attacks through the real Supabase pooler;
  - `db/migrate.ts` and `db/seed.ts`. `migrate.ts` re-sets a login's password only if that login fails, or with `--set-passwords`: re-setting a working one made Supabase's pooler refuse it for minutes (2026-12-09).

---

## Hub components (understand these first; change them carefully)

| Hub | Why everything flows through it | What breaks if it changes |
|---|---|---|
| `asTenant` / `inTransaction` (`pools.ts:52-95`) | App reads and writes inside a company, audit entries and limit settings run inside it. It sets the scope and refuses any login but `fd_app` (`:92`) | Scope not set → zero rows everywhere. A connection returned dirty → the next company's request runs on it (it discards uncertain connections, `:54`, `:80`) |
| `fd.scope_tenant()` (`002:23-44`) | Every tenant RLS policy calls it, directly or through `fd.source_tenant()` | Any bug is a cross-tenant leak or a total outage. Covered by isolation tests and `prod-isolation.ts` |
| `guard()` + `runGuarded()` | The only door for SQL written outside the codebase: Ask, recordings, MCP | Loosening the allowlist lets new SQL shapes through. The read-only login, RLS and caps still hold, by design and by test |
| `ask()` (`ask.ts:28`) | The web Ask route and the evals call it. MCP has its own tool layer around the same guard and runner | Outcome kinds are what the UI and tests switch on |
| `ENTITIES` (`sql/schema.ts`) | The model's prompt, the guard's allowlist, MCP and the Data sources page all read it | A column added here but not granted in a migration fails at run time |
| `config()` (`config.ts`) | Read at server start (`src/instrumentation.ts:3`) and by most of the core | Missing or weak secrets stop the server on purpose. On Vercel it refuses `live` mode, and requires a model key in public mode, Turnstile, sslmode and a cron secret (`config.ts:46-60`) |

---

## Key flows

### A. A question in the web app (public mode, what the live site uses)
1. `POST /api/ask` → `api()` checks origin → `requireSession` → `ask()` (`src/app/api/ask/route.ts:7-14`)
2. Normalize, length check (`ask.ts:29-35`) → `checkAsk` limits (`:38`)
3. `namesOtherCompany(question, own name)`. If true, return **Protected** and log `blocked` (`ask.ts:51-55`). It reads only the text, never which companies exist, so "Demo Company 2" and an invented "Demo Company 7" get the same reply
4. Mode switch (`:57-65`). A suggested question goes to step 8. Any other first takes one custom question from the allowance (`askCustom`, `:72-96`)
5. `withChain` tries each model, and each attempt is charged 2 budget calls first (`:104-107`). `plan()` gives the model up to 3 steps in all, lookups included (`plan.ts:76-143`)
6. Each step: model SQL → `guard()` → `ORDER BY … LIMIT 1` widened to 10 so ties show → `runGuarded` as `fd_query` → the query checks in subsystem 3. A `shape` refusal or a database error goes back to the model; a `scope` or `write` refusal ends it as **Protected** (`plan.ts:131`)
7. A second model call writes one sentence, with the highest and lowest already worked out by code (`extremes`). The sentence checks decide whether it is kept (`ask.ts:127-132`). Audit `ok`, then return the answer with its source (`:133-134`)
8. *Suggested question:* look up the saved plan → guard → run live → reuse the saved sentence only if the rows hash matches (`ask.ts:155-167`)

In `live` mode, a suggested question also falls back to step 8 if every model is down or the budget is spent (`:138-142`).

### B. Entering the demo
`POST /api/demo/enter` → if a valid session exists, reuse it → otherwise Turnstile (`enter/route.ts:24-26`) → `checkNewSandbox(ip)` → `createSandbox` (tidy expired copies, then `fd.create_sandbox`) → signed cookie. "Demo full" (`FD001`) → 503 with a message (`sandbox.ts:16`).

### C. Summarize, then apply status
`summarize()`:
1. `getTicket` as `fd_app`.
2. Limits.
3. In recorded and public mode, the saved summary is used only if the thread hash still matches (`summary.ts:96-104`). Live: chain with `write_summary` as a forced tool, 1 budget call per attempt (`:107-117`).
4. A suggested status is dropped if the move isn't legal (`:76`), and "Scheduled" is dropped unless a visit is booked (`:78`).

`applyStatus()`: `select … for update` → `already` / `stale` (version differs) / `not_allowed` → update and audit in one transaction (`:137-149`).

### D. Claude Desktop query
`POST /api/mcp` → `checkMcpNetwork(ip)` before any token work (`route.ts:11-20`) → `withMcpAuth` → `authenticate` hashes the bearer and looks up the token and its company (`server.ts:18-22`, `fd.mcp_token_tenant` in `003`) → `run_readonly_query` → limits → `guard` → `runGuarded` → markdown table with the "only · read-only" badge (`server.ts:65-92`).

### E. Importing a spreadsheet (run by the owner, not the site)
`pnpm data:import <file or Google Sheets link>` → read and check every row (`readRows`) → `--check` stops here → connect with the admin login → `importRows` deletes the old rows, inserts the new ones and records the source and date, in one transaction (`load.ts:8-30`). One bad row means nothing changes.

---

## Data

| Entity | Lives in | Notes |
|---|---|---|
| Templates (2 companies) | `fd.tenants` rows with `sandbox_id is null` | Loaded by `db/seed.ts` from the deterministic generator `db/seed/generate.ts` and text in `db/seed/content.ts` |
| Visitor copies | `fd.tenants` rows sharing a `sandbox_id`, with `expires_at` | Copies of the company's people, customers, tickets and messages (`003:29-44`). About 1.4 MB each (`sandbox.ts:4`) |
| Tickets, messages, customers, technicians, users | `fd.*` keyed `(tenant_id, id)` | Ticket ids are equal across copies; RLS tells them apart |
| Price list | `fd.price_list`, on the template only | From `db/samples/price-list.xlsx`. Read by every copy of that company |
| Where a table came from | `fd.source_imports` | File name, kind, row count and import date |
| Audit log | `fd.audit_log` | Insert-only for `fd_app` (`002:85`) |
| MCP tokens | `fd.mcp_tokens` | SHA-256 hash and a 4-character hint only |
| Scope key | `fd_private.scope_key` | Readable only by `fd_owner` through `scope_tenant` |
| Rate-limit counters, custom questions, daily budget | Upstash, prefix `ayd:` | The Redis database is shared with another project |
| Recordings | `evals/recordings/{ask,summaries}.json` | Shipped with the app and read from disk at runtime |
| "Today" | `src/core/demo.ts` (`AS_OF = 2026-11-16`) | Fixed, so recorded answers stay true |

---

## External dependencies and what happens when each is down

The behaviours for the database, Upstash, the models and Turnstile were checked in outage drills on 2026-12-03. Public mode and Google Sheets came later and weren't part of them; their rows are read from code.

| Service | Used for | When it's down |
|---|---|---|
| Supabase Postgres (transaction pooler for the app logins) | Everything | APIs return 503 "can't be reached". Pages show `src/app/error.tsx`. The landing page still loads |
| Upstash Redis | Limits, custom questions and budget | Browsing works. AI features are paused with a clear message. New entries get 503 (fails closed) |
| NVIDIA NIM / Google Gemini (OpenRouter is supported, not in the default order) | Custom questions | The chain moves to the next model. With all down, suggested questions still work and a custom question isn't used up |
| Cloudflare Turnstile | Entry only | 503 "bot check couldn't be reached" (`enter/route.ts:26`) |
| Vercel cron | Daily cleanup | Copies are still tidied on each new entry (`sandbox.ts:12`) |
| Google Sheets | The import command only | The import stops and the old rows stay. The site doesn't notice |

---

## Surprises and risks

1. **The per-company query cap lives in process memory.** `inFlight` is a `Map` (`run.ts:35`), so "two queries at once per company" holds per server instance. On Vercel, several instances can each allow two. [INFERRED from Vercel's serverless model] The real safety net is the `fd_query` connection limit of 10 (`001:10`) and the pool size of 4 (`pools.ts:17`).
2. **A company name without a number isn't recognised as a company.** "Kestrel HVAC" could be a customer, so it goes on as a normal question. The model then looks for a customer by that name and can answer "0 tickets" instead of "I don't know that name" (seen live, 2026-12-23). No other company's rows are involved. The database function `fd.names_other_tenant` (`005`) did this check before and is no longer called by the app.
3. **`evals/run.ts` opens the admin connection without `pgConfig`** (`evals/run.ts:50`), so it would fail TLS against Supabase. This is harmless today because evals run only locally and in CI. [INFERRED]
4. **Migration 004's hardening does nothing on Supabase.** The migration login isn't a superuser, so revoking `pg_stat_activity` and similar raises `NOT_HARDENED` (`004:9-12`). There, the guard is the only barrier for those catalog reads. `prod-isolation.ts` checks that the guard refuses them.
5. **The query checks in `plan.ts` read the SQL as text.** They are patterns for mistakes models really made, not proofs. A differently written mistake can pass, which is why the SQL is always shown.
6. **An answer can fail because of auditing.** `auditNow` failing fails the whole request (`audit.ts:18-19`): "nothing is answered unlogged". This is deliberate, but it makes the audit insert part of the critical path.
7. **Some early exits aren't logged,** for example an empty or over-long question (`ask.ts:34-35`), a ticket that isn't found (`summary.ts:69`), Upstash being down during a summary (`summary.ts:91`) or an MCP call (`server.ts:48`), and MCP's network limit (`route.ts:13-16`). None of them returns company rows. Listing the tables over MCP isn't logged either.
8. **An applied migration still contains the old company name** in a comment (`003:78`). It can't be edited: `db/migrate.ts` refuses to run if an applied file's hash changes.
9. **The isolation checks against production are manual.** CI runs isolation tests on a local Postgres twice: with a superuser, and with a login like Supabase's. The real-pooler check (`scripts/prod-isolation.ts`) runs only when someone runs it.
10. **The Google Sheets address isn't documented by Google** (`google.ts:1-2`), so it could change. Downloading the sheet and importing the file always works.

---

## Open questions

- **[AMBIGUOUS] Does the per-instance query cap (risk 1) matter at the expected traffic?** It would be settled by measuring concurrent Vercel instances under load, or by moving the cap to Redis.
- **[AMBIGUOUS] How do large spreadsheets behave?** The importer allows 10 MB and 20,000 price-list rows, but only small files have been tried.

## Suggested next questions

1. "Path: model SQL → a row of the other company. Which layers would each have to fail?"
2. "Explain `fd.scope_tenant` and why the HMAC is compared by hash."
3. "What exactly does the guard allow? Walk through `checkTree` with a real question."
4. "How do recordings stay honest when a visitor changes tickets?" (`rowsHash`, `threadHash`)
5. "What would I change to add a second spreadsheet?" (a migration, `schema.ts`, `mappings.ts`)

---

*Mapped 2026-12-04 and refreshed 2026-12-23 against commit `147b23e` plus the question-box, answer-card and other-company changes published with this file (`ask.ts`, `tenant.ts`, `AskChat.tsx`, `AnswerCard.tsx`, `globals.css`, `e2e/app.spec.ts`). Scope: `src/`, `db/`, `evals/` (not the cassette JSON), `scripts/`, `tests/` and `e2e/` structure, and CI. Not read line by line: the middle of `guard.ts` (its allowlists and `checkTree`), most UI components, and the test bodies.*
