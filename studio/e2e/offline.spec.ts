// The installable offline app (ST-13 part 4, decisions `studio-projects`,
// ST-D22 and ST-D24): the build in dist-app opens its start screen, with
// the projects beside the login, and edits a project with no server and
// no network. Running waits for a login, which then works from the
// app's own address.
import { expect, test, type Page } from "@playwright/test";
import { APP_PORT, PASSWORD } from "./server";

test.use({ baseURL: `http://localhost:${APP_PORT}/` });

const rail = (page: Page, name: string) => page.getByRole("navigation", { name: "Main" }).getByRole("button", { name, exact: true });
const start = (page: Page) => page.getByRole("region", { name: "Your projects" });
const panel = (page: Page) => page.locator(".page:not([hidden])").getByRole("complementary", { name: "Project" });
const dialog = (page: Page) => page.getByRole("dialog");

test("the offline app edits a project with no server, and runs it after a login", async ({ page, context }) => {
  await page.goto("./");
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute("href", "./manifest.webmanifest");
  const manifest = (await (await page.request.get("./manifest.webmanifest")).json()) as { display: string; icons: unknown[] };
  expect(manifest.display).toBe("standalone");
  expect(manifest.icons).toHaveLength(3);

  // The start screen: the projects, none yet, and the login folded away.
  await expect(start(page)).toBeVisible();
  await expect(page.getByRole("form", { name: "Connect to a server" })).toHaveCount(0);
  await start(page).getByRole("button", { name: "Start without a server" }).click();

  // Without a server: the editor, Projects and Guides, and nothing about
  // databases but the way to connect.
  await expect(page.getByRole("banner").getByRole("button", { name: "Connect to a server" })).toBeVisible();
  await expect(page.getByRole("form", { name: "Connect to a server" })).toHaveCount(0);
  await expect(rail(page, "Editor")).toBeVisible();
  await expect(rail(page, "Browse")).toHaveCount(0);
  await expect(rail(page, "Settings")).toHaveCount(0);
  // Home is where to start: the projects, and no queries or server.
  await expect(page.getByRole("heading", { name: /^Good (morning|afternoon|evening)$/ })).toBeVisible();
  await expect(page.getByRole("region", { name: "Projects", exact: true })).toBeVisible();
  await expect(page.getByRole("region", { name: "Recent queries" })).toHaveCount(0);
  await expect(page.getByRole("region", { name: "Server", exact: true })).toHaveCount(0);
  await page.getByRole("button", { name: "New project" }).first().click();
  await dialog(page).getByLabel("Name").fill("Field notes");
  // Kept in the browser: a test cannot answer the folder picker.
  await dialog(page).getByRole("radio", { name: "This browser" }).click();
  await dialog(page).getByRole("button", { name: "Create" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await panel(page).getByRole("button", { name: "New file" }).click();
  await dialog(page).getByLabel("Name").fill("sum");
  await dialog(page).getByRole("button", { name: "Create" }).click();
  await expect(dialog(page)).toHaveCount(0);
  const query = page.getByRole("textbox", { name: "Query" });
  await query.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await query.pressSequentially("1 + 2");
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.locator(".statusline")).toContainText("Kept in the project");
  // What takes a server is not there: how a query runs, its results, the
  // project's databases and the history.
  const run = page.locator(".page:not([hidden])").getByRole("button", { name: /^Run/ });
  const shown = page.locator(".page:not([hidden])");
  for (const name of [/^Run/, /^Explain/, /^Context/, /^Variables/]) await expect(shown.getByRole("button", { name })).toHaveCount(0);
  await expect(shown.getByRole("tablist", { name: "Output" }).getByRole("tab")).toHaveText(["Outline", "Found", "Messages"]);
  await expect(shown.getByText("In the database")).toHaveCount(0);
  await expect(shown.getByText("History")).toHaveCount(0);
  await shown.getByRole("button", { name: "More", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Copy query" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /database/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await query.click();
  await page.keyboard.press("ControlOrMeta+Enter");
  await expect(page.locator(".statusline")).toContainText("Connect to a server to run queries");

  // With no network at all, the app opens from its own copy, and the
  // project is there.
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);
  await page.reload();
  await start(page).getByRole("button", { name: "Open Field notes" }).click();
  await expect(panel(page).getByRole("button", { name: "Project Field notes" })).toBeVisible();
  await panel(page).getByRole("tree", { name: "Project files" }).getByRole("button", { name: "sum.xq" }).click();
  await expect(query).toHaveText("1 + 2");
  await context.setOffline(false);

  // The login can be left again. Connecting keeps the page, and the file runs.
  await page.getByRole("banner").getByRole("button", { name: "Connect to a server" }).click();
  await page.getByRole("button", { name: "Back to the editor" }).click();
  await expect(query).toHaveText("1 + 2");
  await page.getByRole("banner").getByRole("button", { name: "Connect to a server" }).click();
  await page.getByLabel("Address").fill(`localhost:${process.env.URDR_PORT}`);
  await page.getByLabel("User").fill("admin");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
  await expect(rail(page, "Browse")).toBeVisible();
  await expect(query).toHaveText("1 + 2");
  await run.click();
  await expect(page.getByRole("region", { name: "Results" })).toContainText("3");

  // Disconnecting leads back to the start screen.
  await page.getByRole("button", { name: "Disconnect" }).click();
  await expect(start(page).getByRole("button", { name: "Open Field notes" })).toBeVisible();
});

const GRAMMAR = `<grammar xmlns="http://relaxng.org/ns/structure/1.0" xmlns:sch="http://purl.oclc.org/dsdl/schematron">
  <start><element name="letters"><oneOrMore><element name="letter">
    <attribute name="n"/>
    <sch:pattern><sch:rule context="letter"><sch:assert test="@n castable as xs:integer">n must be a number</sch:assert></sch:rule></sch:pattern>
    <text/>
  </element></oneOrMore></element></start>
</grammar>`;

async function replaceDocument(page: Page, text: string) {
  const editor = page.getByRole("textbox", { name: "Document" });
  await editor.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  // Inserted whole, as a paste would, so the editor's closing of tags as
  // they are typed does not double them.
  await page.keyboard.insertText(text);
}

async function newFile(page: Page, name: string) {
  await panel(page).getByRole("button", { name: "New file" }).click();
  await dialog(page).getByLabel("Name").fill(name);
  await dialog(page).getByRole("button", { name: "Create" }).click();
  await expect(dialog(page)).toHaveCount(0);
}

test("the offline app checks a project file against its schema with no server", async ({ page, context }) => {
  await page.goto("./");
  await start(page).getByRole("button", { name: "Start without a server" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await dialog(page).getByLabel("Name").fill("Letters");
  // Kept in the browser: a test cannot answer the folder picker.
  await dialog(page).getByRole("radio", { name: "This browser" }).click();
  await dialog(page).getByRole("button", { name: "Create" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // No network at all: the validator comes from the app's own copy.
  await context.setOffline(true);

  await newFile(page, "letters.rng");
  await replaceDocument(page, GRAMMAR);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.locator(".statusline")).toContainText("Kept in the project");

  await newFile(page, "one.xml");
  const hint = `<?xml-model href="letters.rng" schematypens="http://relaxng.org/ns/structure/1.0"?>`;
  await replaceDocument(page, `${hint}\n<letters><letter n="x">Dear Ada</letter><note/></letters>`);
  const checks = page.getByRole("region", { name: "Checks" });
  await page.getByRole("button", { name: "Problems", exact: true }).click();
  // The grammar's error and the rule it carries, each at its place.
  await expect(checks).toContainText("n must be a number");
  await expect(checks.locator(".message.problem")).toHaveCount(2);

  // Fixed, the document is valid against the project's schema.
  await replaceDocument(page, `${hint}\n<letters><letter n="1">Dear Ada</letter></letters>`);
  await expect(checks.locator(".message.problem")).toHaveCount(0);
  await expect(checks).toContainText("valid against letters.rng");
  await context.setOffline(false);
});

test("the offline app says once why a schema on the web could not be read", async ({ page }) => {
  // The site refuses browsers, as one without CORS does.
  await page.route("https://schemas.example.org/**", (route) => route.abort("accessdenied"));
  await page.goto("./");
  await start(page).getByRole("button", { name: "Start without a server" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await dialog(page).getByLabel("Name").fill("Web schema");
  await dialog(page).getByRole("radio", { name: "This browser" }).click();
  await dialog(page).getByRole("button", { name: "Create" }).click();
  await expect(dialog(page)).toHaveCount(0);

  await newFile(page, "letter.xml");
  // The schema is named twice, as TEI documents often name it.
  const xsd = "https://schemas.example.org/letters.xsd";
  await replaceDocument(
    page,
    `<?xml-model href="${xsd}" schematypens="http://www.w3.org/2001/XMLSchema"?>\n` +
      `<letters xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="${xsd}"/>`,
  );
  const checks = page.getByRole("region", { name: "Checks" });
  await page.getByRole("button", { name: "Problems", exact: true }).click();
  await expect(checks).toContainText(`${xsd} could not be downloaded; add the schema to the project instead`);
  const text = (await checks.textContent()) ?? "";
  expect(text).not.toContain("was not found");
  expect(text.split(xsd).length - 1, "the address is named once").toBe(1);
});

const MAIN = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:include href="names.xsl"/>
  <xsl:output method="text"/>
  <xsl:template match="/letters">
    <xsl:message>letters: <xsl:value-of select="count(letter)"/></xsl:message>
    <xsl:apply-templates select="letter"/>
    <xsl:value-of select="doc('places.xml')/places/place[1]"/>
  </xsl:template>
</xsl:stylesheet>`;

const NAMES = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:template match="letter">Dear <xsl:value-of select="upper-case(@to)"/>, </xsl:template>
</xsl:stylesheet>`;

test("the offline app runs a project stylesheet with no server", async ({ page, context }) => {
  await page.goto("./");
  await start(page).getByRole("button", { name: "Start without a server" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await dialog(page).getByLabel("Name").fill("Edition");
  await dialog(page).getByRole("radio", { name: "This browser" }).click();
  await dialog(page).getByRole("button", { name: "Create" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // No network at all: the processor comes from the app's own copy.
  await context.setOffline(true);

  const keep = async (name: string, text: string) => {
    await newFile(page, name);
    await replaceDocument(page, text);
    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.locator(".statusline")).toContainText("Kept in the project");
  };
  await keep("places.xml", "<places><place>Bern</place></places>");
  await keep("letters.xml", '<letters><letter to="Haller"/><letter to="Gessner"/></letters>');
  await keep("main.xsl", MAIN);

  // The include is not in the project yet: the run says which file.
  await page.getByRole("button", { name: /^Source none/ }).click();
  await page.getByRole("form", { name: "Source document" }).getByRole("group", { name: "Open tabs" }).getByRole("button", { name: /letters\.xml/ }).click();
  const run = page.locator(".page:not([hidden])").getByRole("button", { name: /^Run/ });
  await expect(run).toBeEnabled();
  await run.click();
  const results = page.getByRole("region", { name: "Results" });
  await expect(results.getByRole("alert").first()).toContainText("names.xsl is not in the project");
  await expect(results.getByRole("alert").first().locator(".code-name")).toHaveText(/XTSE0165/);

  // With it, the stylesheet runs: its include and fn:doc read from the
  // project, its message counted.
  await keep("names.xsl", NAMES);
  await page.getByRole("tab", { name: /main\.xsl/ }).click();
  await run.click();
  await expect(page.locator(".statusline")).toContainText("in this browser");
  const principal = results.getByRole("listitem", { name: "Principal result" });
  await expect(principal.locator("pre")).toHaveText("Dear HALLER, Dear GESSNER, Bern");
  await page.getByRole("tab", { name: /Messages/ }).click();
  await expect(results.locator(".code-name", { hasText: "xsl:message" })).toHaveCount(1);
  await expect(results).toContainText("letters: 2");
  await context.setOffline(false);
});

test("the offline app's start screen keeps the login folded away, and lists the projects or the servers", async ({ page }) => {
  await page.goto("./");
  // A project to list, kept in the browser.
  await start(page).getByRole("button", { name: "New project" }).click();
  await dialog(page).getByLabel("Name").fill("Gazetteer");
  await dialog(page).getByRole("radio", { name: "This browser" }).click();
  await dialog(page).getByRole("button", { name: "Create" }).click();
  await expect(dialog(page)).toHaveCount(0);

  // The projects take the half, and the login waits behind its toggle.
  await page.evaluate(() =>
    localStorage.setItem("urdr-studio.servers", JSON.stringify([{ name: "Gone", address: "127.0.0.1:1", user: "admin", color: "#a4521f" }])),
  );
  await page.reload();
  await expect(start(page).getByRole("button", { name: "Open Gazetteer" })).toBeVisible();
  const fold = page.getByRole("button", { name: /^Connect to a server/ });
  await expect(fold).toContainText("1 saved server");
  await expect(page.getByRole("form", { name: "Connect to a server" })).toHaveCount(0);
  await fold.click();
  await expect(page.getByRole("form", { name: "Connect to a server" })).toBeVisible();

  // It stays folded with a server that answers. Opened, it stands beside
  // the projects, its saved servers as tabs.
  await page.evaluate((port) => {
    const list = JSON.parse(localStorage.getItem("urdr-studio.servers") ?? "[]") as unknown[];
    list.unshift({ name: "Here", address: `localhost:${port}`, user: "admin", color: "#0f6b55" });
    localStorage.setItem("urdr-studio.servers", JSON.stringify(list));
  }, process.env.URDR_PORT);
  await page.reload();
  const form = page.getByRole("form", { name: "Connect to a server" });
  await expect(fold).toContainText("2 saved servers");
  await expect(form).toHaveCount(0);
  await fold.click();
  await expect(form).toBeVisible();
  const tabs = form.getByRole("group", { name: "Saved servers" });
  await expect(tabs.getByRole("button", { name: "Here", exact: true })).toHaveAttribute("aria-pressed", "true");
  await tabs.getByRole("button", { name: "Gone", exact: true }).click();
  await expect(page.getByLabel("Address")).toHaveValue("127.0.0.1:1");

  // Hiding the projects lists the servers in detail, and is kept.
  await start(page).getByRole("button", { name: "Hide", exact: true }).click();
  const servers = page.getByRole("group", { name: "Your servers" });
  await expect(servers.getByText("answering", { exact: true })).toHaveCount(1);
  await expect(servers.getByText("not answering", { exact: true })).toHaveCount(1);
  await page.reload();
  await expect(servers).toBeVisible();
  // A right-click forgets a server, as on the tabs.
  await servers.getByRole("button", { name: /^Gone/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Forget Gone" }).click();
  await expect(servers).not.toContainText("Gone");
  await page.getByRole("button", { name: /^Your projects/ }).click();

  // Start without a server, beside the projects too, opens Studio with no
  // login.
  await start(page).getByRole("button", { name: "Start without a server" }).click();
  await expect(rail(page, "Editor")).toBeVisible();
});

test("the offline app asks for a login where the address names a place on a server", async ({ page }) => {
  await page.goto("./");
  await page.evaluate((port) => {
    localStorage.setItem(
      "urdr-studio.servers",
      JSON.stringify([
        { name: "Here", address: `localhost:${port}`, user: "admin", color: "#0f6b55" },
        { name: "Gone", address: "127.0.0.1:1", user: "admin", color: "#a4521f" },
      ]),
    );
  }, process.env.URDR_PORT);
  await page.goto("about:blank");
  await page.goto("./#/search");
  const form = page.getByRole("form", { name: "Connect to a server" });
  const tabs = form.getByRole("group", { name: "Saved servers" });
  await expect(tabs.getByRole("button", { name: "Here", exact: true })).toHaveAttribute("aria-pressed", "true");
  await tabs.getByRole("button", { name: "Gone", exact: true }).click();
  await expect(page.getByLabel("Address")).toHaveValue("127.0.0.1:1");
  await tabs.getByRole("button", { name: "Here", exact: true }).click();
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByRole("region", { name: "Search the texts" })).toBeVisible();
});

test("the offline app suggests from a project file's schema and checks XQuery and XSLT as you type", async ({ page, context }) => {
  await page.goto("./");
  await start(page).getByRole("button", { name: "Start without a server" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await dialog(page).getByLabel("Name").fill("Checks");
  await dialog(page).getByRole("radio", { name: "This browser" }).click();
  await dialog(page).getByRole("button", { name: "Create" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await context.setOffline(true);

  await newFile(page, "letters.rng");
  await replaceDocument(page, GRAMMAR);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.locator(".statusline")).toContainText("Kept in the project");

  // The schema's outline, worked out in the browser, brings quick fixes:
  // the letter lacks its required n.
  await newFile(page, "one.xml");
  const hint = `<?xml-model href="letters.rng" schematypens="http://relaxng.org/ns/structure/1.0"?>`;
  await replaceDocument(page, `${hint}\n<letters><letter>Dear Ada</letter></letters>`);
  const checks = page.getByRole("region", { name: "Checks" });
  await page.getByRole("button", { name: "Problems", exact: true }).click();
  const add = checks.getByRole("button", { name: "Add the required attribute n" }).first();
  await expect(add).toBeVisible({ timeout: 15_000 });
  await add.click();
  await expect(page.getByRole("textbox", { name: "Document" })).toContainText('<letter n="">');

  // A stylesheet's compile error shows while it is typed, before any run.
  await newFile(page, "bad.xsl");
  await replaceDocument(page, `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">\n<xsl:template match="/"><xsl:value-of select="1 +"/></xsl:template>\n</xsl:stylesheet>`);
  // A stylesheet tab shows its problems under Results.
  const results = page.getByRole("region", { name: "Results" });
  await expect(page.getByRole("button", { name: /^Problems/ })).toContainText("1 problem", { timeout: 15_000 });
  await page.getByRole("button", { name: /^Problems/ }).click();
  await expect(results.locator(".message.problem")).toHaveCount(1);
  await expect(results).toContainText("XSLT");

  // A query's error too, with no server to explain it.
  await newFile(page, "sum");
  const query = page.getByRole("textbox", { name: "Query" });
  await query.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await query.pressSequentially("1 +");
  await expect(query.locator(".cm-lintRange-error")).toHaveCount(1, { timeout: 15_000 });
  await query.pressSequentially(" 2");
  await expect(query.locator(".cm-lintRange-error")).toHaveCount(0);
  await context.setOffline(false);
});

/** A small TEI customization: a few elements of four modules. */
const ODD = `<TEI xmlns="http://www.tei-c.org/ns/1.0"><teiHeader><fileDesc><titleStmt><title>Mine</title></titleStmt>
<publicationStmt><p>Test</p></publicationStmt><sourceDesc><p>Test</p></sourceDesc></fileDesc></teiHeader>
<text><body><schemaSpec ident="mine" start="TEI">
<moduleRef key="tei"/>
<moduleRef key="core" include="p title"/>
<moduleRef key="header" include="teiHeader fileDesc titleStmt publicationStmt sourceDesc"/>
<moduleRef key="textstructure" include="TEI text body"/>
</schemaSpec></body></text></TEI>`;

test("the offline app checks a project file against a TEI ODD it names, compiled in the browser", async ({ page, context }) => {
  // The first compile of an ODD against the whole TEI source.
  test.setTimeout(300_000);
  await page.goto("./");
  await start(page).getByRole("button", { name: "Start without a server" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await dialog(page).getByLabel("Name").fill("Edition");
  await dialog(page).getByRole("radio", { name: "This browser" }).click();
  await dialog(page).getByRole("button", { name: "Create" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  // No network: the TEI Stylesheets come with the app.
  await context.setOffline(true);

  await newFile(page, "mine.odd");
  await replaceDocument(page, ODD);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.locator(".statusline")).toContainText("Kept in the project");

  await newFile(page, "one.xml");
  const hint = `<?xml-model href="mine.odd" schematypens="http://relaxng.org/ns/structure/1.0"?>`;
  const header = `<teiHeader><fileDesc><titleStmt><title>One</title></titleStmt><publicationStmt><p>x</p></publicationStmt><sourceDesc><p>x</p></sourceDesc></fileDesc></teiHeader>`;
  await replaceDocument(page, `${hint}\n<TEI xmlns="http://www.tei-c.org/ns/1.0">${header}<text><body><p>Hi</p><div/></body></text></TEI>`);
  const checks = page.getByRole("region", { name: "Checks" });
  await page.getByRole("button", { name: "Problems", exact: true }).click();
  // The customization has no div.
  await expect(checks.locator(".message.problem")).toHaveCount(1, { timeout: 240_000 });
  await expect(checks).toContainText("div");

  await replaceDocument(page, `${hint}\n<TEI xmlns="http://www.tei-c.org/ns/1.0">${header}<text><body><p>Hi</p></body></text></TEI>`);
  await expect(checks.locator(".message.problem")).toHaveCount(0, { timeout: 30_000 });
  await expect(checks).toContainText("valid against mine.odd");

  // The schema itself, saved in the project; it is compiled already.
  await panel(page).getByRole("treeitem", { name: "mine.odd" }).or(panel(page).getByRole("button", { name: "mine.odd" })).first().click();
  await page.getByRole("textbox", { name: "Document" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Save as RELAX NG…" }).click();
  await expect(dialog(page).getByLabel("File")).toHaveValue("mine.rng");
  await dialog(page).getByRole("button", { name: "Save" }).click();
  await expect(dialog(page)).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator(".statusline")).toContainText("Saved mine.rng");
  await expect(panel(page)).toContainText("mine.rng");
  await context.setOffline(false);
});

test("the offline app suggests a stylesheet's xsl: names, the TEI or HTML it writes, and its XPath", async ({ page }) => {
  await page.goto("./");
  await start(page).getByRole("button", { name: "Start without a server" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await dialog(page).getByLabel("Name").fill("Stylesheets");
  await dialog(page).getByRole("radio", { name: "This browser" }).click();
  await dialog(page).getByRole("button", { name: "Create" }).click();
  await expect(dialog(page)).toHaveCount(0);
  const labels = () => page.getByRole("listbox").locator(".cm-completionLabel");
  /** Puts `text` in the editor with the cursor at `|`, asks for
   * suggestions (Ctrl/⌘.) and waits for `wanted`, asking again while the
   * schemas load. */
  const offers = async (text: string, wanted: string[]) => {
    const [before, after] = text.split("|") as [string, string];
    await expect(async () => {
      await page.keyboard.press("Escape");
      await replaceDocument(page, before + after);
      await page.keyboard.press("ControlOrMeta+Home");
      for (const _ of before.split("\n").slice(1)) await page.keyboard.press("ArrowDown");
      await page.keyboard.press("Home");
      for (let i = 0; i < before.length - before.lastIndexOf("\n") - 1; i++) await page.keyboard.press("ArrowRight");
      await page.keyboard.press("ControlOrMeta+Period");
      for (const w of wanted) await expect(labels().getByText(w, { exact: true })).toBeVisible({ timeout: 1000 });
    }).toPass({ timeout: 20_000 });
    await page.keyboard.press("Escape");
  };

  // A stylesheet that writes TEI: TEI's elements before any is used,
  // those TEI allows in a <p>, with the instructions.
  await newFile(page, "tei.xsl");
  const tei = (inside: string) =>
    `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns="http://www.tei-c.org/ns/1.0">\n<xsl:param name="lang"/>\n<xsl:template match="/"><p>${inside}</p></xsl:template>\n</xsl:stylesheet>`;
  await offers(tei("<pers|"), ["persName"]);
  await offers(tei("<xsl:value|"), ["xsl:value-of"]);
  // In XPath: the parameters in scope and the functions.
  await offers(tei('<xsl:value-of select="$|"/>'), ["$lang"]);
  await offers(tei('<xsl:value-of select="conc|"/>'), ["concat"]);
  await offers(tei('<xsl:value-of select="current-g|"/>'), ["current-group"]);

  // HTML in no namespace, by the output method.
  await newFile(page, "page.xsl");
  await offers(
    `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">\n<xsl:output method="html"/>\n<xsl:template match="/"><table><tb|</table></xsl:template>\n</xsl:stylesheet>`,
    ["tbody"],
  );
});

test("the offline app marks a stylesheet's undeclared, unknown and unused names, fixes them, and suggests names in XPath", async ({ page }) => {
  await page.goto("./");
  await start(page).getByRole("button", { name: "Start without a server" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await dialog(page).getByLabel("Name").fill("Names");
  await dialog(page).getByRole("radio", { name: "This browser" }).click();
  await dialog(page).getByRole("button", { name: "Create" }).click();
  await expect(dialog(page)).toHaveCount(0);
  const editor = page.getByRole("textbox", { name: "Document" });
  const results = page.getByRole("region", { name: "Results" });
  const problems = results.locator(".message.problem");
  const head = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:tei="http://www.tei-c.org/ns/1.0" exclude-result-prefixes="tei">`;

  // main.xsl declares $lang and includes lib.xsl, which uses it: no mistake
  // there. $other is one.
  await newFile(page, "main.xsl");
  await replaceDocument(page, `${head}<xsl:include href="lib.xsl"/><xsl:variable name="lang" select="'en'"/></xsl:stylesheet>`);
  await page.keyboard.press("ControlOrMeta+s");
  await expect(page.locator(".statusline")).toContainText("Kept in the project");
  await newFile(page, "lib.xsl");
  await replaceDocument(page, `${head}<xsl:template name="a"><xsl:value-of select="$lang, $other"/></xsl:template></xsl:stylesheet>`);
  await page.getByRole("button", { name: /^Problems/ }).click();
  await expect(problems).toHaveCount(1, { timeout: 15_000 });
  await expect(problems).toContainText("No variable or parameter $other is declared.");

  // A misspelt variable, which the compile reports itself, and a misspelt
  // TEI element, which only this check knows, both at once; and a
  // variable nothing uses, faded and not listed.
  await newFile(page, "names.xsl");
  const body = (variable: string, element: string) =>
    `${head}<xsl:template match="tei:p"><xsl:variable name="title" select="1"/><xsl:variable name="spare" select="2"/><xsl:value-of select="${variable}, tei:${element}"/></xsl:template></xsl:stylesheet>`;
  await replaceDocument(page, body("$titel", "persname"));
  await page.getByRole("button", { name: /^Problems/ }).click();
  await expect(problems).toHaveCount(2, { timeout: 20_000 });
  await expect(problems.filter({ hasText: "the variable $titel is not declared" })).toHaveCount(1);
  await expect(problems.filter({ hasText: "Did you mean tei:persName?" })).toHaveCount(1);
  // While $title is misspelt where it is used, nothing uses it either.
  await expect(editor.locator(".cm-lintRange-hint")).toHaveText(["title", "spare"]);

  // Their fixes.
  await results.getByRole("button", { name: "Change to $title" }).click();
  await expect(problems).toHaveCount(1, { timeout: 15_000 });
  await results.getByRole("button", { name: "Change to tei:persName" }).click();
  await expect(problems).toHaveCount(0, { timeout: 15_000 });
  await expect(editor).toContainText("$title, tei:persName");
  await expect(editor.locator(".cm-lintRange-hint")).toHaveText("spare");

  // In a path, what TEI allows there comes first; a variable of an
  // included module is suggested too.
  const labels = page.getByRole("listbox").locator(".cm-completionLabel");
  const typeIn = async (before: string) => {
    await replaceDocument(page, `${head}<xsl:include href="main.xsl"/><xsl:template match="/"><xsl:value-of select="${before}"/></xsl:template></xsl:stylesheet>`);
    for (let i = 0; i < `"/></xsl:template></xsl:stylesheet>`.length; i++) await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ControlOrMeta+Period");
  };
  await typeIn("//tei:choice/");
  await expect(labels.getByText("tei:abbr", { exact: true })).toBeVisible();
  await page.keyboard.press("Escape");
  await typeIn("$");
  await expect(labels.getByText("$lang", { exact: true })).toBeVisible();
});

test("the offline app explains a stylesheet's names, hints a call's arguments, and renames across its modules", async ({ page }) => {
  await page.goto("./");
  await start(page).getByRole("button", { name: "Start without a server" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await dialog(page).getByLabel("Name").fill("Rename");
  await dialog(page).getByRole("radio", { name: "This browser" }).click();
  await dialog(page).getByRole("button", { name: "Create" }).click();
  await expect(dialog(page)).toHaveCount(0);
  const editor = page.getByRole("textbox", { name: "Document" });
  const tab = (name: string) => page.getByRole("tablist", { name: "Queries" }).getByRole("tab", { name });
  const head = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:f="urn:f" exclude-result-prefixes="f" expand-text="yes">`;
  const kept = async () => {
    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.locator(".statusline")).toContainText("Kept in the project");
  };

  // Two modules use what lib.xsl declares; one of them is closed.
  await newFile(page, "lib.xsl");
  await replaceDocument(page, `${head}\n<!-- The language of the page. -->\n<xsl:param name="lang" as="xs:string" select="'en'" xmlns:xs="http://www.w3.org/2001/XMLSchema"/>\n<xsl:function name="f:label"><xsl:param name="key"/><xsl:param name="plural"/><xsl:sequence select="$key"/></xsl:function>\n</xsl:stylesheet>`);
  await kept();
  await newFile(page, "other.xsl");
  await replaceDocument(page, `${head}\n<xsl:include href="lib.xsl"/>\n<xsl:template match="/"><p class="{$lang}">{$lang}</p></xsl:template>\n</xsl:stylesheet>`);
  await kept();
  await tab("other.xsl").click({ button: "middle" });
  await expect(tab("other.xsl")).toHaveCount(0);

  await newFile(page, "main.xsl");
  await replaceDocument(page, `${head}\n<xsl:include href="lib.xsl"/>\n<xsl:template match="/"><p>{$lang}</p></xsl:template>\n</xsl:stylesheet>`);
  // XPath in the text is coloured as XPath, and XSLT's own tags stand out.
  await expect(editor.locator(".t-var", { hasText: "lang" })).toHaveCount(1);
  await expect(editor.locator(".t-kw", { hasText: "xsl:template" })).toHaveCount(2);

  // What $lang is, though another module declares it, with its comment.
  const card = page.locator(".cm-attrHint");
  await editor.locator(".t-var", { hasText: "lang" }).hover();
  await expect(card).toContainText("param $lang as xs:string := 'en'");
  await expect(card).toContainText("The language of the page.");
  await expect(card).toContainText("Declared in lib.xsl.");
  // What an instruction does.
  await page.mouse.move(0, 0);
  await expect(card).toHaveCount(0);
  await editor.locator(".t-kw", { hasText: "xsl:include" }).hover();
  await expect(card).toContainText("<xsl:include>");
  await expect(card.locator(".cm-attrHint-doc")).not.toBeEmpty();
  await page.mouse.move(0, 0);

  // Renamed from its use: in the open tabs, and in other.xsl, which opens.
  await editor.locator(".t-var", { hasText: "lang" }).click();
  await page.keyboard.press("F2");
  await expect(dialog(page)).toContainText("Rename lang");
  // What is no name is refused, and nothing changes.
  await dialog(page).getByLabel("New name").fill("1st");
  await dialog(page).getByRole("button", { name: "Rename" }).click();
  await expect(dialog(page).getByRole("alert")).toContainText("can't be a name");
  await dialog(page).getByLabel("New name").fill("language");
  await dialog(page).getByRole("button", { name: "Rename" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator(".statusline")).toContainText("Renamed in 4 places in 3 stylesheets");
  await expect(editor).toContainText("{$language}");
  await tab("lib.xsl").click();
  await expect(editor).toContainText(`<xsl:param name="language"`);
  await tab("other.xsl").click();
  await expect(editor).toContainText(`<p class="{$language}">{$language}</p>`);
  // Each tab undoes its own part.
  await editor.click();
  await page.keyboard.press("ControlOrMeta+z");
  await expect(editor).toContainText(`<p class="{$lang}">{$lang}</p>`);

  // The arguments of a call, the one being written in bold.
  await tab("main.xsl").click();
  await replaceDocument(page, `${head}<xsl:include href="lib.xsl"/><xsl:variable name="v" select=""/></xsl:stylesheet>`);
  for (let i = 0; i < `"/></xsl:stylesheet>`.length; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.type("f:label(");
  const hint = page.locator(".cm-argHint");
  await expect(hint).toContainText("f:label($key, $plural)");
  await expect(hint.locator("strong")).toHaveText("$key");
  await page.keyboard.type("1, ");
  await expect(hint.locator("strong")).toHaveText("$plural");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect(hint).toHaveCount(0);
});

test("the offline app renames a function in every query of a project that imports it", async ({ page }) => {
  await page.goto("./");
  await start(page).getByRole("button", { name: "Start without a server" }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  await dialog(page).getByLabel("Name").fill("Queries");
  await dialog(page).getByRole("radio", { name: "This browser" }).click();
  await dialog(page).getByRole("button", { name: "Create" }).click();
  await expect(dialog(page)).toHaveCount(0);
  const query = page.getByRole("textbox", { name: "Query" });
  const tab = (name: string) => page.getByRole("tablist", { name: "Queries" }).getByRole("tab", { name });
  const file = async (name: string, text: string) => {
    await newFile(page, name);
    await expect(tab(name)).toHaveAttribute("aria-selected", "true");
    await query.fill(text);
    await expect(query).toHaveText(text);
    await page.keyboard.press("ControlOrMeta+s");
    await expect(page.locator(".statusline")).toContainText("Kept in the project");
  };
  await file("lib.xqm", `module namespace n = "urn:n"; declare function n:twice($x) { 2 * $x };`);
  await file("closed.xq", `import module namespace n = "urn:n" at "lib.xqm"; n:twice(1)`);
  await tab("closed.xq").click({ button: "middle" });
  await expect(tab("closed.xq")).toHaveCount(0);
  await file("main.xq", `import module namespace n = "urn:n" at "lib.xqm"; n:twice(2)`);

  // From the menu too, where the cursor is on the name.
  await query.locator("span").getByText("n:twice", { exact: true }).click();
  await query.locator("span").getByText("n:twice", { exact: true }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename name…" }).click();
  await dialog(page).getByLabel("New name").fill("double");
  await dialog(page).getByRole("button", { name: "Rename" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.locator(".statusline")).toContainText("Renamed in 3 places in 3 queries");
  await expect(query).toContainText("n:double(2)");
  await tab("closed.xq").click();
  await expect(query).toContainText("n:double(1)");
  await tab("lib.xqm").click();
  await expect(query).toContainText("declare function n:double($x)");
});
