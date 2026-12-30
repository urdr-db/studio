// Comparing before overwriting, against a live server: when someone else
// saved the document meanwhile, both versions stand side by side, their
// changes elsewhere are brought in, and what is saved is what the right
// side shows.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { connect } from "@urdr/client";
import { PASSWORD } from "./server";

const admin = () =>
  connect({
    port: Number(process.env.URDR_PORT),
    ca: readFileSync(join(process.env.URDR_DATA_DIR!, "tls", "server.crt"), "utf8"),
    username: "admin",
    password: PASSWORD,
  });

const letter = (to: string, body: string, from: string) => `<letter>\n  <to>${to}</to>\n  <place>Prague</place>\n  <p>${body}</p>\n  <date>1901</date>\n  <from>${from}</from>\n</letter>`;
const mod = process.platform === "darwin" ? "Meta" : "Control";
const editor = (page: Page) => page.getByRole("textbox", { name: "Document" });

async function typeAll(page: Page, text: string) {
  await editor(page).click();
  await page.keyboard.press(`${mod}+A`);
  await page.keyboard.insertText(text);
}

/** Logs in and opens compared/box/one.xml in a document tab. */
async function open(page: Page) {
  const c = await admin();
  if ((await c.listDatabases()).includes("compared")) await c.dropDatabase("compared");
  await c.createDatabase("compared");
  await c.createCollection("compared", "box");
  await c.storeDocument("compared", "box/one.xml", letter("Ada", "Hello", "Bea"));
  await page.goto("./");
  await page.getByLabel("Address").fill(`localhost:${process.env.URDR_PORT}`);
  await page.getByLabel("User").fill("admin");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByRole("button", { name: "Browse", exact: true }).click();
  await page.getByRole("tree", { name: "Databases" }).getByRole("button", { name: "compared" }).click();
  await page.getByRole("row", { name: /box Collection/ }).click();
  await page.getByRole("row", { name: /one\.xml/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Edit as XML" }).click();
  await expect(editor(page)).toContainText("Hello");
  return c;
}

const asked = (page: Page) => page.getByRole("dialog", { name: "The stored document has changed" });
const compared = (page: Page) => page.getByRole("dialog", { name: "Compare one.xml" });
const mine = (page: Page) => compared(page).getByRole("textbox", { name: "Your version" });
const save = (page: Page) => page.getByRole("button", { name: /^Save/ }).first();

test("compares with what someone else saved, keeping both people's changes", async ({ page }) => {
  const c = await open(page);

  // They change the sender and the body, the user the addressee and the
  // body: the sender is taken, the body is for the user to decide.
  await c.storeDocument("compared", "box/one.xml", letter("Ada", "Hello from them", "Beatrice"));
  await typeAll(page, letter("Ada Lovelace", "Hello from me", "Bea"));
  await save(page).click();
  await asked(page).getByRole("button", { name: "Compare…" }).click();
  await expect(compared(page)).toContainText("1 place only they changed is already in your version.");
  await expect(compared(page)).toContainText("You both changed 1 place differently, at line 4");
  await expect(compared(page).getByLabel("In the database now")).toContainText("Hello from them");
  await expect(mine(page)).toContainText("Ada Lovelace");
  await expect(mine(page)).toContainText("Hello from me");
  await expect(mine(page)).toContainText("Beatrice");
  await expect(compared(page).getByRole("status")).toHaveText("2 differences");

  // Escape does not throw the work away. Taking theirs from the keyboard.
  await page.keyboard.press("Escape");
  await expect(compared(page)).toBeVisible();
  const take = compared(page).getByRole("button", { name: "Take theirs here" });
  await expect(take).toHaveCount(2);
  await take.nth(1).focus();
  await page.keyboard.press("Enter");
  await expect(mine(page)).toContainText("Hello from them");
  await expect(compared(page).getByRole("status")).toHaveText("1 difference");

  // A third save meanwhile is noticed too, and compared in its turn.
  await c.storeDocument("compared", "box/one.xml", letter("Ada", "Hello from them", "Beatrice K."));
  await compared(page).getByRole("button", { name: "Save your version" }).click();
  await asked(page).getByRole("button", { name: "Compare…" }).click();
  await expect(compared(page)).toContainText("Nothing of theirs is lost.");
  await compared(page).getByRole("button", { name: "Save your version" }).click();
  await expect(page.locator(".statusline")).toContainText("Saved");
  await expect(compared(page)).toHaveCount(0);
  const both = letter("Ada Lovelace", "Hello from them", "Beatrice K.");
  expect(await c.retrieveDocumentText("compared", "box/one.xml")).toBe(both);
  await expect(editor(page)).toContainText("Beatrice K.");
  await expect(page.getByRole("tab", { name: /one\.xml/ }).getByLabel("Unsaved changes")).toHaveCount(0);
});

test("compares unsaved changes from the menu, and saves only well-formed XML", async ({ page }) => {
  const c = await open(page);
  await typeAll(page, letter("Ada", "Hello again", "Bea"));
  await page.locator(".page:not([hidden])").getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: "Compare with the stored document" }).click();
  await expect(compared(page).getByRole("status")).toHaveText("1 difference");

  await mine(page).click();
  await page.keyboard.press(`${mod}+A`);
  await page.keyboard.insertText("<letter>\n<p>Hello</letter>");
  await compared(page).getByRole("button", { name: "Save your version" }).click();
  await expect(compared(page).getByRole("alert")).toContainText("not well-formed XML");
  expect(await c.retrieveDocumentText("compared", "box/one.xml")).toBe(letter("Ada", "Hello", "Bea"));

  await page.keyboard.press("Escape");
  await compared(page).getByRole("button", { name: "Cancel" }).click();
  await expect(editor(page)).toContainText("Hello again");

  // Deleted meanwhile: there is nothing to compare with.
  await c.deleteDocument("compared", "box/one.xml");
  await save(page).click();
  await asked(page).getByRole("button", { name: "Compare…" }).click();
  await expect(asked(page).getByRole("alert")).toContainText("deleted");
  await asked(page).getByRole("button", { name: "Replace it" }).click();
  await expect(page.locator(".statusline")).toContainText("Saved");
  expect(await c.retrieveDocumentText("compared", "box/one.xml")).toContain("Hello again");
});
