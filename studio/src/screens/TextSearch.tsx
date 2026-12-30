// The Search page: finds words in the stored texts, best hit first, each
// in the sentence around it, without writing a query. It asks the server
// with `ft:search` and `ft:snippet` (lib/textSearch.ts). A click on a hit
// opens its document at the place found.
import { useCallback, useEffect, useRef, useState } from "react";
import { UrdrError, type Client, type CollectionIndexes } from "@urdr/client";
import { Icon } from "../components/Icon";
import { useContextMenu } from "../components/Menu";
import { ReplaceDialog, type ReplacePlace } from "../components/ReplaceDialog";
import { Select } from "../components/Select";
import type { StoredDocument } from "../lib/storage";
import { countQuery, ELEMENTS, hitsQuery, namedElements, ownQuery, readHit, unitsOf, usesIndex, WHOLE, type Hit, type TextQuery, type Unit } from "../lib/textSearch";

/** Hits shown at first, and how many more each "Show more" adds. */
const PAGE = 50;
const TIMEOUT_MS = 120_000;

const message = (e: unknown) => (e instanceof UrdrError ? e.message.replace(`${e.code}: `, "") : e instanceof Error ? e.message : String(e));

/** A search the address or another page asks for. */
export interface SearchPlace {
  database?: string;
  collection?: string;
  text?: string;
}

interface Found {
  query: TextQuery;
  text: string;
  hits: Hit[];
  /** Whether there are more hits than were asked for. */
  more: boolean;
  total?: number;
  /** Whether an index answered; undefined until the server said. */
  indexed?: boolean;
}

export interface TextSearchProps {
  client: Client;
  /** A search to run, from the search in the title bar or the address. */
  goto?: SearchPlace & { n: number };
  /** Whether the user may change what is stored there. */
  canWrite(database: string, path: string): boolean;
  onLocation(at: SearchPlace): void;
  onOpen(ref: StoredDocument, at: string): void;
  onReveal(ref: StoredDocument): void;
  onQuery(text: string): void;
  onGuide(file: string): void;
}

