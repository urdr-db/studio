// Tagging names from a register, against a live server: the person or
// place a name means is picked from a list, and the pointer to its entry
// is written into the text.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { connect } from "@urdr/client";
import { choose } from "./controls";
import { PASSWORD } from "./server";

const TEI = 'xmlns="http://www.tei-c.org/ns/1.0"';
const PEOPLE = `<TEI ${TEI}><text><body><listPerson>
  <person xml:id="zofie"><persName><forename>Žofie</forename> <surname>Nováková</surname></persName><birth when="1871-04-02"/><death when="1920"/></person>
  <person xml:id="zofie2"><persName>Žofie ze Mže</persName><note>Abbess of a convent near Plzeň.</note></person>
  <person xml:id="dee"><persName type="alt">Doctor D.</persName><persName type="reg">John Dee</persName></person>
</listPerson></body></text></TEI>`;
const PLACE = `<TEI ${TEI}><text><body><listPlace><place xml:id="bohemia"><placeName>Bohemia</placeName><place xml:id="praha"><placeName>Praha</placeName><placeName xml:lang="de">Prag</placeName><country>Bohemia</country></place></place></listPlace></body></text></TEI>`;
const LETTER = `<TEI ${TEI}><text><body>\n<p>Psal jsem Žofii do Prahy.</p>\n<p><persName ref="#x">D. &amp; co</persName></p>\n</body></text></TEI>`;

const admin = () =>
  connect({
    port: Number(process.env.URDR_PORT),
    ca: readFileSync(join(process.env.URDR_DATA_DIR!, "tls", "server.crt"), "utf8"),
    username: "admin",
    password: PASSWORD,
  });

const editor = (page: Page) => page.getByRole("textbox", { name: "Document" });
const lines = (page: Page) => editor(page).evaluate((el) => [...el.querySelectorAll(".cm-line")].map((l) => l.textContent));
const field = (page: Page) => page.getByRole("combobox", { name: "Name in the register" });
const entries = (page: Page) => page.getByRole("listbox", { name: "Entries of the register" }).getByRole("option");
const settings = (page: Page) => page.getByRole("dialog", { name: "Registers of names" });

/** Puts the cursor before `column` of a line, both from 1. */
async function goTo(page: Page, line: number, column: number) {
  await editor(page).locator(".cm-line").nth(line - 1).click();
  await page.keyboard.press("Home");
  for (let i = 1; i < column; i++) await page.keyboard.press("ArrowRight");
}

