// Renaming what a stylesheet or query declares (a variable, parameter,
// function, template, mode, key or attribute set) with every use of it, also
// in the modules it includes or imports and those that use it, with the VS
// Code extension's own code (`@urdr/extension/xsl-rename.ts`). It works
// out the changes; the workbench makes them (`Workbench.tsx`).
import type { Loaded } from "@urdr/extension/code-nav.ts";
import { includersOf, queryImports } from "@urdr/extension/includers.ts";
import { renameEdits, renameRange, XQUERY, XSLT } from "@urdr/extension/xsl-rename.ts";
import { loadModules, parseModule, type ModuleLanguage, type ModuleReader } from "./codeNavigation";

/** The declared name at `offset` that can be renamed, without its prefix;
 * undefined where there is none. */
export function renamable(uri: string, text: string, offset: number, language: ModuleLanguage): string | undefined {
  const at = renameRange({ uri, text, module: parseModule(language)(text) }, offset);
  return at && text.slice(at.start, at.end);
}

/** What to change in one module, and the text the changes are for. */
export interface ModuleChanges {
  uri: string;
  text: string;
  changes: Array<{ from: number; to: number; insert: string }>;
}

/** The changes that give the name at `offset` the name `newName`; throws,
 * with the reason, where that would change what the module does.
 * `others` are the stylesheets or queries that may include or import it. */
export async function renameChanges(uri: string, text: string, offset: number, newName: string, language: ModuleLanguage, read: ModuleReader, others: string[]): Promise<ModuleChanges[]> {
  const all = new Map<string, Loaded>();
  const users = language === "xquery" ? includersOf(uri, others, read, true, queryImports) : includersOf(uri, others, read, true);
  for (const u of [uri, ...(await users)]) {
    const t = u === uri ? text : await read(u);
    if (t === undefined) continue;
    for (const m of await loadModules(u, t, language, read)) if (!all.has(m.uri)) all.set(m.uri, m);
  }
  const wanted = newName.trim().replace(/^\$/, "");
  const insert = wanted.slice(wanted.indexOf(":") + 1);
  const out = new Map<string, ModuleChanges>();
  for (const e of renameEdits(all.get(uri)!, offset, [...all.values()], wanted, language === "xquery" ? XQUERY : XSLT)) {
    let m = out.get(e.uri);
    if (!m) out.set(e.uri, (m = { uri: e.uri, text: all.get(e.uri)!.text, changes: [] }));
    m.changes.push({ from: e.start, to: e.end, insert });
  }
  for (const m of out.values()) m.changes.sort((a, b) => a.from - b.from);
  return [...out.values()];
}
