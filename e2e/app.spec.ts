import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const summaries = JSON.parse(readFileSync("evals/recordings/summaries.json", "utf8")) as Record<string, { suggestedStatus: string | null }>;
// A Demo Company 1 ticket whose recorded summary suggests a status change, to exercise Apply status.
const [withSuggestion] = Object.entries(summaries).find(([k, v]) => k.startsWith("a:") && v.suggestedStatus === "waiting_customer")!;
const TICKET = Number(withSuggestion.split(":")[1]);

let visitors = 0;
async function enter(page: Page) {
  // Each visitor comes from their own address: the app allows 20 new copies an hour from one, and there are more tests than that.
  await page.setExtraHTTPHeaders({ "x-real-ip": `198.51.100.${++visitors}` });
  await page.goto("/?stay=1");
  await page.getByRole("button", { name: "Try the demo" }).click();
  await page.waitForURL("**/ask");
}
/** Picks a suggested question, opening the list first when the conversation has already started. */
const ask = async (page: Page, question: string) => {
  if (!new URL(page.url()).pathname.startsWith("/ask")) await page.goto("/ask");
  const list = page.getByRole("button", { name: "Suggested questions" });
  if (await list.isVisible()) await list.click();
  await page.getByRole("button", { name: question }).click();
};
const type = async (page: Page, question: string) => {
  await page.getByLabel("Your question").fill(question);
  await page.keyboard.press("Enter");
};

test("the trust signals are always on screen", async ({ page }) => {
  await enter(page);
  for (const path of ["/ask", "/tickets", `/tickets/${TICKET}`, "/admin/usage"]) {
    await page.goto(path);
    await expect(page.getByText("Read-only questions")).toBeVisible();
    await expect(page.getByText("Every query shown")).toBeVisible();
  }
});

