// Go to Definition, Find References and the Outline in stylesheet and
// XQuery tabs (ST-12c part 4): templates, functions and variables,
// across the modules a stylesheet includes or a query imports.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { connect } from "@urdr/client";
import { PASSWORD } from "./server";

const XSL = 'xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:f="urn:f"';
const LIB_XSL = `<xsl:stylesheet version="3.0" ${XSL}><xsl:function name="f:twice"><xsl:param name="n"/><xsl:sequence select="$n * 2"/></xsl:function><xsl:template name="greet">Hi</xsl:template></xsl:stylesheet>`;
const MAIN_XSL = `<xsl:stylesheet version="3.0" ${XSL}><xsl:include href="lib.xsl"/><xsl:variable name="x" select="f:twice(2)"/><xsl:template match="/"><xsl:value-of select="$x"/><xsl:call-template name="greet"/><xsl:value-of select="f:twice($x)"/></xsl:template></xsl:stylesheet>`;
const ARROW_XSL = `<xsl:stylesheet version="3.0" ${XSL}><xsl:function name="f:add"><xsl:param name="a"/><xsl:sequence select="$a"/></xsl:function><xsl:function name="f:add"><xsl:param name="a"/><xsl:param name="b"/><xsl:sequence select="$a + $b"/></xsl:function><xsl:variable name="tag" select="'p'"/><xsl:template match="/"><xsl:element name="{$tag}"/><xsl:value-of select="1 => f:add(2)"/></xsl:template></xsl:stylesheet>`;
const LIB_XQ = `module namespace m = "urn:m"; declare function m:square($n) { $n * $n };`;
const MAIN_XQ = `import module namespace m = "urn:m" at "lib.xqm"; declare variable $v := 3; m:square($v) + $v`;
// Two queries that use one module, for rename.
const NAMES_LIB = `module namespace n = "urn:n";
(:~ How often a word occurs.
 : @param $text where to look
 : @param $word the word :)
declare function n:often($text as xs:string, $word as xs:string) as xs:integer { count(tokenize($text)[. = $word]) };`;
const NAMES_MAIN = `import module namespace n = "urn:n" at "lib.xqm"; let $w := "is" return (for $w in ("a", "b") return $w, n:often("it is", $w))`;
const NAMES_OTHER = `import module namespace names = "urn:n" at "lib.xqm"; <p>Don't {names:often("a", "a")}</p>`;

async function login(page: Page) {
  const c = await connect({
    port: Number(process.env.URDR_PORT),
    ca: readFileSync(join(process.env.URDR_DATA_DIR!, "tls", "server.crt"), "utf8"),
    username: "admin",
    password: PASSWORD,
  });
  if (!(await c.listDatabases()).includes("codenav")) {
    await c.createDatabase("codenav");
    await c.createCollection("codenav", "nav");
    await c.createCollection("codenav", "names");
    await c.storeDocument("codenav", "nav/lib.xsl", LIB_XSL);
    await c.storeDocument("codenav", "nav/main.xsl", MAIN_XSL);
    await c.storeDocument("codenav", "nav/arrow.xsl", ARROW_XSL);
    await c.storeBinary("codenav", "nav/lib.xqm", LIB_XQ);
    await c.storeBinary("codenav", "nav/main.xq", MAIN_XQ);
    await c.storeBinary("codenav", "names/lib.xqm", NAMES_LIB);
    await c.storeBinary("codenav", "names/main.xq", NAMES_MAIN);
    await c.storeBinary("codenav", "names/other.xq", NAMES_OTHER);
  }
  await c.close();

  await page.goto("./");
  await page.evaluate(() => {
    localStorage.removeItem("urdr-studio.tabs");
    localStorage.removeItem("urdr-studio.history");
    localStorage.removeItem("urdr-studio.keymap");
  });
  await page.reload();
  await page.getByLabel("Address").fill(`localhost:${process.env.URDR_PORT}`);
  await page.getByLabel("User").fill("admin");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
}

/** Opens a file of the nav collection from Browse with its menu item. */
async function open(page: Page, name: string, item: string, folder = "nav") {
  await page.getByRole("button", { name: "Browse", exact: true }).click();
  await page.getByRole("tree", { name: "Databases" }).getByRole("button", { name: "codenav" }).click();
  await page.getByRole("row", { name: new RegExp(`${folder} Collection`) }).click();
  await page.getByRole("row", { name: new RegExp(name.replace(".", "\\.")) }).click({ button: "right" });
  await page.getByRole("menuitem", { name: item }).click();
}

/** Puts the cursor in the one-line text of the editor `box` just after
 * the `nth` occurrence of `at`. */
async function caret(page: Page, box: string, text: string, at: string, nth = 0) {
  let i = -1;
  for (let k = 0; k <= nth; k++) i = text.indexOf(at, i + 1);
  await page.getByRole("textbox", { name: box }).click();
  await page.keyboard.press("ControlOrMeta+Home");
  for (let k = 0; k < i + at.length; k++) await page.keyboard.press("ArrowRight");
}

