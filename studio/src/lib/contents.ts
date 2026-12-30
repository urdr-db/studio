// What is in a collection: which elements and attributes its documents
// use, how often, and with which values. The server counts, by ordinary
// queries, and only when the user asks, since every document is read.

export interface Attribute {
  name: string;
  count: number;
  /** How many different values it has. */
  distinct: number;
}

export interface ElementUse {
  namespace: string;
  local: string;
  count: number;
  /** How many documents it is in. */
  documents: number;
  attributes: Attribute[];
}

export interface Value {
  value: string;
  count: number;
}

/** Values asked for at once, the most used first. */
export const VALUES = 500;
/** How much of a long value is brought over. */
export const VALUE_CHARS = 200;

export const placeUri = (database: string, collection: string) => [database, collection].filter(Boolean).join("/");

const HEAD = "declare variable $place external;\n";

/** Each element as `[namespace, name, count, documents]`. */
export const ELEMENTS_QUERY = `${HEAD}for $e in collection($place)//*
group by $ns := namespace-uri($e), $name := local-name($e)
return array { $ns, $name, count($e), count($e/root()) }`;

/** Each attribute as `[element namespace, element name, name, count, different values]`. */
export const ATTRIBUTES_QUERY = `${HEAD}for $a in collection($place)//@*
group by $ns := namespace-uri($a/..), $element := local-name($a/..), $name := name($a)
return array { $ns, $element, $name, count($a), count(distinct-values($a)) }`;

/** The values of one attribute, or of the elements' own text, as
 * `[value, count]`, the most used first. Names travel as variables. */
export function valuesQuery(attribute: boolean): string {
  const values = attribute ? "/@*[name() = $attribute]/string()" : "[not(*)]/normalize-space()";
  return `${HEAD}declare variable $ns external;
declare variable $element external;
${attribute ? "declare variable $attribute external;\n" : ""}let $counted :=
  for $v in collection($place)//*[local-name() = $element][namespace-uri() = $ns]${values}
  group by $value := $v
  order by count($v) descending, $value
  return array { substring($value, 1, ${VALUE_CHARS}), count($v) }
return (count($counted), subsequence($counted, 1, ${VALUES}))`;
}

export function readElements(elements: unknown[], attributes: unknown[]): ElementUse[] {
  const key = (ns: string, name: string) => `{${ns}}${name}`;
  const uses = new Map<string, ElementUse>();
  for (const [namespace, local, count, documents] of elements as [string, string, number, number][]) uses.set(key(namespace, local), { namespace, local, count, documents, attributes: [] });
  for (const [ns, element, name, count, distinct] of attributes as [string, string, string, number, number][]) uses.get(key(ns, element))?.attributes.push({ name, count, distinct });
  for (const u of uses.values()) u.attributes.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
  return [...uses.values()].sort((a, b) => b.count - a.count || a.local.localeCompare(b.local));
}

/** Whether one letter added, left out, changed or swapped with the next
 * makes `a` into `b`. */
function oneOff(a: string, b: string): boolean {
  if (Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  let j = 0;
  while (j < a.length - i && j < b.length - i && a[a.length - 1 - j] === b[b.length - 1 - j]) j++;
  const x = a.slice(i, a.length - j);
  const y = b.slice(i, b.length - j);
  return (x.length <= 1 && y.length <= 1) || (x.length === 2 && y.length === 2 && x[0] === y[1] && x[1] === y[0]);
}

/** How many times rarer than its neighbour a name is before it is taken
 * for a slip. */
const RARER = 20;
const SHORTEST = 4;

/** The rarely used names or values that differ from a common one only by a
 * letter, by case or by punctuation, each with the common one. Numbers,
 * dates and short names are left alone: they are alike by nature. */
export function oddSpellings(uses: readonly { name: string; count: number }[]): Map<string, string> {
  const odd = new Map<string, string>();
  const fold = (s: string) => s.toLowerCase().replace(/[\s_.-]+/g, "");
  const words = uses.filter((u) => u.name.length >= SHORTEST && u.name.length <= 60 && !/\d/.test(u.name)).map((u) => ({ ...u, folded: fold(u.name) }));
  const byUse = [...words].sort((a, b) => b.count - a.count);
  for (const u of words)
    for (const common of byUse) {
      if (common.count < u.count * RARER) break;
      if (common.folded === u.folded || oneOff(common.folded, u.folded)) {
        odd.set(u.name, common.name);
        break;
      }
    }
  return odd;
}

const literal = (s: string) => `"${s.replace(/&/g, "&amp;").replace(/"/g, '""')}"`;
const TEI = "http://www.tei-c.org/ns/1.0";

/** A query that finds the elements counted, with an attribute or one of
 * its values, or with one text. */
export function findQuery(place: string, element: ElementUse, at?: { attribute?: string; value?: string }): string {
  const prefix = element.namespace === TEI ? "tei" : "n";
  const declare = element.namespace ? `declare namespace ${prefix} = ${literal(element.namespace)};\n` : "";
  const name = element.namespace ? `${prefix}:${element.local}` : element.local;
  // An attribute's prefix is the document's own; only `xml` needs no
  // declaration here.
  const attribute = at?.attribute && (/^([^:]+):(.+)$/.exec(at.attribute)?.[1] ?? "xml") !== "xml" ? `@*:${at.attribute.replace(/^[^:]+:/, "")}` : at?.attribute && `@${at.attribute}`;
  const whole = at?.value !== undefined && at.value.length < VALUE_CHARS;
  const value = at?.value === undefined ? "" : whole ? ` = ${literal(at.value)}` : "";
  const test = attribute ? (at?.value !== undefined && !whole ? `[starts-with(${attribute}, ${literal(at.value)})]` : `[${attribute}${value}]`) : at?.value !== undefined ? (whole ? `[not(*)][normalize-space()${value}]` : `[not(*)][starts-with(normalize-space(), ${literal(at.value)})]`) : "";
  return `${declare}collection(${literal(place)})//${name}${test}\n`;
}
