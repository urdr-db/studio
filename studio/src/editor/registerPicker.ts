// Tag from the register: picks the person, place or organisation that a
// name in the text means, from the registers' entries (lib/registers.ts),
// and writes the tag with its pointer. On a name that is tagged already,
// it sets that tag's `ref`.
import { StateEffect, StateField, type EditorState } from "@codemirror/state";
import { showTooltip, type Command, type EditorView, type Tooltip } from "@codemirror/view";
import { elementAt, type Element } from "./elements";
import { findEntries, type Entry } from "../lib/registers";

export interface RegisterSource {
  /** The entries, read again if they may have changed, and the value of
   * `ref` for each; undefined when no register was named yet. */
  open(): Promise<{ entries: Promise<Entry[]>; pointer(e: Entry): string } | undefined>;
  /** Asks which registers to use, then goes on where the user was. */
  settings(then?: () => void): void;
}

/** The elements whose `ref` says whom or what they name. */
const NAMES = new Set(["persName", "placeName", "orgName", "geogName", "name", "rs", "author", "editor", "addName", "roleName", "settlement", "region", "country", "district", "bloc", "objectName", "eventName", "sender", "addressee"]);

interface Target {
  /** The tag to set `ref` on; without one, `from`..`to` is wrapped. */
  element?: Element;
  from: number;
  to: number;
  /** The prefix the document writes its elements with, such as `tei:`. */
  prefix: string;
}

/** What the picker tags: the name element around the selection, or the
 * selection itself, or the word at the cursor. */
function targetOf(state: EditorState): Target | undefined {
  const { from, to, empty, head } = state.selection.main;
  const text = state.doc.toString();
  const around = elementAt(text, empty ? head : from);
  const prefix = /^[^:]+:/.exec(around?.open.name ?? "")?.[0] ?? "";
  if (around && NAMES.has(around.open.name.slice(prefix.length)) && to <= around.end && (empty || (from >= around.contentStart && to <= around.contentEnd))) return { element: around, from: around.contentStart, to: around.contentEnd, prefix };
  if (!around || head <= around.open.end - 1 || (around.close && head > around.close.start)) return undefined;
  if (!empty) return { from, to, prefix };
  const word = state.wordAt(head);
  return word ? { from: word.from, to: word.to, prefix } : undefined;
}

const escaped = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/"/g, "&quot;");