test("tags names from stored registers, and corrects a pointer", async ({ page }) => {
  const c = await admin();
  await c.dropDatabase("named").catch(() => undefined);
  await c.createDatabase("named");
  for (const p of ["letters", "registers", "places"]) await c.createCollection("named", p);
  await c.storeDocument("named", "letters/one.xml", LETTER);
  await c.storeDocument("named", "registers/people.xml", PEOPLE);
  await c.storeDocument("named", "places/bohemia.xml", PLACE);

  await page.goto("./");
  await page.getByLabel("Address").fill(`localhost:${process.env.URDR_PORT}`);
  await page.getByLabel("User").fill("admin");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByRole("button", { name: "Browse", exact: true }).click();
  await page.getByRole("tree", { name: "Databases" }).getByRole("button", { name: "named" }).click();
  await page.getByRole("row", { name: /letters Collection/ }).click();
  await page.getByRole("row", { name: /one\.xml/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Edit as XML" }).click();
  await expect(editor(page)).toContainText("Psal jsem");

  // The first time, Studio asks where the register is. One that has no
  // entries is refused.
  await goTo(page, 2, 16);
  await page.keyboard.press("Shift+Alt+N");
  await expect(settings(page)).toContainText("Kept in this browser, for documents in named.");
  await settings(page).getByRole("combobox", { name: "Register", exact: true }).fill("/named/letters/one.xml");
  await settings(page).getByRole("button", { name: "Save" }).click();
  await expect(settings(page).getByRole("alert")).toContainText("lists no person, place or organisation");
  await settings(page).getByRole("combobox", { name: "Register", exact: true }).fill("/named/registers/people.xml");
  await expect(settings(page)).toContainText('ref="../registers/people.xml#ada"');
  await settings(page).getByRole("button", { name: "Add another" }).click();
  // The second one is a whole collection, found step by step.
  await settings(page).getByRole("combobox", { name: "Register 2" }).fill("/named/pl");
  await page.getByRole("option", { name: "places/" }).click();
  await settings(page).getByRole("button", { name: "Save" }).click();
  await expect(settings(page)).toHaveCount(0);

  // The word at the cursor, in an inflected form, finds both by that
  // name, told apart by their years and note.
  await expect(field(page)).toHaveValue("Žofii");
  await expect(entries(page)).toHaveCount(2);
  await expect(entries(page).filter({ hasText: "Nováková, Žofie" })).toContainText("1871–1920");
  await expect(entries(page).filter({ hasText: "Žofie ze Mže" })).toContainText("Abbess of a convent");
  await field(page).fill("novakova");
  await expect(entries(page)).toHaveCount(1);
  await page.keyboard.press("Enter");
  expect((await lines(page))[1]).toBe('<p>Psal jsem <persName ref="../registers/people.xml#zofie">Žofii</persName> do Prahy.</p>');

  // A place, by the element its kind takes; Escape changes nothing.
  await page.keyboard.press("End");
  for (let i = 0; i < 6; i++) await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Shift+Alt+N");
  await expect(entries(page).first()).toContainText("Praha");
  await page.keyboard.press("Escape");
  await expect(field(page)).toHaveCount(0);
  await expect(editor(page)).toBeFocused();
  await page.keyboard.press("Shift+Alt+N");
  await entries(page).first().click();
  expect((await lines(page))[1]).toContain('<placeName ref="../places/bohemia.xml#praha">Prahy</placeName>.');

  // On a name tagged already, only its pointer changes. This time it is
  // the id alone, set from the picker, and any form of the name finds it.
  await goTo(page, 3, 25);
  await page.keyboard.press("Shift+Alt+N");
  await page.getByRole("button", { name: "Registers…" }).click();
  await choose(settings(page).getByRole("combobox", { name: "A name points to its entry by" }), "The id alone");
  await expect(settings(page)).toContainText('ref="#ada"');
  await settings(page).getByRole("button", { name: "Save" }).click();
  await expect(settings(page)).toHaveCount(0);
  await page.keyboard.press("Shift+Alt+N");
  await field(page).fill("dee john");
  await expect(entries(page)).toHaveText(/^John Dee/);
  await page.keyboard.press("Enter");
  expect((await lines(page))[2]).toBe('<p><persName ref="#dee">D. &amp; co</persName></p>');
});

test("a project keeps its registers, and a file of its own can be one", async ({ page }) => {
  await page.goto("./");
  await page.getByLabel("Address").fill(`localhost:${process.env.URDR_PORT}`);
  await page.getByLabel("User").fill("admin");
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Connect", exact: true }).click();
  await page.getByRole("navigation", { name: "Main" }).getByRole("button", { name: "Projects", exact: true }).click();
  await page.getByRole("button", { name: "New project" }).first().click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Name").fill("Names");
  await dialog.getByRole("radio", { name: "This browser" }).click();
  await dialog.getByRole("button", { name: "Create" }).click();
  await expect(dialog).toHaveCount(0);
  const panel = page.locator(".page:not([hidden])").getByRole("complementary", { name: "Project" });
  const tree = panel.getByRole("tree", { name: "Project files" });
  const newFile = async (name: string, text: string) => {
    await panel.getByRole("button", { name: "New file" }).click();
    await dialog.getByLabel("Name").fill(name);
    await dialog.getByRole("radiogroup", { name: "Kind" }).getByRole("radio", { name: "XML", exact: true }).click();
    await dialog.getByRole("button", { name: "Create" }).click();
    await expect(dialog).toHaveCount(0);
    await editor(page).click();
    await page.keyboard.press("ControlOrMeta+A");
    await page.keyboard.insertText(text);
  };
  await newFile("people", PEOPLE);
  await newFile("letter", LETTER);

  await goTo(page, 2, 16);
  await page.keyboard.press("Shift+Alt+N");
  await expect(settings(page)).toContainText("Kept with the project.");
  await settings(page).getByRole("combobox", { name: "Register", exact: true }).fill("peo");
  await page.getByRole("option", { name: "people.xml" }).click();
  await settings(page).getByRole("button", { name: "Save" }).click();
  await field(page).fill("mže");
  await page.keyboard.press("Enter");
  expect((await lines(page))[1]).toContain('<persName ref="people.xml#zofie2">Žofii</persName>');

  // The setting follows the file when it is renamed.
  await tree.getByRole("button", { name: /people\.xml/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Rename…" }).click();
  await dialog.getByLabel("Name").fill("who.xml");
  await dialog.getByRole("button", { name: "Rename" }).click();
  await expect(tree.getByRole("button", { name: /who\.xml/ })).toBeVisible();
  await tree.getByRole("button", { name: /letter\.xml/ }).click();
  await goTo(page, 3, 25);
  await page.keyboard.press("Shift+Alt+N");
  await field(page).fill("dee");
  await expect(entries(page)).toHaveCount(1);
  await page.keyboard.press("Enter");
  expect((await lines(page))[2]).toContain('ref="who.xml#dee"');
});
