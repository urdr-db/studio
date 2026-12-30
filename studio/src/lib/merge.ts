// Bringing two people's changes to one text together, line by line, for
// the comparison Studio shows when a stored document changed while it was
// being edited. Where only one of them changed the text, that change is
// taken; where both did, differently, this user's own lines stand and the
// place is named, so that nothing of theirs is chosen silently.
import { Chunk } from "@codemirror/merge";
import { Text } from "@codemirror/state";

/** Limits that keep comparing two very different large texts quick, at the
 * price of coarser differences. */
export const DIFF_LIMITS = { scanLimit: 500, timeout: 500 };

/** Text as the editor holds it, with `\n` between lines. */
export const editorText = (text: string) => text.replace(/\r\n?/g, "\n");

export interface Merged {
  text: string;
  /** How many of their changes were taken. */
  taken: number;
  /** The first line, in `text`, of each place both changed differently. */
  clashes: number[];
}

/** Lines `from` up to `to` of the base became `lines`. */
interface Change {
  from: number;
  to: number;
  lines: string[];
}

function changes(base: Text, other: Text): Change[] {
  // A chunk covers whole lines, and may end one past the text's end.
  const line = (doc: Text, at: number) => (at > doc.length ? doc.lines : doc.lineAt(at).number - 1);
  const lines = other.toJSON();
  return Chunk.build(base, other, DIFF_LIMITS).map((c) => ({
    from: line(base, c.fromA),
    to: line(base, c.toA),
    lines: lines.slice(line(other, c.fromB), line(other, c.toB)),
  }));
}

export function mergeTexts(base: string, mine: string, theirs: string): Merged {
  const doc = Text.of(editorText(base).split("\n"));
  const baseLines = doc.toJSON();
  const own = changes(doc, Text.of(editorText(mine).split("\n")));
  const others = changes(doc, Text.of(editorText(theirs).split("\n")));
  const out: string[] = [];
  const clashes: number[] = [];
  let taken = 0;
  let done = 0; // base lines already written
  let i = 0;
  let j = 0;
  /** What one side makes of the base's lines from `from` up to `to`. */
  const side = (list: Change[], from: number, to: number) => {
    const lines: string[] = [];
    let at = from;
    for (const c of list) {
      lines.push(...baseLines.slice(at, c.from), ...c.lines);
      at = c.to;
    }
    return [...lines, ...baseLines.slice(at, to)];
  };
  while (i < own.length || j < others.length) {
    const from = Math.min(own[i]?.from ?? Infinity, others[j]?.from ?? Infinity);
    let to = from;
    const i0 = i;
    const j0 = j;
    // Changes that overlap or touch are one place: lines next to each
    // other, changed by two people, are for a person to look at.
    for (;;) {
      if (i < own.length && own[i]!.from <= to) to = Math.max(to, own[i++]!.to);
      else if (j < others.length && others[j]!.from <= to) to = Math.max(to, others[j++]!.to);
      else break;
    }
    for (; done < from; done++) out.push(baseLines[done]!);
    const a = side(own.slice(i0, i), from, to);
    const b = side(others.slice(j0, j), from, to);
    if (i === i0) {
      taken += j - j0;
      for (const l of b) out.push(l);
    } else {
      if (j > j0 && a.join("\n") !== b.join("\n")) clashes.push(out.length + 1);
      for (const l of a) out.push(l);
    }
    done = to;
  }
  for (; done < baseLines.length; done++) out.push(baseLines[done]!);
  return { text: out.join("\n"), taken, clashes: clashes.map((l) => Math.min(l, Math.max(out.length, 1))) };
}
