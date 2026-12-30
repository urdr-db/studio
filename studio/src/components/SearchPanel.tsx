// The Search panel beside the editor, as in a code editor: finds a word in
// the open project's files, one of its folders, or, while connected, the
// documents of a database or collection. Places are listed by file; a click
// opens one in the editor. The same panel replaces them, one, a file's or
// all, and can put the last replace back.
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { UrdrError, type Client } from "@urdr/client";
import { ConfirmDialog } from "./Dialog";
import { Icon } from "./Icon";
import { Select, type SelectOption } from "./Select";
import { findAgain, runFind, storedSource, type FindSource, type FoundIn, type Search } from "../lib/findRun";
import { fileKind, listEntries, nameOf, onProjects, parentOf, within, type Project } from "../lib/projects";
import { announce, NotReplaced, putBack, saveChanges, type Kept } from "../lib/replace";
import { MOST_MATCHES, pattern, replaced, reversed, type Change, type FindQuery, type Match, type Where } from "../lib/replaceFind";

/** A search asked for from another page, such as a collection's menu. */
export interface SearchRequest {
  /** Undefined to look where the panel looked last. */
  database?: string;
  collection?: string;
  find?: string;
  replace?: boolean;
  n: number;
}

export interface SearchPanelProps {
  project?: Project;
  client?: Client;
  canWrite(database: string, path: string): boolean;
  request?: SearchRequest;
  /** A project file's text as it is now, in its tab if it is open. */
  readFile(path: string): Promise<string | undefined>;
  /** Changes project files, all or none, in their tabs if they are open. */
  changeFiles(changes: Change[]): Promise<void>;
  /** Shows a place in the editor. */
  onShow(at: { database?: string; path: string }, from: number, to: number): void;
}

/** Files listed, and places in one, before "more". */
const FILES = 100;
const PLACES = 50;
/** How much of a line stands before the place, so that it stays in sight. */
const BEFORE = 14;
/** Typing is over after this long, and a project searched. */
const TYPED_MS = 250;
/** What undoing a stored replace may keep in memory, in characters. */
const KEEP = 100_000_000;

const PROJECT = "project";
const folderKey = (path: string) => `folder:${path}`;
const databaseKey = (name: string) => `database:${name}`;

const WHERE: Record<Where, string> = { source: "Everything", text: "Text between tags", attributes: "Attribute values" };

const message = (e: unknown) => (e instanceof UrdrError ? e.message.replace(`${e.code}: `, "") : e instanceof Error ? e.message : String(e));
const count = (n: number, one: string) => `${n.toLocaleString()} ${one}${n === 1 ? "" : "s"}`;
const placeKey = (path: string, m: Match) => `${path}\n${m.from}`;

