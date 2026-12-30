// XPath in XML attributes, coloured as XPath (ST-12c): the attributes of
// XSLT and Schematron that hold an expression or pattern (`select`,
// `test`, `match`, `context` and the like), and, in a stylesheet, the
// `{…}` of an attribute value template. As in the Urðr-XML VS Code
// extension (syntaxes/xpath-attributes.injection.json and
// xpath-avt.injection.json), which colours the same attributes; keep the
// two in step.
import { parseMixed, type Input, type SyntaxNode } from "@lezer/common";
import { RangeSetBuilder } from "@codemirror/state";
import { Decoration, ViewPlugin, type DecorationSet, type EditorView, type ViewUpdate } from "@codemirror/view";
import { LanguageSupport, syntaxTree } from "@codemirror/language";
import { xml, xmlLanguage } from "@codemirror/lang-xml";
import { xqueryLanguage } from "./highlight";

/** The attributes that hold XPath, in any XML document, with or without
 * the `xsl:` prefix. */
export const EXPRESSION_ATTRIBUTE =
  /^(?:xsl:)?(?:select|test|match|use|group-by|group-adjacent|group-starting-with|group-ending-with|value|count|from|use-when|initial-value|context-item|xpath|with-params|namespace-context|for-each-item|for-each-source|as|context|path|subject)$/;

const XSLT_NS = "http://www.w3.org/1999/XSL/Transform";

/** The `{…}` of an attribute value template in `value` (which starts at
 * `from`), skipping `{{` and `}}` and braces inside string literals. */
export function templateRanges(value: string, from: number): Array<{ from: number; to: number }> {
  const out: Array<{ from: number; to: number }> = [];
  let i = 0;
  while (i < value.length) {
    const c = value[i]!;
    if (c === "{" && value[i + 1] === "{") i += 2;
    else if (c === "}" && value[i + 1] === "}") i += 2;
    else if (c !== "{") i++;
    else {
      const start = i + 1;
      let j = start;
      let quote = "";
      let depth = 0;
      for (; j < value.length; j++) {
        const d = value[j]!;
        if (quote) {
          if (d === quote) quote = "";
        } else if (d === '"' || d === "'") quote = d;
        else if (d === "{") depth++;
        else if (d === "}") {
          if (depth === 0) break;
          depth--;
        }
      }
      if (j > start && j < value.length) out.push({ from: from + start, to: from + j });
      i = j + 1;
    }
  }
  return out;
}

/** Whether the text read by `input` is a stylesheet: it declares XSLT's
 * namespace near its start. */
const stylesheets = new WeakMap<Input, boolean>();
function isStylesheet(input: Input): boolean {
  let known = stylesheets.get(input);
  if (known === undefined) stylesheets.set(input, (known = input.read(0, Math.min(input.length, 4096)).includes(XSLT_NS)));
  return known;
}

/** Whether the `{…}` in a text is XPath there: the nearest element around
 * it that says so has `expand-text="yes"`. */
function expandsText(text: SyntaxNode, input: Input): boolean {
  for (let e = text.parent; e; e = e.parent) {
    const tag = e.name === "Element" ? e.getChild("OpenTag") : null;
    for (const a of tag?.getChildren("Attribute") ?? []) {
      const m = /^(?:[\w.-]+:)?expand-text\s*=\s*["']\s*(\w+)/.exec(input.read(a.from, a.to));
      if (m) return m[1] === "yes" || m[1] === "true" || m[1] === "1";
    }
  }
  return false;
}

/** The names of XSLT's own elements, marked apart from those the
 * stylesheet writes. */
const xslTag = Decoration.mark({ class: "t-kw" });
const xslTags = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = marks(view);
    }
    update(u: ViewUpdate) {
      if (u.docChanged || u.viewportChanged || syntaxTree(u.state) !== syntaxTree(u.startState)) this.decorations = marks(u.view);
    }
  },
  { decorations: (v) => v.decorations },
);
function marks(view: EditorView): DecorationSet {
  const { state } = view;
  // The prefix it gives XSLT's namespace, near its start; none when it is
  // the default namespace, where every element would be marked.
  const prefix = /\bxmlns:([\w.-]+)\s*=\s*["']http:\/\/www\.w3\.org\/1999\/XSL\/Transform["']/.exec(state.sliceDoc(0, 4096))?.[1];
  if (!prefix) return Decoration.none;
  const out = new RangeSetBuilder<Decoration>();
  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (n) => {
        if (n.name === "TagName" && state.sliceDoc(n.from, n.from + prefix.length + 1) === `${prefix}:`) out.add(n.from, n.to, xslTag);
      },
    });
  }
  return out.finish();
}

/** XML support that colours the XPath in attributes and in the text of
 * templates, and XSLT's own tags. */
export function xmlWithXPath(): LanguageSupport {
  const plain = xml();
  const language = xmlLanguage.configure({
    wrap: parseMixed((node, input) => {
      if (node.name === "Text") {
        if (!isStylesheet(input)) return null;
        const text = input.read(node.from, node.to);
        if (!text.includes("{") || !expandsText(node.node, input)) return null;
        const overlay = templateRanges(text, node.from);
        return overlay.length ? { parser: xqueryLanguage.parser, overlay } : null;
      }
      if (node.name !== "AttributeValue") return null;
      const from = node.from + 1;
      const to = input.read(node.to - 1, node.to) === input.read(node.from, from) && node.to - node.from > 1 ? node.to - 1 : node.to;
      if (to <= from) return null;
      const nameNode = node.node.parent?.getChild("AttributeName");
      const name = nameNode ? input.read(nameNode.from, nameNode.to) : "";
      if (EXPRESSION_ATTRIBUTE.test(name)) return { parser: xqueryLanguage.parser, overlay: [{ from, to }] };
      if (!isStylesheet(input)) return null;
      const value = input.read(from, to);
      if (!value.includes("{")) return null;
      const overlay = templateRanges(value, from);
      return overlay.length ? { parser: xqueryLanguage.parser, overlay } : null;
    }),
  });
  return new LanguageSupport(language, [plain.support, xslTags]);
}
