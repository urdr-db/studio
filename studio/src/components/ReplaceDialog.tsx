// Find and replace in a collection's documents: what to look for and
// where, every place found with what it becomes, and then all of them
// saved at once (`lib/replace.ts`). Opened from a collection's menu in
// Browse and from the Search page. Nothing is stored before Replace.
import { useEffect, useMemo, useRef, useState } from "react";
import { UrdrError, type Client, type DocumentRef } from "@urdr/client";
import { Dialog } from "./Dialog";
import { Icon } from "./Icon";
import { announce, NotReplaced, putBack, saveChanges, type Kept } from "../lib/replace";
import { documentsQuery, MOST_MATCHES, pattern, replaced, wordToAsk, type FindQuery, type Match, type Where } from "../lib/replaceFind";

export interface ReplacePlace {
  database: string;
  /** Empty for the whole database. */
  collection: string;
  /** What to look for at first. */
  find?: string;
}

/** Documents read at the same time. */
const AT_ONCE = 4;
/** Places listed for one document, and documents listed, before "more". */
const PLACES = 5;
const DOCUMENTS = 100;
/** One document may keep a regular expression busy this long. */
const SLOWEST_MS = 20_000;
const TIMEOUT_MS = 120_000;
/** What undoing may keep in memory, in characters. */
const KEEP = 100_000_000;

const WHERE: { value: Where; label: string; title: string }[] = [
  { value: "text", label: "Text", title: "What stands between the tags. Tags and attributes stay as they are." },
  { value: "attributes", label: "Attribute values", title: 'Such as the "b" in rend="b". The text and the names stay as they are.' },
  { value: "source", label: "Whole XML", title: "The source as it is written: tags, attributes, comments and text." },
];

const message = (e: unknown) => (e instanceof UrdrError ? e.message.replace(`${e.code}: `, "") : e instanceof Error ? e.message : String(e));
const count = (n: number, one: string, more = `${one}s`) => `${n.toLocaleString()} ${n === 1 ? one : more}`;
const ofPlaces = (n: number) => count(n, "place");
const ofDocuments = (n: number) => count(n, "document");

interface FoundIn {
  path: string;
  version: string;
  matches: Match[];
}

interface Search {
  query: FindQuery;
  /** Documents under the place, to read, and read. */
  all?: number;
  toRead: number;
  read: number;
  found: FoundIn[];
  state: "running" | "done" | "stopped" | "too many";
}

/** Finds places in a worker, one text at a time; `close` ends it, also
 * in the middle of a text. */
function finder() {
  let worker: Worker | undefined;
  let turn: Promise<unknown> = Promise.resolve();
  let closed = false;
  /** Gives up on the text being looked through. */
  let giveUp: (() => void) | undefined;
  const one = (text: string, query: FindQuery) =>
    new Promise<Match[]>((resolve, reject) => {
      if (closed) return reject(new Error("The search was stopped."));
      const w = (worker ??= new Worker(new URL("../lib/replaceWorker.ts", import.meta.url), { type: "module" }));
      const end = (f: () => void) => {
        clearTimeout(timer);
        w.onmessage = w.onerror = null;
        giveUp = undefined;
        f();
      };
      giveUp = () => end(() => reject(new Error("The search was stopped.")));
      const timer = setTimeout(
        () =>
          end(() => {
            w.terminate();
            worker = undefined;
            reject(new Error("The regular expression takes too long on this document. Try a simpler one."));
          }),
        SLOWEST_MS,
      );
      w.onmessage = (e: MessageEvent<{ matches: Match[]; error?: string }>) => end(() => (e.data.error === undefined ? resolve(e.data.matches) : reject(new Error(e.data.error))));
      w.onerror = (e) => end(() => reject(new Error(e.message || "The search could not start.")));
      w.postMessage({ text, query, most: MOST_MATCHES });
    });
  return {
    find(text: string, query: FindQuery): Promise<Match[]> {
      const mine = turn.then(() => one(text, query));
      turn = mine.catch(() => undefined);
      return mine;
    },
    close() {
      closed = true;
      worker?.terminate();
      giveUp?.();
    },
  };
}

const placeKey = (path: string, m: Match) => `${path}\n${m.from}`;

