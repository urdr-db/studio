// What a stylesheet tab suggests, besides the names it already uses:
// the `xsl:` elements, attributes and values of the XSLT 3.0 schema that
// ships with Studio (public/schemas/xslt30.rnc); the elements of what the
// stylesheet writes, from the TEI or HTML schema that ships with Studio,
// picked by the namespaces it writes in. What is suggested inside its XPath
// is in xslNames.ts.
//
// Ported from the Urðr-XML VS Code extension (urdr-db/vs-code-extension,
// extension/src/xsl-complete.ts and output-schemas.ts), which suggests
// the same; keep the two in step.
import type { OutlineAttribute, OutlineElement, SchemaOutline } from "@urdr/client";

export const XSLT_NS = "http://www.w3.org/1999/XSL/Transform";
export const TEI_NS = "http://www.tei-c.org/ns/1.0";
export const XHTML_NS = "http://www.w3.org/1999/xhtml";

/** Where the schemas that ship with Studio are read (`find` in
 * offlineCheck.ts reads them from public/schemas). */
export const SCHEMAS_SCHEME = "file:///urdr-schemas/";

/** The files each shipped schema includes, read before it is outlined. */
export const SHIPPED_PARTS: Record<string, string[]> = {
  "html5/xhtml5.rnc": [
    "common", "meta", "phrase", "block", "sectional", "structural", "revision", "embed", "ruby", "media", "core-scripting",
    "tables", "form-datatypes", "web-forms", "web-forms2", "applications", "data", "aria", "microdata", "web-components",
  ].map((f) => `html5/${f}.rnc`),
};

/** Namespaces a stylesheet binds for its own use, not for its output. */
export const NOT_OUTPUT = new Set([
  XSLT_NS,
  "http://www.w3.org/2001/XMLSchema",
  "http://www.w3.org/2001/XMLSchema-instance",
  "http://www.w3.org/2005/xpath-functions",
  "http://www.w3.org/2005/xpath-functions/math",
  "http://www.w3.org/2005/xpath-functions/map",
  "http://www.w3.org/2005/xpath-functions/array",
  "http://www.w3.org/2005/xqt-errors",
  "http://www.w3.org/XML/1998/namespace",
]);

/** Elements that tell HTML in no namespace apart. */
const HTML_NAMES = new Set(["html", "head", "body", "div", "p", "span", "a", "table", "ul", "ol", "li", "h1", "h2", "h3", "br", "img", "section", "article", "nav"]);

