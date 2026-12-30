// Find and replace across stored documents, the saving: every changed
// document in one transaction, so all are saved or none, and the same way
// back. What is found, and what it becomes, is `replaceFind.ts`.
import { UrdrError, type Client } from "@urdr/client";
import { checkWellFormed } from "../editor/xmlcheck";
import { applyEdits, type Change } from "./replaceFind";

/** A replace that saved nothing, with the document that stopped it. */
export class NotReplaced extends Error {
  constructor(
    message: string,
    readonly path?: string,
  ) {
    super(message);
  }
}

const why = (e: unknown) => (e instanceof UrdrError ? e.message.replace(`${e.code}: `, "") : e instanceof Error ? e.message : String(e));

/** What to store for one document, given its text now. */
interface Store {
  path: string;
  version: string;
  text(now: string): string;
}

/** Stores every document in one transaction: all of them, or, when one
 * cannot be saved, none. Resolves with what each held before and the
 * version it has now. */
async function storeAll(client: Client, database: string, stores: Store[], signal: AbortSignal, onDone: (n: number) => void): Promise<Kept[]> {
  const tx = await client.begin(database);
  const kept: Kept[] = [];
  let path: string | undefined;
  try {
    for (const s of stores) {
      if (signal.aborted) throw new NotReplaced("Stopped. Nothing was changed.");
      path = s.path;
      const { data, version } = await tx.retrieve(path);
      if (version !== s.version) throw new NotReplaced("it was changed since it was read", path);
      const before = new TextDecoder().decode(data);
      const text = s.text(before);
      const wrong = checkWellFormed(text)[0];
      if (wrong) throw new NotReplaced(`it would no longer be well-formed XML. Line ${wrong.line}: ${wrong.message}`, path);
      kept.push({ path, before, version: await tx.storeDocument(path, text, { mode: "replace", ...(version ? { expectedVersion: version } : {}) }) });
      onDone(kept.length);
    }
    path = undefined;
    if (signal.aborted) throw new NotReplaced("Stopped. Nothing was changed.");
    await tx.commit();
    return kept;
  } catch (e) {
    await tx.rollback().catch(() => undefined);
    if (e instanceof NotReplaced) throw e;
    if (e instanceof UrdrError && (e.isVersionConflict || e.isWriteConflict)) throw new NotReplaced("someone else changed it just now", path);
    throw new NotReplaced(why(e), path);
  }
}

/** A document as it was before a replace, and its version since. */
export interface Kept {
  path: string;
  before: string;
  version: string;
}

/** Saves the changes, all or none. */
export const saveChanges = (client: Client, database: string, changes: Change[], signal: AbortSignal, onDone: (n: number) => void) =>
  storeAll(
    client,
    database,
    changes.map((c) => ({
      path: c.path,
      version: c.version,
      text: (now) => {
        const text = applyEdits(now, c.edits);
        if (text === undefined) throw new NotReplaced("it was changed since it was read", c.path);
        return text;
      },
    })),
    signal,
    onDone,
  );

/** Puts back what a replace changed, unless someone changed one of the
 * documents since; all or none. */
export const putBack = (client: Client, database: string, kept: Kept[], signal: AbortSignal, onDone: (n: number) => void) =>
  storeAll(client, database, kept.map((k) => ({ path: k.path, version: k.version, text: () => k.before })), signal, onDone);

// ---------- telling the open tabs ----------

const CHANGED = "urdr-stored";

export interface StoredChange {
  database: string;
  paths: string[];
}

/** Says that stored documents were changed outside their tabs. */
export const announce = (change: StoredChange) => void window.dispatchEvent(new CustomEvent<StoredChange>(CHANGED, { detail: change }));

export function onStoredChange(f: (change: StoredChange) => void): () => void {
  const listen = (e: Event) => f((e as CustomEvent<StoredChange>).detail);
  window.addEventListener(CHANGED, listen);
  return () => window.removeEventListener(CHANGED, listen);
}
