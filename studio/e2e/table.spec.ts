// A query's results as a table, against a live server: columns from
// attributes, child elements and map keys, sorting by a column, and the
// table copied or saved as CSV.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import { choose } from "./controls";
import { PASSWORD } from "./server";

async function login(page: Page) {
  await page.goto("./");
  await page.getByLabel("Address").fill(`localhost:${process.env.URDR_PORT}`);
  await page.getByLabel("User").fill("admin");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await page.getByRole("button", { name: "Query", exact: true }).click();
}

async function run(page: Page, query: string) {
  await page.getByRole("textbox", { name: "Query" }).click();
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.insertText(query);
  await page.keyboard.press("ControlOrMeta+Enter");
}

const table = (page: Page) => page.getByRole("table", { name: "Results as a table" });
const heads = (page: Page) => table(page).getByRole("columnheader").filter({ has: page.getByRole("button") });
/** The rows' cells, without the row numbers. */
const rows = (page: Page) => table(page).locator("tbody tr").evaluateAll((trs) => trs.map((tr) => [...tr.children].slice(1).map((td) => td.textContent)));
const sortBy = (page: Page, column: string) => table(page).getByRole("button", { name: column, exact: true }).click();

test("shows elements as rows, sorts them, and saves them as CSV", async ({ page }) => {
  await login(page);
  await run(
    page,
    `let $all := (<person n="10"><name>Žofie</name><born when="1901"/><note>said "yes", twice</note></person>,
      <person n="9"><name>Adam</name><role>priest</role><role>scribe</role></person>,
      <person n="100"><name>Čeněk <hi>II</hi></name></person>) return $all`,
  );
  await page.getByRole("button", { name: "Show as table" }).click();
  await expect(heads(page)).toHaveText(["@n", "name", "born/@when", "note", "role"]);
  expect(await rows(page)).toEqual([
    ["10", "Žofie", "1901", 'said "yes", twice', ""],
    ["9", "Adam", "", "", "priest; scribe"],
    ["100", "Čeněk II", "", "", ""],
  ]);

  // Numbers by size; a second click turns them round, a third gives back
  // the results' own order.
  const first = () => rows(page).then((all) => all.map((r) => r[0]));
  await sortBy(page, "@n");
  await expect(heads(page).first()).toHaveAttribute("aria-sort", "ascending");
  expect(await first()).toEqual(["9", "10", "100"]);
  await sortBy(page, "@n");
  await expect(heads(page).first()).toHaveAttribute("aria-sort", "descending");
  expect(await first()).toEqual(["100", "10", "9"]);
  await sortBy(page, "@n");
  expect(await first()).toEqual(["10", "9", "100"]);
  // Rows without a value come last either way.
  await sortBy(page, "note");
  await sortBy(page, "note");
  expect(await first()).toEqual(["10", "9", "100"]);

  // The file holds the rows in the order shown.
  await sortBy(page, "@n");
  const download = page.waitForEvent("download");
  await page.getByRole("button", { name: "Save as CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe("let $all = ( person n= 10 na.csv");
  expect(readFileSync(await file.path(), "utf8")).toBe(
    '\uFEFF@n,name,born/@when,note,role\r\n9,Adam,,,priest; scribe\r\n10,Žofie,1901,"said ""yes"", twice",\r\n100,Čeněk II,,,\r\n',
  );

  await page.getByRole("button", { name: "Show as list" }).click();
  await expect(page.locator(".result")).toHaveCount(3);
});

test("shows maps, plain values and the parts of one element as rows", async ({ page }) => {
  await login(page);
  await choose(page.getByRole("combobox", { name: "Output" }), "Adaptive");
  await run(page, 'for $i in 1 to 150 return map { "i": $i, "square": $i * $i, "parts": array { 1, 2 } }');
  await page.getByRole("button", { name: "Show as table" }).click();
  await expect(heads(page)).toHaveText(["i", "square", "parts"]);
  await expect(page.getByText("Showing 100 of 150")).toBeVisible();
  // Sorting is over all the rows, not only those shown.
  await sortBy(page, "square");
  await sortBy(page, "square");
  expect((await rows(page))[0]).toEqual(["150", "22500", "1; 2"]);

  await choose(page.getByRole("combobox", { name: "Output" }), "JSON");
  await run(page, '[ map { "a": 1 }, map { "a": "say \\"map{\\"", "b": () } ]'.replaceAll('\\"', '""'));
  await expect(heads(page)).toHaveText(["a", "b"]);
  expect(await rows(page)).toEqual([
    ["1", ""],
    ['say "map{"', ""],
  ]);
  await choose(page.getByRole("combobox", { name: "Output" }), "Auto");

  // The next run stays a table.
  await run(page, '("b", "a")');
  await expect(heads(page)).toHaveText(["Value"]);
  expect(await rows(page)).toEqual([["b"], ["a"]]);

  await run(page, '<hits>{for $n in (3, 1) return <hit n="{$n}">text {$n}</hit>}</hits>');
  await expect(heads(page)).toHaveText(["@n", "Text"]);
  await expect(page.getByText("2 rows in <hits>")).toBeVisible();
  expect(await rows(page)).toEqual([
    ["3", "text 3"],
    ["1", "text 1"],
  ]);
});