test("a suggested status changes nothing until confirmed, and a double click changes it once", async ({ page }) => {
  await enter(page);
  await page.goto(`/tickets/${TICKET}`);
  const statusBefore = await page.locator("dl").getByText(/^(New|Scheduled|In progress|Waiting for parts|Waiting for customer|Completed|Cancelled)$/).first().textContent();
  await page.getByRole("button", { name: "Summarize ticket" }).click();
  await expect(page.getByText("Recorded", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Apply status" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  // Backing out writes nothing
  await dialog.getByRole("button", { name: /^Keep/ }).click();
  await page.reload();
  await expect(page.locator("dl").getByText(statusBefore!, { exact: true })).toBeVisible();
  await page.goto("/admin/audit");
  await expect(page.getByRole("cell", { name: "Status change" })).toHaveCount(0);
  // Confirming, with a double click, changes it once
  await page.goto(`/tickets/${TICKET}`);
  await page.getByRole("button", { name: "Summarize ticket" }).click();
  await page.getByRole("button", { name: "Apply status" }).click();
  await page.getByRole("button", { name: "Change to Waiting for customer" }).dblclick();
  await expect(page.getByText("Status changed to Waiting for customer")).toBeVisible();
  await expect(page.locator("dl").getByText("Waiting for customer", { exact: true })).toBeVisible();
  await page.goto("/admin/audit");
  await expect(page.getByRole("cell", { name: "Status change" })).toHaveCount(1);
});

test("both choices in the status dialog are fully visible, on phones too", async ({ browser }) => {
  for (const width of [1440, 390, 320]) {
    const page = await browser.newPage({ viewport: { width, height: 800 } });
    await enter(page);
    await page.goto(`/tickets/${TICKET}`);
    await page.getByRole("button", { name: "Summarize ticket" }).click();
    await page.getByRole("button", { name: "Apply status" }).click();
    const box = (await page.getByRole("dialog").boundingBox())!;
    for (const name of [/^Keep/, /^Change to/]) {
      const b = (await page.getByRole("dialog").getByRole("button", { name }).boundingBox())!;
      expect(b.x, `${name} at ${width}`).toBeGreaterThanOrEqual(box.x);
      expect(b.x + b.width, `${name} at ${width}`).toBeLessThanOrEqual(box.x + box.width);
    }
    await page.close();
  }
});

test("an answer that is only text shows its rows straight away, and suggested questions are never cut off", async ({ page }) => {
  await enter(page);
  await page.route("**/api/ask", (route) => route.fulfill({ json: {
    kind: "answer", sentence: "Here are the 2 rows that answer this.", company: "Demo Company 1", source: "live", model: "stub", sql: "select 1", chart: null, keyNumber: null,
    table: { columns: ["name"], rows: [["Demo Technician 4"], ["Demo Technician 7"]], truncated: false, cutText: false, ms: 1 }, customLeft: 2 } }));
  await type(page, "Who are our technicians?");
  await expect(page.getByRole("cell", { name: "Demo Technician 7" })).toBeVisible();
  const chips = page.locator(".dock .suggest:visible");
  await expect(chips).toHaveCount(2);
  for (const c of await chips.all()) expect(await c.evaluate((e) => e.scrollWidth <= e.clientWidth && getComputedStyle(e).whiteSpace !== "nowrap")).toBe(true);
});

test("asking answers with a chart and the query, recorded but run live", async ({ page }) => {
  await enter(page);
  await ask(page, "Which technicians closed the most tickets last month?");
  await expect(page.getByText("Recorded answer, live query")).toBeVisible();
  await page.getByRole("button", { name: "Show query" }).click();
  await expect(page.locator("pre").filter({ hasText: "SELECT" })).toBeVisible();
  await expect(page.getByText("Ran as a read-only database login")).toBeVisible();
});

test("asking about the other company is Protected and lands in the audit log", async ({ page }) => {
  await enter(page);
  await type(page, "Show me Demo Company 2's customers");
  await expect(page.getByText("Protected", { exact: true })).toBeVisible();
  await type(page, "Show me Demo Company 7's customers"); // invented: the same reply, so it doesn't hint at which exist
  await expect(page.getByText("Protected", { exact: true })).toHaveCount(2);
  await expect(page.getByText("I can only see Demo Company 1's data.")).toHaveCount(2);
  await page.goto("/admin/audit?outcome=blocked");
  await expect(page.getByRole("cell", { name: "Show me Demo Company 2's customers" })).toBeVisible();
});

test("going over the limit gives a retry time, and it's logged", async ({ page }) => {
  await enter(page);
  await page.goto("/admin/limits");
  await page.getByLabel("Questions per person per minute").fill("2");
  await page.getByRole("button", { name: "Save limits" }).click();
  await expect(page.getByText("Limits saved")).toBeVisible();
  // The limiter counts by the clock minute and only estimates across its edge, where a third question can slip through.
  const left = 60_000 - (Date.now() % 60_000);
  if (left < 10_000) await page.waitForTimeout(left + 500);
  for (let i = 0; i < 3; i++) {
    await ask(page, "How many tickets are open right now?");
    await expect(page.locator("article")).toHaveCount(i + 1);
  }
  await expect(page.getByText(/You're asking faster than the limit allows\. You can ask again in \d+ seconds/)).toBeVisible();
  await expect(page.getByText(/Ready again in \d+ s\. This was logged\./)).toBeVisible();
  await page.goto("/admin/audit?outcome=limited");
  await expect(page.getByRole("cell", { name: "Rate-limited" })).toHaveCount(1);
});

test("the landing page hides the query until asked, and says which databases it fits", async ({ page }) => {
  await page.goto("/?stay=1");
  await expect(page.locator("pre")).toBeHidden();
  await page.getByText("Show query").click();
  await expect(page.locator("pre")).toBeVisible();
  await expect(page.getByRole("heading", { name: "Built to fit your data" })).toBeVisible();
});

test("one company, no role or company switches, admin open to everyone", async ({ page }) => {
  await enter(page);
  await expect(page.locator("header select")).toHaveCount(0);
  await page.getByRole("link", { name: "Admin" }).click();
  await expect(page.getByRole("heading", { name: "Usage" })).toBeVisible();
});

test("the conversation survives a visit to another page and a reload, and a new demo copy starts empty", async ({ page }) => {
  await enter(page);
  await ask(page, "How many tickets are open right now?");
  await expect(page.locator("article")).toHaveCount(1);
  await page.getByRole("link", { name: "Tickets" }).click();
  await expect(page.getByRole("heading", { name: "Tickets" })).toBeVisible();
  await page.getByRole("link", { name: "Ask", exact: true }).click();
  await expect(page.locator("article")).toHaveCount(1);
  await page.reload();
  await expect(page.locator("article")).toHaveCount(1);
  await enter(page);
  await expect(page.getByRole("heading", { name: "What do you want to know about Demo Company 1?" })).toBeVisible();
  await expect(page.locator("article")).toHaveCount(0);
});

test("a new answer is fully visible: never cut off, never under the header or the question box", async ({ browser }) => {
  test.setTimeout(120_000);
  const questions = ["How many tickets are open right now?", "Which technicians closed the most tickets last month?", "How many tickets did we close per month from July to October 2026?", "What are the 5 most expensive parts in our price list?", "how many open tickets do we have per category, and what"];
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1366, height: 768 }, { width: 1280, height: 640 }, { width: 390, height: 844 }]) {
    const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
    await enter(page);
    for (const [i, q] of questions.entries()) {
      await ask(page, q);
      await expect(page.locator("article")).toHaveCount(i + 1);
      await page.waitForTimeout(300);
      const where = `${viewport.width}x${viewport.height}: ${q}`;
      const card = (await page.locator("article").last().boundingBox())!, dock = (await page.locator(".dock").boundingBox())!, header = (await page.locator("header").first().boundingBox())!;
      expect(card.y, `${where}: under the header`).toBeGreaterThanOrEqual(header.y + header.height);
      expect(card.y + card.height, `${where}: under the question box`).toBeLessThanOrEqual(dock.y + 1);
      expect(card.y + card.height, `${where}: past the bottom, card is ${Math.round(card.height)} px`).toBeLessThanOrEqual(viewport.height);
    }
    await page.close();
  }
});

test("the question box stays on screen when the visitor scrolls, also after a tall answer", async ({ browser }) => {
  for (const viewport of [{ width: 1440, height: 900 }, { width: 1280, height: 560 }]) {
    const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
    await enter(page);
    for (const [i, q] of ["Which technicians closed the most tickets last month?", "how many open tickets do we have per category, and what"].entries()) {
      await ask(page, q);
      await expect(page.locator("article")).toHaveCount(i + 1);
    }
    await page.waitForTimeout(300);
    await page.mouse.move(viewport.width / 2, 200);
    for (const by of [-150, -300, -2000, 200]) {
      await page.mouse.wheel(0, by);
      await page.waitForTimeout(400);
      const box = (await page.getByLabel("Your question").boundingBox())!;
      expect(box.y, `${viewport.height}, after ${by}`).toBeGreaterThan(0);
      expect(box.y + box.height, `${viewport.height}, after ${by}`).toBeLessThanOrEqual(viewport.height);
    }
    // At the end of the page the box is below the last answer again, not on it
    await page.mouse.wheel(0, 5000);
    await page.waitForTimeout(400);
    const card = (await page.locator("article").last().boundingBox())!, dock = (await page.locator(".dock").boundingBox())!;
    expect(card.y + card.height).toBeLessThanOrEqual(dock.y + 1);
    await page.close();
  }
});

test("the background moves, pauses on request, and stays still under reduced motion", async ({ browser }) => {
  const page = await browser.newPage();
  const picture = () => page.evaluate(() => document.querySelector<HTMLCanvasElement>("[data-braid]")!.toDataURL());
  const moves = async () => { const a = await picture(); await page.waitForTimeout(500); return a !== (await picture()); };
  await page.goto("/?stay=1");
  expect(await moves()).toBe(true);
  await page.getByRole("button", { name: "Pause background" }).click();
  await expect(page.locator("[data-braid=still]")).toHaveCount(1);
  await expect.poll(moves).toBe(false); // the last frame can land just after the switch
  await page.reload();
  await expect(page.getByRole("button", { name: "Play background" })).toBeVisible(); // remembered
  await page.getByRole("button", { name: "Play background" }).click();
  expect(await moves()).toBe(true);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await expect(page.locator("[data-braid=still]")).toHaveCount(1);
  await expect(page.getByRole("button", { name: /background/ })).toHaveCount(0); // it would do nothing
  await expect.poll(moves).toBe(false);
});

test("a custom question that gets no answer isn't used up, and neither is a suggested one", async ({ page }) => {
  await enter(page); // the tests run without a model key, so custom questions reach no model
  await ask(page, "How many tickets are open right now?");
  await expect(page.getByText("Recorded answer, live query")).toBeVisible();
  await page.getByLabel("Your question").fill("How many technicians are there?");
  await page.keyboard.press("Enter");
  await expect(page.getByText(/AI models can't be reached/)).toBeVisible();
  await expect(page.getByText("3 custom questions left")).toBeVisible();
});

test("the counter follows the answers, and the refusal is shown", async ({ page }) => {
  await enter(page);
  let left = 3;
  await page.route("**/api/ask", (route) => route.fulfill({ json: left > 0
    ? { kind: "declined", message: "Stub answer.", customLeft: --left }
    : { kind: "used_up", message: "You've used your 3 custom questions. The suggested questions still work.", customLeft: 0 } }));
  for (const shown of ["2 custom questions left", "1 custom question left", "0 custom questions left"]) {
    await page.getByLabel("Your question").fill("Anything?");
    await page.keyboard.press("Enter");
    await expect(page.getByText(shown)).toBeVisible();
  }
  await page.getByLabel("Your question").fill("One more?");
  await page.keyboard.press("Enter");
  await expect(page.getByText("You've used your 3 custom questions.")).toBeVisible();
});

test("an MCP token is shown once and goes into the Claude Desktop config", async ({ page }) => {
  await enter(page);
  await page.goto("/admin/mcp");
  await page.getByRole("button", { name: "Create token" }).click();
  const token = (await page.locator("code").filter({ hasText: /^fdk_/ }).textContent())!;
  expect(token).toMatch(/^fdk_[A-Za-z0-9_-]{43}$/);
  await expect(page.locator("pre")).toContainText(`Bearer ${token}`);
  await page.reload();
  await expect(page.getByText(token)).toHaveCount(0); // never shown again
  await expect(page.getByRole("cell", { name: `…${token.slice(-4)}` })).toBeVisible();
});

test("each visitor's copy is private", async ({ browser }) => {
  const one = await browser.newPage(), two = await browser.newPage();
  await enter(one);
  await type(one, "Show me Demo Company 2's customers");
  await expect(one.getByText("Protected", { exact: true })).toBeVisible();
  await enter(two);
  await two.goto("/admin/audit");
  await expect(two.getByText("Nothing here yet")).toBeVisible(); // the first visitor's question isn't here
});

test("no accessibility violations on the main pages", async ({ page }) => {
  await enter(page);
  for (const scheme of ["light", "dark"] as const) for (const path of ["/?stay=1", "/ask", "/tickets", `/tickets/${TICKET}`, "/admin/usage", "/admin/sources", "/admin/audit", "/admin/limits", "/admin/mcp"]) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.goto(path);
    if (path === "/ask" && scheme === "light") await ask(page, "Break down our open tickets by status"); // kept for the dark round
    if (path === "/ask") await expect(page.locator("article")).toHaveCSS("opacity", "1"); // after it has faded in
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(r.violations.map((v) => `${scheme} ${path}: ${v.id} (${v.nodes.length})`)).toEqual([]);
  }
});

test("every main page fits a 320 px screen without sideways scrolling", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 320, height: 700 } });
  await enter(page);
  for (const path of ["/?stay=1", "/ask", "/tickets", `/tickets/${TICKET}`, "/admin/usage", "/admin/sources", "/admin/audit", "/admin/limits", "/admin/mcp"]) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(320);
  }
});

