// Go to Definition, Find References and the Outline of XSLT and XQuery
// tabs (ST-12c part 4), on the VS Code extension's model (code-nav.ts): the tab's module and
// the modules it includes or imports, read by the workbench from open
// tabs, the project or the server, at URIs such as `project:/lib/f.xsl`
// and `db:/letters/lib/f.xqm`.
import { definitions, load, references, type Declaration, type Loaded, type Module, type Place } from "@urdr/extension/code-nav.ts";
import { xslModule } from "@urdr/extension/xsl-symbols.ts";
import { xqueryModule } from "@urdr/extension/xquery-symbols.ts";
import type { Completion } from "@codemirror/autocomplete";
import { withGhost } from "./complete";
import { functionCompletion } from "./xqueryComplete";
import type { Found, FoundItem } from "../lib/found";

export type ModuleLanguage = "xslt" | "xquery";

/** Reads the module at a URI; undefined when there is none. */
export type ModuleReader = (uri: string) => Promise<string | undefined>;

/** A parser that keeps what it read lately, by the text, as most of a
 * module's imports stay the same from one check to the next. */
function keeping(read: (text: string) => Module): (text: string) => Module {
  const parsed = new Map<string, Module>();
  return (text) => {
    const module = parsed.get(text) ?? read(text);
    // The last used stay longest.
    parsed.delete(text);
    parsed.set(text, module);
    if (parsed.size > KEPT) parsed.delete(parsed.keys().next().value!);
    return module;
  };
}
const KEPT = 100;

/** A query's module, with the places it imports by their path in the
 * server (`/database/path` or `urdr:/database/path`) as stored modules,
 * wherever the query itself is. */
const queryModule = (text: string): Module => {
  const module = xqueryModule(text);
  return { ...module, imports: module.imports.map((at) => at.replace(/^(?:urdr:)?\/(?=[^/])/, "db:/")) };
};
const PARSERS: Record<ModuleLanguage, (text: string) => Module> = { xslt: keeping(xslModule), xquery: keeping(queryModule) };

export function parseModule(language: ModuleLanguage): (text: string) => Module {
  return PARSERS[language];
}

/** The URI of a stored document, for resolving the hrefs of its imports. */
export function storedUri(database: string, path: string): string {
  return `db:/${encodeURIComponent(database)}/${encodeURI(path.replace(/^\/+/, ""))}`;
}

/** The database and path of a `db:/` URI. */
export function storedRef(uri: string): { database: string; path: string } | undefined {
  const m = /^db:\/([^/]+)\/(.*)$/.exec(uri);
  if (!m) return undefined;
  try {
    return { database: decodeURIComponent(m[1]!), path: decodeURI(m[2]!) };
  } catch {
    return undefined;
  }
}

/** What the Outline lists: the module's global declarations, in order. */
export interface OutlineEntry {
  kind: Declaration["kind"];
  label: string;
  detail?: string;
  /** The name, which a click selects. */
  from: number;
  to: number;
}

export function outlineOf(text: string, language: ModuleLanguage): OutlineEntry[] {
  return parseModule(language)(text)
    .declarations.filter((d) => !d.scope)
    .sort((a, b) => a.fullStart - b.fullStart)
    .map((d) => ({ kind: d.kind, label: d.label, detail: d.detail, from: d.start, to: d.end }));
}

/** How the Outline and Found name a kind of declaration. */
export const KIND_LABEL: Record<Declaration["kind"], string> = {
  template: "template",
  match: "match",
  function: "function",
  variable: "variable",
  param: "param",
  mode: "mode",
  key: "key",
  "attribute-set": "attribute set",
};

/** The module at `uri` and those it includes or imports, their own
 * imports too. */
export function loadModules(uri: string, text: string, language: ModuleLanguage, read: ModuleReader): Promise<Loaded[]> {
  return load(uri, text, read, parseModule(language));
}

/** The functions and global variables of the modules the query at `uri`
 * imports, as suggestions, by the names those modules give them. */
