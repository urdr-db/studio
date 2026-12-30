// A query's results as a table (docs/design.md, "Results as a table"):
// one row for each item, and a column for each attribute, child element
// or map key found in them. Everything is read from the items' text, as
// the list shows it, so nothing is asked of the server again.

export type Cells = ReadonlyMap<string, string>;

export interface Column {
  name: string;
  /** Every value in it is a number: sorted by size, and set to the right. */
  numeric: boolean;
}

export interface Row {
  /** The item's place in the results, from 1. */
  n: number;
  cells: Cells;
}

export interface Table {
  columns: Column[];
  rows: Row[];
  /** What the rows are, when they are the parts of one item. */
  inside?: string;
}

export interface Sorting {
  column: string;
  descending: boolean;
}

/** The column of a plain value, and of an element's own text. */
const VALUE = "Value";
const TEXT = "Text";
/** Between the values of a child element that occurs more than once. */
const AND = "; ";

const tidy = (s: string | null) => (s ?? "").replace(/\s+/g, " ").trim();

function add(cells: Map<string, string>, column: string, value: string) {
  const had = cells.get(column);
  cells.set(column, had === undefined ? value : had + AND + value);
}

/** An element's attributes (`@n`), then its child elements by name, or its
 * text where it has none or mixes the two. */
function ofElement(e: Element): Cells {
  const cells = new Map<string, string>();
  for (const a of e.attributes) if (a.name !== "xmlns" && !a.name.startsWith("xmlns:")) cells.set(`@${a.name}`, a.value);
  const mixed = [...e.childNodes].some((c) => (c.nodeType === 3 || c.nodeType === 4) && tidy(c.nodeValue));
  if (mixed) cells.set(TEXT, tidy(e.textContent));
  else {
    for (const child of e.children) {
      const text = tidy(child.textContent);
      // An empty element says something by its attributes, such as
      // <date when="1901"/>.
      const attributes = [...child.attributes].filter((a) => !a.name.startsWith("xmlns"));
      if (text || !attributes.length) add(cells, child.nodeName, text);
      else for (const a of attributes) add(cells, `${child.nodeName}/@${a.name}`, a.value);
    }
  }
  if (cells.size === 0) cells.set(TEXT, "");
  return cells;
}

const plain = (v: unknown): string => (v === null || v === undefined ? "" : typeof v === "object" ? (Array.isArray(v) && v.every((x) => x === null || typeof x !== "object") ? v.map(plain).join(AND) : JSON.stringify(v)) : String(v));

function ofJson(v: unknown): Cells {
  if (Array.isArray(v)) return new Map(v.map((x, i) => [String(i + 1), plain(x)]));
  if (v !== null && typeof v === "object") return new Map(Object.entries(v).map(([k, x]) => [k, plain(x)]));
  return new Map([[VALUE, plain(v)]]);
}

let parser: DOMParser | undefined;

/** The root element of an item that is XML, if it is. */
function element(text: string): Element | undefined {
  if (!/^\s*</.test(text)) return undefined;
  parser ??= new DOMParser();
  const doc = parser.parseFromString(text, "application/xml");
  return doc.getElementsByTagName("parsererror").length ? undefined : (doc.documentElement ?? undefined);
}

/** A map or array written as JSON, or as the Adaptive output writes one
 * (`map{"a":1}`, a quote in a string doubled); undefined for anything else. */
function json(text: string): unknown {
  if (!/^\s*(map\s*\{|[[{])/.test(text)) return undefined;
  try {
    return JSON.parse(text);
  } catch {
    // Not JSON; perhaps Adaptive.
  }
  try {
    return JSON.parse(text.replace(/"(?:[^"]|"")*"|\bmap\{/g, (m) => (m === "map{" ? "{" : JSON.stringify(m.slice(1, -1).replaceAll('""', '"')))));
  } catch {
    return undefined;
  }
}

function readItem(text: string): Cells {
  const e = element(text);
  if (e) return ofElement(e);
  const v = json(text);
  return v === undefined ? new Map([[VALUE, text]]) : ofJson(v);
}

/** One item that holds the rows: an element whose children, two or more,
 * all have one name, such as `<results><hit/><hit/></results>`, or an
 * array of maps or arrays. */
function readInside(text: string): { inside: string; rows: Cells[] } | undefined {
  const e = element(text);
  if (e) {
    const children = [...e.children];
    const name = children[0]?.nodeName;
    const loose = [...e.childNodes].some((c) => c.nodeType === 3 && tidy(c.nodeValue));
    if (children.length < 2 || loose || children.some((c) => c.nodeName !== name)) return undefined;
    return { inside: `<${e.nodeName}>`, rows: children.map(ofElement) };
  }
  const v = json(text);
  if (Array.isArray(v) && v.length > 0 && v.every((x) => x !== null && typeof x === "object")) return { inside: "the array", rows: v.map(ofJson) };
  return undefined;
}

/** What an item reads as, kept while the item is, since results come in
 * batches and the table is made again for each. */
const read = new WeakMap<object, Cells>();

const NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

export function tableOf(items: readonly { text: string }[]): Table {
  const one = items.length === 1 ? readInside(items[0]!.text) : undefined;
  const cells =
    one?.rows ??
    items.map((item) => {
      let c = read.get(item);
      if (!c) read.set(item, (c = readItem(item.text)));
      return c;
    });
  // Columns stand in the order they are first met.
  const numeric = new Map<string, boolean | undefined>();
  for (const row of cells)
    for (const [name, value] of row) {
      const so = numeric.get(name);
      if (value === "") {
        if (!numeric.has(name)) numeric.set(name, undefined);
      } else if (so !== false) numeric.set(name, NUMBER.test(value));
    }
  return {
    columns: [...numeric].map(([name, n]) => ({ name, numeric: n === true })),
    rows: cells.map((c, i) => ({ n: i + 1, cells: c })),
    inside: one?.inside,
  };
}

/** The rows in the order asked for. Rows without a value come last either
 * way, and equal ones keep the order of the results. */
export function sorted(table: Table, by: Sorting | undefined): Row[] {
  const column = by && table.columns.find((c) => c.name === by.column);
  if (!by || !column) return table.rows;
  const sign = by.descending ? -1 : 1;
  const words = new Intl.Collator(undefined, { numeric: true });
  const compare = column.numeric ? (a: string, b: string) => Number(a) - Number(b) : words.compare;
  return [...table.rows].sort((x, y) => {
    const a = x.cells.get(column.name) ?? "";
    const b = y.cells.get(column.name) ?? "";
    if (!a || !b) return (a ? 0 : 1) - (b ? 0 : 1);
    return sign * compare(a, b);
  });
}

const written = (table: Table, rows: Row[], between: string, end: string) => {
  const quote = (s: string) => (s.includes(between) || /["\r\n]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s);
  const names = table.columns.map((c) => c.name);
  return [names, ...rows.map((r) => names.map((n) => r.cells.get(n) ?? ""))].map((line) => line.map(quote).join(between) + end).join("");
};

/** The table as CSV (RFC 4180), with the mark that lets Excel read it as
 * UTF-8. */
export const toCsv = (table: Table, rows: Row[]) => `\uFEFF${written(table, rows, ",", "\r\n")}`;

/** The table as a spreadsheet takes it when pasted, whatever its language. */
export const toPaste = (table: Table, rows: Row[]) => written(table, rows, "\t", "\n");
