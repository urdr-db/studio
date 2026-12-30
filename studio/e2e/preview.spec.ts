// A stylesheet's HTML output shown as a page (decision `preview-page`):
// opened from an XML document's xml-stylesheet instruction, with its https
// styles loaded and its scripts not run, and refreshed as the document or
// the stylesheet is edited.
import { readFileSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { connect } from "@urdr/client";
import { PASSWORD } from "./server";

/** A site the output links its stylesheet from, which counts the requests. */
let site: Server;
let asked = 0;
test.beforeAll(async () => {
  site = createServer((_, res) => {
    asked++;
    res.writeHead(200, { "content-type": "text/css", "access-control-allow-origin": "*" });
    res.end("p { color: rgb(1, 2, 3); }");
  });
  await new Promise<void>((ok) => site.listen(0, "127.0.0.1", ok));
});
test.afterAll(() => site.close());

const LETTER = `<?xml-stylesheet type="text/xsl" href="preview.xsl"?>\n<letter><p>Hello</p></letter>`;
const sheet = (heading: string) =>
  `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="html"/>
  <xsl:template match="/letter"><html><head><link rel="stylesheet" href="http://127.0.0.1:${(site.address() as { port: number }).port}/s.css"/>
  <script>document.documentElement.setAttribute("data-ran", "yes")</script></head>
  <body><h1>${heading}</h1><xsl:copy-of select="p"/></body></html></xsl:template>
</xsl:stylesheet>`;

async function login(page: Page) {
  const c = await connect({
    port: Number(process.env.URDR_PORT),
    ca: readFileSync(join(process.env.URDR_DATA_DIR!, "tls", "server.crt"), "utf8"),
    username: "admin",
    password: PASSWORD,
  });
  if ((await c.listDatabases()).includes("previews")) await c.dropDatabase("previews");
  await c.createDatabase("previews");
  await c.createCollection("previews", "letters");
  await c.storeDocument("previews", "letters/letter.xml", LETTER);
  await c.storeDocument("previews", "letters/preview.xsl", sheet("Letter"));
  await c.close();

  await page.goto("./");
  await page.evaluate(() => {
    localStorage.removeItem("urdr-studio.tabs");
    localStorage.removeItem("urdr-studio.history");
  });
  await page.reload();
  await page.getByLabel("Address").fill(`localhost:${process.env.URDR_PORT}`);
  await page.getByLabel("User").fill("admin");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await expect(page.getByText("Connected", { exact: true })).toBeVisible();
}

/** Opens letter.xml from Browse in a document tab. */
async function openLetter(page: Page) {
  await page.getByRole("button", { name: "Browse", exact: true }).click();
  await page.getByRole("tree", { name: "Databases" }).getByRole("button", { name: "previews" }).click();
  await page.getByRole("row", { name: /letters Collection/ }).click();
  await page.getByRole("row", { name: /letter\.xml/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Edit as XML" }).click();
  await expect(page.getByRole("textbox", { name: "Document" })).toContainText("Hello");
}

/** Replaces the text of the active document or stylesheet tab. */
async function retype(page: Page, text: string) {
  await page.getByRole("textbox", { name: "Document" }).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
}

test("previews a document through its xml-stylesheet, with web styles, and refreshes as either is edited", async ({ page }) => {
  await login(page);
  await openLetter(page);

  // The document's menu opens its stylesheet with it as Source, runs it
  // and shows the page.
  await page.getByRole("textbox", { name: "Document" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Preview with its stylesheet" }).click();
  await expect(page.getByRole("tab", { name: /preview\.xsl/ })).toHaveAttribute("aria-selected", "true");
  const frame = page.frameLocator('iframe[title="Preview of Principal result"]');
  await expect(frame.locator("h1")).toHaveText("Letter", { timeout: 15_000 });
  await expect(page.locator('iframe[title="Preview of Principal result"]')).toHaveAttribute("src", /preview\.html$/);

  // The stylesheet from the web applies; the output's script does not run.
  await expect(frame.locator("p")).toHaveCSS("color", "rgb(1, 2, 3)");
  expect(asked).toBeGreaterThan(0);
  await expect(frame.locator("html")).not.toHaveAttribute("data-ran", "yes");

  // Editing the stylesheet refreshes the page.
  await retype(page, sheet("A letter"));
  await expect(frame.locator("h1")).toHaveText("A letter", { timeout: 10_000 });

  // So does editing the document, from its own tab.
  await page.getByRole("tab", { name: /letter\.xml/ }).click();
  await retype(page, LETTER.replace("Hello", "Hello again"));
  await page.getByRole("tab", { name: /preview\.xsl/ }).click();
  await expect(frame.locator("p")).toHaveText("Hello again", { timeout: 10_000 });

  // Show source turns the preview, and its refreshing, off.
  await page.getByRole("button", { name: "Show source" }).click();
  await expect(page.locator(".output pre")).toContainText("Hello again");
});

test("shows the output inline where the preview page cannot be framed", async ({ page }) => {
  // As from a server that sends the page with Studio's own policy.
  await page.route("**/preview.html", (route) => route.fulfill({ status: 200, contentType: "text/html", headers: { "x-frame-options": "DENY" }, body: "<!doctype html>" }));
  await login(page);
  await openLetter(page);
  await page.getByRole("textbox", { name: "Document" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Preview with its stylesheet" }).click();
  const frame = page.locator('iframe[title="Preview of Principal result"]');
  await expect(frame).toHaveAttribute("srcdoc", /Letter/, { timeout: 15_000 });
  await expect(page.frameLocator('iframe[title="Preview of Principal result"]').locator("h1")).toHaveText("Letter");
});

/** A red dot, 1 by 1. */
const DOT = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==", "base64");

test("puts the stylesheets and pictures next to the document into the page", async ({ page }) => {
  await login(page);
  const c = await connect({
    port: Number(process.env.URDR_PORT),
    ca: readFileSync(join(process.env.URDR_DATA_DIR!, "tls", "server.crt"), "utf8"),
    username: "admin",
    password: PASSWORD,
  });
  await c.createCollection("previews", "letters/img");
  await c.storeBinary("previews", "letters/img/dot.png", DOT);
  await c.storeBinary("previews", "letters/page.css", "p { color: rgb(4, 5, 6); background: url(img/dot.png); }");
  await c.storeDocument(
    "previews",
    "letters/preview.xsl",
    `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:output method="html"/><xsl:template match="/letter"><html><head><link rel="stylesheet" href="page.css"/></head><body><img src="img/dot.png" alt="dot"/><img src="img/none.png" alt="none"/><xsl:copy-of select="p"/></body></html></xsl:template></xsl:stylesheet>`,
    { mode: "replace" },
  );
  await c.close();
  await openLetter(page);
  await page.getByRole("textbox", { name: "Document" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Preview with its stylesheet" }).click();
  const frame = page.frameLocator('iframe[title="Preview of Principal result"]');
  await expect(frame.locator("p")).toHaveCSS("color", "rgb(4, 5, 6)", { timeout: 15_000 });
  await expect(frame.locator("p")).toHaveCSS("background-image", /^url\("data:image\/png/);
  await expect.poll(() => frame.getByAltText("dot").evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBe(1);
  // One that isn't there stays as written.
  await expect(frame.getByAltText("none")).toHaveAttribute("src", "img/none.png");
});

test("runs a page's scripts only once allowed, for that preview alone, cut off from Studio and the web", async ({ page }) => {
  // With the policy the server sends the page under (PREVIEW_CSP in
  // core/crates/urdr-server/src/web.rs).
  await page.route(/\/preview\.html(\?.*)?$/, async (route) => {
    const response = await route.fetch();
    const policy =
      "default-src 'none'; script-src 'unsafe-inline'; style-src 'self' 'unsafe-inline' https: http:; img-src 'self' data: blob: https: http:; font-src 'self' data: https: http:; media-src 'self' data: https: http:; form-action 'none'; frame-ancestors 'self'";
    await route.fulfill({ response, headers: { ...response.headers(), "content-security-policy": policy } });
  });
  await login(page);
  const c = await connect({
    port: Number(process.env.URDR_PORT),
    ca: readFileSync(join(process.env.URDR_DATA_DIR!, "tls", "server.crt"), "utf8"),
    username: "admin",
    password: PASSWORD,
  });
  // What a script of the page can reach, written into the page.
  const tries = `const out = {};
    try { out.parent = String(parent.document.title); } catch { out.parent = "refused"; }
    try { localStorage.setItem("x", "y"); out.storage = "reached"; } catch { out.storage = "refused"; }
    fetch("http://127.0.0.1:${(site.address() as { port: number }).port}/f").then(() => "reached", () => "refused").then((f) => {
      document.querySelector("#seen").textContent = JSON.stringify({ ...out, fetch: f });
    });`;
  await c.storeBinary("previews", "letters/page.js", `document.addEventListener("DOMContentLoaded", () => { document.documentElement.dataset.file = "yes"; });`);
  await c.storeDocument(
    "previews",
    "letters/preview.xsl",
    `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"><xsl:output method="html"/><xsl:template match="/letter"><html><head><script src="page.js"></script></head><body><p id="seen">not run</p><button onclick="this.textContent = 'pressed'">Press</button><script><![CDATA[${tries}]]></script></body></html></xsl:template></xsl:stylesheet>`,
    { mode: "replace" },
  );
  await c.close();
  await openLetter(page);
  await page.getByRole("textbox", { name: "Document" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Preview with its stylesheet" }).click();
  const frame = page.frameLocator('iframe[title="Preview of Principal result"]');
  const allow = page.getByRole("button", { name: "Allow scripts in this preview" });

  // Off at first: neither the scripts nor the button's own.
  await expect(allow).toBeVisible({ timeout: 15_000 });
  await frame.getByRole("button", { name: "Press" }).click();
  await expect(frame.locator("#seen")).toHaveText("not run");
  await expect(frame.getByRole("button")).toHaveText("Press");
  await expect(frame.locator("html")).not.toHaveAttribute("data-file", "yes");

  // Allowed: they run, the file next to the document too, and reach
  // neither Studio, its storage, nor the network.
  await allow.click();
  await expect(frame.locator("#seen")).toHaveText(JSON.stringify({ parent: "refused", storage: "refused", fetch: "refused" }));
  await expect(frame.locator("html")).toHaveAttribute("data-file", "yes");
  await frame.getByRole("button", { name: "Press" }).click();
  await expect(frame.getByRole("button")).toHaveText("pressed");

  // Off again with a click; and forgotten once the preview is closed.
  await page.getByRole("button", { name: "Turn scripts off" }).click();
  await expect(frame.locator("#seen")).toHaveText("not run");
  await allow.click();
  await expect(frame.locator("#seen")).toContainText("refused");
  await page.getByRole("button", { name: "Show source" }).click();
  await page.getByRole("button", { name: "Preview", exact: true }).click();
  await expect(allow).toBeVisible();
  await expect(frame.locator("#seen")).toHaveText("not run");
});
