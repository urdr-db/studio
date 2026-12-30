// Registers of people, places and organisations: the TEI files whose
// entries (`<person xml:id="dee">…`) the names in a document point to.
// Which files they are is kept with the project, or without one in this
// browser for each database.
import type { Client } from "@urdr/client";

export interface RegisterSettings {
  /** Each a stored document or collection, as `/database/path`, or a file
   * of the project, as its path. */
  registers: string[];
  /** What stands before an entry's id in a pointer: the register's address
   * as seen from the document, nothing, or a prefix such as `psn:`. */
  link: "address" | "id" | "prefix";
  prefix?: string;
}

export const NO_REGISTERS: RegisterSettings = { registers: [], link: "address" };

/** Settings as read from a project or the browser, with what is not
 * well-formed left out. */
export function cleanRegisters(v: unknown): RegisterSettings {
  const o = (v && typeof v === "object" ? v : {}) as Partial<Record<keyof RegisterSettings, unknown>>;
  const registers = Array.isArray(o.registers) ? [...new Set(o.registers.filter((r): r is string => typeof r === "string" && !!r.trim()))] : [];
  const link = o.link === "id" || o.link === "prefix" ? o.link : "address";
  return { registers, link, ...(link === "prefix" && typeof o.prefix === "string" ? { prefix: o.prefix } : {}) };
}

/** As a project keeps them: nothing, when there are none. */
export const keptRegisters = (s: RegisterSettings): { registers?: RegisterSettings } => (s.registers.length ? { registers: s } : {});

const STORE = "urdr-studio.registers";

