// Two versions of one text side by side: at the left what is stored now,
// at the right what will be saved, which can be edited and can take any
// of the left side's differences. Shown when a save finds that someone
// else saved meanwhile, and from a document's menu.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { syntaxHighlighting } from "@codemirror/language";
import { MergeView } from "@codemirror/merge";
import { EditorState, type Extension } from "@codemirror/state";
import { drawSelection, EditorView, keymap, lineNumbers } from "@codemirror/view";
import { Dialog } from "./Dialog";
import { highlighter, xqueryLanguage } from "../editor/highlight";
import { editingKeys } from "../editor/keys";
import { editorTheme } from "../editor/QueryEditor";
import { checkWellFormed } from "../editor/xmlcheck";
import { xmlWithXPath } from "../editor/xpathColours";
import { DIFF_LIMITS, type Merged } from "../lib/merge";

export interface Comparison {
  /** The text stored now. */
  theirs: string;
  /** What the right side starts with. */
  mine: string;
  /** What bringing both together did, where the text both started from
   * is known. */
  merged?: Merged;
  /** An XQuery or XPath file, rather than XML. */
  query: boolean;
}

const places = (n: number) => `${n} ${n === 1 ? "place" : "places"}`;

/** What was done with the other version's changes, and what is left. */
function mergedNote({ taken, clashes }: Merged): string {
  const parts: string[] = [];
  if (taken) parts.push(`${places(taken)} only they changed ${taken === 1 ? "is" : "are"} already in your version.`);
  if (clashes.length) {
    const lines = clashes.slice(0, 5).join(", ") + (clashes.length > 5 ? " and further on" : "");
    parts.push(`You both changed ${places(clashes.length)} differently, at line ${lines}: yours ${clashes.length === 1 ? "stands" : "stand"} unless you take theirs.`);
  } else if (taken) parts.push("Nothing of theirs is lost.");
  return parts.join(" ");
}

export function CompareDialog({ name, comparison, onSave, onClose }: { name: string; comparison: Comparison; onSave(text: string): Promise<void>; onClose(): void }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<MergeView | null>(null);
  const [differences, setDifferences] = useState<number>();
  const [error, setError] = useState<ReactNode>();
  const [busy, setBusy] = useState(false);
  const { theirs, mine, merged, query } = comparison;

  useEffect(() => {
    const shared: Extension[] = [lineNumbers(), drawSelection(), EditorView.lineWrapping, query ? xqueryLanguage : xmlWithXPath(), syntaxHighlighting(highlighter), editorTheme];
    const v = new MergeView({
      parent: host.current!,
      a: {
        doc: theirs,
        extensions: [...shared, EditorState.readOnly.of(true), EditorView.contentAttributes.of({ "aria-label": "In the database now" }), keymap.of(defaultKeymap)],
      },
      b: {
        doc: mine,
        extensions: [
          ...shared,
          history(),
          ...editingKeys(),
          keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
          EditorView.contentAttributes.of({ "aria-label": "Your version" }),
          EditorView.updateListener.of((u) => {
            if (!u.docChanged) return;
            setError(undefined);
            setDifferences(view.current?.chunks.length);
          }),
        ],
      },
      revertControls: "a-to-b",
      renderRevertControl: () => {
        const b = document.createElement("button");
        b.type = "button";
        b.textContent = "→";
        b.title = "Take theirs here";
        b.setAttribute("aria-label", "Take theirs here");
        // The view acts on the mouse going down; from the keyboard only a
        // click comes.
        b.addEventListener("click", (e) => e.detail === 0 && b.dispatchEvent(new MouseEvent("mousedown", { bubbles: true })));
        return b;
      },
      gutter: false,
      collapseUnchanged: { margin: 3, minSize: 6 },
      diffConfig: DIFF_LIMITS,
    });
    view.current = v;
    setDifferences(v.chunks.length);
    // The first place both changed, or else the first difference.
    const line = merged?.clashes[0];
    const at = line ? v.b.state.doc.line(Math.min(line, v.b.state.doc.lines)).from : v.chunks[0]?.fromB;
    if (at !== undefined) v.b.dispatch({ effects: EditorView.scrollIntoView(Math.min(at, v.b.state.doc.length), { y: "center" }) });
    return () => {
      view.current = null;
      v.destroy();
    };
  }, [theirs, mine, merged, query]);

  const save = async () => {
    const text = view.current!.b.state.doc.toString();
    const wrong = query ? [] : checkWellFormed(text);
    if (wrong.length) {
      setError(`Your version is not well-formed XML. Line ${wrong[0]!.line}: ${wrong[0]!.message}`);
      return;
    }
    setBusy(true);
    try {
      await onSave(text);
      onClose();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setBusy(false);
    }
  };

  return (
    <Dialog title={`Compare ${name}`} lead={(merged && mergedNote(merged)) || "The arrows take a difference from the stored version into yours. You can also type in yours."} size="full" held onClose={onClose}>
      <div className="compare">
        <div className="compare-heads">
          <span>In the database now</span>
          <span>Your version, which will be saved</span>
        </div>
        <div className="compare-sides" ref={host} />
      </div>
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      <div className="buttons">
        <div className="buttons-aside" role="status">
          {differences === undefined ? "" : differences === 0 ? "Both are the same" : `${differences} ${differences === 1 ? "difference" : "differences"}`}
        </div>
        <button type="button" className="btn form" onClick={onClose}>
          Cancel
        </button>
        <button type="button" className="btn form primary" disabled={busy} onClick={() => void save()}>
          Save your version
        </button>
      </div>
    </Dialog>
  );
}
