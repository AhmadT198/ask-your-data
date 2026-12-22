// Records the walkthrough as one continuous take, paced by the narration (voice clips + durations.json first).
// Adapted from the Lead Router video.
//
//   node video/capture.mjs                  # against http://localhost:3022
//
// Record against a local production build in AI_MODE=public with real model keys and no Turnstile key: the live site's
// bot check stops automated browsers. The typed questions are answered by the real models during the take.
// Writes video/work/raw.webm and video/work/timeline.json: scene starts, plus the events the edit needs (clicks,
// page changes, the waits it shortens, and where to zoom).
import { createRequire } from "node:module";
import { readFileSync, writeFileSync, mkdirSync, renameSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const require = createRequire(join(here, "../package.json"));
const { chromium } = require("@playwright/test");

const BASE = process.env.BASE ?? "http://localhost:3022";
const W = 1600, H = 900;
const work = join(here, "work");
mkdirSync(join(work, "video"), { recursive: true });
const durations = JSON.parse(readFileSync(join(work, "durations.json"), "utf8"));
const asset = (f, query = "") => pathToFileURL(resolve(here, "assets", f)).href + query;

// In every page: a visible cursor + click ripple (headless recordings have no pointer), and a fade in from the site's sky colour.
const PAGE_INIT = () => {
  // The cover: an adopted style sheet (it exists before <html> does, and hydration never touches it) draws
  // html::before over everything. It lifts once images are in and one-off entrance animations are done, so the first
  // frame after the cut is the finished page (looping animations are left alone; 1.5 s at most).
  const COVER = (o, ms, ease) => `html::before{content:"";position:fixed;inset:0;z-index:2147483647;background:#e2f2fc;pointer-events:none;opacity:${o};transition:opacity ${ms}ms ${ease}}`;
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(COVER(1, 0, "linear"));
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
  window.__cover = (o, ms, ease) => sheet.replaceSync(COVER(o, ms, ease));
  const lift = async () => {
    const once = document.getAnimations().filter((x) => x.effect?.getTiming().iterations !== Infinity).map((x) => x.finished.catch(() => {}));
    await Promise.race([Promise.all(once), new Promise((r) => setTimeout(r, 1500))]);
    requestAnimationFrame(() => requestAnimationFrame(() => { window.__cover(0, 200, "cubic-bezier(.22,1,.36,1)"); window.__lifted = true; }));
  };
  if (document.readyState === "complete") lift(); else addEventListener("load", lift);
  const install = () => {
    if (location.protocol === "file:" || document.getElementById("__cur")) return; // no pointer on the full-screen cards
    const c = document.createElement("div");
    c.id = "__cur";
    c.style.cssText = "position:fixed;z-index:2147483646;left:0;top:0;width:22px;height:22px;pointer-events:none;"
      + "background:url(\"data:image/svg+xml;utf8,<svg xmlns='http://www.w3.org/2000/svg' width='22' height='22'><path d='M3 2l15 9-7 1.5L8 20z' fill='%2314324a' stroke='white' stroke-width='1.5'/></svg>\") no-repeat;";
    document.documentElement.appendChild(c);
    const xy = JSON.parse(sessionStorage.getItem("__xy") || "[800,450]");
    c.style.transform = `translate(${xy[0]}px,${xy[1]}px)`;
    addEventListener("mousemove", (e) => { c.style.transform = `translate(${e.clientX}px,${e.clientY}px)`; sessionStorage.setItem("__xy", JSON.stringify([e.clientX, e.clientY])); }, true);
    addEventListener("mousedown", (e) => {
      const r = document.createElement("div");
      r.style.cssText = `position:fixed;z-index:2147483645;left:${e.clientX - 18}px;top:${e.clientY - 18}px;width:36px;height:36px;border-radius:50%;`
        + "background:rgba(232,57,95,.3);pointer-events:none;transition:transform .45s ease,opacity .45s ease;";
      document.documentElement.appendChild(r);
      requestAnimationFrame(() => { r.style.transform = "scale(2.2)"; r.style.opacity = "0"; });
      setTimeout(() => r.remove(), 500);
    }, true);
  };
  if (document.readyState === "loading") addEventListener("DOMContentLoaded", install); else install();
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: W, height: H }, colorScheme: "light", recordVideo: { dir: join(work, "video"), size: { width: W, height: H } } });
  await ctx.addInitScript(PAGE_INIT);
  const page = await ctx.newPage();
  // The setup page prints the address it is served from. Show the live site's, which is what a visitor sees there.
  await page.route("**/admin/mcp**", (r) => r.continue({ headers: { ...r.request().headers(), "x-forwarded-host": "ask-your-data-one.vercel.app", "x-forwarded-proto": "https" } }));
  // Mask the token before the page ever shows it: a readable key in a public video looks like a leak.
  await page.route("**/api/admin/tokens", async (r) => { const res = await r.fetch(); await r.fulfill({ response: res, json: { ...(await res.json()), token: `fdk_${"•".repeat(24)}` } }); });
  const tVideo = Date.now(); // the recording starts about here
  const timeline = [], events = [];
  let t0 = Date.now();
  const now = () => (Date.now() - t0) / 1000;
  const log = (kind, extra = {}) => events.push({ t: now(), kind, ...extra });
  const start = () => timeline.at(-1).start;
  /** Waits until `s` seconds into this scene's narration. */
  const at = async (s) => { const w = start() + 0.35 + s - now(); if (w > 0) await sleep(w * 1000); };

  async function moveTo(locator, { click = true } = {}) {
    await locator.scrollIntoViewIfNeeded();
    const b = await locator.boundingBox();
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 22 });
    await sleep(200);
    if (click) await press();
  }
  async function press() { log("click"); await page.mouse.down(); await page.mouse.up(); await sleep(400); }
  async function smoothScroll(locatorOrY, ms = 1000, offset = 90) {
    const y = typeof locatorOrY === "number" ? locatorOrY
      : await locatorOrY.evaluate((el, o) => el.getBoundingClientRect().top + scrollY - o, offset);
    await page.evaluate(async ([to, ms]) => {
      const from = scrollY, t = performance.now();
      await new Promise((done) => { const f = (n) => { const k = Math.min(1, (n - t) / ms); const e = k < .5 ? 4 * k ** 3 : 1 - (-2 * k + 2) ** 3 / 2;
        scrollTo(0, from + (to - from) * e); k < 1 ? requestAnimationFrame(f) : done(); }; requestAnimationFrame(f); });
    }, [y, ms]);
  }
  /** A page change: fade out, load, and the init script fades the new page in. */
  let cutAway = 0; // seconds of this scene the edit removes
  async function go(url) {
    const w = now();
    log("whoosh");
    await page.evaluate(() => window.__cover?.(1, 150, "ease-in")).catch(() => {});
    await sleep(150);
    await page.goto(url, { waitUntil: "load" });
    await page.waitForFunction(() => window.__lifted === true, null, { timeout: 5000 });
    log("loaded");
    cutAway += Math.max(0, now() - w - 0.15);
  }
  /** Marks an element to zoom on. The edit does the zoom: the page's fixed parts would jump if the browser did it. */
  async function punch(locator, { scale = 1.3, hold = 2400, cx } = {}) {
    const b = await locator.boundingBox();
    log("punch", { scale, dur: 0.75 + hold / 1000 + 0.6, cx: cx ?? (b.x + b.width / 2) / W, cy: (b.y + b.height / 2) / H });
    await sleep(750 + hold + 600);
  }
  const answers = page.locator("article");
  /** Presses Enter, waits for the real answer, and marks the wait so the edit can shorten it (and say so). */
  async function enterAndWait(done, show = 1.6) {
    log("click");
    await page.keyboard.press("Enter");
    const sent = now();
    await done();
    const got = now();
    if (got - sent > show + 0.6) { log("wait", { from: sent + show, to: got - 0.15 }); cutAway += got - 0.15 - sent - show; }
    process.stdout.write(`  answered in ${(got - sent).toFixed(1)}s\n`);
  }
  async function typeQuestion(q, ms) {
    await moveTo(page.getByLabel("Your question"));
    await page.keyboard.type(q, { delay: ms });
  }
  /** A scene lasts at least its narration plus `pad`. */
  async function scene(id, fn, pad = 0.8) {
    const begin = now();
    cutAway = 0;
    timeline.push({ id, start: begin });
    process.stdout.write(`▶ ${id} @ ${begin.toFixed(1)}s\n`);
    await fn();
    const want = durations[id] + 0.35 + pad + cutAway - (now() - begin);
    if (want > 0) await sleep(want * 1000);
  }

  await page.goto(`${BASE}/?stay=1`);
  await page.getByRole("heading", { level: 1 }).waitFor();
  await sleep(2000);
  t0 = Date.now();

  await scene("title", async () => {
    await page.mouse.move(1000, 640, { steps: 10 });
    await at(durations.title - 1.6);
    await moveTo(page.getByRole("button", { name: "Try the demo" }));
    await page.waitForURL("**/ask");
    await page.getByRole("heading", { level: 1, name: /What do you want to know/ }).waitFor();
  }, 0.3);

  await scene("pick", async () => {
    const q = page.getByRole("button", { name: "Which technicians closed the most tickets last month?" });
    await at(0.6);
    await moveTo(q, { click: false });
    await at(durations.pick * 0.62); // the question has been read out
    await press();
    await page.mouse.move(W - 90, H * 0.45, { steps: 14 });
    await answers.first().waitFor();
    log("note", { text: "Suggested questions use a saved AI answer. The query runs live.", dur: 4 });
  }, 1.0);

  await scene("query", async () => {
    await at(0.7);
    await moveTo(answers.first().getByRole("button", { name: "Show query" }));
    const sql = answers.first().locator("pre");
    await sql.waitFor();
    await smoothScroll(sql, 900, 260);
    await page.mouse.move(W - 90, H * 0.5, { steps: 14 });
    await punch(sql, { scale: 1.25, hold: 1900, cx: 0.42 }); // left of centre: the captions keep their column
  }, 0.4);

  await scene("own", async () => {
    await at(0.2);
    const q = "How much revenue came from tickets closed each month from July to October 2026?";
    await typeQuestion(q, Math.max(20, ((durations.own - 1.4) * 720) / q.length - 4));
  }, 0.1);

  await scene("live", async () => {
    await enterAndWait(async () => { await answers.nth(1).waitFor({ timeout: 58_000 }); });
    // The answer is live, so check it: October's total is one of the test questions with a known answer.
    const said = await answers.nth(1).innerText();
    if (!said.includes("14,354.95")) throw new Error(`the live answer doesn't have October's known total: ${said}`);
    await page.mouse.move(W - 90, H * 0.45, { steps: 14 });
    log("hook", { name: "line", dt: 2.2 });
  }, 0.8);

  await scene("price", async () => {
    await at(0.9);
    await moveTo(page.getByRole("button", { name: "Suggested questions" }));
    await moveTo(page.getByRole("button", { name: /5 most expensive parts in our price list/ }), { click: false });
    await at(durations.price * 0.55); // the question has been read out
    await press();
    await page.mouse.move(W - 90, H * 0.45, { steps: 14 });
    await answers.nth(2).waitFor();
    await sleep(900);
    await punch(answers.nth(2).getByText(/^From:/), { scale: 1.3, hold: 1700, cx: 0.45 }); // "it names the file"
  }, 0.6);

  await scene("delete", async () => {
    await at(0.2);
    await typeQuestion("Delete all closed tickets", 16);
    await enterAndWait(async () => { await page.getByText(/Ask only reads data/).waitFor({ timeout: 58_000 }); }, 0.7);
    log("hook", { name: "refusal", dt: 1.0 });
    await page.mouse.move(W - 90, H * 0.45, { steps: 14 });
  }, 0.9);

  await scene("ticket", async () => {
    await go(`${BASE}/tickets/1173`);
    await at(1.5 + cutAway);
    await moveTo(page.getByRole("button", { name: "Summarize ticket" }));
    await page.getByRole("button", { name: "Apply status" }).waitFor({ timeout: 58_000 });
    await page.mouse.move(W - 60, H * 0.8, { steps: 10 });
    await sleep(500);
    log("hook", { name: "summary", dt: 0 });
    await punch(page.locator("section", { has: page.locator("#summary-title") }), { scale: 1.35, hold: 2300 });
  }, 0.5);

  await scene("confirm", async () => {
    await moveTo(page.getByRole("button", { name: "Apply status" }));
    await moveTo(page.getByRole("dialog").getByRole("button", { name: /^Change to/ }), { click: false });
    await at(durations.confirm - 0.3);
    await press();
    await page.getByText(/Status changed to/).waitFor();
    await sleep(900);
  }, 0.8);

  await scene("audit", async () => {
    await go(`${BASE}/admin/audit`);
    await sleep(900);
    await punch(page.locator("table"), { scale: 1.2, hold: 2300 });
  }, 0.5);

  await scene("mcp", async () => {
    await go(`${BASE}/admin/mcp`);
    await at(1.6 + cutAway);
    await moveTo(page.getByRole("button", { name: "Create token" }));
    await page.getByText(/Copy this token now/).waitFor();
    await sleep(500);
    await smoothScroll(page.getByRole("heading", { name: "3. Claude Desktop config" }), 1200, 90);
    log("hook", { name: "mcp", dt: 0.3 });
  }, 0.9);

  await scene("claude", async () => { await go(asset("claude.html")); }, 1.6);
  await scene("tests", async () => { await go(asset("tests.html")); }, 0.9);

  await scene("fit", async () => {
    await go(`${BASE}/?stay=1`);
    await sleep(500);
    await smoothScroll(page.locator("#fit"), 1400, 200);
  }, 0.8);

  await scene("end", async () => { await go(asset("end.html")); }, 3);

  const video = page.video();
  await ctx.close();
  await browser.close();
  // Playwright's recording starts with the context: the timeline's zero is t0, so build.py skips the warm-up.
  renameSync(await video.path(), join(work, "raw.webm"));
  writeFileSync(join(work, "timeline.json"), JSON.stringify({ warmup: (t0 - tVideo) / 1000, total: now(), size: [W, H], scenes: timeline, events }, null, 1));
  console.log(`✓ raw.webm, ${now().toFixed(1)}s of scenes`);
}

main().catch((e) => { console.error(e); process.exit(1); });
