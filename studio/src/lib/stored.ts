// Reading a stored document's or query file's text with the version it
// has, which a later save is checked against.
import { UrdrError, type Client } from "@urdr/client";

export interface Stored {
  text: string;
  version: string;
}

/** As `readStored`, for comparing: says so when nothing is stored there. */
export async function readToCompare(client: Client, ref: { database: string; path: string }, binary: boolean): Promise<Stored> {
  try {
    return await readStored(client, ref, binary);
  } catch (e) {
    if (e instanceof UrdrError && e.code === "urdr:RES0001") throw new Error("It was deleted, so there is nothing to compare with.");
    throw e;
  }
}

/** The stored text and its version: an XML document's, or with `binary` a
 * query file's. A query file's bytes must be UTF-8 text: anything else is
 * not shown, so that a save cannot garble it. */
export async function readStored(client: Client, ref: { database: string; path: string }, binary: boolean): Promise<Stored> {
  if (!binary) return client.retrieveDocumentTextVersioned(ref.database, ref.path);
  const { data, version } = await client.retrieve(ref.database, ref.path);
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(data), version };
  } catch {
    throw new Error(`${ref.database} / ${ref.path} is not UTF-8 text, so it cannot be edited. Download it instead.`);
  }
}
