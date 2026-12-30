// What a name in a query or a stylesheet's XPath is, when pointed at, and
// the arguments of the function or template being called, as one types: the
// VS Code extension's own answers (`@urdr/extension/xsl-hover.ts` and
// `xquery-hover.ts`), drawn as Studio's cards.
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView, keymap, showTooltip, ViewPlugin, type Tooltip, type ViewUpdate } from "@codemirror/view";
import { load } from "@urdr/extension/code-nav.ts";
import { readNamespaces } from "@urdr/extension/xpath-names.ts";
import { hoverXslt, signatureHelp, type Hover, type SignatureHelp } from "@urdr/extension/xsl-hover.ts";
import { hoverQuery, querySignature } from "@urdr/extension/xquery-hover.ts";
import { loadModules, type ModuleLanguage, type ModuleReader } from "./codeNavigation";
import { el } from "./problemCard";
import { SCAN_LIMIT } from "./xmlComplete";
import { BUILTINS, inputsOf, parse, type StylesheetTab } from "./xslNames";

/** What the name at `offset` of a stylesheet is: a function, template,
 * variable, key or mode, or an element or attribute of the documents it
 * reads. */
export async function explainName(stylesheet: StylesheetTab, text: string, offset: number): Promise<Hover | undefined> {
  const tab = stylesheet();
  if (!tab || text.length > SCAN_LIMIT) return undefined;
  const modules = await load(tab.uri, text, tab.read, parse);
  return hoverXslt(modules, offset, undefined, BUILTINS, [], undefined, await inputsOf(readNamespaces(modules[0]!), await tab.own?.()));
}

/** A query tab's address, and what reads the modules it imports. */
export type QueryTab = () => { uri: string; read: ModuleReader } | undefined;

/** What the name at `offset` of a query is: a function or a variable. */
export async function explainQueryName(query: QueryTab, text: string, offset: number): Promise<Hover | undefined> {
  const tab = query();
  if (!tab || text.length > SCAN_LIMIT) return undefined;
  return hoverQuery(await loadModules(tab.uri, text, "xquery", tab.read), offset, BUILTINS);
}

/** The inline Markdown the explanations use, as nodes: **bold**, `code`,
 * [links](https://…) and backslash escapes. Anything else is text. */
function inline(text: string): Array<Node | string> {
  const out: Array<Node | string> = [];
  let plain = "";
  const flush = () => {
    if (plain) out.push(plain);
    plain = "";
  };
  for (let i = 0; i < text.length; ) {
    const rest = text.slice(i);
    const escaped = /^\\([\\`*_{}[\]()#+!|<>~])/.exec(rest);
    const marked = /^\*\*(.+?)\*\*|^`([^`]+)`|^\[([^\]]+)\]\((https:\/\/[^)\s]+)\)/.exec(rest);
    if (escaped) {
      plain += escaped[1];
      i += 2;
    } else if (marked) {
      flush();
      if (marked[1] !== undefined) out.push(el("code", "cm-attrHint-name", marked[1]));
      else if (marked[2] !== undefined) out.push(el("code", "cm-attrHint-element", marked[2]));
      else {
        const a = el("a", "cm-attrHint-link", marked[3]!);
        a.href = marked[4]!;
        a.target = "_blank";
        a.rel = "noopener noreferrer";
        out.push(a);
      }
      i += marked[0].length;
    } else {
      plain += text[i++];
    }
  }
  flush();
  return out;
}

/** An explanation's paragraphs, as the hover cards draw theirs. */
export function explanation(markdown: string): HTMLElement[] {
  const out: HTMLElement[] = [];
  // Code first: it may hold blank lines, and nothing in it is marked up.
  for (const [i, part] of markdown.split(/^```xquery\n([\s\S]*?)\n```$/m).entries()) {
    if (i % 2) {
      out.push(el("pre", "cm-attrHint-signature", part));
      continue;
    }
    for (const p of part.split(/\n{2,}/)) {
      if (!p.trim()) continue;
      if (p.trim() === "---") out.push(el("hr", "cm-attrHint-rule"));
      else {
        const div = el("div", "cm-attrHint-doc");
        div.append(...inline(p.trim()));
        out.push(div);
      }
    }
  }
  return out;
}

const setHelp = StateEffect.define<SignatureHelp | null>();

/** The box above the cursor: the call, with the argument being written in
 * bold. */
function hintBox(help: SignatureHelp): HTMLElement {
  const box = el("div", "cm-argHint");
  box.setAttribute("role", "status");
  box.setAttribute("aria-label", "Arguments");
  const s = help.signatures[help.activeSignature]!;
  const line = el("div", "cm-argHint-call");
  // Each parameter is found after the one before, past the opening
  // parenthesis, as one's text may also be part of another's.
  let at = s.label.indexOf("(") + 1;
  line.append(s.label.slice(0, at));
  s.parameters.forEach((p, i) => {
    const from = s.label.indexOf(p, at);
    if (from < 0) return;
    line.append(s.label.slice(at, from), i === help.activeParameter ? el("strong", "cm-argHint-active", p) : p);
    at = from + p.length;
  });
  line.append(s.label.slice(at));
  box.append(line);
  if (help.signatures.length > 1) box.append(el("div", "cm-argHint-more", `One of ${help.signatures.length} forms`));
  if (s.documentation) box.append(el("div", "cm-argHint-doc", s.documentation));
  return box;
}

const shownHelp = StateField.define<{ help: SignatureHelp; tooltip: Tooltip } | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) {
      if (!e.is(setHelp)) continue;
      const help = e.value;
      return help && { help, tooltip: { pos: tr.state.selection.main.head, above: true, create: () => ({ dom: hintBox(help) }) } };
    }
    return value && tr.docChanged ? { help: value.help, tooltip: { ...value.tooltip, pos: tr.changes.mapPos(value.tooltip.pos) } } : value;
  },
  provide: (f) => showTooltip.from(f, (v) => v?.tooltip ?? null),
});

