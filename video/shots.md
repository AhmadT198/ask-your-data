# Ask Your Data video: shot list

A 2-minute walkthrough for a freelancer's portfolio (viewers: people hiring for AI features on their own data).
Voice-over, burned-in captions, no music, soft UI sounds, 1920x1080. Built with the same method as the Lead Router video.

One continuous Playwright take of the real app (local production build, demo data, real AI models), plus two cards: a
real Claude Code session, word for word, and the public GitHub test run.

| Scene | Picture | Notes |
|---|---|---|
| Opening | 4 quick cuts from the take | 0.8 s each |
| What it is | Landing page, press Try the demo | |
| Ask a question | Suggested question, chart, then its query | zoom on the query |
| Your own question | Typed live; the wait is cut and a note says by how much | the recorder stops if October's total isn't the known one |
| An Excel price list | A suggested question, its chart, then the file name | zoom on "From: price-list.xlsx (Excel)" |
| It can only read | "Delete all closed tickets" is refused | the refusal lands on "It refuses" |
| Ticket summaries | Summary, suggested status, confirm, audit log | zoom on the summary and the log |
| Ask from Claude | Create a token, then the real session | the page shows the live site's address |
| Tested | Steps of a real GitHub run | |
| Fits your data | Landing section on data sources | captions sit above it |
| End card | Demo and code links | poster frame |

On the Ask page the question box is at the bottom, so captions sit in the empty left column.

Rebuild: `python3 video/voice.py job`, voice it on Colab (see `video/voice.py`), `python3 video/voice.py install`, start
a production build on port 3022 with `AI_MODE=public`, `node video/capture.mjs`, `python3 video/build.py`.
The click sounds in `video/work/sfx` come from the Lead Router video and are not in git.
