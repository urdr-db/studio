// Names in stylesheet tabs, and in the paths of query tabs: those that are not declared, those nothing
// uses, element and attribute names in XPath that the schema of the
// documents doesn't have, the quick fixes for them, and the suggestions
// inside XPath. All of it is the VS Code extension's own code
// (`@urdr/extension`, docs/architecture.md); this file gives it the
// stylesheet's modules, the schemas that ship with Studio and the engine's
// functions, and turns its answers into Studio's.
import type { Completion, CompletionSource } from "@codemirror/autocomplete";
import type { OutlineElement as ClientElement } from "@urdr/client";
import { load, type Loaded } from "@urdr/extension/code-nav.ts";
import { includersOf } from "@urdr/extension/includers.ts";
import { inputSchemas, normalizeOutline } from "@urdr/extension/output-schemas.ts";
import { Index, type Outline } from "@urdr/extension/suggest.ts";
import { nameTests, readNamespaces, unknownNames, type Inputs } from "@urdr/extension/xpath-names.ts";
import type { Builtin, QuerySuggestion } from "@urdr/extension/xquery-complete.ts";
import { suggestXslt } from "@urdr/extension/xsl-complete.ts";
import { queryNamespaces, suggestQueryNames } from "@urdr/extension/xquery-names.ts";
import { xslFixes } from "@urdr/extension/xsl-fixes.ts";
import { undefinedNames, unusedNames, type LintProblem } from "@urdr/extension/xsl-lint.ts";
import { parseModule, type ModuleReader } from "./codeNavigation";
import { withGhost } from "./complete";
import type { PathNames } from "./xqueryComplete";
import type { Fix } from "./fixes";
import { shippedOutline } from "./offlineCheck";
import { shippedFile } from "./odd";
import { ownSchema, type OwnSchemas } from "./ownSchemas";
import { readDocs, type SchemaDocs } from "./schemaDocs";
import { SCAN_LIMIT } from "./xmlComplete";
import { SCHEMAS_SCHEME } from "./xslComplete";
import { FUNCTIONS, functionCompletion, PREFIXES } from "./xqueryComplete";

/** A stylesheet tab's address, what reads its modules, and its project's
 * own schemas; undefined for other documents. */
export type StylesheetTab = () => { uri: string; read: ModuleReader; own?: () => Promise<OwnSchemas | undefined> } | undefined;

/** A query tab's address, what reads the modules it imports, and its
 * project's own schemas; `xpath` for an XPath expression. */
export type QueryTab = () => { uri: string; read: ModuleReader; own?: () => Promise<OwnSchemas | undefined>; xpath?: boolean } | undefined;

/** The engine's functions, as the extension's code takes them. */
export const BUILTINS: readonly Builtin[] = FUNCTIONS.map((f) => ({
  prefix: f.prefix,
  name: f.name,
  namespace: PREFIXES[f.prefix] ?? "",
  arities: f.arities,
  variadicFrom: f.variadicFrom ?? null,
}));

export const parse = parseModule("xslt");

const element = (e: ClientElement): Outline["elements"][number] => ({
  name: [e.namespace, e.local],
  top: e.top,
  children: e.children.map(([ns, local]) => [ns, local]),
  anyChildren: e.anyChildren,
  text: e.text,
  textValues: [...e.textValues],
  attributes: e.attributes.map((a) => ({ name: [a.namespace, a.local], required: a.required, values: [...a.values] })),
  anyAttributes: e.anyAttributes,
});

const indexOf = (elements: readonly ClientElement[], docs: SchemaDocs) => new Index(normalizeOutline({ elements: elements.map(element) }), docs);

/** The project's own schemas as indexes, one for each time one is read. */
const ownIndexes = new WeakMap<object, Index>();
async function ownIndex(project: string, path: string): Promise<Index> {
  const s = await ownSchema(project, path);
  let index = ownIndexes.get(s);
  if (!index) ownIndexes.set(s, (index = indexOf(s.outline.elements, s.docs)));
  return index;
}

/** The schemas that ship with Studio, by file, each read once; a miss is
 * tried again next time. */
