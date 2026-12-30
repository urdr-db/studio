// The project's own schemas for its stylesheets, such as a customised TEI:
// which names an XPath may read and which elements a stylesheet writes, in
// place of the schemas that ship with Studio (the VS Code extension's
// `urdr.xslt.inputSchemas` and `outputSchemas`). Which file serves which
// namespace is a setting of the project (`XsltSettings` in projects.ts).
import type { SchemaOutline } from "@urdr/client";
import { find, outlineOffline, PROJECT_SCHEME } from "./offlineCheck";
import { readDocs, type SchemaDocs } from "./schemaDocs";

/** A project's own schemas: a file's path by the namespace it is for. */
export interface OwnSchemas {
  project: string;
  schemas: Record<string, string>;
}

export interface OwnSchema {
  outline: SchemaOutline;
  docs: SchemaDocs;
}

/** The files of a project that can serve as a schema here. */
export const SCHEMA_FILE = /\.(rng|rnc|xsd|odd|odd\.xml)$/i;

/** How long a schema is used before it is read again, as it may be edited
 * meanwhile, in milliseconds; until it is read, the one before serves. */
const AGE = 30_000;
const read = new Map<string, { at: number; value: Promise<OwnSchema> }>();

/** The schema in the project file at `path`; an ODD is compiled first.
 * Rejects with the reason when it can't be used. */
export function ownSchema(project: string, path: string, fresh = false): Promise<OwnSchema> {
  const key = `${project}\n${path}`;
  const had = read.get(key);
  if (had && !fresh && Date.now() - had.at < AGE) return had.value;
  const next = describe(project, path);
  const entry = { at: Date.now(), value: had && !fresh ? had.value : next };
  read.set(key, entry);
  next.then(
    () => (entry.value = next),
    () => {
      // Tried again next time, and nothing is said by a schema that is gone.
      if (read.get(key) === entry) read.delete(key);
    },
  );
  return entry.value;
}

async function describe(project: string, path: string): Promise<OwnSchema> {
  const file = `${PROJECT_SCHEME}${encodeURI(path)}`;
  const type = /\.xsd$/i.test(path) ? "http://www.w3.org/2001/XMLSchema" : /\.odd(\.xml)?$/i.test(path) ? "http://www.tei-c.org/ns/1.0" : "http://relaxng.org/ns/structure/1.0";
  const href = file.replace(/&/g, "&amp;").replace(/"/g, "&quot;");
  const outline = await outlineOffline(project, "stylesheet-schema.xml", `<?xml-model href="${href}" schematypens="${type}"?><x/>`);
  if (!outline.found) throw new Error(outline.note || `${path} is not a schema Studio can read.`);
  const texts = await Promise.all(outline.schemas.map((s) => find(project, s).catch(() => undefined)));
  return { outline, docs: readDocs(texts.flatMap((t) => (t && "text" in t ? [t.text] : []))) };
}
