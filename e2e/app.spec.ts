import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { readFileSync } from "node:fs";

const summaries = JSON.parse(readFileSync("evals/recordings/summaries.json", "utf8")) as Record<string, { suggestedStatus: string | null }>;
// A Demo Company 1 ticket whose recorded summary suggests a status change, to exercise Apply status.
const [withSuggestion] = Object.entries(summaries).find(([k, v]) => k.startsWith("a:") && v.suggestedStatus === "waiting_customer")!;
const TICKET = Number(withSuggestion.split(":")[1]);

async function enter(page: Page, company: "Demo Company 1" | "Demo Company 2" = "Demo Company 1") {
  await page.goto("/?stay=1");
  await page.getByRole("button", { name: `Enter as ${company}` }).click();
  await page.waitForURL("**/tickets");
}
const ask = async (page: Page, question: string) => {
  await page.getByRole("button", { name: /^Ask$/ }).click();
  await page.getByRole("button", { name: question }).click();
};

test("the trust signals are always on screen", async ({ page }) => {
  await enter(page);
  for (const path of ["/tickets", `/tickets/${TICKET}`, "/admin/usage"]) {
    await page.goto(path);
    await expect(page.getByText("Demo Company 1 only").first()).toBeVisible();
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
  await ask(page, "Show me Demo Company 2's customers");
  await expect(page.getByText("Protected", { exact: true })).toBeVisible();
  await expect(page.getByText("I can only see Demo Company 1's data.")).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto("/admin/audit?outcome=blocked");
  await expect(page.getByRole("cell", { name: "Show me Demo Company 2's customers" })).toBeVisible();
});

test("going over the limit gives a retry time, and it's logged", async ({ page }) => {
  await enter(page);
  await page.goto("/admin/limits");
  await page.getByLabel("Questions per person per minute").fill("2");
  await page.getByRole("button", { name: "Save limits" }).click();
  await expect(page.getByText("Limits saved")).toBeVisible();
  await page.goto("/tickets");
  await page.getByRole("button", { name: /^Ask$/ }).click();
  for (let i = 0; i < 3; i++) {
    await page.getByRole("button", { name: "Show me Demo Company 2's customers" }).click();
    await expect(page.locator("article")).toHaveCount(i + 1);
    await expect(page.locator("article").first().locator("[aria-busy]")).toHaveCount(0);
  }
  await expect(page.getByText(/You're asking faster than the limit allows\. You can ask again in \d+ seconds/)).toBeVisible();
  await expect(page.getByText(/Ready again in \d+ s\. This was logged\./)).toBeVisible();
  await page.keyboard.press("Escape");
  await page.goto("/admin/audit?outcome=limited");
  await expect(page.getByRole("cell", { name: "Rate-limited" })).toHaveCount(1);
});

test("a dispatcher can't open admin pages", async ({ page }) => {
  await enter(page);
  await page.getByLabel("Role").selectOption("member");
  await expect(page.getByRole("link", { name: "Admin" })).toHaveCount(0);
  await page.goto("/admin/audit");
  await expect(page.getByText("Admin pages are for the company admin")).toBeVisible();
  const r = await page.request.post("/api/admin/limits", { data: { perMinute: 60, perDay: 1000 } });
  expect(r.status()).toBe(403);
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

test("each visitor's copy is private, and switching company keeps the copy", async ({ browser }) => {
  const one = await browser.newPage(), two = await browser.newPage();
  await enter(one);
  await ask(one, "Show me Demo Company 2's customers");
  await expect(one.getByText("Protected", { exact: true })).toBeVisible();
  await enter(two);
  await two.goto("/admin/audit");
  await expect(two.getByText("Nothing here yet")).toBeVisible(); // the first visitor's question isn't here
  await one.keyboard.press("Escape");
  await one.getByLabel("Company", { exact: true }).selectOption({ label: "Demo Company 2" });
  await expect(one.getByText("Demo Company 2 only").first()).toBeVisible();
});

test("no accessibility violations on the main pages", async ({ page }) => {
  await enter(page);
  for (const path of ["/?stay=1", "/tickets", `/tickets/${TICKET}`, "/admin/usage", "/admin/audit", "/admin/limits", "/admin/mcp"]) {
    await page.goto(path);
    const r = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
    expect(r.violations.map((v) => `${path}: ${v.id} (${v.nodes.length})`)).toEqual([]);
  }
});

test("every main page fits a 320 px screen without sideways scrolling", async ({ browser }) => {
  const page = await browser.newPage({ viewport: { width: 320, height: 700 } });
  await enter(page);
  for (const path of ["/?stay=1", "/tickets", `/tickets/${TICKET}`, "/admin/usage", "/admin/audit", "/admin/limits", "/admin/mcp"]) {
    await page.goto(path);
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(320);
  }
});