const indexes = new Map<string, Promise<Index>>();
function shippedIndex(file: string): Promise<Index> {
  let p = indexes.get(file);
  if (!p) {
    p = Promise.all([shippedOutline(file), shippedFile(`schemas/${file}`)]).then(
      ([outline, text]) => indexOf(outline.elements, readDocs(text ? [text] : [])),
    );
    p.catch(() => indexes.delete(file));
    indexes.set(file, p);
  }
  return p;
}

/** The schemas of the documents a stylesheet reads, for the namespaces its
 * XPath can name elements in: the project's `own`, else TEI's and XHTML's
 * that ship with Studio. One that can't be read is left out, and nothing
 * is said of its names. */
export async function inputsOf(namespaces: Iterable<string>, own?: OwnSchemas): Promise<Inputs> {
  const mine = Object.entries(own?.schemas ?? {});
  const rest = [...namespaces].filter((ns) => !own?.schemas[ns]);
  const read = await Promise.all([
    ...inputSchemas(rest, {}, (file) => SCHEMAS_SCHEME + file).map(async (s) => {
      const index = await shippedIndex(s.hint.uri.slice(SCHEMAS_SCHEME.length)).catch(() => undefined);
      return [s.namespace, index] as const;
    }),
    ...mine.map(async ([ns, path]) => [ns, await ownIndex(own!.project, path).catch(() => undefined)] as const),
  ]);
  return new Map(read.flatMap(([ns, index]) => (index ? [[ns, index] as const] : [])));
}

/** A finding, with where it is in the text and its quick fixes. */
export interface NameProblem {
  /** "unused" for a variable or parameter nothing uses. */
  code: string;
  /** The name as the text has it. */
  name: string;
  /** Not declared here, but in a stylesheet that includes this one: no
   * mistake, though a compile of this stylesheet alone says so. */
  excused: boolean;
  message: string;
  from: number;
  to: number;
  fixes: Fix[];
}

/** How many problems get quick fixes, which are worked out one by one. */
const FIXED = 50;

/** What is wrong with the names of the stylesheet `text` at `uri`.
 * `stylesheets` lists those that may include or import it, or undefined
 * when they can't all be known: a name one of them declares is no
 * mistake, so then nothing is said of undeclared names. `own` are the
 * project's own schemas, if any. */
export async function checkNames(uri: string, text: string, read: ModuleReader, stylesheets: () => Promise<string[] | undefined>, own?: OwnSchemas): Promise<NameProblem[]> {
  const modules = await load(uri, text, read, parse);
  const here = modules[0]!;
  let including: Promise<Array<() => Promise<Loaded[]>> | undefined> | undefined;
  const includers = () =>
    (including ??= stylesheets().then(async (all) => all && (await includersOf(uri, all, read)).map((u) => async () => load(u, (await read(u)) ?? "", read, parse))));
  // Stands for stylesheets that are not known: one that may declare any name.
  const unknown: Loaded = { uri, text: "", module: { declarations: [], references: [], imports: [], open: true } };
  const undeclared = await undefinedNames(modules, BUILTINS, async () => (await includers()) ?? [async () => [unknown]]);
  const left = new Set(undeclared.map((p) => `${p.code} ${p.start}`));
  const excused = (await undefinedNames(modules, BUILTINS)).filter((p) => !left.has(`${p.code} ${p.start}`));

  const named = new Set(nameTests(here).flatMap((t) => [t.name, ...(Array.isArray(t.parents) ? t.parents : [])].map((n) => n[0])));
  const inXPath = unknownNames(modules, await inputsOf(named, own)).map((p): LintProblem => ({ ...p, code: "unknown-name" }));

  const out: NameProblem[] = [];
  for (const p of [...undeclared, ...inXPath, ...unusedNames(here)]) {
    let fixes: Fix[] = [];
    if (out.length < FIXED) {
      // Whether a named template's parameter may go depends on every call
      // of it, also in the stylesheets that include this one.
      let users: Loaded[] | undefined = modules;
      if (p.declaration?.owner?.name) {
        const all = await includers();
        users = all && [...modules, ...(await Promise.all(all.map((get) => get()))).flat()];
      }
      if (users) fixes = xslFixes(here, p, users).map((f) => ({ title: f.title, changes: f.edits.map((e) => ({ from: e.start, to: e.end, insert: e.text })) }));
    }
    out.push({ code: p.code, name: text.slice(p.start, p.end), excused: false, message: p.message, from: p.start, to: p.end, fixes });
  }
  for (const p of excused) out.push({ code: p.code, name: text.slice(p.start, p.end), excused: true, message: p.message, from: p.start, to: p.end, fixes: [] });
  return out;
}