export function TextSearch({ client, goto, canWrite, onLocation, onOpen, onReveal, onQuery, onGuide }: TextSearchProps) {
  const [databases, setDatabases] = useState<string[]>();
  const [database, setDatabase] = useState("");
  const [indexes, setIndexes] = useState<{ database: string; list: CollectionIndexes[] }>();
  const [collection, setCollection] = useState("");
  const [unitKey, setUnitKey] = useState<string>();
  const [elements, setElements] = useState("");
  const [lemma, setLemma] = useState(false);
  const [text, setText] = useState("");
  const [found, setFound] = useState<Found>();
  const [error, setError] = useState<string>();
  const [running, setRunning] = useState(false);
  const [replacing, setReplacing] = useState<ReplacePlace>();
  const stop = useRef<AbortController | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  const menu = useContextMenu();
  useEffect(() => () => stop.current?.abort(), []);

  useEffect(() => {
    client.listDatabases().then(
      (list) => {
        setDatabases(list);
        setDatabase((d) => d || (list[0] ?? ""));
      },
      (e) => {
        setDatabases([]);
        setError(message(e));
      },
    );
  }, [client]);

  // The collections the user may read, with their full-text indexes.
  useEffect(() => {
    if (!database) return;
    let gone = false;
    client.listIndexes(database).then(
      (list) => !gone && setIndexes({ database, list }),
      (e) => {
        if (gone) return;
        setIndexes({ database, list: [] });
        setError(message(e));
      },
    );
    return () => {
      gone = true;
    };
  }, [client, database]);

  const list = indexes?.database === database ? indexes.list : undefined;
  const units = unitsOf(list ?? [], collection);
  // What the user picked, where this place has it; else its first index,
  // which is fast, or whole documents.
  const unit: Unit | undefined = unitKey === ELEMENTS ? undefined : (units.find((u) => u.key === unitKey) ?? units[0] ?? WHOLE);
  const paths = unit ? unit.paths : namedElements(elements);

  const run = useCallback(
    async (query: TextQuery, words: string, limit = PAGE) => {
      stop.current?.abort();
      const abort = new AbortController();
      stop.current = abort;
      const { signal } = abort;
      setRunning(true);
      setError(undefined);
      if (limit === PAGE) setFound(undefined);
      const options = { variables: { q: words }, timeoutMs: TIMEOUT_MS, signal };
      try {
        // How it runs says whether counting every hit is cheap.
        const indexed = await client.explain(hitsQuery(query, limit + 1), options).then(usesIndex, (e: unknown) => {
          if (signal.aborted) throw e;
          return undefined;
        });
        const { items } = await client.query(hitsQuery(query, limit + 1), { ...options, output: "xml" });
        if (signal.aborted) return;
        const hits = items.flatMap((i) => readHit(i.text()) ?? []);
        const more = hits.length > limit;
        setFound({ query, text: words, hits: hits.slice(0, limit), more, total: more ? undefined : hits.length, indexed });
        if (more && indexed) {
          const [total] = await client.queryJson(countQuery(query), options);
          if (!signal.aborted && typeof total === "number") setFound((f) => (f?.query === query ? { ...f, total } : f));
        }
      } catch (e) {
        if (!signal.aborted) setError(message(e));
      } finally {
        if (stop.current === abort) setRunning(false);
      }
    },
    [client],
  );

  const located = useRef(onLocation);
  located.current = onLocation;
  const [asked, setAsked] = useState<string>();
  const submit = () => {
    const words = text.trim();
    if (!words || !paths) return;
    // Asked before the place's indexes are known: runs once they are.
    if (!list) return setAsked(words);
    located.current({ database, collection, text: words });
    void run({ database, collection, paths, lemma }, words);
  };

  // A search asked for from outside runs once the place's indexes are known.
  const went = useRef(0);
  useEffect(() => {
    if (!goto || goto.n === went.current) return;
    went.current = goto.n;
    if (goto.database) {
      setDatabase(goto.database);
      setCollection(goto.collection ?? "");
    }
    if (goto.text) {
      setText(goto.text);
      setAsked(goto.text);
    } else input.current?.focus();
  }, [goto]);
  useEffect(() => {
    if (!asked || !list) return;
    setAsked(undefined);
    if (text.trim() === asked.trim()) submit();
    // Runs when the search asked for can: `submit` reads the rest.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, list, text]);

  const collections = (list ?? []).map((c) => c.collection);
  const count = found && (found.total !== undefined ? `${found.total.toLocaleString()} ${found.total === 1 ? "hit" : "hits"}` : `More than ${found.hits.length.toLocaleString()} hits`);
  const ref = (h: Hit): StoredDocument => ({ database: h.database, path: h.path });

  return (
    <main className="browse">
      <section className="panel listing text-search" aria-label="Search the texts">
        <form
          className="listing-head"
          role="search"
          onSubmit={(e) => {
            e.preventDefault();
            submit();
          }}
        >
          <div className="search-line">
            <input
              ref={input}
              className="input"
              type="text"
              aria-label="Words to find"
              placeholder="Words to find in the texts"
              value={text}
              autoFocus
              spellCheck={false}
              onChange={(e) => setText(e.target.value)}
            />
            {running ? (
              <button type="button" className="btn form" onClick={() => (stop.current?.abort(), setRunning(false))}>
                Stop
              </button>
            ) : (
              <button type="submit" className="btn form primary" disabled={!text.trim() || !paths}>
                Search
              </button>
            )}
          </div>
          <div className="search-where">
            <Select
              variant="quiet"
              prefix="Database"
              label="Database"
              value={database}
              options={(databases ?? []).map((d) => ({ value: d, label: d }))}
              placeholder={databases ? "None" : "Loading…"}
              onChange={(d) => {
                setDatabase(d);
                setCollection("");
              }}
            />
            <Select
              variant="quiet"
              prefix="Collection"
              label="Collection"
              value={collection}
              options={[{ value: "", label: "All" }, ...collections.map((c) => ({ value: c, label: c }))]}
              onChange={setCollection}
            />
            <Select
              variant="quiet"
              prefix="Each hit is in"
              label="Each hit is in"
              value={unit ? unit.key : ELEMENTS}
              options={[...units.map((u) => ({ value: u.key, label: u.label })), { value: ELEMENTS, label: "Elements I name" }]}
              onChange={setUnitKey}
            />
            {!unit && (
              <input
                className="input small mono"
                aria-label="Element names"
                placeholder="p, head, note"
                value={elements}
                autoFocus
                spellCheck={false}
                autoCapitalize="off"
                onChange={(e) => setElements(e.target.value)}
              />
            )}
            <label className="check" title="Finds nebe, nebi and nebesa for one another. Works for Czech and Latin text.">
              <input type="checkbox" checked={lemma} onChange={(e) => setLemma(e.target.checked)} />
              <span>All forms of a word</span>
            </label>
            {!!database && canWrite(database, collection) && (
              <button type="button" className="btn ghost small to-replace" onClick={() => setReplacing({ database, collection, find: text.trim().replace(/^"([^"]*)"$/, "$1") })}>
                Find and replace…
              </button>
            )}
          </div>
        </form>
        <div className="table-wrap hits-wrap">
          {error && (
            <div className="notice error" role="alert">
              {error}
            </div>
          )}
          {databases?.length === 0 && !error && <div className="placeholder">There are no databases you may read.</div>}
          {!found && !error && !running && !!databases?.length && (
            <div className="placeholder">
              <p>
                <b>sea storm</b> finds both words, <b>"open sea"</b> the words next to each other, <b>harb*</b> words that start so, <b>harbuor~</b> words
                spelled nearly so, and <b>sea OR ocean</b> either one.
              </p>
              <button type="button" className="btn" onClick={() => onGuide("full-text.md")}>
                More ways to search
              </button>
            </div>
          )}
          {running && !found && (
            <div className="placeholder" role="status">
              Searching…
            </div>
          )}
          {found && (
            <>
              <div className="found-head" role="status">
                {found.hits.length ? count : "Nothing found"}
                {found.indexed === false && (
                  <span className="slow"> · No full-text index covers this search, so every document was read. On a big collection, an index makes it fast.</span>
                )}
                {found.indexed === false && (
                  <button type="button" className="btn ghost small" onClick={() => onGuide("full-text.md")}>
                    About indexes
                  </button>
                )}
                <button type="button" className="btn ghost small as-query" onClick={() => onQuery(ownQuery(found.query, found.text))}>
                  Open as a query
                </button>
              </div>
              <ol className="hits" aria-label="Hits">
                {found.hits.map((h, i) => (
                  <li
                    key={i}
                    className="hit"
                    onClick={() => window.getSelection()?.isCollapsed !== false && onOpen(ref(h), h.at)}
                    onContextMenu={(e) =>
                      menu.open(e, h.path, [
                        { label: "Open at the hit", onSelect: () => onOpen(ref(h), h.at) },
                        { label: "Show in Browse", onSelect: () => onReveal(ref(h)) },
                        { label: "Copy path", onSelect: () => void navigator.clipboard?.writeText(`${h.database}/${h.path}`) },
                      ])
                    }
                  >
                    <button type="button" className="cell-name mono">
                      <Icon name="xml" size={14} />
                      <span>
                        {h.database}/{h.path}
                      </span>
                    </button>
                    <span className="meta">{[found.query.paths === WHOLE.paths ? "" : h.name, h.place].filter(Boolean).join(" · ")}</span>
                    <p>{h.parts.map((p, n) => (p.mark ? <mark key={n}>{p.text}</mark> : p.text))}</p>
                  </li>
                ))}
              </ol>
              {found.more && (
                <button type="button" className="btn" disabled={running} onClick={() => void run(found.query, found.text, found.hits.length + PAGE)}>
                  {running ? "Searching…" : "Show more"}
                </button>
              )}
            </>
          )}
        </div>
      </section>
      {menu.menu}
      {replacing && (
        <ReplaceDialog
          client={client}
          place={replacing}
          onClose={() => setReplacing(undefined)}
          onOpen={(ref) => {
            setReplacing(undefined);
            onOpen(ref, "");
          }}
        />
      )}
    </main>
  );
}
