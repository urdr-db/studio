// What is in a collection: the elements its documents use and how often,
// and for the one picked its attributes, their values and its text. Names
// and values that look like a slip for a common one stand out. Counting
// reads every document, so it starts only when the user asks.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { UrdrError, type Client } from "@urdr/client";
import { Icon } from "../components/Icon";
import { ATTRIBUTES_QUERY, ELEMENTS_QUERY, findQuery, oddSpellings, placeUri, readElements, VALUE_CHARS, valuesQuery, type ElementUse, type Value } from "../lib/contents";

const TIMEOUT_MS = 600_000;
/** Values shown at first. */
const FIRST_VALUES = 20;

const message = (e: unknown) => (e instanceof UrdrError ? e.message.replace(`${e.code}: `, "") : e instanceof Error ? e.message : String(e));
const count = (n: number, one: string, many: string) => `${n.toLocaleString()} ${n === 1 ? one : many}`;

export interface ContentsPlace {
  database: string;
  collection: string;
}

export interface ContentsProps {
  client: Client;
  /** The place to show; with `count`, counted at once, as when the user
   * picked it from a menu rather than came by the address. */
  goto: ContentsPlace & { count: boolean; n: number };
  onBrowse(place: ContentsPlace): void;
  onQuery(text: string): void;
}

/** What a rare name or value was perhaps meant to be. */
function Perhaps({ name }: { name?: string }) {
  return name === undefined ? null : (
    <span className="perhaps">
      Perhaps <b className="mono">{name}</b>?
    </span>
  );
}

