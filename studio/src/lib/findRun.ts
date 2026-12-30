// Runs a search of the Search panel: which texts to read, a few at a
// time, and the places in each, found in a worker that can be stopped
// (`replaceFind.ts`).
import type { Client } from "@urdr/client";
import { documentsQuery, MOST_MATCHES, wordToAsk, type FindQuery, type Match } from "./replaceFind";

/** Texts read at the same time. */
const AT_ONCE = 4;
/** One text may keep a regular expression busy this long. */
const SLOWEST_MS = 20_000;
const TIMEOUT_MS = 120_000;

/** What a search looks through: a project's files, or stored documents. */
export interface FindSource {
  /** The texts to read, and how many there are in all. */
  list(query: FindQuery, signal: AbortSignal): Promise<{ all: number; paths: string[] }>;
  /** Undefined for a text that is gone meanwhile. */
  read(path: string): Promise<{ text: string; version: string } | undefined>;
}

export interface FoundIn {
  path: string;
  /** The version the places are in; empty for a project's file. */
  version: string;
  matches: Match[];
}

export interface Search {
  query: FindQuery;
  /** How many texts there are, to read, and read. */
  all?: number;
  toRead: number;
  read: number;
  found: FoundIn[];
  state: "running" | "done" | "stopped" | "too many";
}

/** The XML documents under a collection, or a whole database. */
export const storedSource = (client: Client, database: string, collection: string): FindSource => ({
  async list(query, signal) {
    const word = wordToAsk(query);
    const [all, ...uris] = (await client.queryJson(documentsQuery(query), {
      variables: { place: [database, collection].filter(Boolean).join("/"), ...(word === undefined ? {} : { word }) },
      timeoutMs: TIMEOUT_MS,
      signal,
    })) as [number, ...string[]];
    return { all, paths: uris.map((u) => u.split("/").slice(2).join("/")) };
  },
  read: (path) => client.retrieveDocumentTextVersioned(database, path),
});

const STOPPED = "The search was stopped.";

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
      if (closed) return reject(new Error(STOPPED));
      const w = (worker ??= new Worker(new URL("./replaceWorker.ts", import.meta.url), { type: "module" }));
      const end = (f: () => void) => {
        clearTimeout(timer);
        w.onmessage = w.onerror = null;
        giveUp = undefined;
        f();
      };
      giveUp = () => end(() => reject(new Error(STOPPED)));
      const timer = setTimeout(
        () =>
          end(() => {
            w.terminate();
            worker = undefined;
            reject(new Error("The regular expression takes too long here. Try a simpler one."));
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

const byPath = (a: FoundIn, b: FoundIn) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

/** Searches `source`, telling `onUpdate` how far it is at most ten times a
 * second. Resolves with what was found, also when it was stopped; rejects
 * when a text could not be read or searched. */
export async function runFind(source: FindSource, query: FindQuery, signal: AbortSignal, onUpdate: (s: Search) => void): Promise<Search> {
  const s: Search = { query, toRead: 0, read: 0, found: [], state: "running" };
  const now = (): Search => ({ ...s, found: [...s.found].sort(byPath) });
  const { find, close } = finder();
  signal.addEventListener("abort", close);
  const timer = setInterval(() => onUpdate(now()), 100);
  let failed: Error | undefined;
  try {
    const { all, paths } = await source.list(query, signal);
    s.all = all;
    s.toRead = paths.length;
    let next = 0;
    let places = 0;
    const reader = async () => {
      while (next < paths.length && !signal.aborted && !failed && s.state === "running") {
        const path = paths[next++]!;
        try {
          const t = await source.read(path);
          if (signal.aborted) return;
          const matches = t ? await find(t.text, query) : [];
          s.read++;
          places += matches.length;
          if (matches.length) s.found.push({ path, version: t!.version, matches });
          if (places > MOST_MATCHES) s.state = "too many";
        } catch (e) {
          failed ??= new Error(`${path}: ${e instanceof Error ? e.message : String(e)}`);
          close();
        }
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, reader));
  } catch (e) {
    failed ??= e instanceof Error ? e : new Error(String(e));
  } finally {
    clearInterval(timer);
    close();
  }
  if (signal.aborted) s.state = "stopped";
  else if (failed) throw failed;
  else if (s.state === "running") s.state = "done";
  return now();
}

/** The places in one text again, after a change of it. */
export async function findAgain(source: FindSource, path: string, query: FindQuery): Promise<FoundIn | undefined> {
  const t = await source.read(path);
  if (!t) return undefined;
  const { find, close } = finder();
  try {
    const matches = await find(t.text, query);
    return matches.length ? { path, version: t.version, matches } : undefined;
  } finally {
    close();
  }
}