const TYPES: Record<QuerySuggestion["kind"], string> = {
  keyword: "keyword",
  function: "function",
  variable: "variable",
  prefix: "namespace",
  element: "type",
  attribute: "property",
};

function completionOf(s: QuerySuggestion): Completion {
  const boost = 3 - s.rank;
  // The text to insert is a snippet; only functions' use one.
  if (s.kind === "function") return functionCompletion(s.label, s.label, s.insert.endsWith("()"), s.detail ?? "", s.documentation, boost);
  return withGhost({ label: s.label, detail: s.detail, info: s.documentation, type: TYPES[s.kind], boost }, s.label);
}

/** The elements and attributes to suggest at `pos` of a query, from the
 * schemas of the namespaces it declares. */
export async function queryNames(query: QueryTab, text: string, pos: number): Promise<PathNames | undefined> {
  const tab = query();
  if (!tab || text.length > SCAN_LIMIT) return undefined;
  const inputs = await inputsOf(queryNamespaces(text, pos), await tab.own?.());
  const found = suggestQueryNames({ uri: tab.uri, text, module: parseModule("xquery")(text) }, pos, inputs);
  // An XPath expression can't declare a prefix.
  if (!found || (found.declare && tab.xpath)) return undefined;
  const { declare } = found;
  const options = found.names.map((n): Completion => {
    const c: Completion = { label: n.label, detail: n.detail, info: n.documentation, type: TYPES[n.kind], boost: 3 - n.rank };
    if (declare) {
      c.apply = (view, _c, from, to) => {
        view.dispatch({
          changes: [{ from: declare.at, insert: declare.text }, { from, to, insert: n.label }],
          selection: { anchor: from + declare.text.length + n.label.length },
          userEvent: "input.complete",
        });
      };
    }
    return withGhost(c, n.label);
  });
  return { options, only: found.only, step: found.step };
}

/** The completion source inside the XPath of a stylesheet tab, and where
 * templates, modes and a template's parameters are named: names in scope,
 * also from the modules it includes or imports, functions, and the
 * elements and attributes of the documents it reads. Nothing elsewhere,
 * where the document tab's own source suggests. */
export function xpathCompletions(stylesheet: StylesheetTab): CompletionSource {
  return async (ctx) => {
    const text = ctx.state.doc.toString();
    const tab = stylesheet();
    if (!tab) return null;
    const before = ctx.state.sliceDoc(Math.max(0, ctx.pos - 200), ctx.pos);
    const word = /[\p{L}\p{N}_.-]*(?::[\p{L}\p{N}_.-]*)?$/u.exec(before)![0];
    // As one types: after a letter, or where a name must follow.
    if (!ctx.explicit && !word && !/[$/@]$/.test(before)) return null;
    const modules = await load(tab.uri, text, tab.read, parse);
    const inputs = await inputsOf(readNamespaces(modules[0]!), await tab.own?.());
    if (ctx.aborted) return null;
    const found = suggestXslt(modules, ctx.pos, undefined, BUILTINS, [], undefined, inputs).flatMap((s) => (s.kind === "query" ? [s.suggestion] : []));
    if (!found.length) return null;
    const from = found[0]!.start;
    return {
      from,
      options: found.filter((s) => s.start === from).map(completionOf),
      // A prefix brings names of its own.
      validFor: word.includes(":") ? /^[$#\p{L}\p{N}_.-]*:[\p{L}\p{N}_.-]*$/u : /^[$#\p{L}\p{N}_.-]*$/u,
    };
  };
}