function inBrowser(): Record<string, unknown> {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(STORE) ?? "{}");
    return v && typeof v === "object" ? (v as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

/** What this browser was told for a database. */
export const databaseRegisters = (database: string): RegisterSettings => cleanRegisters(inBrowser()[database]);

export function setDatabaseRegisters(database: string, s: RegisterSettings): void {
  localStorage.setItem(STORE, JSON.stringify({ ...inBrowser(), [database]: s }));
}

/** An entry of a register. */
export interface Entry {
  id: string;
  /** The element that marks its name in a text. */
  tag: "persName" | "placeName" | "orgName" | "name";
  /** The name it is listed under. */
  name: string;
  /** Every form of its name, for finding it. */
  names: string[];
  /** What tells it from others of the same name: a person's years, a
   * place's country, or the start of its note. */
  detail: string;
  /** The document it is in, as settings write one. */
  document: string;
}

/** The elements that are entries, and how each one's names are marked. */
const KINDS: Record<string, { tag: Entry["tag"]; names: string[] }> = {
  person: { tag: "persName", names: ["persName"] },
  personGrp: { tag: "persName", names: ["persName", "name"] },
  place: { tag: "placeName", names: ["placeName", "geogName"] },
  org: { tag: "orgName", names: ["orgName"] },
  object: { tag: "name", names: ["objectName", "name"] },
  event: { tag: "name", names: ["eventName", "label", "head"] },
};
const PREFERRED = new Set(["reg", "main", "preferred", "full", "standard"]);
const XML = "http://www.w3.org/XML/1998/namespace";

const tidy = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** An element's text, its parts kept apart where only markup divides them. */
function textOf(e: Element): string {
  const child = (name: string) => tidy([...e.children].filter((c) => c.localName === name).map((c) => c.textContent).join(" "));
  const surname = child("surname");
  const forename = child("forename");
  if (surname && forename) return `${surname}, ${forename}`;
  const loose = [...e.childNodes].some((c) => c.nodeType === 3 && tidy(c.nodeValue));
  return loose || !e.children.length ? tidy(e.textContent) : tidy([...e.children].map((c) => c.textContent).join(" "));
}

function detailOf(e: Element): string {
  const first = (name: string) => [...e.children].find((c) => c.localName === name);
  const when = (name: string) => {
    const el = first(name);
    const date = el?.localName && (el.getAttribute("when") ? el : el.getElementsByTagNameNS("*", "date")[0] ?? el);
    if (!date) return "";
    const said = ["when", "notBefore", "from", "notAfter", "to"].map((a) => date.getAttribute(a)).find(Boolean);
    return said ? said.replace(/^(-?\d{4})-.*$/, "$1") : tidy(date.textContent).slice(0, 20);
  };
  const born = when("birth");
  const died = when("death");
  if (born || died) return `${born || "?"}–${died || ""}`;
  const parts = ["occupation", "settlement", "region", "country", "desc", "note"].map((n) => tidy(first(n)?.textContent)).filter(Boolean);
  const said = parts.slice(0, 2).join(", ");
  return said.length > 60 ? `${said.slice(0, 60)}…` : said;
}

/** The entry an element is; undefined for one without an id or a name. */
export function readEntry(e: Element, document: string): Entry | undefined {
  const kind = KINDS[e.localName];
  const id = e.getAttributeNS(XML, "id");
  if (!kind || !id) return undefined;
  // Not the names of entries inside it, such as a town's in its country.
  const own = [...e.getElementsByTagNameNS("*", "*")].filter((n) => {
    if (!kind.names.includes(n.localName)) return false;
    let up = n.parentElement;
    while (up && up !== e && !(KINDS[up.localName] && up.hasAttributeNS(XML, "id"))) up = up.parentElement;
    return up === e;
  });
  const names = own.map((n) => ({ text: textOf(n), first: PREFERRED.has(n.getAttribute("type") ?? "") })).filter((n) => n.text);
  if (!names.length) return undefined;
  const main = names.find((n) => n.first) ?? names[0]!;
  // As written too, so that "John Dee" finds "Dee, John".
  const written = own.map((n) => tidy(n.textContent));
  return { id, tag: kind.tag, name: main.text, names: [...new Set([main.text, ...names.map((n) => n.text), ...written])], detail: detailOf(e), document };
}

/** The entries in a register's text. */
export function entriesOf(text: string, document: string): Entry[] {
  const doc = new DOMParser().parseFromString(text, "application/xml");
  if (doc.getElementsByTagName("parsererror").length) throw new Error(`${document} is not well-formed XML.`);
  return [...doc.getElementsByTagNameNS("*", "*")].flatMap((e) => readEntry(e, document) ?? []);
}

/** The most entries read from one register. */
const MOST = 50_000;

const QUERY = `declare variable $place external;
for $e in subsequence((if (doc-available($place)) then doc($place) else collection($place))
  //*[@xml:id][local-name() = (${Object.keys(KINDS).map((k) => `"${k}"`).join(", ")})], 1, ${MOST})
return <entry document="{ document-uri(root($e)) }">{ $e }</entry>`;

/** The entries of a stored register: a document, or every document of a
 * collection. */
export async function storedEntries(client: Client, place: string): Promise<Entry[]> {
  const { items } = await client.query(QUERY, { variables: { place: place.replace(/^\//, "") }, output: "xml", timeoutMs: 60_000 });
  const parser = new DOMParser();
  return items.flatMap((i) => {
    const root = parser.parseFromString(i.text(), "application/xml").documentElement;
    const e = root.firstElementChild;
    return (e && readEntry(e, root.getAttribute("document") ?? place)) ?? [];
  });
}

/** Text as names are compared: without case, accents or punctuation. */
const fold = (s: string) =>
  s
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** How well `word` fits a name's word: whole, its start, or nearly, as
 * an inflected form does, such as "Žofii" for Žofie. */
function fit(word: string, of: string): number {
  if (word === of) return 3;
  if (of.startsWith(word)) return 2;
  let same = 0;
  while (same < word.length && word[same] === of[same]) same++;
  return same >= 3 && same >= Math.max(word.length, of.length) - 3 ? 1 : 0;
}

const folded = new WeakMap<Entry, string[][]>();

/** The entries that fit what was typed, the best first. */
export function findEntries(entries: readonly Entry[], typed: string, most = 50): Entry[] {
  const words = fold(typed).split(" ").filter(Boolean);
  if (!words.length) return entries.slice(0, most);
  const id = typed.trim().replace(/^.*#/, "").toLowerCase();
  const found: { e: Entry; score: number }[] = [];
  for (const e of entries) {
    let names = folded.get(e);
    if (!names) folded.set(e, (names = e.names.map((n) => fold(n).split(" "))));
    let best = e.id.toLowerCase() === id ? 1000 : e.id.toLowerCase().startsWith(id) ? 5 : 0;
    for (const name of names) {
      const fits = words.map((w) => Math.max(...name.map((n) => fit(w, n))));
      // Every word has to fit something; a name with fewer words left over
      // is the closer one.
      if (fits.every(Boolean)) best = Math.max(best, 10 * (fits.reduce((a, b) => a + b, 0) / words.length) + words.length / Math.max(name.length, words.length));
    }
    if (best) found.push({ e, score: best });
  }
  return found
    .sort((a, b) => b.score - a.score || a.e.name.localeCompare(b.e.name))
    .slice(0, most)
    .map((f) => f.e);
}

/** The address of `to` as seen from `from`, both as settings write a
 * place; empty for the same document. A stored document seen from a
 * project's file, or the other way round, has its whole address. */
export function addressFrom(from: string | undefined, to: string): string {
  if (from === to) return "";
  if (from === undefined || from.startsWith("/") !== to.startsWith("/")) return to;
  const a = from.split("/").slice(0, -1);
  const b = to.split("/");
  let same = 0;
  while (same < a.length && same < b.length - 1 && a[same] === b[same]) same++;
  return [...a.slice(same).map(() => ".."), ...b.slice(same)].join("/");
}

/** The pointer to an entry from the document `from`. */
export function pointerTo(e: Entry, from: string | undefined, s: RegisterSettings): string {
  if (s.link === "prefix") return `${s.prefix ?? ""}${e.id}`;
  return `${s.link === "id" ? "" : addressFrom(from, e.document)}#${e.id}`;
}
