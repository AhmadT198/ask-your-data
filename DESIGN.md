# Ask Your Data: design system

Read this before changing any screen. It records what was built in step 7, so later work stays consistent.

## Who and what
Office staff at a service company (and a demo visitor trying it out). Mode: an app to work in,
not a marketing site. The landing page is a short gateway with one button, an example answer and what it can be fitted to.

## Principle
**The trust signals are the interface.** Every screen says whose data it is, that questions are read-only, and that
every query is shown. Blocked attempts are calm ("Protected", green shield), never alarming red.

## Tokens (src/app/globals.css)
Taken from Ops Agent's system, extended.
- Colour, restrained: neutrals plus one accent `--accent` (#0071e3 light, #2997ff dark). `--good`, `--warn` for state;
  `--shield` / `--shield-soft` for "Protected"; `--danger` only for destructive buttons (Revoke token).
- Dark mode is its own palette (prefers-color-scheme), not an inversion.
- Type: the system stack (SF Pro on Apple), tabular numbers in all data (`.tabular`), mono for SQL and tokens.
  Scale about 1.2: 13 / 15 / 16 / 24 / 30 / 48 px.
- Radius scale: tag 6 < control 8 < panel 10 < card 14. Depth: borders, one soft shadow only on overlays.
- Spacing: 4 px base; more space above headings than below.

## Components
- `ScopeStrip` (components/Badges.tsx): the always-visible trust row under the header.
- `AnswerCard` + `Chart`: badges → sentence → chart → Show query / Show rows. The top bar is the accent colour, the
  rest a tint of it. The key number counts up once.
- `SummaryCard`: summary, next step, suggested status, Apply status → native `<dialog>` confirmation.
- Status pills: a coloured dot plus the label (colour is never the only signal).

## Motion
Bars draw in from the left (550 ms, ease-out `cubic-bezier(.22,1,.36,1)`, 40 ms stagger, capped); a line draws in
700 ms; the key number counts up 900 ms; the Ask drawer slides 320 ms. Nothing moves on scroll. Under reduced motion
everything rests in its final state.

## Copy
Buttons are verb + object ("Summarize ticket", "Apply status", "Create token", "Save limits"). Errors say what
happened and what to do. Nothing invented: the landing example is computed from the seed data.

## Checked
Screens looked at by hand at 1440, 768, 390 and 320 px, light and dark. In CI (e2e/app.spec.ts): no sideways
scrolling at 320 px on every main page, and axe-core (WCAG 2.1 AA) finds no violations on them.
