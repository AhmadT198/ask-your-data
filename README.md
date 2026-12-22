# Ask Your Data

Ask a question about your business in plain English and get the answer, a chart, and the exact database query behind
it. It can also summarize a long support ticket in one click, and it works from Claude too.

![A question answered with a sentence, a chart and its query](docs/img/ask.png)

- **Live demo:** https://ask-your-data-one.vercel.app (no sign-up)
- **Video (about 2 minutes):** https://ask-your-data-one.vercel.app/ask-your-data-demo.mp4

This is a portfolio project. The company in it is invented, and so is every ticket, customer and technician.

## The business case

**The problem.** The answers a team needs are in its database, but getting them out takes someone who writes SQL. So
people wait, or they decide without the number.

**The constraint.** An AI that writes database queries can get things wrong: it can state a number that isn't there,
read data it shouldn't, or be talked into changing something. A prompt that says "please don't" isn't protection.

**The decision.** Let the AI write the query, and let ordinary code and the database decide what is allowed:

- **A question can't change anything.** AI-written queries run through a database login that can only read.
- **Every query is checked before it runs**, using PostgreSQL's own parser. It must be a single read, over an approved
  list of tables and columns.
- **Every query is limited** to 3 seconds and 200 rows, so one bad question can't slow the database down.
- **Made-up numbers are caught.** If the AI's sentence contains a number that isn't in the result, the sentence is
  thrown away and replaced with a plain one built from the data. So is a sentence that names the wrong row as the
  highest or lowest.
- **Common query mistakes are caught.** For example, someone with no tickets is never counted as having one, and a
  missing value never comes out as the highest.
- **You can always see the query**, and every question and change goes into an audit log.
- **The AI only suggests changes to a ticket.** A person confirms each one.

**The result.** On a set of 38 questions with known answers, all 38 come back right, in two full runs in a row with the live
AI. Earlier runs got one to three wrong, and most of those mistakes are now blocked in code. The same check covers 163 ticket
summaries, and 162 pass. Both run on every change to the code, using saved AI replies and a real database.

**What it doesn't solve.** An AI can still misread a question it hasn't been tested on, which is why the query is always
there to check. Some questions can be read two ways. "Revenue per month" could go by the date a ticket was
opened or closed, and the AI picks one. The query shows which, and naming the date in the question settles it.

## What it costs per 100 questions

| | |
|---|---|
| Tokens, measured on the 38 test questions | about 180,000 in and 43,000 out |
| On a small paid model at $0.10 in / $0.50 out per million tokens | about 4 cents |
| This demo | $0, on NVIDIA's and Google's free tiers |

Free tiers are slow at times (an answer takes roughly 5 to 25 seconds) and their terms limit commercial use, so a real
installation should use a paid model.

## What works with your data

| Source | How |
|---|---|
| PostgreSQL, including Supabase | Read directly, through a read-only login |
| Excel (`.xlsx`) and CSV | Imported with one command |
| Google Sheets shared by link | Imported with one command |
| Other databases, CRMs and apps | Can be added |

The demo uses the first two: tickets, customers and technicians are in PostgreSQL, and the price list is an Excel file.
One question can use both, such as "How many open tickets do we have per category, and what is the hourly labour rate for
each?" The answer says which source it came from.

It can be fitted to your data source and your scale. The tables it can read, the wording, the suggested questions, the
limits and the look can all be changed.

### Bringing in a spreadsheet

```bash
pnpm data:import price-list.xlsx --check     # reads and checks it; changes nothing
pnpm data:import price-list.xlsx             # replaces the old rows with the new ones
pnpm data:import "https://docs.google.com/spreadsheets/d/…"
```

- **All or nothing.** If one row is wrong, nothing changes, and the message names the row and column:
  `row 14: Price (USD) should be a number, not "call us"`.
- **It doesn't guess.** Merged cells, repeated codes, formula errors and dates like 03/04/2026 are refused.
- **It is a copy.** Answers are as fresh as the last import. **Admin → Data sources** shows the date.
- **Limits:** 10 MB, one header row, and the first sheet only. A Google Sheet must be shared with "Anyone with the
  link"; private sheets can be downloaded and imported as a file. Google doesn't document the address this uses, so it
  could change.

## Ask from Claude

The same data is available to Claude through [MCP](https://modelcontextprotocol.io), the standard way to give Claude
a tool. You need Node.js and Claude Desktop.

1. In the demo, open **Admin → Connect via MCP** and press **Create token**. Copy it: it is shown once.
2. Copy the config from the same page.
3. In Claude Desktop, open **Settings → Developer → Edit Config**, paste it in, and restart.
4. Ask: "Using ask-your-data, which technicians closed the most tickets last month?"

The demo deletes your copy of the data after 24 hours, and the token stops working with it.

| Tool | What it does |
|---|---|
| `list_entities` | Lists the tables and columns Claude may read |
| `run_readonly_query` | Runs one read-only query, with the same checks as above |
| `get_ticket` | Returns one ticket with its messages |
| `summarize_ticket` | Returns the AI summary of a ticket |

## How it works

```mermaid
flowchart LR
  P[Person in the web app] --> L{Limits}
  C[Claude, through MCP] --> L
  L -->|plain question| M[AI writes a query]
  M --> G[Query check]
  L -->|query from Claude| G
  G --> D[(PostgreSQL, read-only login)]
  D --> A[Sentence, chart, query]
  L -.-> R[(Audit log)]
  G -.-> R
```

- **App:** Next.js 16, React 19, TypeScript, Tailwind 4
- **Data:** PostgreSQL on Supabase, with row-level security
- **Limits:** Upstash Redis
- **AI:** NVIDIA Nemotron, with Gemini as the backup, through the Vercel AI SDK
- **Hosting:** Vercel

[docs/understanding/ARCHITECTURE.md](docs/understanding/ARCHITECTURE.md) goes through it file by file.

## Run it yourself

You need Docker, Node 22 and pnpm 10.

```bash
cp .env.example .env     # works as is; add an NVIDIA or Google key for live AI
pnpm install
pnpm db:up               # PostgreSQL and Redis in Docker
pnpm db:migrate
pnpm db:seed             # the demo data
pnpm dev                 # http://localhost:3000
```

Without a key, set `AI_MODE=recorded` in `.env`: the suggested questions and ticket summaries then use saved answers.

```bash
pnpm test                                                 # unit, security and API tests
pnpm build && pnpm test:e2e                               # browser tests
npx tsx --env-file=.env evals/run.ts --mode replay        # the 38 questions and the summaries
```

## Handover: what to change for your own data

| To change | Edit |
|---|---|
| Which tables and columns can be read | `src/core/sql/schema.ts`, and the grants in `db/migrations/` |
| Which spreadsheet columns are imported, and where to | `src/core/sources/mappings.ts` |
| The suggested questions | `src/core/ask/suggestions.ts` |
| What the AI is told about your business | `src/core/ask/plan.ts` |
| Which AI models are used, and in what order | `LLM_CHAIN` and `SUMMARY_LLM_CHAIN` in `.env` |
| How many questions people can ask | **Admin → Limits** in the app |
| The questions with known answers | `evals/questions.ts` |
| The look | `src/app/globals.css` and [DESIGN.md](DESIGN.md) |

Then run the 38-question check again. It is the quickest way to see whether a change made the answers worse.