/** How long after a key the arguments are worked out. */
const HINT_DELAY = 80;

/** Argument hints: they open as `(`, `,` or a `with-param`'s name is
 * typed, or with Ctrl+Shift+Space, follow the cursor through the call,
 * and close with it or on Escape. `tab` gives the stylesheet or, with
 * `language` "xquery", the query. */
export function argumentHints(tabOf: StylesheetTab | QueryTab, language: ModuleLanguage = "xslt"): Extension {
  const plugin = ViewPlugin.fromClass(
    class {
      timer: ReturnType<typeof setTimeout> | undefined;
      constructor(readonly view: EditorView) {}
      update(u: ViewUpdate) {
        const shown = !!u.state.field(shownHelp);
        if (!u.docChanged && !u.selectionSet) return;
        let opens = false;
        if (!shown && u.docChanged && u.transactions.some((tr) => tr.isUserEvent("input"))) {
          const head = u.state.selection.main.head;
          opens = /[(,"']/.test(u.state.sliceDoc(head - 1, head + 1));
        }
        if (shown || opens) this.soon();
      }
      soon() {
        clearTimeout(this.timer);
        this.timer = setTimeout(() => void this.show(), HINT_DELAY);
      }
      async show() {
        const { state } = this.view;
        const tab = tabOf();
        const range = state.selection.main;
        let help: SignatureHelp | undefined;
        if (tab && range.empty && state.doc.length <= SCAN_LIMIT) {
          const modules = await loadModules(tab.uri, state.doc.toString(), language, tab.read);
          help = (language === "xquery" ? querySignature : signatureHelp)(modules, range.head, BUILTINS);
          // A newer text or cursor has its own coming; another tab's
          // state may be in the view by now.
          if (this.view.state.doc !== state.doc || this.view.state.selection.main.head !== range.head) return;
        }
        if (help || this.view.state.field(shownHelp, false)) this.view.dispatch({ effects: setHelp.of(help ?? null) });
      }
      destroy() {
        clearTimeout(this.timer);
      }
    },
  );
  return [
    shownHelp,
    plugin,
    keymap.of([
      {
        key: "Escape",
        run: (view) => {
          if (!view.state.field(shownHelp, false)) return false;
          view.dispatch({ effects: setHelp.of(null) });
          return true;
        },
      },
      {
        key: "Ctrl-Shift-Space",
        run: (view) => {
          if (!tabOf()) return false;
          view.plugin(plugin)?.soon();
          return true;
        },
      },
    ]),
    EditorView.theme({
      ".cm-argHint": { display: "grid", gap: "4px", padding: "8px 10px", maxWidth: "560px", fontFamily: "var(--font-ui)", fontSize: "var(--sm)" },
      ".cm-argHint-call": { fontFamily: "var(--font-code)", fontSize: "12.5px", lineHeight: "1.5", color: "var(--muted)", overflowWrap: "anywhere" },
      ".cm-argHint-active": { color: "var(--text)", fontWeight: "600" },
      ".cm-argHint-more": { color: "var(--faint)", fontSize: "var(--xs)" },
      ".cm-argHint-doc": { color: "var(--text)", lineHeight: "1.45", maxHeight: "6em", overflowY: "auto" },
    }),
  ];
}
