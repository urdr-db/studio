// Renaming what a stylesheet declares (a variable, parameter, function,
// template, mode, key or attribute set) with every use of it, also in the
// modules it includes and the stylesheets that include it, with the VS
// Code extension's own code (`@urdr/extension/xsl-rename.ts`). It works
// out the changes; the workbench makes them (`Workbench.tsx`).
import { load, type Loaded } from "@urdr/extension/code-nav.ts";
import { includersOf } from "@urdr/extension/includers.ts";
import { renameEdits, renameRange } from "@urdr/extension/xsl-rename.ts";
import type { ModuleReader } from "./codeNavigation";
import { parse } from "./xslNames";

/** The declared name at `offset` that can be renamed, without its prefix;
 * undefined where there is none. */
export function renamable(uri: string, text: string, offset: number): string | undefined {
  const at = renameRange({ uri, text, module: parse(text) }, offset);
  return at && text.slice(at.start, at.end);
}

/** What to change in one module, and the text the changes are for. */
export interface ModuleChanges {
  uri: string;
  text: string;
  changes: Array<{ from: number; to: number; insert: string }>;
}

/** The changes that give the name at `offset` the name `newName`; throws,
 * with the reason, where that would change what the stylesheet does.
 * `stylesheets` are those that may include or import this one. */
export async function renameChanges(uri: string, text: string, offset: number, newName: string, read: ModuleReader, stylesheets: string[]): Promise<ModuleChanges[]> {
  const all = new Map<string, Loaded>();
  for (const u of [uri, ...(await includersOf(uri, stylesheets, read, true))]) {
    const t = u === uri ? text : await read(u);
    if (t === undefined) continue;
    for (const m of await load(u, t, read, parse)) if (!all.has(m.uri)) all.set(m.uri, m);
  }
  const wanted = newName.trim().replace(/^\$/, "");
  const insert = wanted.slice(wanted.indexOf(":") + 1);
  const out = new Map<string, ModuleChanges>();
  for (const e of renameEdits(all.get(uri)!, offset, [...all.values()], wanted)) {
    let m = out.get(e.uri);
    if (!m) out.set(e.uri, (m = { uri: e.uri, text: all.get(e.uri)!.text, changes: [] }));
    m.changes.push({ from: e.start, to: e.end, insert });
  }
  for (const m of out.values()) m.changes.sort((a, b) => a.from - b.from);
  return [...out.values()];
}
