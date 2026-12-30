// Find and replace in a collection: what is found and written, by the
// library itself, and the dialog against a live server.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { connect, type Client } from "@urdr/client";
import { choose } from "./controls";
import { PASSWORD } from "./server";
import { applyEdits, documentsQuery, matchesIn, replaced, wordToAsk, type FindQuery } from "../src/lib/replaceFind";

const q = (find: string, more: Partial<FindQuery> = {}): FindQuery => ({ find, where: "text", matchCase: false, wholeWord: false, regexp: false, ...more });
/** `text` with every place found replaced. */
const swap = (text: string, query: FindQuery, by: string) =>
  applyEdits(
    text,
    matchesIn(text, query).map((m) => ({ from: m.from, to: m.to, raw: m.raw, insert: replaced(m, by, query.regexp) })),
  );

test("replaces in the text only, whatever the tags, comments and attributes say", () => {
  const doc = `<!DOCTYPE note [<!ENTITY note "a note > b">]>\n<?note note?><note type="note" a='>note'><!-- note --><p>A note, a Note.</p><![CDATA[note <note>]]></note>`;
  expect(swap(doc, q("note"), "gloss")).toBe(
    `<!DOCTYPE note [<!ENTITY note "a note > b">]>\n<?note note?><note type="note" a='>note'><!-- note --><p>A gloss, a gloss.</p><![CDATA[gloss <gloss>]]></note>`,
  );
  expect(swap(doc, q("note", { where: "attributes", matchCase: true }), `"x" & 'y'`)).toContain(`<note type="&quot;x&quot; &amp; 'y'" a='>"x" &amp; &apos;y&apos;'>`);
  expect(swap(`<note>note</note>`, q("note", { where: "source" }), "gloss")).toBe("<gloss>gloss</gloss>");
  expect(swap(`<a xmlns="urn:a" xmlns:b="urn:a" b:c="urn:a"/>`, q("urn:a", { where: "attributes" }), "urn:b")).toBe(`<a xmlns="urn:a" xmlns:b="urn:a" b:c="urn:b"/>`);
});

test("reads references, and writes markup characters as references", () => {
  expect(swap("<p>Tom &amp; Jerry, caf&#xE9; &#233;t&eacute;</p>", q("tom & jerry"), "a < b")).toBe("<p>a &lt; b, caf&#xE9; &#233;t&eacute;</p>");
  expect(swap("<p>caf&#xE9; &#233;t&eacute;</p>", q("é"), "e")).toBe("<p>cafe et&eacute;</p>");
  expect(swap("<p>x</p>", q("x"), "]]>")).toBe("<p>]]&gt;</p>");
  expect(swap("<p><![CDATA[x]]></p>", q("x"), "]]>")).toBe("<p><![CDATA[]]]]><![CDATA[>]]></p>");
});

test("finds words over a line's end, whole words, and by a regular expression with groups", () => {
  expect(swap("<p>the open\n      sea</p>", q("open sea"), "high sea")).toBe("<p>the high sea</p>");
  expect(swap("<p>two  spaces, one space</p>", q("  "), " ")).toBe("<p>two spaces, one space</p>");
  expect(swap("<p>moře, moře's, nemoře, moře1</p>", q("moře", { wholeWord: true }), "x")).toBe("<p>x, x's, nemoře, moře1</p>");
  expect(swap("<p>1890-1900</p>", q("(\\d+)-(?<to>\\d+)", { regexp: true }), "$<to>/$1/$&/$$/$3/$10")).toBe("<p>1900/1890/1890-1900/$/$3/18900</p>");
  // Not as an expression, the same characters are themselves.
  expect(swap("<p>a.b axb</p>", q("a.b"), "$1")).toBe("<p>$1 axb</p>");
  expect(matchesIn("<p>\n<b>x</b>\n\nx</p>", q("x")).map((m) => m.line)).toEqual([2, 4]);
  expect(matchesIn("<p>\n  one two three\n</p>", q("two")).map((m) => [m.before, m.after])).toEqual([["one ", " three"]]);
  expect(() => matchesIn("<p/>", q("(", { regexp: true }))).toThrow();
});

test("asks the server for a word only where it cannot miss a document", () => {
  expect(wordToAsk(q("Open Harbours"))).toBe("harbours");
  expect(wordToAsk(q("Σοφός"))).toBe("σοφόσ");
  expect(wordToAsk(q("Open", { matchCase: true }))).toBe("Open");
  expect(wordToAsk(q("a+", { regexp: true }))).toBeUndefined();
  expect(wordToAsk(q("p", { where: "source" }))).toBeUndefined();
  expect(documentsQuery(q('"; drop'))).not.toContain("drop");
});

