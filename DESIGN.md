# Ask Your Data: design system

Read this before changing any screen. It records what was built, so later work stays consistent.

## Who and what
Office staff at a service company (and a demo visitor trying it out). Mode: an app to work in. The landing page is a
short gateway with one button, an example answer and what it can be fitted to.

## Principles
1. **The answer is the page.** Ask is a full page and the first screen after "Try the demo": sentence, chart, then the
   closed query and rows. With no chart, the rows are open.
2. **The trust signals are always there.** Every page says that questions are read-only and that every query
   is shown. Blocked attempts are calm ("Protected", green shield), never alarming red.

## Look: friendly glass over a braid
- **Braid** (`src/components/braid/`): six ribbons that weave over and under each other, drawn on a canvas. It is the one
  loud element; everything else stays quiet. On the landing page it measures the text and stays clear of it
  (`tests/braid.test.ts` proves it). It moves on the landing page and on Ask, and holds still where people read tables.
- **Glass** (`.glass`): only over the braid, only on large surfaces. Cards 68% white, bars and the question box 82%
  (`.glass-strong`), sheets with tables 90% (`.sheet`). Buttons and chart bars are solid. With "reduce transparency" on,
  it all becomes solid.

## Tokens (src/app/globals.css)
- Ribbons: `#ffc845 #ff7d92 #4b9fe0 #5accb0 #ff9f59 #8ed8f2` on the sky `--bg` #e2f2fc.
- `--ink-fill` / `--on-ink`: main buttons, the visitor's questions, the current tab. Navy with white; in dark mode, yellow
  with navy.
- `--highlight` marks the leading bar and the line; `--bar` is every other bar. `--shield` for "Protected"; `--danger` only
  for destructive buttons (Revoke token).
- Dark mode is its own palette (prefers-color-scheme), with dimmed ribbons.
- Type: **Gabarito** (`font-display`) for headings and big numbers, **Figtree** for the rest. Both are stored in
  `src/app/fonts/` with their SIL Open Font Licences. Tabular numbers in data, mono for SQL and tokens.
- Radius: tag 7 < control 12 < panel 14 < card 24. Buttons are at least 44 px high.
- Icons: Lucide (ISC licence).

## Components
- `AskProvider`: holds the conversation above the pages, so it survives visiting a ticket or reloading. Entering the demo
  again clears it.
- `AskChat`: greeting with all suggested questions, the conversation (oldest first), and the question box fixed at the
  bottom. A new answer scrolls into view above the box.
- `AnswerCard` + `Chart`: sentence → chart → badges → Show query / Show rows. A big number is sized by its length, so it
  stays on one line. Lines with six points or fewer label every point.
- `ScopeStrip`: the trust row under the header. `SummaryCard`: summary, next step, suggested status → confirmation dialog.
- Status pills: a coloured dot plus the label (colour is never the only signal).

## Motion
- The braid drifts slowly, one full turn in about 44 s. "Pause background" stops it and is remembered. Reduced motion stops
  it too, and then the button is hidden. When the text beside it changes size, it eases to its new place.
- Bars draw in from the left (550 ms), a line in 700 ms, a big number counts up in 900 ms, once, for new answers only.

## Copy
Buttons are verb + object ("Summarize ticket", "Create token"). Errors say what happened and what to do. Nothing invented:
the landing example is computed from the seed data.

## Checked
In CI (e2e/app.spec.ts): no sideways scrolling at 320 px, axe-core (WCAG 2.1 AA) in light and dark, new answers visible
above the question box, and the background moving, pausing and staying still. By hand: every screen at 1440, 768, 390 and
320 px. axe can't judge text over a canvas, so contrast on the glass was measured from pixels: lowest 4.7:1.
