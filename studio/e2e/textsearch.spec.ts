// The Search page against a live server: words found in the texts, with
// and without a full-text index, and a hit opened at its place.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { connect } from "@urdr/client";
import { choose } from "./controls";
import { PASSWORD } from "./server";

const letter = (body: string) => `<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <text>
    <body>
${body}
    </body>
  </text>
</TEI>`;

test.beforeAll(async () => {
  const db = await connect({
    port: Number(process.env.URDR_PORT),
    ca: readFileSync(join(process.env.URDR_DATA_DIR!, "tls", "server.crt"), "utf8"),
    username: "admin",
    password: PASSWORD,
  });
  // A run again after a failure starts afresh.
  await db.dropDatabase("voyages").catch(() => undefined);
  await db.createDatabase("voyages");
  for (const c of ["letters", "logs"]) await db.createCollection("voyages", c);
  await db.storeDocument("voyages", "letters/one.xml", letter('      <p>The harbour was quiet.</p>\n      <p><pb n="3r"/>We left the harbour for the "open" sea &amp; a storm.</p>'));
  await db.storeDocument("voyages", "letters/two.xml", letter("      <p>No ship came in.</p>"));
  // More hits than a page shows.
  await db.storeDocument("voyages", "logs/log.xml", letter(Array.from({ length: 60 }, (_, i) => `      <p>Day ${i + 1}: anchor up.</p>`).join("\n")));
  await db.createFullTextIndex("voyages", "logs", "days", { units: ["//Q{http://www.tei-c.org/ns/1.0}p"], language: "en" });
  await db.close();
});

async function login(page: Page) {
  await page.goto("./");
  await page.evaluate(() => localStorage.removeItem("urdr-studio.tabs"));
  await page.reload();
  await page.getByLabel("Address").fill(`localhost:${process.env.URDR_PORT}`);
  await page.getByLabel("User").fill("admin");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
}

const panel = (page: Page) => page.getByRole("region", { name: "Search the texts" });
const hits = (page: Page) => panel(page).getByRole("list", { name: "Hits" }).getByRole("listitem");
const box = (page: Page) => panel(page).getByLabel("Words to find");
const pick = (page: Page, what: string, option: string) => choose(panel(page).getByRole("combobox", { name: what }), option);

test("finds words in the texts and opens a hit at its place", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "Search", exact: true }).first().click();
  await pick(page, "Database", "voyages");
  await box(page).fill("harbour");
  await box(page).press("Enter");

  // Whole documents: one hit for the letter, with its words marked.
  await expect(hits(page)).toHaveCount(1);
  await expect(hits(page).first()).toContainText("voyages/letters/one.xml");
  await expect(hits(page).first().locator("mark").first()).toHaveText("harbour");
  await expect(panel(page)).toContainText("No full-text index covers this search");

  // Named elements: a hit for each paragraph, with its page.
  await pick(page, "Each hit is in", "Elements I name");
  await panel(page).getByLabel("Element names").fill("tei:p");
  await box(page).press("Enter");
  await expect(hits(page)).toHaveCount(2);
  await expect(hits(page).filter({ hasText: "page 3r" })).toHaveCount(1);

  // Quotes and markup in the words are words, never part of the query.
  await box(page).fill('"open sea"');
  await box(page).press("Enter");
  await expect(hits(page)).toHaveCount(1);
  await expect(hits(page).first()).toContainText("“open” sea".replace(/[“”]/g, '"') + " & a storm");

  // The hit opens in the editor, at the second paragraph.
  await hits(page).first().click();
  await expect(page.getByRole("tab", { name: /one\.xml/ })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".statusline")).toContainText("Ln 5, Col 7");

  // Back returns to the search as it was; another hit goes there in the
  // document that is open already.
  await page.goBack();
  await expect(hits(page)).toHaveCount(1);
  await box(page).fill("quiet");
  await box(page).press("Enter");
  await expect(hits(page).first()).toContainText("quiet");
  await hits(page).first().click();
  await expect(page.locator(".statusline")).toContainText("Ln 4, Col 7");
});

test("counts every hit where an index answers, and shows more", async ({ page }) => {
  await login(page);
  // From the search in the title bar.
  await page.getByRole("combobox", { name: "Search Studio" }).click();
  await page.keyboard.type("anchor");
  await page.getByRole("listbox", { name: "Search results" }).getByRole("option", { name: "Search the texts for “anchor”" }).click();
  await expect(box(page)).toHaveValue("anchor");
  await pick(page, "Database", "voyages");
  await pick(page, "Collection", "logs");
  await expect(panel(page).getByRole("combobox", { name: "Each hit is in" })).toContainText("p (index days)");
  await box(page).press("Enter");
  await expect(hits(page)).toHaveCount(50);
  await expect(panel(page)).toContainText("60 hits");
  await expect(panel(page)).not.toContainText("No full-text index");
  await panel(page).getByRole("button", { name: "Show more" }).click();
  await expect(hits(page)).toHaveCount(60);
  await expect(panel(page).getByRole("button", { name: "Show more" })).toHaveCount(0);

  // The address keeps the search.
  expect(new URL(page.url()).hash).toBe("#/search/voyages/logs?q=anchor");
  await page.reload();
  await expect(hits(page)).toHaveCount(50);

  // It goes on as a query of the user's own.
  await panel(page).getByRole("button", { name: "Open as a query" }).click();
  await page.getByRole("button", { name: "Run", exact: true }).click();
  await expect(page.locator(".page:not([hidden]) .result").first()).toContainText("anchor");
});

test("says what is wrong with a search it cannot read", async ({ page }) => {
  await login(page);
  await page.goto("./#/search/voyages?q=%22open");
  await expect(panel(page).getByRole("alert")).toBeVisible();
  await box(page).fill("zeppelin");
  await box(page).press("Enter");
  await expect(panel(page)).toContainText("Nothing found");
});