function tag(view: EditorView, t: Target, e: Entry, pointer: string) {
  const ref = escaped(pointer);
  if (!t.element) {
    const name = t.prefix + e.tag;
    const open = `<${name} ref="${ref}">`;
    view.dispatch({
      changes: [
        { from: t.from, insert: open },
        { from: t.to, insert: `</${name}>` },
      ],
      selection: { anchor: t.to + open.length + name.length + 3 },
      userEvent: "input.surround",
      scrollIntoView: true,
    });
    return;
  }
  const { open } = t.element;
  const written = view.state.sliceDoc(open.nameEnd, open.end);
  // Whole attributes in order, so that a value holding "ref=" is not taken
  // for one.
  for (const m of written.matchAll(/([^\s=/>]+)(\s*=\s*)("[^"]*"|'[^']*')/g))
    if (m[1] === "ref") {
      const from = open.nameEnd + m.index + m[1].length + m[2]!.length;
      view.dispatch({ changes: { from, to: from + m[3]!.length, insert: `"${ref}"` }, userEvent: "input", scrollIntoView: true });
      return;
    }
  view.dispatch({ changes: { from: open.nameEnd, insert: ` ref="${ref}"` }, userEvent: "input", scrollIntoView: true });
}

interface Open {
  target: Target;
  source: RegisterSource;
  entries: Promise<Entry[]>;
  pointer(e: Entry): string;
}

const openPicker = StateEffect.define<Open | null>();
const picker = StateField.define<Open | null>({
  create: () => null,
  update(value, tr) {
    for (const e of tr.effects) if (e.is(openPicker)) return e.value;
    return tr.docChanged ? null : value;
  },
  provide: (f) =>
    showTooltip.compute([f], (state): Tooltip | null => {
      const p = state.field(f);
      return p ? { pos: p.target.from, above: false, create: (view) => pickerDom(view, p) } : null;
    }),
});

export const registerPicker = () => [picker];

/** Tag from the register. `say` tells the user why nothing opened. */
export function tagFromRegister(source: () => RegisterSource | undefined, say: (view: EditorView, text: string) => void): Command {
  const run: Command = (view) => {
    if (view.state.readOnly) return false;
    const from = source();
    if (!from) return false;
    const target = targetOf(view.state);
    if (!target) {
      say(view, "Select a name in the text, or put the cursor in one, to tag it.");
      return true;
    }
    const { doc } = view.state;
    void from.open().then(
      (register) => {
        if (!register) from.settings(() => run(view));
        // Typed on or another tab meanwhile: the target is not there.
        else if (view.state.doc === doc) view.dispatch({ effects: openPicker.of({ target, source: from, ...register }) });
      },
      (e: unknown) => say(view, `The register could not be read: ${e instanceof Error ? e.message : String(e)}`),
    );
    return true;
  };
  return run;
}

let made = 0;

function pickerDom(view: EditorView, p: Open) {
  const dom = document.createElement("div");
  dom.className = "cm-surround cm-register";
  const input = document.createElement("input");
  input.className = "cm-textfield";
  input.setAttribute("aria-label", "Name in the register");
  input.placeholder = "Name or id";
  input.spellcheck = false;
  input.setAttribute("role", "combobox");
  input.setAttribute("aria-expanded", "true");
  const list = document.createElement("ul");
  list.setAttribute("role", "listbox");
  list.setAttribute("aria-label", "Entries of the register");
  list.id = `cm-register-${++made}`;
  input.setAttribute("aria-controls", list.id);
  const foot = document.createElement("button");
  foot.type = "button";
  foot.className = "cm-register-foot";
  foot.textContent = "Registers…";
  dom.append(input, list, foot);

  const text = view.state.sliceDoc(p.target.from, p.target.to).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim();
  // What the text says is searched for first; typing replaces it.
  input.value = text.length <= 80 ? text : "";
  let all: Entry[] | undefined;
  let failed: string | undefined;
  let shown: Entry[] = [];
  let active = 0;
  const close = () => {
    view.dispatch({ effects: openPicker.of(null) });
    view.focus();
  };
  const take = (e: Entry | undefined) => {
    if (!e) return;
    close();
    tag(view, p.target, e, p.pointer(e));
  };
  const say = (words: string) => {
    const li = document.createElement("li");
    li.className = "cm-surround-empty";
    li.setAttribute("role", "presentation");
    li.textContent = words;
    list.replaceChildren(li);
  };
  const render = () => {
    input.removeAttribute("aria-activedescendant");
    if (failed) return say(failed);
    if (!all) return say("Reading the register…");
    shown = findEntries(all, input.value);
    if (!shown.length) return say(all.length ? "Nobody and nothing by that name." : "The register has no people, places or organisations with an id.");
    active = Math.min(active, shown.length - 1);
    list.replaceChildren(
      ...shown.map((e, i) => {
        const li = document.createElement("li");
        li.setAttribute("role", "option");
        li.id = `${list.id}-${i}`;
        li.title = e.names.join("\n");
        if (i === active) {
          li.setAttribute("aria-selected", "true");
          input.setAttribute("aria-activedescendant", li.id);
        }
        const name = document.createElement("span");
        name.className = "cm-register-name";
        name.textContent = e.name;
        const detail = document.createElement("span");
        detail.className = "cm-register-detail";
        detail.textContent = e.detail;
        const id = document.createElement("span");
        id.className = "cm-completionDetail";
        id.textContent = e.id;
        li.append(name, detail, id);
        li.addEventListener("mousedown", (event) => {
          event.preventDefault();
          take(e);
        });
        return li;
      }),
    );
    list.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" });
  };
  input.addEventListener("input", () => {
    active = 0;
    render();
  });
  input.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (shown.length) active = (active + (e.key === "ArrowDown" ? 1 : shown.length - 1)) % shown.length;
      render();
    } else if (e.key === "Enter") {
      e.preventDefault();
      take(shown[active]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      close();
    }
    e.stopPropagation();
  });
  foot.addEventListener("click", () => {
    close();
    p.source.settings();
  });
  dom.addEventListener("focusout", () => {
    // Clicking away closes it; a click on an entry is taken on mousedown.
    setTimeout(() => {
      if (view.state.field(picker, false) === p && !dom.contains(document.activeElement)) view.dispatch({ effects: openPicker.of(null) });
    });
  });
  p.entries.then(
    (e) => {
      all = e;
      render();
    },
    (e: unknown) => {
      failed = `The register could not be read: ${e instanceof Error ? e.message : String(e)}`;
      render();
    },
  );
  render();
  return {
    dom,
    mount: () => {
      input.focus();
      input.select();
    },
  };
}
