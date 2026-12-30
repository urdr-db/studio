// The Search page's queries: what a search looks through, and the XQuery
// it becomes. The server's own `ft:search` finds and ranks the hits and
// `ft:snippet` cuts the text around them, so nothing here is new to the
// protocol. What the user typed always travels as an external variable,
// never as part of the query's text.
import type { CollectionIndexes } from "@urdr/client";

/** What one hit is: a whole document, or an element. */
export interface Unit {
  /** Distinct among the choices of one place. */
  key: string;
  label: string;
  /** Paths below the collection, such as `//entry`. */
  paths: string[];
  /** The full-text index that lists these paths, if one does. */
  index?: string;
}

export const WHOLE: Unit = { key: "documents", label: "Whole documents", paths: ["/*"] };
/** The choice for elements the user names. */
export const ELEMENTS = "elements";

/** A path without its namespaces, as a person reads it: `//p`. */
const readable = (path: string) => path.replace(/Q\{[^}]*\}|\*:/g, "");

/** What a search of `collection` can look for: what its full-text indexes
 * list, which is found fast, and whole documents. */
export function unitsOf(indexes: CollectionIndexes[], collection: string): Unit[] {
  const own = indexes.find((c) => c.collection === collection)?.fullText ?? [];
  return [
    ...own.map((i) => ({ key: `index:${i.name}`, label: `${i.units.map(readable).join(", ").replace(/\/\//g, "")} (index ${i.name})`, paths: i.units, index: i.name })),
    WHOLE,
  ];
}

const NAME = /^[\p{L}_][\p{L}\p{N}_.·-]*$/u;

/** The paths of the elements named in `text`, in any namespace, or
 * undefined when it does not hold element names. A prefix is left out:
 * the search does not know what it stands for. */
export function namedElements(text: string): string[] | undefined {
  const names = text.split(/[\s,]+/).filter(Boolean).map((n) => n.replace(/^[^:]+:(?=.)/, ""));
  if (!names.length || !names.every((n) => NAME.test(n))) return undefined;
  return [...new Set(names)].map((n) => `//*:${n}`);
}

const literal = (s: string) => `"${s.replace(/&/g, "&amp;").replace(/"/g, '""')}"`;

export interface TextQuery {
  database: string;
  /** Empty for the whole database. */
  collection: string;
  paths: string[];
  /** Finds every form of each word, in Czech and Latin text. */
  lemma: boolean;
}

function search(q: TextQuery, limit?: number): string {
  const from = `collection(${literal([q.database, q.collection].filter(Boolean).join("/"))})`;
  const options = [...(limit === undefined ? [] : [`"limit": ${limit}`]), ...(q.lemma ? ['"lemma": true()'] : [])];
  return `ft:search(${q.paths.map((p) => from + p).join(" | ")}, $q${options.length ? `, map { ${options.join(", ")} }` : ""})`;
}

/** The query for the best `limit` hits, each a `hit` element that
 * `readHit` reads. */
export function hitsQuery(q: TextQuery, limit: number): string {
  return `declare variable $q external;
for $hit in ${search(q, limit)}
return <hit uri="{ document-uri(root($hit)) }" path="{ path($hit) }" name="{ name($hit) }">{
  ft:snippet($hit, $q, map { "width": 260${q.lemma ? ', "lemma": true()' : ""} })
}</hit>`;
}

/** The query for how many hits there are. */
export const countQuery = (q: TextQuery) => `declare variable $q external;\ncount(${search(q)})`;

/** The same search as a query to go on with in a query tab. */
export const ownQuery = (q: TextQuery, text: string) => `declare variable $q := ${literal(text)};
for $hit in ${search(q, 50)}
return <hit score="{ ft:score($hit) }" document="{ document-uri(root($hit)) }">{ ft:snippet($hit, $q${q.lemma ? ', map { "lemma": true() }' : ""}) }</hit>
`;

export interface Hit {
  database: string;
  path: string;
  /** The element's path in the document, as fn:path gives it. */
  at: string;
  name: string;
  /** The text around the first match; `mark` for the words found. */
  parts: { text: string; mark: boolean }[];
  /** Where a transcription says the hit is: "page 3r, line 12". */
  place: string;
}

export function readHit(xml: string): Hit | undefined {
  const root = new DOMParser().parseFromString(xml, "application/xml").documentElement;
  const [, database, ...path] = (root.getAttribute("uri") ?? "").split("/");
  if (root.localName !== "hit" || !database || !path.length) return undefined;
  const snippet = root.firstElementChild;
  const place = ["page", "column", "line"].flatMap((n) => (snippet?.getAttribute(n) ? [`${n} ${snippet.getAttribute(n)}`] : []));
  return {
    database,
    path: path.join("/"),
    at: root.getAttribute("path") ?? "",
    name: root.getAttribute("name") ?? "",
    parts: Array.from(snippet?.childNodes ?? [], (n) => ({ text: n.textContent ?? "", mark: n.nodeType === Node.ELEMENT_NODE })),
    place: place.join(", "),
  };
}

/** Whether a plan the server explained reads a full-text index. */
export const usesIndex = (plan: string) => /fulltext-index/i.test(plan);
