// Find and replace across stored documents, the finding: where a
// document's text, attribute values or whole source matches, and what each
// place becomes. The server only names the documents that may match;
// matching happens in the browser, on the source, so that a save
// (`replace.ts`) changes the places shown and not one character besides.

/** Where to look: the text between tags, attribute values, or the whole
 * source, tags and comments included. */
export type Where = "text" | "attributes" | "source";

export interface FindQuery {
  find: string;
  where: Where;
  matchCase: boolean;
  wholeWord: boolean;
  regexp: boolean;
}

/** A place found, as offsets in the document's source. */
export interface Match {
  from: number;
  to: number;
  line: number;
  /** The source around it in its line. */
  before: string;
  after: string;
  /** What is there: the source, and what it says once references such as
   * `&amp;` are read. */
  raw: string;
  text: string;
  /** What a regular expression's groups took. */
  groups: (string | undefined)[];
  named?: Record<string, string | undefined>;
  /** What the place is in, which says how a replacement is written. */
  kind: "text" | "cdata" | "attribute" | "source";
  /** The quote around an attribute's value. */
  quote?: string;
}

/** More places than this are not worth a look one by one. */
export const MOST_MATCHES = 20_000;
const CONTEXT = 60;

/** The pattern that finds `q`. Throws, with the reason, for a regular
 * expression that is not one. */
export function pattern(q: FindQuery): RegExp {
  let source = q.find;
  if (!q.regexp) {
    source = source.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
    // Texts are wrapped in the source: one space between words also
    // stands for a line's end and the indentation after it.
    if (q.where === "text") source = source.replace(/(?<=\S) (?=\S)/g, "\\s+");
  }
  if (q.wholeWord) source = `(?<![\\p{L}\\p{M}\\p{N}_])(?:${source})(?![\\p{L}\\p{M}\\p{N}_])`;
  return new RegExp(source, `gmu${q.matchCase ? "" : "i"}`);
}

interface Run {
  from: number;
  to: number;
  kind: Match["kind"];
  quote?: string;
}

const after = (text: string, what: string, from: number) => {
  const at = text.indexOf(what, from);
  return at < 0 ? text.length : at + what.length;
};

/** Where a document type declaration ends, past its own declarations. */
function doctypeEnd(text: string, from: number): number {
  let inside = false;
  for (let i = from; i < text.length; ) {
    const c = text[i]!;
    if (c === '"' || c === "'") i = after(text, c, i + 1);
    else if (text.startsWith("<!--", i)) i = after(text, "-->", i + 4);
    else if (text.startsWith("<?", i)) i = after(text, "?>", i + 2);
    else {
      if (c === "[") inside = true;
      else if (c === "]") inside = false;
      else if (c === ">" && !inside) return i + 1;
      i++;
    }
  }
  return text.length;
}

/** The stretches of `text` that `where` looks in, in order. Namespace
 * declarations are not values a person means to change. */
