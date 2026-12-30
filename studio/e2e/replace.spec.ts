// Search and replace: what is found and written, by the
// library itself, and the Search panel beside the editor, in stored
// documents and in a project's files.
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

// ---------- the panel ----------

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
const now = (path: string) => db.retrieveDocumentText("quays", path);

test.describe("the Search panel", () => {
  test.beforeEach(async () => {
    db = await server();
    await db.dropDatabase("quays").catch(() => undefined);
    await db.createDatabase("quays");
    for (const c of ["letters", "letters/old", "logs"]) await db.createCollection("quays", c);
    await db.storeDocument("quays", "letters/one.xml", ONE);
    await db.storeDocument("quays", "letters/two.xml", TWO);
    await db.storeDocument("quays", "letters/old/three.xml", DEEP);
    await db.storeDocument("quays", "letters/other.xml", OTHER);
    await db.storeDocument("quays", "logs/log.xml", TWO);
  });
  test.afterEach(() => db.close());

  const panel = (page: Page) => page.getByRole("region", { name: "Search and replace" });
  const status = (page: Page) => panel(page).getByRole("status", { name: "Search status" });
  const find = (page: Page) => panel(page).getByLabel("Find", { exact: true });
  const by = (page: Page) => panel(page).getByLabel("Replace with");
  const files = (page: Page) => panel(page).locator(".search-file .row");
  const places = (page: Page) => panel(page).locator(".search-place .row");
  const editor = (page: Page) => page.getByRole("textbox", { name: "Document" });
  const project = (page: Page) => page.locator(".page:not([hidden])").getByRole("complementary", { name: "Project" });

  async function open(page: Page) {
    await page.goto("./");
    await page.evaluate(async () => {
      for (const k of Object.keys(localStorage)) if (k.startsWith("urdr-studio.tabs") || k.startsWith("urdr-studio.project")) localStorage.removeItem(k);
      await new Promise((resolve) => {
        const req = indexedDB.deleteDatabase("urdr-studio");
        req.onsuccess = req.onerror = req.onblocked = resolve;
      });
    });
    await page.reload();
    await page.getByLabel("Address").fill(`localhost:${process.env.URDR_PORT}`);
    await page.getByLabel("User").fill("admin");
    await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
    await page.getByRole("button", { name: "Connect", exact: true }).click();
    await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  }
  async function browse(page: Page) {
    await page.getByRole("button", { name: "Browse", exact: true }).click();
    await page.getByRole("tree", { name: "Databases" }).getByRole("button", { name: "quays" }).click();
  }
  async function openPanel(page: Page) {
    await browse(page);
    await page.getByRole("row", { name: /letters Collection/ }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Find and replace…" }).click();
    await expect(panel(page).getByRole("combobox", { name: "Search in" })).toContainText("quays");
    await expect(panel(page).getByRole("combobox", { name: "Collection to search" })).toContainText("letters");
  }
  /** Looks for `text` in stored documents: when asked, by Enter. */
  async function look(page: Page, text: string) {
    await find(page).fill(text);
    await find(page).press("Enter");
  }
  async function replaceAll(page: Page) {
    await panel(page).getByRole("button", { name: "Replace all", exact: true }).click();
    await page.getByRole("dialog", { name: "Replace all" }).getByRole("button", { name: /^(Replace|Delete)$/ }).click();
  }

  test("lists every place in a collection, leaves out what is taken off, saves, and puts back", async ({ page }) => {
    await open(page);
    // A tab with one of the documents, to see it follow.
    await browse(page);
    await page.getByRole("row", { name: /letters Collection/ }).click();
    await page.getByRole("row", { name: /two\.xml/ }).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Edit as XML" }).click();
    await expect(editor(page)).toContainText("No harbor.");
    await openPanel(page);

    await look(page, "harbor");
    // The attribute is not text, and the log is in another collection.
    await expect(status(page)).toHaveText("5 places in 3 documents");
    await by(page).fill("harbour");
    await expect(panel(page).locator("ins").first()).toHaveText("harbour");
    expect(await now("letters/one.xml")).toBe(ONE);

    // One place of one document, and one whole document, stay.
    await panel(page).getByRole("button", { name: "Leave out line 3 of letters/one.xml" }).first().click();
    await panel(page).getByRole("button", { name: "Leave out letters/old/three.xml" }).click();
    await expect(status(page)).toHaveText("3 places in 2 documents");
    await replaceAll(page);
    await expect(panel(page).getByText("Replaced 3 places in 2 documents.")).toBeVisible();
    expect(await now("letters/one.xml")).toBe(ONE.replace("a harbor", "a harbour").replace(">harbors", ">harbours"));
    expect(await now("letters/two.xml")).toBe(TWO.replace("harbor", "harbour"));
    expect(await now("letters/old/three.xml")).toBe(DEEP);
    expect(await now("logs/log.xml")).toBe(TWO);
    await expect(editor(page)).toContainText("No harbour.");

    await panel(page).getByRole("button", { name: "Undo" }).click();
    await expect(panel(page).getByText("Put back 2 documents.")).toBeVisible();
    expect(await now("letters/one.xml")).toBe(ONE);
    expect(await now("letters/two.xml")).toBe(TWO);
    await expect(editor(page)).toContainText("No harbor.");

    // Again, and one place alone: the list follows, the one left out stays.
    await look(page, "harbor");
    await expect(status(page)).toHaveText("5 places in 3 documents");
    await panel(page).getByRole("button", { name: "Leave out line 3 of letters/one.xml" }).nth(1).click();
    await panel(page).getByRole("button", { name: "Replace line 3 of letters/one.xml" }).first().click();
    await expect(panel(page).getByText("Replaced 1 place in 1 document.")).toBeVisible();
    // "harbour" is no "harbor", and the second one is still left out.
    await expect(status(page)).toHaveText("3 places in 3 documents");
    expect(await now("letters/one.xml")).toBe(ONE.replace("Harbor", "harbour"));

    // A click opens a document that is not open yet, at the place.
    await places(page).filter({ hasText: "\u017Fafe" }).click();
    await expect(editor(page)).toContainText("\u017Fafe harbor");
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("harbor");
  });

  test("changes nothing at all when one document cannot be saved", async ({ page }) => {
    await open(page);
    await openPanel(page);
    await by(page).fill("port");
    await look(page, "harbor");
    await expect(status(page)).toHaveText("5 places in 3 documents");
    // A colleague saves the last one meanwhile.
    const theirs = TWO.replace("No", "Not one");
    await db.storeDocument("quays", "letters/two.xml", theirs);
    await replaceAll(page);
    await expect(panel(page).getByRole("alert")).toContainText("Nothing was changed, because of letters/two.xml: it was changed since it was read");
    expect(await now("letters/one.xml")).toBe(ONE);
    expect(await now("letters/two.xml")).toBe(theirs);

    // The whole source: a change that breaks the tags is refused.
    await choose(panel(page).getByRole("combobox", { name: "Look at" }), "Everything");
    await by(page).fill("<ref>");
    await look(page, "<hi>");
    await replaceAll(page);
    await expect(panel(page).getByRole("alert")).toContainText("letters/one.xml: it would no longer be well-formed XML. Line 3");
    expect(await now("letters/one.xml")).toBe(ONE);

    // Attribute values, with what is markup written as a reference.
    await choose(panel(page).getByRole("combobox", { name: "Look at" }), "Attribute values");
    await look(page, "HARBOR");
    await expect(status(page)).toHaveText("1 place in 1 document");
    await replaceAll(page);
    await expect(panel(page).getByText("Replaced 1 place in 1 document.")).toBeVisible();
    expect(await now("letters/one.xml")).toBe(ONE.replace('rend="harbor"', 'rend="&lt;ref>"'));
  });

  test("opens from the Search page, finds the long s, and stops an endless expression", async ({ page }) => {
    await open(page);
    await page.getByRole("button", { name: "Search", exact: true }).first().click();
    const texts = page.getByRole("region", { name: "Search the texts" });
    await choose(texts.getByRole("combobox", { name: "Database" }), "quays");
    await texts.getByLabel("Words to find").fill("safe");
    await texts.getByRole("button", { name: "Find and replace…" }).click();
    await expect(find(page)).toHaveValue("safe");
    await find(page).press("Enter");
    await expect(status(page)).toHaveText("1 place in 1 document");
    await expect(panel(page).locator("del")).toHaveText("\u017Fafe");

    await panel(page).getByRole("button", { name: "Regular expression" }).click();
    await look(page, "(");
    await expect(panel(page).getByRole("alert")).toContainText("This is not a regular expression");

    await db.storeDocument("quays", "logs/log.xml", letter(`<p>${"a".repeat(60)}!</p>`));
    await look(page, "(a+)+b");
    // The page still answers while the expression runs, and Stop ends it.
    await panel(page).getByRole("button", { name: "Stop" }).click();
    await expect(status(page)).toContainText("Stopped before the end");
    await expect(panel(page).getByRole("button", { name: "Replace all", exact: true })).toHaveCount(0);
  });

  test("searches and replaces in a project as one types, in open files and closed ones", async ({ page }) => {
    await open(page);
    await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Projects", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await page.getByRole("button", { name: "New project" }).first().click();
    await dialog.getByLabel("Name").fill("Coast");
    await dialog.getByRole("radio", { name: "This browser" }).click();
    await dialog.getByRole("button", { name: "Create" }).click();
    const file = async (name: string, kind: string, text: string) => {
      await project(page).getByRole("button", { name: "New file" }).click();
      await dialog.getByLabel("Name").fill(name);
      await dialog.getByRole("radiogroup", { name: "Kind" }).getByRole("radio", { name: kind, exact: true }).click();
      await dialog.getByRole("button", { name: "Create" }).click();
      await expect(dialog).toHaveCount(0);
      const box = page.getByRole("textbox", { name: kind === "XML" ? "Document" : "Query" });
      await box.click();
      await page.keyboard.press("ControlOrMeta+a");
      await page.keyboard.insertText(text);
    };
    await file("count", "XQuery", 'count(//p[. = "harbor"])');
    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.locator(".statusline")).toContainText("Kept in the project");
    await page.getByRole("tab", { name: "count.xq" }).click({ button: "middle" });
    await expect(page.getByRole("tab", { name: "count.xq" })).toHaveCount(0);
    await project(page).getByRole("button", { name: "New folder" }).click();
    await dialog.getByLabel(/^In /).or(dialog.getByLabel("Name")).first().fill("shore-notes");
    await dialog.getByRole("button", { name: "Create" }).click();
    await file("one", "XML", ONE);

    // From anywhere, for what is selected; found while typing, with no Enter.
    await page.keyboard.press("ControlOrMeta+Shift+f");
    // The very next key already goes to the panel, not into the file.
    await page.keyboard.type("harbor");
    await expect(find(page)).toHaveValue("harbor");
    await expect(status(page)).toHaveText("5 places in 2 files");
    await expect(files(page)).toHaveCount(2);
    // Only one folder.
    await choose(panel(page).getByRole("combobox", { name: "Search in" }), "shore-notes");
    await expect(status(page)).toHaveText("4 places in 1 file");
    await choose(panel(page).getByRole("combobox", { name: "Search in" }), "Coast");

    // A click opens the closed file at the place.
    await places(page).first().click();
    await expect(page.getByRole("tab", { name: "count.xq" })).toHaveAttribute("aria-selected", "true");
    await expect.poll(() => page.evaluate(() => window.getSelection()?.toString())).toBe("harbor");
    await page.getByRole("tab", { name: "count.xq" }).click({ button: "middle" });

    // One file open, one closed: both are changed, and both put back.
    await panel(page).getByRole("button", { name: "Replace", exact: true }).click();
    await by(page).fill("port");
    await replaceAll(page);
    await expect(panel(page).getByText("Replaced 5 places in 2 files.")).toBeVisible();
    await expect(status(page)).toHaveText("Nothing found in 2 files");
    await expect(editor(page)).toContainText('rend="port"');
    await find(page).fill("port");
    await expect(status(page)).toHaveText("5 places in 2 files");
    await find(page).fill("harbor");
    await expect(status(page)).toHaveText("Nothing found in 2 files");
    await editor(page).click();
    await page.keyboard.press("ControlOrMeta+z");
    // What is typed in an open file is found, saved or not.
    await expect(status(page)).toHaveText("4 places in 1 file");
    await panel(page).getByRole("button", { name: "Whole word" }).click();
    await expect(status(page)).toHaveText("3 places in 1 file");
    await panel(page).getByRole("button", { name: "Whole word" }).click();
    await expect(status(page)).toHaveText("4 places in 1 file");
    await replaceAll(page);
    await expect(panel(page).getByText("Replaced 4 places in 1 file.")).toBeVisible();
    await panel(page).getByRole("button", { name: "Undo" }).click();
    await expect(panel(page).getByText("Put back 1 file.")).toBeVisible();
    await expect(editor(page)).toContainText('rend="harbor"');

    // The files are a click away, and the search is still there after.
    const side = page.getByRole("tablist", { name: "Side panel" });
    await side.getByRole("tab", { name: "Files" }).click();
    await expect(page.getByRole("tree", { name: "Project files" })).toBeVisible();
    await expect(panel(page)).toBeHidden();
    await side.getByRole("tab", { name: "Search" }).click();
    await expect(find(page)).toHaveValue("harbor");
    await expect(files(page)).toHaveCount(1);
  });
});