export function Contents({ client, goto, onBrowse, onQuery }: ContentsProps) {
  const { database, collection, n, count: atOnce } = goto;
  const place = placeUri(database, collection);
  const [uses, setUses] = useState<ElementUse[]>();
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string>();
  const [filter, setFilter] = useState("");
  const [by, setBy] = useState<"count" | "name">("count");
  const [picked, setPicked] = useState<ElementUse>();
  const stop = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => stop.current?.abort(), []);

  const run = useCallback(async () => {
    stop.current?.abort();
    const abort = new AbortController();
    stop.current = abort;
    setRunning(true);
    setError(undefined);
    setUses(undefined);
    setPicked(undefined);
    const options = { variables: { place }, timeoutMs: TIMEOUT_MS, signal: abort.signal };
    try {
      const elements = await client.queryJson(ELEMENTS_QUERY, options);
      const attributes = await client.queryJson(ATTRIBUTES_QUERY, options);
      if (!abort.signal.aborted) setUses(readElements(elements, attributes));
    } catch (e) {
      if (!abort.signal.aborted) setError(message(e));
    } finally {
      if (stop.current === abort) setRunning(false);
    }
  }, [client, place]);

  useEffect(() => {
    stop.current?.abort();
    setRunning(false);
    setUses(undefined);
    setPicked(undefined);
    setError(undefined);
    setFilter("");
    if (atOnce) void run();
  }, [n, atOnce, run]);

  const odd = useMemo(() => {
    const byNamespace = new Map<string, ElementUse[]>();
    for (const u of uses ?? []) byNamespace.set(u.namespace, [...(byNamespace.get(u.namespace) ?? []), u]);
    const all = new Map<ElementUse, string>();
    for (const list of byNamespace.values()) {
      const found = oddSpellings(list.map((u) => ({ name: u.local, count: u.count })));
      for (const u of list) if (found.has(u.local)) all.set(u, found.get(u.local)!);
    }
    return all;
  }, [uses]);
  const namespaces = new Set((uses ?? []).map((u) => u.namespace));
  const wanted = filter.trim().toLowerCase();
  const shown = (uses ?? []).filter((u) => u.local.toLowerCase().includes(wanted) || u.attributes.some((a) => `@${a.name}`.toLowerCase().includes(wanted)));
  if (by === "name") shown.sort((a, b) => a.local.localeCompare(b.local));

  const head = (key: "count" | "name", label: string, num = false) => (
    <th className={num ? "num" : undefined} aria-sort={by === key ? (key === "count" ? "descending" : "ascending") : "none"}>
      <button type="button" onClick={() => setBy(key)}>
        {label}
        <span aria-hidden="true">{by === key ? (key === "count" ? " ↓" : " ↑") : ""}</span>
      </button>
    </th>
  );

  return (
    <main className="browse contents">
      <section className="panel listing" aria-label="What's inside">
        <div className="listing-head">
          <button type="button" className="btn ghost" onClick={() => onBrowse(goto)}>
            Back to Browse
          </button>
          <h1 className="contents-title">
            Inside <span className="mono">{place}</span>
          </h1>
          <div className="actions">
            {running ? (
              <button type="button" className="btn" onClick={() => (stop.current?.abort(), setRunning(false))}>
                Stop
              </button>
            ) : (
              <button type="button" className={uses ? "btn" : "btn primary"} onClick={() => void run()}>
                {uses ? "Count again" : "Count"}
              </button>
            )}
          </div>
          {uses && uses.length > 0 && (
            <input className="input contents-filter" aria-label="Find a name" placeholder="Find an element or @attribute" value={filter} spellCheck={false} autoCapitalize="off" onChange={(e) => setFilter(e.target.value)} />
          )}
        </div>
        <div className="table-wrap sorts">
          {error && (
            <div className="notice error" role="alert">
              {error}
            </div>
          )}
          {running && (
            <div className="placeholder" role="status">
              Counting. Every document is read, so a big collection takes a while.
            </div>
          )}
          {!running && !uses && !error && (
            <div className="placeholder">Counts which elements and attributes the documents use, how often, and with which values. Every document is read, so a big collection takes a while.</div>
          )}
          {uses?.length === 0 && <div className="placeholder">There are no XML documents here.</div>}
          {uses && uses.length > 0 && shown.length === 0 && <div className="placeholder">No element or attribute has “{filter.trim()}” in its name.</div>}
          {shown.length > 0 && (
            <table className="table" aria-label="Elements">
              <thead>
                <tr>
                  {head("name", "Element")}
                  {head("count", "Times used", true)}
                  <th className="num">Documents</th>
                  <th>Attributes</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((u) => (
                  <tr key={`{${u.namespace}}${u.local}`} className="clickable" aria-selected={u === picked} onClick={() => setPicked(u)}>
                    <td>
                      <button type="button" className="cell-name mono" onClick={() => setPicked(u)}>
                        {u.local}
                      </button>
                      <Perhaps name={odd.get(u)} />
                      {namespaces.size > 1 && <div className="contents-ns">{u.namespace || "no namespace"}</div>}
                    </td>
                    <td className="num">{u.count.toLocaleString()}</td>
                    <td className="num">{u.documents.toLocaleString()}</td>
                    <td className="contents-attributes">{u.attributes.map((a) => `@${a.name}`).join(" ")}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </section>
      {picked && <Picked key={`${n}{${picked.namespace}}${picked.local}`} client={client} place={place} element={picked} onQuery={onQuery} onClose={() => setPicked(undefined)} />}
    </main>
  );
}

/** One element: its attributes, each opening to its values, and its text. */
function Picked({ client, place, element, onQuery, onClose }: { client: Client; place: string; element: ElementUse; onQuery(text: string): void; onClose(): void }) {
  const odd = useMemo(() => oddSpellings(element.attributes), [element]);
  // Its few, telling values at once; the rest when asked.
  const [open, setOpen] = useState<string | undefined>(() => element.attributes.find((a) => a.distinct <= FIRST_VALUES)?.name);
  const values = { client, place, element, onQuery };
  return (
    <aside className="panel contents-element" aria-label={`Element ${element.local}`}>
      <div className="contents-element-head">
        <h2 className="mono">{element.local}</h2>
        <button type="button" className="btn ghost" onClick={() => onQuery(findQuery(place, element))}>
          Find all
        </button>
        <button type="button" className="btn ghost icon" aria-label="Close" title="Close" onClick={onClose}>
          <Icon name="x" size={14} />
        </button>
      </div>
      <p className="contents-sum">
        {count(element.count, "time", "times")} in {count(element.documents, "document", "documents")}
      </p>
      <ul>
        {element.attributes.map((a) => (
          <li key={a.name}>
            <button type="button" className="contents-row" aria-expanded={open === a.name} onClick={() => setOpen(open === a.name ? undefined : a.name)}>
              <Icon name={open === a.name ? "chevd" : "chev"} size={12} />
              <span className="mono">@{a.name}</span>
              <span className="sum">
                {a.count === element.count ? "always" : a.count.toLocaleString()} · {count(a.distinct, "value", "values")}
              </span>
            </button>
            <Perhaps name={odd.has(a.name) ? `@${odd.get(a.name)}` : undefined} />
            {open === a.name && <Values {...values} attribute={a.name} />}
          </li>
        ))}
        <li>
          <button type="button" className="contents-row" aria-expanded={open === ""} onClick={() => setOpen(open === "" ? undefined : "")}>
            <Icon name={open === "" ? "chevd" : "chev"} size={12} />
            <span>Text</span>
            <span className="sum">where it holds no other element</span>
          </button>
          {open === "" && <Values {...values} />}
        </li>
      </ul>
    </aside>
  );
}

function Values({ client, place, element, attribute, onQuery }: { client: Client; place: string; element: ElementUse; attribute?: string; onQuery(text: string): void }) {
  const [found, setFound] = useState<{ distinct: number; values: Value[] }>();
  const [error, setError] = useState<string>();
  const [all, setAll] = useState(false);
  useEffect(() => {
    const abort = new AbortController();
    const variables = { place, ns: element.namespace, element: element.local, ...(attribute === undefined ? {} : { attribute }) };
    client.queryJson(valuesQuery(attribute !== undefined), { variables, timeoutMs: TIMEOUT_MS, signal: abort.signal }).then(
      ([distinct, ...values]) => {
        if (!abort.signal.aborted) setFound({ distinct: distinct as number, values: (values as [string, number][]).map(([value, count]) => ({ value, count })) });
      },
      (e) => !abort.signal.aborted && setError(message(e)),
    );
    return () => abort.abort();
  }, [client, place, element, attribute]);
  const odd = useMemo(() => oddSpellings((found?.values ?? []).map((v) => ({ name: v.value, count: v.count }))), [found]);
  if (error)
    return (
      <div className="notice error" role="alert">
        {error}
      </div>
    );
  if (!found) return <p className="contents-note">Counting…</p>;
  if (!found.values.length) return <p className="contents-note">None.</p>;
  // Slips are rare, so they are far down: they come first.
  const slips = found.values.filter((v) => odd.has(v.value));
  const rest = found.values.filter((v) => !odd.has(v.value));
  const shown = all ? rest : rest.slice(0, FIRST_VALUES);
  const line = (v: Value) => (
    <li key={v.value}>
      <button type="button" className="contents-value" title="Find these with a query" onClick={() => onQuery(findQuery(place, element, { attribute, value: v.value }))}>
        <span className="mono">{v.value === "" ? <i>empty</i> : v.value.length >= VALUE_CHARS ? `${v.value}…` : v.value}</span>
        <span className="sum">{v.count.toLocaleString()}</span>
      </button>
      <Perhaps name={odd.get(v.value)} />
    </li>
  );
  return (
    <>
      <ul className="contents-values" aria-label={attribute === undefined ? "Texts" : `Values of @${attribute}`}>
        {slips.map(line)}
        {shown.map(line)}
      </ul>
      {shown.length < rest.length && (
        <button type="button" className="btn ghost small" onClick={() => setAll(true)}>
          Show {rest.length - shown.length} more
        </button>
      )}
      {(all || shown.length === rest.length) && found.values.length < found.distinct && (
        <p className="contents-note">
          The {found.values.length} most used of {found.distinct.toLocaleString()}.
        </p>
      )}
    </>
  );
}