export function runs(text: string, where: Where): Run[] {
  if (where === "source") return [{ from: 0, to: text.length, kind: "source" }];
  const out: Run[] = [];
  let i = 0;
  while (i < text.length) {
    if (text[i] !== "<") {
      const lt = text.indexOf("<", i);
      const to = lt < 0 ? text.length : lt;
      if (where === "text") out.push({ from: i, to, kind: "text" });
      i = to;
    } else if (text.startsWith("<!--", i)) i = after(text, "-->", i + 4);
    else if (text.startsWith("<![CDATA[", i)) {
      const end = after(text, "]]>", i + 9);
      if (where === "text") out.push({ from: i + 9, to: Math.max(i + 9, end - 3), kind: "cdata" });
      i = end;
    } else if (text.startsWith("<?", i)) i = after(text, "?>", i + 2);
    else if (text.startsWith("<!", i)) i = doctypeEnd(text, i + 2);
    else {
      // A tag: its attributes, up to the ">" outside their quotes.
      const attribute = /([^\s=<>"'/]+)\s*=\s*(["'])|>/g;
      attribute.lastIndex = i + 1;
      for (;;) {
        const m = attribute.exec(text);
        if (!m) {
          i = text.length;
          break;
        }
        i = attribute.lastIndex;
        if (m[0] === ">") break;
        const end = after(text, m[2]!, i);
        if (where === "attributes" && !/^xmlns(:|$)/.test(m[1]!)) out.push({ from: i, to: end - 1, kind: "attribute", quote: m[2] });
        attribute.lastIndex = i = end;
      }
    }
  }
  return out;
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** What `raw` says, and for each of its characters where it starts in
 * `raw`, with one more for the end. A reference to an entity the document
 * declares itself is U+FFFC, which nothing searched for matches. */
export function decode(raw: string): { text: string; at?: number[] } {
  if (!raw.includes("&")) return { text: raw };
  let text = "";
  const at: number[] = [];
  const reference = /&(?:#x([0-9a-f]+)|#(\d+)|([^\s;&]+));/giy;
  for (let i = 0; i < raw.length; ) {
    reference.lastIndex = i;
    const m = raw[i] === "&" ? reference.exec(raw) : null;
    if (!m) {
      text += raw[i];
      at.push(i++);
      continue;
    }
    const code = m[1] ? parseInt(m[1], 16) : m[2] ? parseInt(m[2], 10) : undefined;
    const said = code === undefined ? (NAMED[m[3]!] ?? "\uFFFC") : code <= 0x10ffff ? String.fromCodePoint(code) : "\uFFFC";
    for (let k = 0; k < said.length; k++) at.push(i);
    text += said;
    i += m[0].length;
  }
  at.push(raw.length);
  return { text, at };
}

const oneLine = (s: string) => s.replace(/\s+/g, " ");

/** The places in `text` that `q` finds, at most `most` and one more. */
export function matchesIn(text: string, q: FindQuery, most = MOST_MATCHES): Match[] {
  const find = pattern(q);
  const out: Match[] = [];
  let line = 1;
  let counted = 0;
  for (const run of runs(text, q.where)) {
    const raw = text.slice(run.from, run.to);
    const { text: said, at } = run.kind === "text" || run.kind === "attribute" ? decode(raw) : { text: raw };
    for (const m of said.matchAll(find)) {
      if (!m[0]) continue;
      const from = run.from + (at ? at[m.index]! : m.index);
      const to = run.from + (at ? at[m.index + m[0].length]! : m.index + m[0].length);
      for (let n = text.indexOf("\n", counted); n >= 0 && n < from; n = text.indexOf("\n", n + 1)) line++;
      counted = from;
      out.push({
        from,
        to,
        line,
        before: oneLine(/[^\n]*$/.exec(text.slice(Math.max(0, from - CONTEXT), from))![0]).trimStart(),
        after: oneLine(/^[^\n]*/.exec(text.slice(to, to + CONTEXT * 2))![0]).trimEnd(),
        raw: text.slice(from, to),
        text: m[0],
        groups: m.slice(1),
        named: m.groups && { ...m.groups },
        kind: run.kind,
        quote: run.quote,
      });
      if (out.length > most) return out;
    }
  }
  return out;
}

/** What stands at `m` after the replacement, as source: in a regular
 * expression's replacement, `$1`, `$<name>` and `$&` stand for what was
 * found. Outside the whole source, markup characters are written as
 * references, so a replacement never makes or breaks a tag. */
export function replaced(m: Match, replacement: string, regexp: boolean): string {
  const said = regexp
    ? replacement.replace(/\$(?:(\$)|(&)|(\d{1,2})|<([^>]*)>)/g, (all, dollar, whole, n, name) => {
        if (dollar) return "$";
        if (whole) return m.text;
        if (name !== undefined) return m.named ? (m.named[name] ?? "") : all;
        // $12 is group 12 where there is one, else group 1 and a 2.
        const two = Number(n);
        if (two >= 1 && two <= m.groups.length) return m.groups[two - 1] ?? "";
        const one = Number(n[0]);
        return n.length === 2 && one >= 1 && one <= m.groups.length ? (m.groups[one - 1] ?? "") + n[1] : all;
      })
    : replacement;
  switch (m.kind) {
    case "source":
      return said;
    case "cdata":
      return said.replaceAll("]]>", "]]]]><![CDATA[>");
    case "text":
      return said.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    case "attribute":
      return said.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(m.quote!, m.quote === '"' ? "&quot;" : "&apos;");
  }
}

/** One document's changes: each place with what it becomes. */
export interface Change {
  path: string;
  /** The version the places were found in. */
  version: string;
  edits: { from: number; to: number; raw: string; insert: string }[];
}

/** `text` with the edits, which are in order and do not overlap;
 * undefined when one is not where it was found. */
export function applyEdits(text: string, edits: Change["edits"]): string | undefined {
  const parts: string[] = [];
  let at = 0;
  for (const e of edits) {
    if (text.slice(e.from, e.to) !== e.raw) return undefined;
    parts.push(text.slice(at, e.from), e.insert);
    at = e.to;
  }
  return parts.join("") + text.slice(at);
}

// ---------- which documents to read ----------

/** Letters that ignoring case takes for another, though their lower case
 * stays their own (the long s and s, the final sigma and sigma, …), and
 * those they are taken for. */
const FOLDED = [
  "\u017F\u212A\u1E9B\u03C2\u03D0\u03D1\u03D5\u03D6\u03F0\u03F1\u03F5\u00B5\u1FBE\u1C80\u1C81\u1C82\u1C83\u1C84\u1C85\u1C86\u1C87\u1C88",
  "sk\u1E61\u03C3\u03B2\u03B8\u03C6\u03C0\u03BA\u03C1\u03B5\u03BC\u03B9\u0432\u0434\u043E\u0441\u0442\u0442\u044A\u0463\uA64B",
] as const;
const fold = (s: string) => {
  let out = s.toLowerCase();
  [...FOLDED[0]].forEach((c, i) => (out = out.replaceAll(c, FOLDED[1][i]!)));
  return out;
};

/** The longest word of a search the server can look for first, so that
 * documents without it are not read; undefined where every document must
 * be: for a regular expression, and in the source, whose tags and
 * comments a query does not see. */
export function wordToAsk(q: FindQuery): string | undefined {
  if (q.regexp || q.where === "source") return undefined;
  const longest = q.find.split(/\s+/).reduce((a, b) => (b.length > a.length ? b : a), "");
  if (!longest) return undefined;
  if (q.matchCase) return longest;
  // The browser and the server agree on the case of these letters.
  return /^[\p{Script=Latin}\p{Script=Greek}\p{Script=Cyrillic}\p{N}\p{P}]+$/u.test(longest) ? fold(longest) : undefined;
}

/** The query for how many documents there are, and the URIs of those to
 * read. What the user typed travels as a variable. */
export function documentsQuery(q: FindQuery): string {
  const word = wordToAsk(q);
  const folded = (s: string) => (q.matchCase ? s : `translate(lower-case(${s}), "${FOLDED[0]}", "${FOLDED[1]}")`);
  const test = word === undefined ? "" : q.where === "text" ? `[contains(${folded("string(.)")}, $word)]` : `[.//@*[contains(${folded("string(.)")}, $word)]]`;
  return `declare variable $place external;
${word === undefined ? "" : "declare variable $word external;\n"}let $all := collection($place)
return (count($all), $all${test} ! string(document-uri(.)))`;
}

/** The edits that take `edits` back, in the text they made. */
export function reversed(edits: Change["edits"]): Change["edits"] {
  let shift = 0;
  return edits.map((e) => {
    const from = e.from + shift;
    shift += e.insert.length - e.raw.length;
    return { from, to: from + e.insert.length, raw: e.insert, insert: e.raw };
  });
}