// ---------- the dialog ----------

const letter = (body: string) => `<TEI xmlns="http://www.tei-c.org/ns/1.0">
  <text><body>
    ${body}
  </body></text>
</TEI>`;
const ONE = letter(`<p rend="harbor">The Harbor, a harbor &amp; <hi>harbors</hi>.</p>`);
const TWO = letter(`<p>No harbor.</p>`);
const DEEP = letter(`<p>A \u017Fafe harbor.</p>`);
const OTHER = letter(`<p>No place to land.</p>`);

const server = () =>
  connect({
    port: Number(process.env.URDR_PORT),
    ca: readFileSync(join(process.env.URDR_DATA_DIR!, "tls", "server.crt"), "utf8"),
    username: "admin",
    password: PASSWORD,
  });

let db: Client;
const now = (path: string) => db.retrieveDocumentText("ports", path);

test.describe("the dialog", () => {
  test.beforeEach(async () => {
    db = await server();
    await db.dropDatabase("ports").catch(() => undefined);
    await db.createDatabase("ports");
    for (const c of ["letters", "letters/old", "logs"]) await db.createCollection("ports", c);
    await db.storeDocument("ports", "letters/one.xml", ONE);
    await db.storeDocument("ports", "letters/two.xml", TWO);
    await db.storeDocument("ports", "letters/old/three.xml", DEEP);
    await db.storeDocument("ports", "letters/other.xml", OTHER);
    await db.storeDocument("ports", "logs/log.xml", TWO);
  });
  test.afterEach(() => db.close());

  const dialog = (page: Page) => page.getByRole("dialog", { name: "Find and replace" });
  const status = (page: Page) => dialog(page).locator(".buttons-aside");

  async function open(page: Page) {
    await page.goto("./");
    await page.evaluate(() => localStorage.removeItem("urdr-studio.tabs"));
    await page.reload();
    await page.getByLabel("Address").fill(`localhost:${process.env.URDR_PORT}`);
    await page.getByLabel("User").fill("admin");
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByText("Connected", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Browse", exact: true }).click();
    await page.getByRole("tree", { name: "Databases" }).getByRole("button", { name: "ports" }).click();
  }
  async function openDialog(page: Page) {
    await page.getByRole("row", { name: /letters Collection/ }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Find and replace…" }).click();
  }

  test("shows every place, leaves out what is unticked, saves, and puts back", async ({ page }) => {
    await open(page);
    // A tab with one of the documents, to see it follow.
    await page.getByRole("row", { name: /letters Collection/ }).click();
    await page.getByRole("row", { name: /two\.xml/ }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Edit as XML" }).click();
    const editor = page.getByRole("textbox", { name: "Document" });
    await expect(editor).toContainText("No harbor.");
    await page.getByRole("button", { name: "Browse", exact: true }).click();
    await page.getByRole("tree", { name: "Databases" }).getByRole("button", { name: "ports" }).click();
    await openDialog(page);

    await dialog(page).getByLabel("Find", { exact: true }).fill("harbor");
    await dialog(page).getByLabel("Find", { exact: true }).press("Enter");
    // The attribute is not text, and the log is in another collection.
    await expect(status(page)).toHaveText("5 places in 3 documents, of 4 here");
    await dialog(page).getByLabel("Replace with").fill("harbour");
    await expect(dialog(page).locator("ins").first()).toHaveText("harbour");
    expect(await now("letters/one.xml")).toBe(ONE);

    // One place of one document, and one whole document, stay.
    await dialog(page).getByRole("checkbox", { name: "Line 3" }).nth(1).uncheck();
    await dialog(page).getByRole("checkbox", { name: "letters/old/three.xml" }).uncheck();
    await dialog(page).getByRole("button", { name: "Replace 3 places" }).click();
    await expect(dialog(page).getByText("Replaced 3 places in 2 documents.")).toBeVisible();
    expect(await now("letters/one.xml")).toBe(ONE.replace("a harbor", "a harbour").replace(">harbors", ">harbours"));
    expect(await now("letters/two.xml")).toBe(TWO.replace("harbor", "harbour"));
    expect(await now("letters/old/three.xml")).toBe(DEEP);
    expect(await now("logs/log.xml")).toBe(TWO);

    await dialog(page).getByRole("button", { name: "Undo" }).click();
    await expect(dialog(page).getByText("Put back 2 documents as they were.")).toBeVisible();
    expect(await now("letters/one.xml")).toBe(ONE);
    expect(await now("letters/two.xml")).toBe(TWO);

    // Again, and the open tab shows it.
    await dialog(page).getByRole("button", { name: "Find", exact: true }).click();
    await dialog(page).getByRole("button", { name: "Replace 5 places" }).click();
    await expect(dialog(page).getByText("Replaced 5 places in 3 documents.")).toBeVisible();
    await dialog(page).getByRole("button", { name: "Close", exact: true }).last().click();
    await page.getByRole("button", { name: "Query", exact: true }).first().click();
    await expect(editor).toContainText("No harbour.");
  });

  test("changes nothing at all when one document cannot be saved", async ({ page }) => {
    await open(page);
    await openDialog(page);
    await dialog(page).getByLabel("Find", { exact: true }).fill("harbor");
    await dialog(page).getByLabel("Replace with").fill("port");
    await dialog(page).getByRole("button", { name: "Find", exact: true }).click();
    await expect(status(page)).toContainText("5 places");
    // A colleague saves the last one meanwhile.
    const theirs = TWO.replace("No", "Not one");
    await db.storeDocument("ports", "letters/two.xml", theirs);
    await dialog(page).getByRole("button", { name: "Replace 5 places" }).click();
    await expect(dialog(page).getByRole("alert")).toContainText("Nothing was changed, because of letters/two.xml: it was changed since it was read");
    expect(await now("letters/one.xml")).toBe(ONE);
    expect(await now("letters/two.xml")).toBe(theirs);

    // The whole source: a change that breaks the tags is refused.
    await dialog(page).getByRole("radio", { name: "Whole XML" }).click();
    await dialog(page).getByLabel("Find", { exact: true }).fill("<hi>");
    await dialog(page).getByLabel("Replace with").fill("<ref>");
    await dialog(page).getByRole("button", { name: "Find", exact: true }).click();
    await dialog(page).getByRole("button", { name: "Replace 1 place" }).click();
    await expect(dialog(page).getByRole("alert")).toContainText("letters/one.xml: it would no longer be well-formed XML. Line 3");
    expect(await now("letters/one.xml")).toBe(ONE);

    // Without that document, the rest can go.
    await dialog(page).getByRole("radio", { name: "Attribute values" }).click();
    await dialog(page).getByLabel("Find", { exact: true }).fill("HARBOR");
    await dialog(page).getByRole("button", { name: "Find", exact: true }).click();
    await dialog(page).getByRole("button", { name: "Replace 1 place" }).click();
    await expect(dialog(page).getByText("Replaced 1 place in 1 document.")).toBeVisible();
    expect(await now("letters/one.xml")).toBe(ONE.replace('rend="harbor"', 'rend="&lt;ref>"'));
  });

  test("opens from the Search page, finds the long s, and stops an endless expression", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Search", exact: true }).first().click();
    const panel = page.getByRole("region", { name: "Search the texts" });
    await choose(panel.getByRole("combobox", { name: "Database" }), "ports");
    await panel.getByLabel("Words to find").fill("safe");
    await panel.getByRole("button", { name: "Find and replace…" }).click();
    await expect(dialog(page).getByLabel("Find", { exact: true })).toHaveValue("safe");
    await dialog(page).getByRole("button", { name: "Find", exact: true }).click();
    await expect(status(page)).toHaveText("1 place in 1 document, of 5 here");
    await expect(dialog(page).locator("del")).toHaveText("\u017Fafe");

    await dialog(page).getByRole("checkbox", { name: "Regular expression" }).check();
    await dialog(page).getByLabel("Find", { exact: true }).fill("(");
    await dialog(page).getByRole("button", { name: "Find", exact: true }).click();
    await expect(dialog(page).getByRole("alert")).toContainText("This is not a regular expression");

    await db.storeDocument("ports", "logs/log.xml", letter(`<p>${"a".repeat(60)}!</p>`));
    await dialog(page).getByLabel("Find", { exact: true }).fill("(a+)+b");
    await dialog(page).getByRole("button", { name: "Find", exact: true }).click();
    // The page still answers while the expression runs, and Stop ends it.
    await dialog(page).getByRole("button", { name: "Stop" }).click();
    await expect(status(page)).toContainText("Only a search that finished can replace");
    await expect(dialog(page).getByRole("button", { name: "Replace", exact: true })).toBeDisabled();
  });
});