/** The status line's column at the end of the `nth` `name` in `text`. */
const endOf = (text: string, name: string, nth = 0) => {
  let i = -1;
  for (let k = 0; k <= nth; k++) i = text.indexOf(name, i + 1);
  return `Col ${i + name.length + 1}`;
};

test("stylesheets: the Outline, go to a variable or function across an include, find its references", async ({ page }) => {
  await login(page);
  await open(page, "main.xsl", "Open as stylesheet");
  const box = page.getByRole("textbox", { name: "Document" });
  await expect(box).toContainText("f:twice");
  const status = page.locator(".statusline");
  const checks = page.getByRole("region", { name: "Results" });

  // The Outline lists what the module declares; a click selects the name.
  await checks.getByRole("tab", { name: "Outline" }).click();
  const outline = checks.getByRole("listitem");
  await expect(outline).toHaveCount(2);
  await expect(outline.first()).toContainText("variable");
  await expect(outline.first()).toContainText("x");
  await expect(outline.nth(1)).toContainText("match");
  await outline.first().click();
  await expect(status).toContainText(endOf(MAIN_XSL, 'name="x'));

  // F12 on $x goes to its declaration.
  await caret(page, "Document", MAIN_XSL, "$x");
  await page.keyboard.press("F12");
  await expect(status).toContainText(endOf(MAIN_XSL, 'name="x'));

  // Shift+F12 lists the declaration and both uses under Found.
  await caret(page, "Document", MAIN_XSL, "$x");
  await page.keyboard.press("Shift+F12");
  await expect(checks.getByRole("tab", { name: /Found/ })).toHaveAttribute("aria-selected", "true");
  await expect(checks).toContainText("References to $x");
  const found = checks.locator(".message.found");
  await expect(found).toHaveCount(3);

  // A function of the included module: its references list where it is.
  await caret(page, "Document", MAIN_XSL, "f:twice");
  await page.keyboard.press("Shift+F12");
  await expect(checks).toContainText("References to f:twice");
  await expect(found).toHaveCount(3);
  await expect(found.first()).toContainText("codenav / nav/lib.xsl, line 1");

  // F12 opens the included module at the function.
  await page.keyboard.press("F12");
  await expect(page.getByRole("tab", { name: /lib\.xsl/ })).toHaveAttribute("aria-selected", "true");
  await expect(box).toContainText("greet");
  await expect(status).toContainText(endOf(LIB_XSL, 'name="f:twice'));

  // A named template, from the module that calls it.
  await page.getByRole("tab", { name: /main\.xsl/ }).click();
  await caret(page, "Document", MAIN_XSL, 'call-template name="gr');
  await page.keyboard.press("F12");
  await expect(page.getByRole("tab", { name: /lib\.xsl/ })).toHaveAttribute("aria-selected", "true");
  await expect(status).toContainText(endOf(LIB_XSL, 'name="greet'));
});

test("stylesheets: a function called with =>, and a variable in the name of xsl:element", async ({ page }) => {
  await login(page);
  await open(page, "arrow.xsl", "Open as stylesheet");
  await expect(page.getByRole("textbox", { name: "Document" })).toContainText("f:add");
  const status = page.locator(".statusline");

  // The value before the arrow is the first argument, so this calls the
  // function with two parameters.
  await caret(page, "Document", ARROW_XSL, "=> f:add");
  await page.keyboard.press("F12");
  await expect(status).toContainText(endOf(ARROW_XSL, 'name="f:add', 1));

  await caret(page, "Document", ARROW_XSL, "{$tag");
  await page.keyboard.press("F12");
  await expect(status).toContainText(endOf(ARROW_XSL, 'name="tag'));
});

test("XQuery: the Outline, go to a function of an imported module, find a variable's references", async ({ page }) => {
  await login(page);
  await open(page, "main.xq", "Open in editor");
  const box = page.getByRole("textbox", { name: "Query" });
  await expect(box).toContainText("m:square");
  const status = page.locator(".statusline");
  const results = page.getByRole("region", { name: "Results" });

  await results.getByRole("tab", { name: "Outline" }).click();
  await expect(results.getByRole("listitem")).toHaveCount(1);
  await expect(results.getByRole("listitem")).toContainText("$v");

  await caret(page, "Query", MAIN_XQ, "$v", 1);
  await page.keyboard.press("Shift+F12");
  await expect(results).toContainText("References to $v");
  await expect(results.locator(".message.found")).toHaveCount(3);

  await caret(page, "Query", MAIN_XQ, "m:squ");
  await page.keyboard.press("F12");
  await expect(page.getByRole("tab", { name: /lib\.xqm/ })).toHaveAttribute("aria-selected", "true");
  await expect(box).toContainText("declare function");
  await expect(status).toContainText(endOf(LIB_XQ, "m:square"));
});