export function ReplaceDialog({ client, place, onOpen, onClose }: { client: Client; place: ReplacePlace; onOpen(ref: DocumentRef): void; onClose(): void }) {
  const [query, setQuery] = useState<FindQuery>({ find: place.find ?? "", where: "text", matchCase: false, wholeWord: false, regexp: false });
  const [replacement, setReplacement] = useState("");
  const [search, setSearch] = useState<Search>();
  const [error, setError] = useState<string>();
  /** Documents and places left out of the replace. */
  const [without, setWithout] = useState<ReadonlySet<string>>(new Set());
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const [listed, setListed] = useState(DOCUMENTS);
  const [saving, setSaving] = useState<{ done: number; of: number; back: boolean }>();
  const [result, setResult] = useState<{ text: string; kept?: Kept[] }>();
  const stop = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => stop.current?.abort(), []);

  const where = [place.database, place.collection].filter(Boolean).join("/");
  const running = search?.state === "running";

  /** What is looked for changed: what was found no longer counts. */
  const change = (q: Partial<FindQuery>) => {
    stop.current?.abort();
    setQuery((was) => ({ ...was, ...q }));
    setSearch(undefined);
    setError(undefined);
    setResult(undefined);
  };

  const find = async () => {
    stop.current?.abort();
    setError(undefined);
    setResult(undefined);
    setSearch(undefined);
    setWithout(new Set());
    setUnfolded(new Set());
    setListed(DOCUMENTS);
    try {
      pattern(query);
    } catch (e) {
      return setError(`This is not a regular expression: ${message(e).replace(/^Invalid regular expression: /, "")}`);
    }
    const abort = new AbortController();
    stop.current = abort;
    const { signal } = abort;
    const s: Search = { query, toRead: 0, read: 0, found: [], state: "running" };
    const show = () => stop.current === abort && setSearch({ ...s, found: [...s.found].sort((a, b) => (a.path < b.path ? -1 : 1)) });
    show();
    const { find: findIn, close } = finder();
    signal.addEventListener("abort", close);
    // Read again at most ten times a second, however fast documents come.
    const timer = setInterval(show, 100);
    try {
      const word = wordToAsk(query);
      const [all, ...uris] = (await client.queryJson(documentsQuery(query), {
        variables: { place: where, ...(word === undefined ? {} : { word }) },
        timeoutMs: TIMEOUT_MS,
        signal,
      })) as [number, ...string[]];
      s.all = all;
      s.toRead = uris.length;
      let next = 0;
      let places = 0;
      const reader = async () => {
        while (next < uris.length && !signal.aborted && s.state === "running") {
          const path = uris[next++]!.split("/").slice(2).join("/");
          const { text, version } = await client.retrieveDocumentTextVersioned(place.database, path);
          if (signal.aborted) return;
          const matches = await findIn(text, query).catch((e: unknown) => {
            throw new Error(`${path}: ${message(e)}`);
          });
          s.read++;
          places += matches.length;
          if (matches.length) s.found.push({ path, version, matches });
          if (places > MOST_MATCHES) s.state = "too many";
        }
      };
      await Promise.all(Array.from({ length: AT_ONCE }, reader));
      if (s.state === "running") s.state = signal.aborted ? "stopped" : "done";
    } catch (e) {
      s.state = "stopped";
      if (!signal.aborted) {
        abort.abort();
        if (stop.current === abort) setError(message(e));
      }
    } finally {
      clearInterval(timer);
      close();
      show();
    }
  };

  /** The changes: the places not left out, where something changes. */
  const chosen = useMemo(
    () =>
      (search?.found ?? []).flatMap((d) => {
        if (without.has(d.path)) return [];
        const edits = d.matches
          .filter((m) => !without.has(placeKey(d.path, m)))
          .map((m) => ({ from: m.from, to: m.to, raw: m.raw, insert: replaced(m, replacement, search!.query.regexp) }))
          .filter((e) => e.insert !== e.raw);
        return edits.length ? [{ path: d.path, version: d.version, edits }] : [];
      }),
    [search, without, replacement],
  );
  const places = chosen.reduce((n, c) => n + c.edits.length, 0);
  const total = (search?.found ?? []).reduce((n, d) => n + d.matches.length, 0);

  const toggle = (set: ReadonlySet<string>, key: string) => {
    const copy = new Set(set);
    if (!copy.delete(key)) copy.add(key);
    return copy;
  };

  /** Saves, or puts back, and says how it went. */
  const store = async (of: number, back: boolean, run: (signal: AbortSignal, onDone: (n: number) => void) => Promise<Kept[]>, done: (kept: Kept[]) => { text: string; kept?: Kept[] }) => {
    const abort = new AbortController();
    stop.current = abort;
    setError(undefined);
    setSaving({ done: 0, of, back });
    try {
      const kept = await run(abort.signal, (n) => setSaving({ done: n, of, back }));
      announce({ database: place.database, paths: kept.map((k) => k.path) });
      setSearch(undefined);
      setResult(done(kept));
    } catch (e) {
      const at = e instanceof NotReplaced ? e.path : undefined;
      setError(at ? `Nothing was changed, because of ${at}: ${message(e)}. ${back ? "" : "Leave it out, or find again."}`.trim() : message(e));
    } finally {
      setSaving(undefined);
    }
  };
  const replaceAll = () =>
    store(
      chosen.length,
      false,
      (signal, onDone) => saveChanges(client, place.database, chosen, signal, onDone),
      (kept) => ({ text: `Replaced ${ofPlaces(places)} in ${ofDocuments(chosen.length)}.`, kept: kept.reduce((n, k) => n + k.before.length, 0) <= KEEP ? kept : undefined }),
    );
  const undo = (kept: Kept[]) =>
    store(
      kept.length,
      true,
      (signal, onDone) => putBack(client, place.database, kept, signal, onDone),
      () => ({ text: `Put back ${ofDocuments(kept.length)} as ${kept.length === 1 ? "it was" : "they were"}.` }),
    );

  const summary = () => {
    if (!search) return "";
    if (search.state === "running") return search.all === undefined ? "Finding documents…" : `Read ${search.read.toLocaleString()} of ${ofDocuments(search.toRead)} · ${ofPlaces(total)} so far`;
    if (search.state === "too many") return `More than ${ofPlaces(MOST_MATCHES)}. Look for something longer, or in a smaller collection.`;
    if (search.state === "stopped") return `Stopped after ${search.read.toLocaleString()} of ${ofDocuments(search.toRead)}. Only a search that finished can replace.`;
    return total ? `${ofPlaces(total)} in ${ofDocuments(search.found.length)}, of ${(search.all ?? 0).toLocaleString()} here` : `Nothing found in ${ofDocuments(search.all ?? 0)}`;
  };

  return (
    <Dialog title="Find and replace" lead={<>In every document in <span className="mono">{where}</span> and its sub-collections. Nothing is saved until you press Replace.</>} size="full" held onClose={onClose}>
      <form
        className="replace-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (query.find && !saving) void find();
        }}
      >
        <div className="replace-fields">
          <input className="input" aria-label="Find" placeholder="Find" value={query.find} spellCheck={false} autoCapitalize="off" disabled={!!saving} onChange={(e) => change({ find: e.target.value })} />
          <input
            className="input"
            aria-label="Replace with"
            placeholder="Replace with"
            value={replacement}
            spellCheck={false}
            autoCapitalize="off"
            disabled={!!saving}
            onChange={(e) => setReplacement(e.target.value)}
          />
          {/* Two buttons, not one that changes: a click on Stop would submit
              the form by the button it turns into. */}
          {running ? (
            <button key="stop" type="button" className="btn form" onClick={() => stop.current?.abort()}>
              Stop
            </button>
          ) : (
            <button key="find" type="submit" className="btn form" disabled={!query.find || !!saving}>
              Find
            </button>
          )}
        </div>
        <div className="replace-options">
          <div className="segmented" role="radiogroup" aria-label="Look in">
            {WHERE.map((w) => (
              <button key={w.value} type="button" role="radio" aria-checked={query.where === w.value} title={w.title} disabled={!!saving} onClick={() => query.where !== w.value && change({ where: w.value })}>
                {w.label}
              </button>
            ))}
          </div>
          <label className="check">
            <input type="checkbox" checked={query.matchCase} disabled={!!saving} onChange={(e) => change({ matchCase: e.target.checked })} />
            <span>Match case</span>
          </label>
          <label className="check">
            <input type="checkbox" checked={query.wholeWord} disabled={!!saving} onChange={(e) => change({ wholeWord: e.target.checked })} />
            <span>Whole word</span>
          </label>
          <label className="check" title="In the replacement, $1 stands for what the first group found, and $& for the whole match.">
            <input type="checkbox" checked={query.regexp} disabled={!!saving} onChange={(e) => change({ regexp: e.target.checked })} />
            <span>Regular expression</span>
          </label>
        </div>
      </form>
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      {result && (
        <div className="notice ok replace-done" role="status">
          <span>{result.text}</span>
          {result.kept && (
            <button type="button" className="btn" disabled={!!saving} onClick={() => void undo(result.kept!)}>
              Undo
            </button>
          )}
        </div>
      )}
      <div className="replace-found">
        {!search && !result && (
          <div className="placeholder">
            {query.where === "text"
              ? "Finds words in the text between the tags. A word with a tag inside it, such as a line break, is not found."
              : query.where === "attributes"
                ? "Finds what attributes hold, in every element. Namespace declarations are left alone."
                : "Finds anything in the XML as it is written. A change that would break a document's tags is refused."}
          </div>
        )}
        {search && (
          <ul className="replace-documents" aria-label="Places found">
            {search.found.slice(0, listed).map((d) => {
              const out = without.has(d.path);
              const shown = unfolded.has(d.path) ? d.matches : d.matches.slice(0, PLACES);
              return (
                <li key={d.path}>
                  <div className="replace-document">
                    <label className="check">
                      <input type="checkbox" aria-label={d.path} checked={!out} disabled={!!saving} onChange={() => setWithout((w) => toggle(w, d.path))} />
                      <Icon name="xml" size={14} />
                      <span className="mono">{d.path}</span>
                    </label>
                    <span className="hint">{ofPlaces(d.matches.length)}</span>
                    <button type="button" className="btn ghost small" title="Closes this and opens the document in the editor" disabled={!!saving} onClick={() => onOpen({ database: place.database, path: d.path })}>
                      Open
                    </button>
                  </div>
                  <ul>
                    {shown.map((m) => {
                      const key = placeKey(d.path, m);
                      const off = out || without.has(key);
                      return (
                        <li key={m.from}>
                          <label className={off ? "check replace-place off" : "check replace-place"}>
                            <input type="checkbox" aria-label={`Line ${m.line}`} checked={!off} disabled={out || !!saving} onChange={() => setWithout((w) => toggle(w, key))} />
                            <span className="line">{m.line}</span>
                            <span className="text mono">
                              <span className="before">
                                <bdi>{m.before}</bdi>
                              </span>
                              <span className="after">
                                <del>{m.raw.replace(/\s+/g, " ")}</del>
                                {!off && <ins>{replaced(m, replacement, search.query.regexp)}</ins>}
                                {m.after}
                              </span>
                            </span>
                          </label>
                        </li>
                      );
                    })}
                  </ul>
                  {d.matches.length > shown.length && (
                    <button type="button" className="btn ghost small" onClick={() => setUnfolded((u) => toggle(u, d.path))}>
                      Show {ofPlaces(d.matches.length - shown.length)} more
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {search && search.found.length > listed && (
          <button type="button" className="btn" onClick={() => setListed((n) => n + DOCUMENTS)}>
            Show more of the {ofDocuments(search.found.length)}
          </button>
        )}
      </div>
      <div className="buttons">
        <div className="buttons-aside" role="status">
          {saving ? `${saving.back ? "Putting back" : "Saving"} ${saving.done.toLocaleString()} of ${ofDocuments(saving.of)}…` : summary()}
        </div>
        <button type="button" className="btn form" onClick={saving ? () => stop.current?.abort() : onClose}>
          {saving ? "Stop" : "Close"}
        </button>
        <button type="button" className="btn form primary" disabled={!!saving || search?.state !== "done" || !places} onClick={() => void replaceAll()}>
          {places && search?.state === "done" ? (replacement ? `Replace ${ofPlaces(places)}` : `Delete ${ofPlaces(places)}`) : "Replace"}
        </button>
      </div>
    </Dialog>
  );
}
