// Which schema a project's stylesheets are checked and suggested names
// from, for each namespace they read or write: a schema file of the
// project, or the one that ships with Studio (`ownSchemas.ts`).
import { useEffect, useState } from "react";
import { readNamespaces } from "@urdr/extension/xpath-names.ts";
import { ownSchema, SCHEMA_FILE } from "../editor/ownSchemas";
import { NOT_OUTPUT, outputNamespaces, TEI_NS, XHTML_NS } from "../editor/xslComplete";
import { parse } from "../editor/xslNames";
import { changeXslt, getProject, listEntries, xsltSettings } from "../lib/projects";
import { Dialog } from "./Dialog";
import { Select } from "./Select";

const KNOWN: Record<string, { name: string; shipped: string }> = {
  [TEI_NS]: { name: "TEI", shipped: "TEI All (comes with Studio)" },
  [XHTML_NS]: { name: "XHTML", shipped: "HTML (comes with Studio)" },
  "": { name: "No namespace", shipped: "None, or HTML where the stylesheet writes it" },
};

export function StylesheetSchemasDialog({ project, text, onClose, onSaved }: { project: string; text: string; onClose: () => void; onSaved: () => void }) {
  const [files, setFiles] = useState<string[]>();
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [namespaces, setNamespaces] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let gone = false;
    void (async () => {
      const p = await getProject(project);
      if (!p) throw new Error("The project is gone.");
      const [entries, { schemas }] = await Promise.all([listEntries(p), xsltSettings(project)]);
      const read = readNamespaces({ uri: "", text, module: parse(text) });
      if (gone) return;
      const all = new Set([...read, ...outputNamespaces(text), ...Object.keys(schemas), TEI_NS, ""]);
      const order = (ns: string) => (ns === "" ? 2 : KNOWN[ns] ? 0 : 1);
      setNamespaces([...all].filter((ns) => !NOT_OUTPUT.has(ns)).sort((a, b) => order(a) - order(b) || a.localeCompare(b)));
      setPicked(schemas);
      setFiles(entries.files.map((f) => f.path).filter((f) => SCHEMA_FILE.test(f)).sort());
    })().catch((e: unknown) => !gone && setError(e instanceof Error ? e.message : String(e)));
    return () => {
      gone = true;
    };
    // The text as it was when the dialog opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project]);
  return (
    <Dialog
      title="Schemas of the project's stylesheets"
      lead="They tell which names your XPath may read and which elements a stylesheet may write. They count for every stylesheet in the project."
      onClose={onClose}
    >
      <form
        className="dialog-form"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError(undefined);
          try {
            // A schema that can't be used is refused here, where its reason
            // can be shown.
            for (const path of new Set(Object.values(picked))) {
              await ownSchema(project, path, true).catch((err: unknown) => {
                throw new Error(`${path} can't be used: ${err instanceof Error ? err.message : String(err)}`);
              });
            }
            await changeXslt(project, (s) => ({ ...s, schemas: picked }));
            onSaved();
            onClose();
          } catch (err) {
            setError(err instanceof Error ? err.message : String(err));
          } finally {
            setBusy(false);
          }
        }}
      >
        {files?.length === 0 && <div className="notice">The project has no schema yet. Add a RELAX NG, XSD or ODD file to it first.</div>}
        {files &&
          namespaces.map((ns) => (
            <div className="field" key={ns}>
              <span title={ns}>{KNOWN[ns]?.name ?? ns}</span>
              <Select
                label={KNOWN[ns]?.name ?? ns}
                value={picked[ns] ?? ""}
                options={[
                  { value: "", label: KNOWN[ns]?.shipped ?? "None: its names are not checked" },
                  ...[...new Set([...files, ...(picked[ns] ? [picked[ns]] : [])])].map((f) => ({ value: f, label: f })),
                ]}
                onChange={(path: string) =>
                  setPicked(({ [ns]: _, ...rest }) => (path ? { ...rest, [ns]: path } : rest))
                }
              />
            </div>
          ))}
        {error && (
          <div className="notice error" role="alert">
            {error}
          </div>
        )}
        <div className="buttons">
          <button type="button" className="btn form" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" className="btn form primary" disabled={busy || !files}>
            {busy ? "Reading the schemas…" : "Save"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