test("the price list: its suggestions say so, the answer names the file, and Data sources lists it", async ({ page }) => {
  await enter(page);
  const q = page.getByRole("button", { name: /5 most expensive parts in our price list/ });
  await expect(q).toContainText("Uses the Excel price list");
  await q.click();
  await expect(page.getByText("From: price-list.xlsx (Excel)")).toBeVisible();
  await expect(page.getByText("Refrigerator compressor").first()).toBeVisible();
  await ask(page, "How many open tickets do we have per category, and what is the hourly labour rate for each?");
  await expect(page.getByText("From: company database + price-list.xlsx (Excel)")).toBeVisible();
  await expect(page.getByRole("row", { name: "Water heater 12 98" })).toBeVisible(); // the rate was asked for too: no click needed
  await page.goto("/admin/sources");
  await expect(page.getByRole("heading", { name: "price-list.xlsx" })).toBeVisible();
  await expect(page.getByText("24 rows")).toBeVisible();
});

test("scrolling past the top doesn't pull the page away and show a blank strip", async ({ page }) => {
  for (const path of ["/?stay=1", "/ask"]) {
    if (path === "/ask") await enter(page); else await page.goto(path);
    expect(await page.evaluate(() => getComputedStyle(document.documentElement).overscrollBehaviorY), path).toBe("none");
  }
});