test("XQuery: suggests the functions of an imported module", async ({ page }) => {
  await login(page);
  await open(page, "main.xq", "Open in editor");
  await expect(page.getByRole("textbox", { name: "Query" })).toContainText("m:square");
  await caret(page, "Query", MAIN_XQ, "+ $v");
  await page.keyboard.type(" + m:sq", { delay: 40 });
  const option = page.getByRole("listbox").locator(".cm-completionLabel").getByText("m:square", { exact: true });
  await expect(option).toBeVisible();
});

test("XQuery: says what a name is when pointed at, and shows a call's arguments", async ({ page }) => {
  await login(page);
  await open(page, "main.xq", "Open in editor", "names");
  const box = page.getByRole("textbox", { name: "Query" });
  await expect(box).toContainText("n:often");

  // A function of the imported module, with what its comment says.
  const card = page.locator(".cm-attrHint");
  await box.locator("span").getByText("n:often", { exact: true }).hover();
  await expect(card).toContainText("declare function n:often($text as xs:string, $word as xs:string) as xs:integer");
  await expect(card).toContainText("How often a word occurs.");
  await expect(card).toContainText("where to look");
  await page.mouse.move(0, 0);
  await expect(card).toHaveCount(0);

  // The arguments of a call, the one being written in bold.
  await caret(page, "Query", NAMES_MAIN, "$w))");
  await page.keyboard.type(", n:often(", { delay: 20 });
  const hint = page.locator(".cm-argHint");
  await expect(hint).toContainText("n:often($text as xs:string, $word as xs:string)");
  await expect(hint.locator("strong")).toHaveText("$text as xs:string");
  await expect(hint).toContainText("How often a word occurs.");
  await page.keyboard.type('"a", ');
  await expect(hint.locator("strong")).toHaveText("$word as xs:string");
  // A built-in function inside it has its own.
  await page.keyboard.type("substring(");
  await expect(hint).toContainText("substring(");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(hint).toHaveCount(0);
});

test("XQuery: F2 renames a variable in its own scope, and a function in every query that imports it", async ({ page }) => {
  await login(page);
  await open(page, "main.xq", "Open in editor", "names");
  const box = page.getByRole("textbox", { name: "Query" });
  await expect(box).toContainText("n:often");
  const dialog = page.getByRole("dialog");
  const rename = async (to: string) => {
    await dialog.getByLabel("New name").fill(to);
    await dialog.getByRole("button", { name: "Rename" }).click();
  };

  // The outer $w, not the one of the for clause between its two places.
  await caret(page, "Query", NAMES_MAIN, "let $w");
  await page.keyboard.press("F2");
  await expect(dialog).toContainText("the queries that import it");
  await rename("2nd");
  await expect(dialog.getByRole("alert")).toContainText("can't be a name");
  await rename("word");
  await expect(dialog).toHaveCount(0);
  await expect(box).toHaveText(`import module namespace n = "urn:n" at "lib.xqm"; let $word := "is" return (for $w in ("a", "b") return $w, n:often("it is", $word))`);
  await page.keyboard.press("ControlOrMeta+z");
  await expect(box).toHaveText(NAMES_MAIN);

  // The function: in its module, and in the other query, which calls it
  // by another prefix.
  await caret(page, "Query", NAMES_MAIN, "n:oft");
  await page.keyboard.press("F2");
  await rename("count-word");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".statusline")).toContainText("Renamed in 3 places in 3 queries; save each of them");
  await expect(box).toContainText('n:count-word("it is", $w)');
  await page.getByRole("tab", { name: /other\.xq/ }).click();
  await expect(box).toHaveText(NAMES_OTHER.replace("often", "count-word"));
  await page.getByRole("tab", { name: /lib\.xqm/ }).click();
  await expect(box).toContainText("declare function n:count-word($text");
});

test("XQuery: an unsaved query finds a stored module it imports by its place in the server", async ({ page }) => {
  await login(page);
  await page.getByRole("button", { name: "Query", exact: true }).click();
  const box = page.getByRole("textbox", { name: "Query" });
  await box.fill('import module namespace n = "urn:n" at "/codenav/names/lib.xqm"; n:often("a b a", "a")');
  await box.locator("span").getByText("n:often", { exact: true }).hover();
  await expect(page.locator(".cm-attrHint")).toContainText("How often a word occurs.");
  await page.mouse.move(0, 0);

  // Other stored queries may use the name, so it is renamed there.
  await box.locator("span").getByText("n:often", { exact: true }).click();
  await page.keyboard.press("F2");
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("New name").fill("times");
  await dialog.getByRole("button", { name: "Rename" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Rename it there.");
  await dialog.getByRole("button", { name: "Cancel" }).click();

  await box.locator("span").getByText("n:often", { exact: true }).click();
  await page.keyboard.press("F12");
  await expect(page.getByRole("tab", { name: /lib\.xqm/ })).toHaveAttribute("aria-selected", "true");
});