export function SearchPanel({ project, client, canWrite, request, readFile, changeFiles, onShow }: SearchPanelProps) {
  const [find, setFind] = useState("");
  const [options, setOptions] = useState({ matchCase: false, wholeWord: false, regexp: false });
  const [replacement, setReplacement] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [scope, setScope] = useState<string>();
  const [collection, setCollection] = useState("");
  /** Files are looked through whole, documents in their text, until the
   * user says otherwise. */
  const [inFiles, setInFiles] = useState<Where>("source");
  const [inDocuments, setInDocuments] = useState<Where>("text");
  const [folders, setFolders] = useState<string[]>([]);
  const [databases, setDatabases] = useState<string[]>([]);
  const [collections, setCollections] = useState<{ database: string; list: string[] }>();
  const [search, setSearch] = useState<Search>();
  const [error, setError] = useState<string>();
  /** Files and places taken off the list. */
  const [without, setWithout] = useState<ReadonlySet<string>>(new Set());
  const [folded, setFolded] = useState<ReadonlySet<string>>(new Set());
  const [unfolded, setUnfolded] = useState<ReadonlySet<string>>(new Set());
  const [listed, setListed] = useState(FILES);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState<string>();
  const [result, setResult] = useState<{ text: string; undo?: () => Promise<void> }>();
  const stop = useRef<AbortController | undefined>(undefined);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => stop.current?.abort(), []);

  // ---------- where to look ----------

  useEffect(() => {
    if (!project) return setFolders([]);
    let live = true;
    const load = () =>
      void listEntries(project).then(
        (e) => {
          const all = new Set(e.folders);
          for (const p of [...e.folders, ...e.files.map((f) => f.path)]) for (let up = parentOf(p); up; up = parentOf(up)) all.add(up);
          if (live) setFolders([...all].sort());
        },
        () => undefined,
      );
    load();
    const off = onProjects(load);
    return () => {
      live = false;
      off();
    };
  }, [project]);
  useEffect(() => {
    if (!client) return setDatabases([]);
    let live = true;
    client.listDatabases().then((l) => live && setDatabases(l), () => undefined);
    return () => {
      live = false;
    };
  }, [client]);

  const places: SelectOption<string>[] = [
    ...(project ? [{ value: PROJECT, label: project.name }, ...folders.map((f) => ({ value: folderKey(f), label: f, group: "Folders" }))] : []),
    ...databases.map((d) => ({ value: databaseKey(d), label: d, group: "Databases" })),
  ];
  // The place picked, while it is there; else the project.
  const at = places.some((p) => p.value === scope) ? scope! : places[0]?.value;
  const database = at?.startsWith("database:") ? at.slice("database:".length) : undefined;
  const folder = at?.startsWith("folder:") ? at.slice("folder:".length) : "";
  useEffect(() => {
    if (!client || !database) return;
    let live = true;
    client.listIndexes(database).then((l) => live && setCollections({ database, list: l.map((c) => c.collection).filter(Boolean) }), () => undefined);
    return () => {
      live = false;
    };
  }, [client, database]);

  const where = database === undefined ? inFiles : inDocuments;
  const query = useMemo<FindQuery>(() => ({ find, where, ...options }), [find, where, options]);
  const writable = database === undefined || canWrite(database, collection);
  const noun = database === undefined ? "file" : "document";

  const projectNow = useRef({ project, readFile });
  projectNow.current = { project, readFile };
  const projectId = project?.id;
  const source = useMemo<FindSource | undefined>(() => {
    if (database !== undefined) return client && storedSource(client, database, collection);
    if (projectId === undefined) return undefined;
    return {
      async list(q) {
        const files = (await listEntries(projectNow.current.project!)).files.map((f) => f.path).filter((p) => !folder || within(p, folder));
        // A query has no text between tags, nor attributes to look at.
        const fit = q.where === "source" ? files : files.filter((p) => ["xml", "xslt"].includes(fileKind(p)));
        return { all: files.length, paths: fit };
      },
      async read(path) {
        const text = await projectNow.current.readFile(path);
        return text === undefined ? undefined : { text, version: "" };
      },
    };
  }, [client, database, collection, projectId, folder]);

  // ---------- searching ----------

  /** Searches; `again` keeps the list as it is until the new one is there. */
  const run = useCallback(
    async (again = false) => {
      stop.current?.abort();
      const abort = new AbortController();
      stop.current = abort;
      setError(undefined);
      if (!again) {
        setSearch(undefined);
        setWithout(new Set());
        setFolded(new Set());
        setUnfolded(new Set());
        setListed(FILES);
      }
      if (!query.find || !source) return;
      try {
        pattern(query);
      } catch (e) {
        setSearch(undefined);
        return setError(`This is not a regular expression: ${message(e).replace(/^Invalid regular expression: /, "")}`);
      }
      const show = (s: Search) => stop.current === abort && setSearch(s);
      try {
        const done = await runFind(source, query, abort.signal, again ? () => undefined : show);
        if (!again || done.state !== "stopped") show(done);
      } catch (e) {
        if (stop.current !== abort) return;
        setSearch(undefined);
        setError(message(e));
      }
    },
    [query, source],
  );

  // A project is searched as one types; a database when asked, by Enter,
  // since the server reads every document for it.
  const live = database === undefined;
  const runNow = useRef(run);
  runNow.current = run;
  useEffect(() => {
    stop.current?.abort();
    setSearch(undefined);
    setError(undefined);
    setResult(undefined);
    if (!live) return;
    const timer = setTimeout(() => void run(), TYPED_MS);
    return () => clearTimeout(timer);
  }, [run, live]);
  // The project's files changed: the list follows.
  const listedNow = useRef(false);
  listedNow.current = live && search?.state === "done";
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const off = onProjects(() => {
      clearTimeout(timer);
      timer = setTimeout(() => listedNow.current && void runNow.current(true), 600);
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  }, []);

  // A search asked for elsewhere.
  const went = useRef(0);
  const toSelect = useRef(false);
  useLayoutEffect(() => {
    if (!request || request.n === went.current) return;
    went.current = request.n;
    if (request.database !== undefined) {
      setScope(databaseKey(request.database));
      setCollection(request.collection ?? "");
      setDatabases((d) => (d.includes(request.database!) ? d : [...d, request.database!]));
    }
    if (request.find) setFind(request.find);
    if (request.replace) setReplacing(true);
    input.current?.focus();
    input.current?.select();
    toSelect.current = true;
  }, [request]);
  // Selected again once the new text is in the field, before the next key.
  useLayoutEffect(() => {
    if (!toSelect.current) return;
    toSelect.current = false;
    input.current?.select();
  });

  const files = useMemo(
    () =>
      (search?.found ?? []).flatMap((f): FoundIn[] => {
        if (without.has(f.path)) return [];
        const matches = without.size ? f.matches.filter((m) => !without.has(placeKey(f.path, m))) : f.matches;
        return matches.length ? [{ ...f, matches }] : [];
      }),
    [search, without],
  );
  const total = files.reduce((n, f) => n + f.matches.length, 0);

  // ---------- replacing ----------

  const changesOf = (of: FoundIn[]): Change[] =>
    of.flatMap((f) => {
      const edits = f.matches.map((m) => ({ from: m.from, to: m.to, raw: m.raw, insert: replaced(m, replacement, query.regexp) })).filter((e) => e.insert !== e.raw);
      return edits.length ? [{ path: f.path, version: f.version, edits }] : [];
    });

  /** Runs a replace or its undoing, and says why nothing was changed. */
  const store = async (doing: string, act: (signal: AbortSignal) => Promise<void>): Promise<boolean> => {
    const abort = new AbortController();
    stop.current?.abort();
    stop.current = abort;
    setError(undefined);
    setBusy(doing);
    try {
      await act(abort.signal);
      return true;
    } catch (e) {
      const path = e instanceof NotReplaced ? e.path : undefined;
      setError(path ? `Nothing was changed, because of ${path}: ${message(e)}.` : message(e));
      return false;
    } finally {
      setBusy(undefined);
    }
  };

  const replaceIn = async (of: FoundIn[], all: boolean) => {
    const changes = changesOf(of);
    if (!changes.length) return;
    const done = changes.reduce((n, c) => n + c.edits.length, 0);
    const text = `Replaced ${count(done, "place")} in ${count(changes.length, noun)}.`;
    let undo: (() => Promise<void>) | undefined;
    const back = `Put back ${count(changes.length, noun)}.`;
    const ok = await store("Replacing…", async (signal) => {
      if (database === undefined) {
        await changeFiles(changes);
        undo = () => changeFiles(changes.map((c) => ({ ...c, edits: reversed(c.edits) })));
        return;
      }
      const kept: Kept[] = await saveChanges(client!, database, changes, signal, (n) => setBusy(`Saving ${n.toLocaleString()} of ${changes.length.toLocaleString()}…`));
      announce({ database, paths: kept.map((k) => k.path) });
      if (kept.reduce((n, k) => n + k.before.length, 0) <= KEEP)
        undo = async () => {
          await putBack(client!, database, kept, new AbortController().signal, () => undefined);
          announce({ database, paths: kept.map((k) => k.path) });
        };
    });
    if (!ok) return;
    setResult({
      text,
      undo:
        undo &&
        (async () => {
          if (!(await store("Putting back…", undo!))) return;
          setResult({ text: back });
          if (live) void run(true);
          else setSearch(undefined);
        }),
    });
    if (all) return live ? void run(true) : setSearch(undefined);
    // Only these files' places moved, and those left out with them.
    setWithout((w) => {
      const moved = new Set(w);
      for (const c of changes) for (const key of w) {
        if (!key.startsWith(`${c.path}\n`)) continue;
        const from = Number(key.slice(c.path.length + 1));
        moved.delete(key);
        moved.add(`${c.path}\n${c.edits.reduce((n, e) => (e.from < from ? n + e.insert.length - (e.to - e.from) : n), from)}`);
      }
      return moved;
    });
    const again = await Promise.all(changes.map((c) => findAgain(source!, c.path, query).catch(() => undefined)));
    setSearch((s) => s && { ...s, found: s.found.flatMap((f) => (changes.some((c) => c.path === f.path) ? (again.find((a) => a?.path === f.path) ?? []) : f)) });
  };

  const toggle = (set: ReadonlySet<string>, key: string) => {
    const copy = new Set(set);
    if (!copy.delete(key)) copy.add(key);
    return copy;
  };
  const summary = () => {
    if (!search) return "";
    if (search.state === "running") return search.all === undefined ? "Searching…" : `Read ${search.read.toLocaleString()} of ${search.toRead.toLocaleString()} · ${count(total, "place")}`;
    if (search.state === "too many") return `More than ${count(MOST_MATCHES, "place")}. Look for something longer, or in fewer ${noun}s.`;
    if (search.state === "stopped") return "Stopped before the end, so nothing can be replaced.";
    return total ? `${count(total, "place")} in ${count(files.length, noun)}` : `Nothing found in ${count(search.toRead, noun)}`;
  };
  const running = search?.state === "running";
  const canReplace = replacing && writable && search?.state === "done" && !busy;

  const option = (key: keyof typeof options, sign: string, label: string) => (
    <button type="button" className="find-option mono" aria-label={label} title={label} aria-pressed={options[key]} onClick={() => setOptions((o) => ({ ...o, [key]: !o[key] }))}>
      {sign}
    </button>
  );

  if (!places.length) return <div className="search-panel empty">{client ? "There is nothing here to search." : "Open a project to search its files."}</div>;

  return (
    <section className="search-panel" aria-label="Search and replace">
      <form
        className="search-fields"
        onSubmit={(e) => e.preventDefault()}
        // Two fields and no button to send them, so the form does not send itself.
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !(e.target instanceof HTMLInputElement) || e.nativeEvent.isComposing) return;
          e.preventDefault();
          if (!busy) void run();
        }}
      >
        <button type="button" className="btn ghost icon replace-toggle" aria-label="Replace" title={replacing ? "Hide replace" : "Show replace"} aria-expanded={replacing} disabled={!writable} onClick={() => setReplacing((r) => !r)}>
          <Icon name={replacing && writable ? "chevd" : "chev"} size={12} />
        </button>
        <div className="search-inputs">
          <div className="find-box">
            <input ref={input} className="input small" aria-label="Find" placeholder="Find" value={find} spellCheck={false} autoCapitalize="off" disabled={!!busy} onChange={(e) => setFind(e.target.value)} />
            <span className="find-options">
              {option("matchCase", "Aa", "Match case")}
              {option("wholeWord", "ab", "Whole word")}
              {option("regexp", ".*", "Regular expression")}
            </span>
          </div>
          {replacing && writable && (
            <input
              className="input small"
              aria-label="Replace with"
              placeholder="Replace with"
              title={options.regexp ? "$1 stands for what the first group found, $& for the whole match" : undefined}
              value={replacement}
              spellCheck={false}
              autoCapitalize="off"
              disabled={!!busy}
              onChange={(e) => setReplacement(e.target.value)}
            />
          )}
        </div>
      </form>
      <div className="search-scope">
        <Select
          variant="quiet"
          prefix="In"
          label="Search in"
          value={at!}
          options={places}
          onChange={(v) => {
            setScope(v);
            setCollection("");
          }}
        />
        {database !== undefined && (
          <Select
            variant="quiet"
            prefix="Collection"
            label="Collection to search"
            value={collection}
            options={[{ value: "", label: "All" }, ...[...new Set([...(collections?.database === database ? collections.list : []), ...(collection ? [collection] : [])])].sort().map((c) => ({ value: c, label: c }))]}
            onChange={setCollection}
          />
        )}
        <Select variant="quiet" prefix="Look at" label="Look at" value={where} options={(database === undefined ? (["source", "text", "attributes"] as const) : (["text", "attributes", "source"] as const)).map((w) => ({ value: w, label: WHERE[w] }))} onChange={database === undefined ? setInFiles : setInDocuments} />
      </div>
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      {result && (
        <div className="notice ok search-done" role="status">
          <span>{result.text}</span>
          {result.undo && (
            <button type="button" className="btn small" disabled={!!busy} onClick={() => void result.undo!()}>
              Undo
            </button>
          )}
        </div>
      )}
      <div className="search-summary">
        <span role="status" aria-label="Search status">
          {busy ?? (search ? summary() : !live && find && !error && !result ? "Press Enter to search." : "")}
        </span>
        {(running || (busy && !live)) && (
          <button type="button" className="btn ghost small" onClick={() => stop.current?.abort()}>
            Stop
          </button>
        )}
        {canReplace && total > 0 && (
          <button type="button" className="btn small" onClick={() => setAsking(true)}>
            Replace all
          </button>
        )}
      </div>
      <ul className="search-results" aria-label="Places found">
        {files.slice(0, listed).map((f) => {
          const open = !folded.has(f.path);
          const shown = unfolded.has(f.path) ? f.matches : f.matches.slice(0, PLACES);
          const above = parentOf(f.path);
          return (
            <li key={f.path}>
              <div className="search-file">
                <button type="button" className="row" aria-expanded={open} title={f.path} onClick={() => setFolded((s) => toggle(s, f.path))}>
                  <Icon name={open ? "chevd" : "chev"} size={12} />
                  <span className="name">{nameOf(f.path)}</span>
                  {above && <span className="folder">{above}</span>}
                  <span className="count">{f.matches.length.toLocaleString()}</span>
                </button>
                <span className="search-tools">
                  {canReplace && (
                    <button type="button" className="btn ghost icon" aria-label={`Replace all in ${f.path}`} title="Replace all in it" onClick={() => void replaceIn([f], false)}>
                      <Icon name="check" size={13} />
                    </button>
                  )}
                  <button type="button" className="btn ghost icon" aria-label={`Leave out ${f.path}`} title="Leave out" disabled={!!busy} onClick={() => setWithout((w) => toggle(w, f.path))}>
                    <Icon name="x" size={12} />
                  </button>
                </span>
              </div>
              {open && (
                <ul>
                  {shown.map((m) => (
                    <li key={m.from} className="search-place">
                      <button type="button" className="row mono" title={`Line ${m.line}: ${m.before}${m.raw}${m.after}`} onClick={() => onShow({ database, path: f.path }, m.from, m.to)}>
                        <span className="what">
                          {m.before.length > BEFORE ? `…${m.before.slice(-BEFORE)}` : m.before}
                          {replacing && writable ? (
                            <>
                              <del>{m.raw.replace(/\s+/g, " ")}</del>
                              <ins>{replaced(m, replacement, query.regexp)}</ins>
                            </>
                          ) : (
                            <mark>{m.raw.replace(/\s+/g, " ")}</mark>
                          )}
                          {m.after}
                        </span>
                      </button>
                      <span className="search-tools">
                        {canReplace && (
                          <button type="button" className="btn ghost icon" aria-label={`Replace line ${m.line} of ${f.path}`} title="Replace" onClick={() => void replaceIn([{ ...f, matches: [m] }], false)}>
                            <Icon name="check" size={13} />
                          </button>
                        )}
                        <button type="button" className="btn ghost icon" aria-label={`Leave out line ${m.line} of ${f.path}`} title="Leave out" disabled={!!busy} onClick={() => setWithout((w) => toggle(w, placeKey(f.path, m)))}>
                          <Icon name="x" size={12} />
                        </button>
                      </span>
                    </li>
                  ))}
                  {f.matches.length > shown.length && (
                    <li>
                      <button type="button" className="btn ghost small" onClick={() => setUnfolded((u) => toggle(u, f.path))}>
                        Show {count(f.matches.length - shown.length, "more place")}
                      </button>
                    </li>
                  )}
                </ul>
              )}
            </li>
          );
        })}
        {files.length > listed && (
          <li>
            <button type="button" className="btn ghost small" onClick={() => setListed((n) => n + FILES)}>
              Show more {noun}s
            </button>
          </li>
        )}
      </ul>
      {asking && (
        <ConfirmDialog
          title="Replace all"
          action={replacement ? "Replace" : "Delete"}
          danger={!replacement}
          onClose={() => setAsking(false)}
          onConfirm={() => {
            void replaceIn(files, true);
            return Promise.resolve();
          }}
        >
          {replacement ? "Replaces" : "Deletes"} {count(total, "place")} in <b>{count(files.length, noun)}</b>
          {database === undefined ? "" : ". They are saved in the database together: all of them, or none"}. Undo takes it back until you search for something else.
        </ConfirmDialog>
      )}
    </section>
  );
}
