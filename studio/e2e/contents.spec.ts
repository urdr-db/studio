// What's in this collection, against a live server: the elements and
// attributes its documents use, counted; an attribute's values; odd
// spellings pointed out; and the query that finds them.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { connect } from "@urdr/client";
import { PASSWORD } from "./server";

test.beforeAll(async () => {
  const db = await connect({
    port: Number(process.env.URDR_PORT),
    ca: readFileSync(join(process.env.URDR_DATA_DIR!, "tls", "server.crt"), "utf8"),
    username: "admin",
    password: PASSWORD,
  });
  await db.dropDatabase("inside").catch(() => undefined);
  await db.createDatabase("inside");
  for (const c of ["letters", "empty"]) await db.createCollection("inside", c);
  const tei = (body: string) => `<TEI xmlns="http://www.tei-c.org/ns/1.0"><text>${body}</text></TEI>`;
  const people = Array.from({ length: 40 }, (_, i) => `<persName type="author" n="${i}">Ada</persName><hi rend="italic">x</hi>`).join("");
  await db.storeDocument("inside", "letters/one.xml", tei(people));
  await db.storeDocument("inside", "letters/two.xml", tei('<persName type="auhtor">Say "hi" &amp; go</persName><perName>Bea</perName><hi rend="">y</hi>'));
  await db.close();
});

async function open(page: Page, collection: string) {
  await page.goto("./");
  await page.getByLabel("Address").fill(`localhost:${process.env.URDR_PORT}`);
  await page.getByLabel("User").fill("admin");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByRole("button", { name: "Browse", exact: true }).click();
  await page.getByRole("tree", { name: "Databases" }).getByRole("button", { name: "inside" }).click();
  await page.getByRole("row", { name: new RegExp(`${collection} Collection`) }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "What's in this collection" }).click();
}

const inside = (page: Page) => page.getByRole("region", { name: "What's inside" });
const element = (page: Page, name: string) => inside(page).getByRole("row").filter({ has: page.getByRole("button", { name, exact: true }) });

test("counts elements and attributes, points out odd spellings, and finds them", async ({ page }) => {
  await open(page, "letters");
  const cells = element(page, "persName").getByRole("cell");
  await expect(cells.nth(1)).toHaveText("41");
  await expect(cells.nth(2)).toHaveText("2");
  await expect(cells.nth(3)).toHaveText("@type @n");
  await expect(element(page, "perName")).toContainText("Perhaps persName?");
  await expect(inside(page).getByText("Perhaps")).toHaveCount(1);

  // An attribute's name finds the elements that have it.
  await inside(page).getByLabel("Find a name").fill("@rend");
  await expect(inside(page).locator("tbody tr")).toHaveCount(1);
  await inside(page).getByLabel("Find a name").fill("");

  // The few values of @type at once, the slip first.
  await element(page, "persName").click();
  const picked = page.getByRole("complementary", { name: "Element persName" });
  await expect(picked).toContainText("41 times in 2 documents");
  const values = picked.getByRole("list", { name: "Values of @type" }).getByRole("listitem");
  await expect(values).toHaveText([/^auhtor1Perhaps author\?$/, /^author40$/]);
  await picked.getByRole("button", { name: /^@n/ }).click();
  await expect(picked.getByRole("list", { name: "Values of @n" }).getByRole("listitem")).toHaveCount(20);
  await picked.getByRole("button", { name: "Show 20 more" }).click();
  await expect(picked.getByRole("list", { name: "Values of @n" }).getByRole("listitem")).toHaveCount(40);
  await picked.getByRole("button", { name: /^Text/ }).click();
  const texts = picked.getByRole("list", { name: "Texts" }).getByRole("listitem");
  await expect(texts).toHaveText([/^Ada40$/, /^Say "hi" & go1$/]);

  // A value leads to the query that finds it, quotes and all.
  await texts.nth(1).getByRole("button").click();
  await page.getByRole("button", { name: /^Run/ }).click();
  await expect(page.locator(".result")).toHaveCount(1);
  await expect(page.locator(".result")).toContainText('Say "hi"');

  // Back returns to what was counted.
  await page.goBack();
  await expect(texts).toHaveCount(2);
  await inside(page).getByRole("button", { name: "Back to Browse" }).click();
  await expect(page.getByRole("row", { name: /one\.xml/ })).toBeVisible();
});

test("says when nothing is there, and by its address counts only when asked", async ({ page }) => {
  await open(page, "empty");
  await expect(inside(page)).toContainText("There are no XML documents here.");
  await page.evaluate(() => (window.location.hash = "#/contents/inside/letters"));
  await expect(inside(page)).toContainText("Every document is read");
  await expect(inside(page).getByRole("table")).toHaveCount(0);
  await inside(page).getByRole("button", { name: "Count", exact: true }).click();
  await expect(element(page, "hi")).toBeVisible();
});