const TAG = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<\/[^>]*>|<([A-Za-z_][\w:.-]*)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*\/?>/g;
const ATTRIBUTE = /([^\s=>/]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;

/** Whether `text` is a stylesheet: its root is XSLT's. */
export function isStylesheet(text: string): boolean {
  const head = text.slice(0, 4000);
  return head.includes(XSLT_NS) && /<([\w.-]+:)?(stylesheet|transform|package)[\s>]/.test(head);
}

/** The namespace of each element `text` uses, read with the bindings in
 * force (closing tags are not matched up: a binding holds from where it
 * is made, which is enough to tell namespaces apart). */
function usedNamespaces(text: string): Array<{ namespace: string; local: string }> {
  const out: Array<{ namespace: string; local: string }> = [];
  const scope = new Map<string, string>();
  for (const m of text.slice(0, 4 * 1024 * 1024).matchAll(TAG)) {
    if (!m[1]) continue;
    for (const a of m[2]!.matchAll(ATTRIBUTE)) {
      if (a[1] === "xmlns") scope.set("", a[2] ?? a[3] ?? "");
      else if (a[1]!.startsWith("xmlns:")) scope.set(a[1]!.slice(6), a[2] ?? a[3] ?? "");
    }
    const colon = m[1].indexOf(":");
    out.push({ namespace: scope.get(colon < 0 ? "" : m[1].slice(0, colon)) ?? "", local: m[1].slice(colon + 1) });
  }
  return out;
}

/** The namespaces `text` writes elements in: those of the literal result
 * elements it has, the default namespace of its root, and the prefixes
 * the root binds that `exclude-result-prefixes` does not leave out. HTML
 * written in no namespace counts as `""`; so do other names in none, when
 * `own` has a schema for them. */
export function outputNamespaces(text: string, own: Record<string, string> = {}): string[] {
  const out = new Set<string>();
  const used = usedNamespaces(text);
  for (const e of used) if (!NOT_OUTPUT.has(e.namespace)) out.add(e.namespace);
  const root = /<([\w.-]+:)?(stylesheet|transform|package)\b([^>]*)>?/.exec(text);
  if (root) {
    const attrs = [...root[3]!.matchAll(ATTRIBUTE)].map((m) => [m[1]!, m[2] ?? m[3] ?? ""] as const);
    const excluded = (attrs.find(([k]) => k === "exclude-result-prefixes")?.[1] ?? "").split(/\s+/).filter(Boolean);
    for (const [k, v] of attrs) {
      if (!v || NOT_OUTPUT.has(v) || excluded.includes("#all")) continue;
      if (k === "xmlns" && !excluded.includes("#default")) out.add(v);
      else if (k.startsWith("xmlns:") && !excluded.includes(k.slice(6))) out.add(v);
    }
  }
  const htmlMethod = /<([\w.-]+:)?output\b[^>]*\bmethod\s*=\s*["']\s*html\s*["']/.test(text);
  if (htmlMethod && !out.has(XHTML_NS)) out.add("");
  // No namespace: HTML when the output method says so or the names are
  // HTML's; otherwise nothing to pick a schema by.
  if (out.has("") && !own[""] && !htmlMethod && !used.some((e) => e.namespace === "" && HTML_NAMES.has(e.local))) out.delete("");
  return [...out];
}

/** A schema that ships with Studio, for a namespace a stylesheet writes
 * in; `as` is the namespace its names go in where that differs from the
 * schema's own (HTML in no namespace, from the XHTML schema). */
export interface OutputSchema {
  namespace: string;
  file: string;
  as?: string;
}

/** The schemas that ship with Studio for the namespaces `text` writes in,
 * but for those the project has a schema of its `own` for. */
export function outputSchemas(text: string, own: Record<string, string> = {}): OutputSchema[] {
  const out: OutputSchema[] = [];
  for (const ns of outputNamespaces(text, own)) {
    if (own[ns]) continue;
    if (ns === TEI_NS) out.push({ namespace: ns, file: "tei_all.rng" });
    else if (ns === XHTML_NS) out.push({ namespace: ns, file: "html5/xhtml5.rnc" });
    else if (ns === "") out.push({ namespace: ns, file: "html5/xhtml5.rnc", as: "" });
  }
  return out;
}

type Pair = [string, string];
const key = (ns: string, local: string) => `${ns}\u0000${local}`;

/** `outline` with its names moved from namespace `from` to `to`, and
 * elements of the same name (a schema may define one in several places,
 * as HTML's `<a>` in flow and in phrasing) made one. */
export function normalizeOutline(elements: readonly OutlineElement[], from?: string, to?: string): OutlineElement[] {
  const move = (ns: string) => (to !== undefined && ns === from ? to : ns);
  const byName = new Map<string, OutlineElement>();
  for (const e of elements) {
    const namespace = move(e.namespace);
    const children = e.children.map(([ns, local]): Pair => [move(ns), local]);
    const attributes = e.attributes.map((a) => ({ ...a, namespace: move(a.namespace) }));
    const k = key(namespace, e.local);
    const had = byName.get(k);
    if (!had) {
      byName.set(k, { ...e, namespace, children, attributes });
      continue;
    }
    const kids = new Map(had.children.map((c) => [key(...c), c] as const));
    for (const c of children) kids.set(key(...c), c);
    const attrs = new Map(had.attributes.map((a) => [key(a.namespace, a.local), a] as const));
    for (const a of attributes) {
      const old = attrs.get(key(a.namespace, a.local));
      attrs.set(key(a.namespace, a.local), old ? { ...old, required: old.required && a.required, values: [...new Set([...old.values, ...a.values])] } : { ...a, required: false });
    }
    byName.set(k, {
      ...had,
      top: had.top || e.top,
      children: [...kids.values()],
      anyChildren: had.anyChildren || e.anyChildren,
      text: had.text || e.text,
      textValues: [...new Set([...had.textValues, ...e.textValues])],
      attributes: [...attrs.values()],
      anyAttributes: had.anyAttributes || e.anyAttributes,
    });
  }
  return [...byName.values()];
}

/** The xsl: attributes a literal result element may have. */
const LITERAL_ATTRIBUTES: OutlineAttribute[] = [
  "default-collation",
  "default-mode",
  "default-validation",
  "exclude-result-prefixes",
  "expand-text",
  "extension-element-prefixes",
  "inherit-namespaces",
  "type",
  "use-attribute-sets",
  "use-when",
  "validation",
  "version",
  "xpath-default-namespace",
].map((local) => ({
  namespace: XSLT_NS,
  local,
  required: false,
  values: local === "expand-text" || local === "inherit-namespaces" ? ["no", "yes"] : local === "validation" ? ["lax", "preserve", "strict", "strip"] : [],
}));

/**
 * One outline for a stylesheet tab: the XSLT schema's, without its shadow
 * attributes (`_select`, rarely meant), with the output schemas' elements
 * where a sequence constructor may stand. Each output element may hold
 * what its schema allows plus the instructions, and has the xsl:
 * attributes of a literal result element. The names the stylesheet uses
 * are merged in afterwards, as in every document tab (xmlComplete.ts).
 */
export function stylesheetOutline(xslt: SchemaOutline, outputs: Array<{ elements: OutlineElement[]; schemas: string[] }>): SchemaOutline {
  const output = outputs.flatMap((o) => o.elements);
  const literals = output.map((e): Pair => [e.namespace, e.local]);
  const template = xslt.elements.find((e) => e.namespace === XSLT_NS && e.local === "template");
  const instructions = (template?.children ?? []).filter(([ns]) => ns === XSLT_NS);
  const elements: OutlineElement[] = xslt.elements.map((e) => ({
    ...e,
    attributes: e.attributes.filter((a) => !a.local.startsWith("_")),
    children: e.anyChildren && e.children.some(([ns]) => ns === XSLT_NS) ? [...e.children, ...literals] : e.children,
  }));
  const known = new Set(elements.map((e) => key(e.namespace, e.local)));
  for (const e of output) {
    if (known.has(key(e.namespace, e.local))) continue;
    known.add(key(e.namespace, e.local));
    const have = new Set(e.attributes.map((a) => key(a.namespace, a.local)));
    elements.push({
      ...e,
      top: false,
      children: [...e.children, ...instructions],
      text: true,
      attributes: [...e.attributes, ...LITERAL_ATTRIBUTES.filter((a) => !have.has(key(a.namespace, a.local)))],
    });
  }
  return { found: true, schemas: [...xslt.schemas, ...outputs.flatMap((o) => o.schemas)], elements, note: "", httpSchemas: [] };
}