export async function importedNames(uri: string, text: string, read: ModuleReader): Promise<Completion[]> {
  const modules = await loadModules(uri, text, "xquery", read);
  const out = new Map<string, Completion>();
  for (const m of modules.slice(1)) {
    const where = `Declared in ${decodeURIComponent(m.uri.slice(m.uri.lastIndexOf("/") + 1))}`;
    for (const d of m.module.declarations) {
      if (d.scope) continue;
      const name = named(m, d, modules[0]!);
      if (!name) continue;
      if (d.kind === "variable") out.set(`$${name}`, withGhost({ label: `$${name}`, type: "variable", detail: "imported variable", info: `${where}.`, boost: 1 }, `$${name}`));
      if (d.kind === "function") {
        const n = d.arity ?? 0;
        out.set(`${name}#${n}`, functionCompletion(name, name, n === 0, `${n} argument${n === 1 ? "" : "s"}`, `${where}.`, 1));
      }
    }
  }
  return [...out.values()];
}

/** The name of `d`, of module `m`, as `here` writes it: with the prefix
 * it imports the module's namespace under. */
function named(m: Loaded, d: Declaration, here: Loaded): string | undefined {
  const written = m.text.slice(d.start, d.end).replace(/^\$/, "");
  const q = /^Q\{([^}]*)\}(.*)$/.exec(d.name);
  if (!q) return written;
  for (const i of here.text.matchAll(/\bimport\s+module\s+namespace\s+([\w.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) if ((i[2] ?? i[3]) === q[1]) return `${i[1]}:${q[2]}`;
  // Of a module that an imported one imports: not visible here.
  return undefined;
}

/** The name at `offset`, as written (a variable with its `$`), when it is
 * one the module declares or refers to. */
function nameAt(here: Loaded, offset: number): string | undefined {
  const r = here.module.references.find((x) => x.start <= offset && offset <= x.end) ?? here.module.declarations.find((x) => x.start <= offset && offset <= x.end && x.kind !== "match" && !x.implicit);
  if (!r) return undefined;
  const name = here.text.slice(r.start, r.end);
  return r.kind === "variable" || r.kind === "param" || r.kind === "with-param" ? `$${name}` : name;
}

/** A place as an entry of the Found list: its line, and the module's name
 * when it is not the tab's own. */
function item(place: Place, modules: Loaded[], here: string, nameOf: (uri: string) => string): FoundItem {
  const text = modules.find((m) => m.uri === place.uri)?.text ?? "";
  const before = text.slice(0, place.start);
  const line = before.split("\n").length;
  const lineStart = before.lastIndexOf("\n") + 1;
  const lineEnd = text.indexOf("\n", place.start);
  return {
    from: place.start,
    to: place.end,
    line,
    column: place.start - lineStart + 1,
    label: text.slice(place.start, place.end),
    text: text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd).trim(),
    ...(place.uri !== here ? { uri: place.uri, where: nameOf(place.uri) } : {}),
  };
}

/** What Go to Definition found at `offset`: where to go, or a list when
 * the name is declared more than once (functions of several arities, a
 * mode's templates). */
export async function goToDefinition(
  uri: string,
  text: string,
  offset: number,
  language: ModuleLanguage,
  read: ModuleReader,
  nameOf: (uri: string) => string,
): Promise<{ go?: FoundItem; found?: Found } | undefined> {
  const modules = await loadModules(uri, text, language, read);
  const here = modules[0]!;
  const places = definitions(here, offset, modules);
  if (!places.length) return undefined;
  const items = places.map((p) => item(p, modules, uri, nameOf));
  if (items.length === 1) return { go: items[0] };
  return { go: items[0], found: { kind: "definitions", title: `Declarations of ${nameAt(here, offset)}`, items, total: items.length } };
}

/** Every use of the name at `offset`, with its declarations, across the
 * modules; undefined when the cursor is on no name. */
export async function findReferences(
  uri: string,
  text: string,
  offset: number,
  language: ModuleLanguage,
  read: ModuleReader,
  nameOf: (uri: string) => string,
): Promise<Found | undefined> {
  const modules = await loadModules(uri, text, language, read);
  const here = modules[0]!;
  const name = nameAt(here, offset);
  if (name === undefined) return undefined;
  const items = references(here, offset, modules, true).map((p) => item(p, modules, uri, nameOf));
  return { kind: "references", title: `References to ${name}`, items, total: items.length };
}
