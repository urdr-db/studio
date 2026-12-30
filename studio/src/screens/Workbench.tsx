// The query workbench (work package ST-03): query tabs over one CodeMirror
// view, quiet pickers for context, output and timeout, streamed results with
// Load all and Cancel, the plan, and errors marked at their span. Each tab
// keeps its last results and its last plan until it is closed, and is named
// from its query until the user renames it (double-click the tab).
//
// A query tab may also run update queries: the results say how many stored
// documents a run changed. It can open a transaction on one database
// (ST-09): its runs then join the transaction, the bar under the toolbar
// counts its steps and changes, and nothing is saved until Commit.
//
// A document tab edits a stored XML document instead (Browse's "Edit as
// XML"): its toolbar has Format and Save, its problems are marked as the
// user types, and the lower panel lists them.
//
// A stylesheet tab runs XSLT (work package X-03): its toolbar picks the
// source document, parameters and timeout, and Run sends the text with
// Transform; each output, the principal one first, is listed under
// Results, where an HTML page can be previewed. A stylesheet opened from
// Browse is a document tab that also runs, so it can be saved too.
//
// A stored query file (Browse's "Open in editor": an XQuery or XPath file
// kept as a binary resource, decision `binary-store`) opens in a query tab
// that is also a document tab: it runs like a query, and Save stores the
// text back byte for byte, checked against the version Studio read.
//
// A file tab edits a file of one of the user's projects (ST-13, decision
// `studio-projects`), kept in the browser: an XQuery or XPath file runs
// like a query tab, an XML file is checked like a document tab, and an
// XSLT file runs like a stylesheet tab. Its text goes to the project a
// moment after each change, never to the server.
import { checkOffline, find, outlineOffline, PROJECT_SCHEME, staticCheck, stylesheetOutlineOffline, VALIDATOR_BUILT, type StaticProblem } from "../editor/offlineCheck";
import { outputSchemas } from "../editor/xslComplete";
import { checkNames, type NameProblem } from "../editor/xslNames";
import { ownSchema, type OwnSchemas } from "../editor/ownSchemas";
import { renamable, renameChanges } from "../editor/xslRename";
import { readDocs, type SchemaDocs } from "../editor/schemaDocs";
import { compileOdd, onOddCompile } from "../editor/odd";
import { OfflineTransformError, projectUri, transformOffline } from "../editor/offlineTransform";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";
import { HtmlPreview } from "../components/HtmlPreview";
import type { EditorState } from "@codemirror/state";
import type { EditorView } from "@codemirror/view";
import { UrdrError, type Client, type DocumentRef, type OutputMethod, type QueryOptions, type ResultItem, type SchemaOutline, type SourceSpan, type Transaction, type TransformOptions } from "@urdr/client";
import { ConfirmDialog, Dialog, NameDialog } from "../components/Dialog";
import { StylesheetSchemasDialog } from "../components/StylesheetSchemas";
import { ChangedOnDiskError, FolderAccessError } from "../lib/folderStore";
import { iconFor, SaveToProjectDialog, useProjectTree } from "../components/Projects";
import { KindIcon, kindInfo } from "../components/NewKind";
import { NewDocumentDialog } from "../components/NewDocument";
import { Sections } from "../components/Sections";
import { useSaveToDatabase } from "../components/SaveToDatabase";
import { CompareDialog, type Comparison } from "../components/Compare";
import { editorText, mergeTexts } from "../lib/merge";
import { ResultTable } from "../components/ResultTable";
import { sorted, tableOf, toCsv, toPaste, type Row, type Sorting } from "../lib/resultTable";
import { RegistersDialog } from "../components/Registers";
import { databaseRegisters, entriesOf, pointerTo, setDatabaseRegisters, storedEntries, type Entry, type RegisterSettings } from "../lib/registers";
import type { RegisterSource } from "../editor/registerPicker";
import { readStored, readToCompare } from "../lib/stored";
import { NotReplaced, onStoredChange } from "../lib/replace";
import { applyEdits, type Change } from "../lib/replaceFind";
import { SearchPanel, type SearchRequest } from "../components/SearchPanel";
import { Icon } from "../components/Icon";
import { HeadButton } from "../components/PanelHead";
import { Menu, MoreButton, useContextMenu, type MenuEntry } from "../components/Menu";
import { PlanLegend, PlanTree } from "../components/PlanTree";
import { Select } from "../components/Select";
import { Combobox, rank, type Suggestion } from "../components/Combobox";
import type { Lister } from "../editor/xqueryComplete";
import { Splitter } from "../components/Splitter";
import { editorExtensions, newState, QueryEditor, showError, type EditorHandlers } from "../editor/QueryEditor";
import { applyFix, caretPath, documentExtensions, editableSwitch, elementCommands, goToProblem, recheck, setReadOnly, type DocumentHandlers } from "../editor/documentEditor";
import { checkWellFormed, formatXml, locateAll, type Problem } from "../editor/xmlcheck";
import { highlighted, highlightedBlocks, type CodeKind } from "../editor/highlight";
import { below, useDismiss } from "../lib/dismiss";
import { editorSize, EXPLORER, explorerName, useStoredSize } from "../lib/layout";
import { clearHistory, finishRun, historyRuns, KEEP_UNSAVED, loadHistory, loadTabs, onHistory, pushHistory, removeHistory, saveTabs, type Run as PastRun, type StoredDocument, type StoredTab } from "../lib/storage";
import { badName, changeXslt, createFile, fileKind, getProject, listEntries, NEW_KINDS, type NewKind, kindMismatch, nameOf, newKindOf, onProjects as onProjectChange, projectRegisters, setProjectRegisters, readBytes, readFile, updateProject, within, writeFile, xsltSettings, type FileRef, type Project, type StylesheetRun } from "../lib/projects";
import { withFiles } from "../lib/previewFiles";
import { tabName } from "../lib/tabname";
import { textActions } from "../lib/editmenu";
import { pathAt } from "../editor/pathAt";
import { toggleComment } from "@codemirror/commands";
import { gotoLine, openSearchPanel } from "@codemirror/search";
import { actionKey } from "../editor/keymaps";
import { ELEMENT_ACTIONS, READING_ACTIONS } from "../editor/elementActions";
import { unlogged } from "../lib/requests";
import { currentChecker, serverChecker, type QueryChecker } from "../editor/queryCheck";
import { parseVariables } from "../lib/variables";
import type { Found, FoundItem } from "../lib/found";
import { locatablePath, readablePath, xpathStylesheet } from "../editor/xpath";
import { idDefinition, outsidePointerAt, pointersTo } from "../editor/idLinks";
import { findReferences, goToDefinition, importedNames, KIND_LABEL, outlineOf, storedRef, storedUri, type ModuleLanguage, type OutlineEntry } from "../editor/codeNavigation";
import { isStylesheet, xmlStylesheetHref, NEW_STYLESHEET, schemaNotStylesheet, outputFileName, outputKind, parseParameters, previewable, type Output } from "../lib/transform";

/** The languages a tab that is not a file or a document can be. */
export type TabLanguage = "xquery" | "xpath" | "xslt";

/** The status line's language picker for the active tab. */
export interface LanguagePick {
  value: TabLanguage;
  set(kind: TabLanguage): void;
}

export const TAB_LANGUAGES: { value: TabLanguage; label: string }[] = [
  { value: "xquery", label: "XQuery 3.1" },
  { value: "xpath", label: "XPath 3.1" },
  { value: "xslt", label: "XSLT 3.0" },
];

/** What a tab's text says it is: XSLT for a stylesheet, XQuery for text
 * that is not XML; nothing for empty text or other XML, which may be
 * either (an XQuery can start with an element constructor). */
export function guessLanguage(text: string): TabLanguage | undefined {
  const t = text.trim();
  if (!t) return undefined;
  if (isStylesheet(t)) return "xslt";
  return t.startsWith("<") ? undefined : "xquery";
}

/** Items shown before the user asks for all of them. */
export const FIRST_ITEMS = 100;
/** How much of a long result item is shown, and coloured, until the user
 * asks for all of it: a whole document can be megabytes, and colouring it
 * makes a page element for every tag, which would freeze Studio. */
export const ITEM_PREVIEW_CHARS = 5_000;
/** How long a coloured block of an item shown in full may be, also inside
 * one long line (see `highlightedBlocks`). */
const ITEM_BLOCK_CHARS = 4_000;
/** Above this, an item shown in full is plain text, not coloured. */
export const ITEM_COLOUR_LIMIT = 1_000_000;
/** How long after the last change a preview runs its stylesheet again. */
const REFRESH_DELAY = 600;

/** How long a document tab's schema outline is used before it is asked
 * for again while the text is checked. */
const OUTLINE_AGE = 30_000;
/** How long a stored register's entries are used before it is read again. */
const REGISTER_AGE = 60_000;

const OUTPUTS: { value: OutputMethod | "auto"; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "xml", label: "XML" },
  { value: "json", label: "JSON" },
  { value: "adaptive", label: "Adaptive" },
  { value: "text", label: "Text" },
  { value: "html", label: "HTML" },
  { value: "xhtml", label: "XHTML" },
];

/** How many threads a run may ask the server for. A request can ask for
 * fewer than the server's number, never for more, so the server caps
 * the larger choices; Auto leaves it to the server. */
const CORES: { value: number; label: string }[] = [
  { value: 0, label: "Auto" },
  { value: 1, label: "1" },
  { value: 2, label: "2" },
  { value: 4, label: "4" },
];

const TIMEOUTS: { value: number; label: string }[] = [
  { value: 0, label: "None" },
  { value: 5_000, label: "5 s" },
  { value: 30_000, label: "30 s" },
  { value: 120_000, label: "2 min" },
  { value: 600_000, label: "10 min" },
];

interface Item {
  text: string;
  kind: CodeKind;
}

interface Message {
  kind: "error" | "info";
  text: string;
  code?: string;
  span?: SourceSpan;
  /** What the error means for the user's data, in plain words. */
  hint?: string;
  /** An `xsl:message`, or a failed `xsl:assert`, of the last stylesheet
   * run; a new run replaces them. */
  fromStylesheet?: boolean;
}

/** How a mode's warning starts among a stylesheet's messages. */
const MODE_WARNING = "warning: ";

type Status = "idle" | "running" | "done" | "failed" | "cancelled";

/** The last run of the query: its items. */
interface Run {
  status: Status;
  items: Item[];
  elapsedMs?: number;
  showAll: boolean;
  /** How many stored documents it created, changed, renamed or deleted. */
  changed?: number;
  /** It ran in the tab's transaction, so its changes are not saved yet. */
  inTransaction?: boolean;
}

/** A query tab's open transaction (ST-09). */
interface OpenTransaction {
  tx: Transaction;
  database: string;
  /** Runs that went into it. */
  steps: number;
  /** Document changes its runs reported, summed. */
  changed: number;
  /** Committing or rolling back. */
  ending?: boolean;
}

/** The last explanation of the query: its plan. */
interface Explained {
  status: Status;
  plan?: string;
  elapsedMs?: number;
}

interface Tab extends Omit<StoredTab, "text"> {
  run: Run;
  /** The results are shown as a table, sorted by one of its columns. */
  asTable?: boolean;
  sorting?: Sorting;
  explained: Explained;
  view: "results" | "plan" | "messages" | "problems" | "found" | "outline";
  messages: Message[];
  /** A document tab's last Found list: an XPath's nodes or an id's
   * pointers (ST-12c). */
  found?: Found;
  /** The XPath expression last evaluated in the tab. */
  xpathExpression?: string;
  /** A document tab's problems as last checked; none while checking. */
  problems?: Problem[];
  /** What the last schema check of a well-formed text found. */
  schema?: SchemaCheck;
  /** A document tab whose document is being read, or could not be. */
  loading?: "loading" | "failed";
  saving?: boolean;
  /** A stylesheet tab's outputs from its last run. */
  outputs?: Output[];
  /** Which of them are shown as pages, by their place in `outputs`. While
   * any is, the tab runs again as its text, its Source tab or the project
   * changes. */
  previews?: number[];
  /** Those of them whose scripts the user allowed to run, over which
   * source: another source is another preview. Never kept between visits. */
  scripts?: { source: string; at: number[] };
  /** A stylesheet tab opened to preview an XML tab through its
   * `xml-stylesheet`: it runs once its text is read. */
  pendingRun?: boolean;
  tx?: OpenTransaction;
  /** A file tab whose text does not fit the kind its name gives it. */
  kindWarning?: string;
}

/** The server's schema check (decision `validate-request`): valid or
 * invalid against `schemas`, or not checked, with `note` saying why. */
interface SchemaCheck {
  status: "valid" | "invalid" | "unchecked";
  schemas: string[];
  note: string;
}

/** One issue of a schema check, from the server or the browser. */
interface SchemaIssue {
  constraint: string;
  path: string;
  message: string;
  language: string;
  severity: string;
}

/** A schema check's issues as the editor's problems, each at its line. */
function schemaProblems(text: string, issues: readonly SchemaIssue[]): Problem[] {
  const places = locateAll(text, issues.map((i) => i.path));
  return issues.map((i, n) => ({
    // Schematron advice is a warning, and so is an XSD issue without a
    // constraint: a part of the schema that could not be checked. RELAX NG
    // and DTD errors have no constraint.
    severity: i.severity === "error" && (i.language !== "xsd" || i.constraint) ? "error" : "warning",
    message: i.message,
    constraint: i.constraint || undefined,
    source: "schema",
    ...(places[n] ?? { line: 1, column: 1 }),
  }));
}

/** A schema's address as the user knows it: a project file by its path. */
function projectName(uri: string): string {
  return uri.startsWith(PROJECT_SCHEME) ? decodeURI(uri.slice(PROJECT_SCHEME.length)) : uri;
}

function basename(path: string): string {
  return path.slice(path.lastIndexOf("/") + 1);
}

/** The schema kind a file's name says, or undefined for any other file. */
function schemaOf(path: string | undefined): "rng" | "sch" | "xsd" | undefined {
  const kind = path ? newKindOf(basename(path)) : undefined;
  return kind === "rng" || kind === "sch" || kind === "xsd" ? kind : undefined;
}

const SCHEMA_NS = { rng: "http://relaxng.org/ns/structure/1.0", sch: "http://purl.oclc.org/dsdl/schematron", xsd: "http://www.w3.org/2001/XMLSchema" };

/** The `xml-model` line that makes a document checked against the
 * schema at `href`: a stored one as /database/path, which every document
 * of the server can name, a project file by its path in the project. */
export function schemaLink(kind: "rng" | "sch" | "xsd", href: string): string {
  return `<?xml-model href="${href.replace(/&/g, "&amp;").replace(/"/g, "&quot;")}" type="application/xml" schematypens="${SCHEMA_NS[kind]}"?>`;
}

/** The name a tab's text downloads as: its file's, or the tab's title
 * with its kind's extension. */
function fileName(t: Pick<StoredTab, "document" | "file" | "stylesheet" | "title">): string {
  const path = t.document?.path ?? t.file?.path;
  if (path) return basename(path);
  const ext = t.stylesheet ? "xsl" : "xq";
  return /\.[A-Za-z0-9]+$/.test(t.title) ? t.title : `${t.title}.${ext}`;
}

/** Downloads `text` as a file called `name`, in the browser. A tab named
 * after its query holds characters no file name may. */
function saveAs(text: string, name: string, type = "text/plain") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const ext = /\.\w+$/.exec(name)?.[0] ?? "";
  const safe = name.slice(0, name.length - ext.length).replace(/[\\/:*?"<>|…\x00-\x1f]+/g, " ").replace(/\s+/g, " ").replace(/^[\s.]+|[\s.]+$/g, "");
  Object.assign(document.createElement("a"), { href: url, download: (safe || "results") + ext }).click();
  URL.revokeObjectURL(url);
}

function sameDocument(a: DocumentRef, b: DocumentRef): boolean {
  return a.database === b.database && a.path === b.path;
}


/** Whether a tab edits XML that is not a stylesheet: a stored document,
 * or an XML file of a project. A stored query file is not XML. */
function isXml(t: Pick<StoredTab, "document" | "file" | "stylesheet">): boolean {
  return !t.stylesheet && ((!!t.document && !t.document.binary) || (!!t.file && fileKind(t.file.path) === "xml"));
}

/** Whether a tab edits XML: a document, a stylesheet or an XML file. */
function editsXml(t: Pick<StoredTab, "document" | "file" | "stylesheet">): boolean {
  return !!t.stylesheet || isXml(t);
}

/** The language Go to Definition, Find References and the Outline read a
 * tab's text in: XSLT for a stylesheet, XQuery for a query that is not
 * XPath; none for XML and XPath. */
function moduleLanguage(t: Pick<StoredTab, "document" | "file" | "stylesheet" | "xpath">): ModuleLanguage | undefined {
  if (t.stylesheet) return "xslt";
  if (isXml(t) || t.xpath) return undefined;
  const path = t.file?.path ?? t.document?.path;
  if (path !== undefined) return fileKind(path) === "xquery" ? "xquery" : undefined;
  return "xquery";
}

/** What a module of a language is called. */
const MODULE_WORD: Record<ModuleLanguage, string> = { xslt: "stylesheet", xquery: "query" };

/** How long a stored module's text, and the list of stylesheets, is used
 * for checks before it is read again, in milliseconds. */
const MODULE_AGE = 30_000;
/** How much of a database is looked through for the stylesheets that
 * include a stored one. */
const MOST_COLLECTIONS = 100;
const MOST_STYLESHEETS = 200;

/** Whether a TEI document is an ODD: it specifies a schema. */
const isOdd = (text: string) => /<(?:[\w.-]+:)?schemaSpec[\s>]/.test(text) && text.includes("http://www.tei-c.org/ns/1.0");

/** What a stylesheet tab reads: its Source tab or document. */
const sourceKey = (t: Tab) => JSON.stringify([t.sourceTab, t.context?.database, t.context?.path]);
/** The previews of a tab whose scripts may run. */
const allowedScripts = (t: Tab) => (t.scripts?.source === sourceKey(t) ? t.scripts.at : []);

type ModuleTab = Pick<StoredTab, "document" | "file" | "title">;

/** Where a tab's module is, for resolving its includes and imports: a
 * project file at `project:/`, a stored document at `db:/`; other tabs as
 * a stylesheet run reads them, at the project's top. */
function moduleUri(t: ModuleTab): string {
  if (t.file) return projectUri(t.file.path);
  if (t.document) return storedUri(t.document.database, t.document.path);
  return `${PROJECT_SCHEME}${encodeURI(t.title)}`;
}

/** A stylesheet's compile error as a problem of its tab: at its place in
 * the text, or, in a module it includes, at the top with the module named. */
function stylesheetProblem(text: string, p: StaticProblem): Problem {
  const base = { severity: "error" as const, source: "xslt" as const, constraint: p.code };
  if (p.uri) return { ...base, line: 1, column: 1, message: `${projectName(p.uri)}${p.line ? `, line ${p.line}` : ""}: ${p.message}` };
  if (p.from !== undefined) {
    const before = text.slice(0, p.from);
    const line = before.split("\n").length;
    return { ...base, line, column: p.from - before.lastIndexOf("\n"), length: Math.max(1, (p.to ?? p.from) - p.from), message: p.message };
  }
  return { ...base, line: Math.max(1, p.line), column: Math.max(1, p.column), message: p.message };
}

function sameFile(a: FileRef, b: FileRef): boolean {
  return a.project === b.project && a.path === b.path;
}

function clock(): string {
  return new Date().toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

const IDLE: Run = { status: "idle", items: [], showAll: false };
const UNEXPLAINED: Explained = { status: "idle" };

function itemKind(item: ResultItem, output: OutputMethod | "auto"): CodeKind {
  if (output === "json" || output === "text" || output === "adaptive") return "plain";
  return item.kind === "atomic" || item.kind === "map" || item.kind === "array" || item.kind === "function" ? "plain" : "xml";
}

function formatMs(ms: number): string {
  return ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(ms < 10_000 ? 2 : 1)} s`;
}

/** The first line of a query that says what it does: not the version
 * declaration, a comment or a blank line. */
function historyLabel(q: string): string {
  const lines = q.split("\n").map((l) => l.trim());
  return lines.find((l) => l && !/^xquery\s+version\b/.test(l) && !l.startsWith("(:")) ?? lines.find((l) => l) ?? q;
}

/** "8 items · 42 ms · 16:02": how the last run of a query in the history went. */
function runMeta(r: PastRun): string {
  const time = new Date(r.at).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  if (r.items === undefined || r.ms === undefined) return time;
  return `${r.items} ${r.items === 1 ? "item" : "items"} · ${formatMs(r.ms)} · ${time}`;
}

function documents(n: number): string {
  return `${n} ${n === 1 ? "document" : "documents"}`;
}

function steps(n: number): string {
  return `${n} ${n === 1 ? "step" : "steps"}`;
}

/** Whether an error means the transaction it was a step of is over: a
 * write conflict rolled it back, or it was over already. */
function endsTransaction(err: Error): boolean {
  return err instanceof UrdrError && (err.isWriteConflict || err.code === "urdr:TXN0003");
}

/** What an error of an update query or transaction means, in plain words. */
function hintFor(err: Error, tx: OpenTransaction | undefined): string | undefined {
  if (err.name === "ConnectionClosedError") {
    return tx ? "The connection dropped, so the server rolled the transaction back. None of its steps were saved." : undefined;
  }
  if (!(err instanceof UrdrError)) return undefined;
  switch (err.code) {
    case "urdr:TXN0001":
      return tx
        ? "Write conflict: someone else changed one of these documents first. The whole transaction was rolled back and none of its steps were saved. Begin a new transaction and run the steps again."
        : "Write conflict: someone else changed one of these documents while the query ran. Nothing was changed, so it is safe to run the query again.";
    case "urdr:TXN0002":
      return tx
        ? `This transaction is on ${tx.database}, and its queries may change only that database. They may still read others. The transaction is still open.`
        : "An update query may change documents in only one database. Nothing was changed.";
    case "urdr:TXN0003":
      return "The transaction is over: it was rolled back, perhaps by the server after five minutes without a step. None of its steps were saved.";
    case "urdr:UPD0001":
      return "The query names one document in more than one of fn:put, urdr:delete-document and urdr:rename-document. Nothing was changed.";
    default:
      return undefined;
  }
}

function errorMessage(err: Error, tx: OpenTransaction | undefined): Message {
  const hint = hintFor(err, tx);
  return err instanceof UrdrError
    ? { kind: "error", code: err.code, text: err.message.replace(`${err.code}: `, ""), span: err.span, hint }
    : { kind: "error", text: err.message, hint };
}

function spanText(s: SourceSpan): string {
  return `line ${s.startLine}, column ${s.startColumn}`;
}

/** A query to open in a new tab, such as "Query this collection" asks for;
 * without text, a context document for the current tab. */
export interface OpenRequest {
  text?: string;
  context: StoredTab["context"];
  /** A document to open in a document tab, or to switch to if open; a
   * stored query file (`binary`) opens in a query tab that can save it. */
  edit?: StoredDocument;
  /** The element of `edit` to put the cursor on, as fn:path names it. */
  at?: string;
  /** A new stylesheet tab, over `context` as its source document. */
  stylesheet?: boolean;
  /** A file of the open project to open, or to switch to if open. */
  file?: FileRef;
  /** The Search panel to show, and what it should look for and where. */
  search?: Omit<SearchRequest, "n">;
  /** Changes with every request. */
  n: number;
}

export interface WorkbenchProps {
  /** The connection; none in the offline app before a login (ST-D22). */
  client?: Client;
  /** The open project: the explorer shows its files, and its tabs are
   * its own (ST-D23). Without one, the tabs are the scratch space's. */
  project?: Project;
  /** Opens another project, or closes this one (undefined). */
  onSwitchProject(id: string | undefined): void;
  /** Goes to the Projects page, to create (`create`) or pick a project. */
  onProjects(create?: boolean): void;
  /** Shows a database or collection in Browse. */
  onBrowse(database: string, path: string): void;
  open?: OpenRequest;
  /** Whether the user may save a document there. */
  canWrite(database: string, path: string): boolean;
  /** Shows a document in Browse. */
  onReveal(ref: DocumentRef): void;
  onStatus(text: string): void;
  onCursor(text: string): void;
  /** The path of elements to the caret in a document or stylesheet tab,
   * for the status line; undefined in other tabs. */
  onCaretPath?(path: string | undefined): void;
  /** What the active tab holds, for the status line; with `pick` when the
   * user may change it there (a tab that is not a file or a document). */
  onLanguage?(text: string, pick?: LanguagePick): void;
  onDisconnected(): void;
}

export function Workbench({ client, project, onSwitchProject, onProjects, onBrowse, open, canWrite, onReveal, onStatus, onCursor, onCaretPath, onLanguage, onDisconnected }: WorkbenchProps) {
  // A workbench belongs to one project for its whole life (App keeps one
  // per project), so its tabs are read and kept under that project.
  const [scope] = useState(project?.id);
  const view = useRef<EditorView | null>(null);
  const handlers = useRef<EditorHandlers>({ onRun() {}, onExplain() {}, onChange() {}, onCursor() {} });
  const docHandlers = useRef<DocumentHandlers>({ onSave() {}, onFormat() {}, onChange() {}, onCursor() {}, onProblems() {} });
  const extensions = useMemo(() => editorExtensions(handlers), []);
  // Checks the query tabs as the user types (decision `live-query-check`).
  const checker = useMemo(() => (client ? serverChecker(unlogged(client)) : undefined), [client]);
  /** The query check without a server: the engine's own analysis, in the
   * browser, reading the library modules a query imports from its project
   * or open tabs. */
  const browserChecker: QueryChecker = {
    name: "browser",
    async check({ text, language, signal }) {
      const tab = tabsRef.current.find((t) => t.id === activeRef.current);
      const uri = tab ? moduleUri(tab) : `${PROJECT_SCHEME}query.xq`;
      const found = await staticCheck(language, uri, text, (u) => readModule(u, tab?.file?.project ?? project?.id));
      if (signal.aborted) throw new DOMException("cancelled", "AbortError");
      // An error at the end of the text marks its last character.
      const mark = (from: number, to: number) => {
        const end = Math.min(text.length, Math.max(to, from + 1));
        return { from: Math.max(0, Math.min(from, end - 1)), to: end };
      };
      return found.map((p) => ({
        range: p.from !== undefined ? mark(p.from, p.to ?? p.from) : undefined,
        severity: "error" as const,
        code: p.code,
        message: p.message,
      }));
    },
  };
  // Compiling an ODD the first time takes a while: say so.
  useEffect(() => {
    onOddCompile((odd) => {
      const name = decodeURI(odd.slice(odd.lastIndexOf("/") + 1));
      onStatus(`Compiling ${name} with the TEI Stylesheets; the first time takes a minute or more`);
      return () => onStatus(`Compiled ${name}`);
    });
    return () => onOddCompile(undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // Names on the server, for suggestions in the editor and the context form.
  const lister = useMemo<Lister>(
    () => ({
      // Without a server there is nothing to suggest.
      databases: async () => (client ? client.listDatabases() : []),
      collection: async (database, path) => {
        if (!client) return { collections: [], documents: [] };
        const l = await client.listCollection(database, path);
        return { collections: l.collections, documents: l.resources.filter((r) => r.kind === "xml").map((r) => r.name) };
      },
    }),
    [client],
  );
  const docState = (id: number, text: string) => newState(text, documentExtensions(docHandlers, id));
  /** A stored query file's editor: a query's, which turns read-only
   * without write permission. */
  const storedQuery = useMemo(() => [...extensions, editableSwitch()], [extensions]);
  const states = useRef(new Map<number, EditorState>());
  const aborts = useRef(new Map<number, AbortController>());
  /** Each document tab's text as the server has it. */
  const saved = useRef(new Map<number, string>());
  /** Each document tab's schema outline for suggestions (ST-11 part 2):
   * the schemas validation named when it was asked, and when. */
  const outlines = useRef(new Map<number, { outline?: SchemaOutline; key: string; at: number; asking: boolean }>());
  /** The documentation the schemas carry, by the schemas read (an
   * outline's `schemas`, joined): read once for every tab that uses them. */
  const schemaDocs = useRef(new Map<string, SchemaDocs | "reading">());
  const [closing, setClosing] = useState<number>();
  const [conflict, setConflict] = useState<number>();
  /** A document tab compared with what is stored now. */
  const [comparing, setComparing] = useState<{ id: number; version: string; comparison: Comparison }>();
  // Schemas on plain http: (decision `schema-sources`): the user is asked
  // once per project, told the dangers, and the answer is kept in the
  // project; without a project, for this visit. Until then nothing is
  // downloaded over plain http.
  const httpAnswer = useRef<"allowed" | "refused" | undefined>(project?.httpSchemas);
  useEffect(() => {
    if (project?.httpSchemas) httpAnswer.current = project.httpSchemas;
  }, [project?.httpSchemas]);
  const [httpAsk, setHttpAsk] = useState<string[]>();
  const answerHttp = (answer: "allowed" | "refused") => {
    httpAnswer.current = answer;
    setHttpAsk(undefined);
    if (project) void updateProject(project.id, { httpSchemas: answer });
    if (answer === "allowed") {
      outlines.current.clear();
      if (view.current) recheck(view.current);
    }
  };
  /** A tab with an open transaction that the user asked to close. */
  const [closingTx, setClosingTx] = useState<number>();
  const [beginOpen, setBeginOpen] = useState(false);
  const beginButton = useRef<HTMLButtonElement>(null);
  /** Where the toolbar's More menu opens, while it is open. */
  const [addAt, setAddAt] = useState<{ x: number; y: number }>();
  /** New document's dialog, from the tab bar's + without a project. */
  const [newDocument, setNewDocument] = useState<NewKind>();

  const [tabs, setTabs] = useState<Tab[]>(() =>
    loadTabs(scope).map((t) => {
      states.current.set(t.id, editsXml(t) ? docState(t.id, t.text) : newState(t.text, t.document ? storedQuery : extensions));
      const view = isXml(t) ? ("problems" as const) : ("results" as const);
      return { ...t, run: IDLE, explained: UNEXPLAINED, view, messages: [], loading: t.document || t.file ? "loading" : undefined };
    }),
  );
  const [activeId, setActiveId] = useState(tabs[0]!.id);
  const [history, setHistory] = useState(loadHistory);
  useEffect(() => onHistory(setHistory), []);
  // Each history change comes with a fresh list, so the runs are read again.
  const runs = useMemo(historyRuns, [history]);
  const [contextOpen, setContextOpen] = useState(false);
  const [parametersOpen, setParametersOpen] = useState(false);
  const parametersButton = useRef<HTMLButtonElement>(null);
  const [variablesOpen, setVariablesOpen] = useState(false);
  const variablesButton = useRef<HTMLButtonElement>(null);
  const [renaming, setRenaming] = useState<number>();
  const [planAsText, setPlanAsText] = useState(false);
  const [explorerWidth, setExplorerWidth] = useStoredSize(explorerName("query"), EXPLORER, "explorer");
  // The editor takes most of the page's height until the splitter is dragged
  // (`EDITOR_SHARE`); then the dragged height is kept, as long as the views
  // below keep their least height in this window.
  const workbench = useRef<HTMLElement>(null);
  const editorPanel = useRef<HTMLElement>(null);
  const [measured, setMeasured] = useState({ page: 0, chrome: 0 });
  useLayoutEffect(() => {
    const main = workbench.current;
    const panel = editorPanel.current;
    if (!main || !panel) return;
    const measure = () => {
      const code = panel.querySelector<HTMLElement>(".code");
      const chrome = code ? panel.offsetHeight - code.offsetHeight : 0;
      setMeasured((m) => (m.page === main.clientHeight && m.chrome === chrome ? m : { page: main.clientHeight, chrome }));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    observer.observe(panel);
    return () => observer.disconnect();
  }, []);
  const editorSizes = useMemo(() => editorSize(measured.page, measured.chrome), [measured]);
  const [editorHeight, setEditorHeight, resetEditorHeight] = useStoredSize("editor", editorSizes);
  const contextMenu = useContextMenu();
  const contextButton = useRef<HTMLButtonElement>(null);
  const active = tabs.find((t) => t.id === activeId) ?? tabs[0]!;
  const [editorState, setEditorState] = useState(() => states.current.get(active.id)!);

  // More tabs than fit scroll sideways: the open one is brought into view
  // whenever it changes or a tab opens or closes.
  const tabList = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const list = tabList.current;
    const tab = list?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    if (!list || !tab) return;
    // The open tab's outward curves reach 9 px past it on either side.
    const left = tab.offsetLeft - 9;
    const right = tab.offsetLeft + tab.offsetWidth + 9;
    if (left < list.scrollLeft) list.scrollLeft = left;
    else if (right > list.scrollLeft + list.clientWidth) list.scrollLeft = right - list.clientWidth;
  }, [activeId, tabs.length]);

  // While the tabs scroll, a chevron at either end says there are more
  // that way, and scrolls to them.
  const [overflow, setOverflow] = useState({ some: false, left: false, right: false });
  const measureTabs = useCallback(() => {
    const list = tabList.current;
    if (!list) return;
    // The list's own 9 px of room for the last tab's curve is not overflow.
    const some = list.scrollWidth - 10 > list.clientWidth;
    const left = some && list.scrollLeft > 1;
    const right = some && list.scrollLeft + list.clientWidth < list.scrollWidth - 10;
    setOverflow((o) => (o.some === some && o.left === left && o.right === right ? o : { some, left, right }));
  }, []);
  useEffect(() => {
    const list = tabList.current;
    if (!list) return;
    measureTabs();
    const ro = new ResizeObserver(measureTabs);
    ro.observe(list);
    return () => ro.disconnect();
  }, [measureTabs]);
  useEffect(measureTabs, [tabs, activeId, measureTabs]);
  const scrollTabs = (by: number) => tabList.current?.scrollBy({ left: by * Math.max(120, (tabList.current?.clientWidth ?? 0) * 0.6), behavior: "smooth" });

  const patch = useCallback((id: number, f: (t: Tab) => Partial<Tab>) => {
    setTabs((all) => all.map((t) => (t.id === id ? { ...t, ...f(t) } : t)));
  }, []);

  // Keep the tabs in the browser, a moment after the last change.
  const persist = useRef<number | undefined>(undefined);
  const save = useCallback((list: Tab[]) => {
    window.clearTimeout(persist.current);
    persist.current = window.setTimeout(() => {
      saveTabs(
        list.map(({ id, title, named, context, output, timeoutMs, cores, document, stylesheet, parameters, initialTemplate, initialMode, sourceTab, assertions, variables, file, kindPicked, xpath }) => {
          const text = (id === activeRef.current && view.current ? view.current.state : states.current.get(id))?.doc.toString() ?? "";
          // A document tab keeps its text only while it has unsaved
          // changes; otherwise it opens the stored document again. A
          // project file's text is kept in its project.
          const keep = !file && (!document || (document.dirty && text.length <= KEEP_UNSAVED));
          return { id, title, named, context, output, timeoutMs, cores, document, stylesheet, parameters, initialTemplate, initialMode, sourceTab, assertions, variables, file, kindPicked, xpath, text: keep ? text : "" };
        }),
        scope,
      );
    }, 300);
  }, [scope]);
  useEffect(() => save(tabs), [tabs, save]);
  const activeRef = useRef(activeId);
  activeRef.current = activeId;
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;

  /** Keeps the active tab's editor state, and writes a file tab's
   * pending changes, before another tab shows. */
  const leaveActive = () => {
    if (!view.current) return;
    states.current.set(activeId, view.current.state);
    if (writes.current.has(activeId)) void writeNow(activeId);
  };

  const switchTo = (id: number) => {
    leaveActive();
    setActiveId(id);
    setEditorState(states.current.get(id)!);
    setContextOpen(false);
    setParametersOpen(false);
    setBeginOpen(false);
  };

  const addTab = (text = "", context?: StoredTab["context"], xpath?: boolean) => {
    leaveActive();
    const id = Math.max(0, ...tabs.map((t) => t.id)) + 1;
    states.current.set(id, newState(text, extensions));
    const used = new Set(tabs.map((t) => t.title));
    let n = tabs.length + 1;
    while (used.has(`Query ${n}`)) n++;
    setTabs((all) => [
      ...all,
      {
        id,
        title: `Query ${n}`,
        xpath: xpath || undefined,
        kindPicked: xpath || undefined,
        context: context === undefined ? active.context : context,
        output: active.output,
        timeoutMs: active.timeoutMs,
        cores: active.cores,
        run: IDLE,
        explained: UNEXPLAINED,
        view: "results",
        messages: [],
      },
    ]);
    setActiveId(id);
    setEditorState(states.current.get(id)!);
  };

  /** Opens a new stylesheet tab, over `source` if given. */
  const addStylesheet = (text = NEW_STYLESHEET, source: StoredTab["context"] = null, parameters?: string, initialTemplate?: string, initialMode?: string) => {
    leaveActive();
    const id = Math.max(0, ...tabs.map((t) => t.id)) + 1;
    states.current.set(id, docState(id, text));
    const used = new Set(tabs.map((t) => t.title));
    let n = 1;
    while (used.has(`Stylesheet ${n}`)) n++;
    setTabs((all) => [
      ...all,
      {
        id,
        title: `Stylesheet ${n}`,
        stylesheet: true,
        kindPicked: true,
        parameters,
        initialTemplate,
        initialMode,
        context: source,
        output: "auto",
        timeoutMs: active.timeoutMs,
        cores: active.cores,
        run: IDLE,
        explained: UNEXPLAINED,
        view: "results",
        messages: [],
      },
    ]);
    setActiveId(id);
    setEditorState(states.current.get(id)!);
  };

  /** Makes a tab that is not a file or a stored document a query or a
   * stylesheet, its text unchanged, as VS Code's language mode does. With
   * `picked`, the user chose it, so the tab stops following its text; an
   * empty tab made a stylesheet that way gets the new-stylesheet text. */
  const retype = (id: number, kind: TabLanguage, picked: boolean) => {
    const t = tabsRef.current.find((x) => x.id === id);
    if (!t || t.file || t.document) return;
    const toXslt = kind === "xslt";
    const toXpath = kind === "xpath";
    if (!!t.stylesheet === toXslt) {
      // Between XQuery and XPath only how the text runs changes.
      if ((picked && !t.kindPicked) || !!t.xpath !== toXpath) patch(id, () => ({ kindPicked: picked || t.kindPicked, xpath: toXpath || undefined }));
      return;
    }
    if (view.current && id === activeRef.current) states.current.set(id, view.current.state);
    const before = states.current.get(id);
    let text = before?.doc.toString() ?? "";
    if (toXslt && picked && !text.trim()) text = NEW_STYLESHEET;
    aborts.current.get(id)?.abort();
    if (t.tx) void t.tx.tx.rollback().catch(() => {});
    let state = toXslt ? docState(id, text) : newState(text, extensions);
    // Typing goes on where it was.
    if (before && before.doc.toString() === text) state = state.update({ selection: before.selection }).state;
    states.current.set(id, state);
    let title = t.title;
    if (!t.named && /^(Query|Stylesheet) \d+$/.test(t.title)) {
      const base = toXslt ? "Stylesheet" : "Query";
      const used = new Set(tabsRef.current.filter((x) => x.id !== id).map((x) => x.title));
      let n = 1;
      while (used.has(`${base} ${n}`)) n++;
      title = `${base} ${n}`;
    }
    const next = tabsRef.current.map(
      (x): Tab =>
        x.id === id
          ? {
              ...x,
              title,
              stylesheet: toXslt || undefined,
              xpath: toXpath || undefined,
              kindPicked: picked || x.kindPicked,
              output: toXslt ? "auto" : x.output,
              run: IDLE,
              explained: UNEXPLAINED,
              outputs: undefined,
              tx: undefined,
              view: "results",
              messages: t.tx ? [{ kind: "error", text: `The transaction on ${t.tx.database} is rolled back.`, hint: "The tab is no longer a query, so its runs were not saved." }, ...x.messages] : x.messages,
            }
          : x,
    );
    tabsRef.current = next;
    setTabs(next);
    if (id === activeRef.current) {
      setEditorState(state);
      requestAnimationFrame(() => view.current?.focus());
    }
  };

  /** A tab whose language was not chosen follows its text: a stylesheet
   * makes it XSLT, text that is not XML makes it XQuery again. */
  const detect = useRef(new Map<number, number>());
  const detectSoon = (id: number, text: string) => {
    const t = tabsRef.current.find((x) => x.id === id);
    if (!t || t.file || t.document || t.kindPicked) return;
    window.clearTimeout(detect.current.get(id));
    detect.current.set(
      id,
      window.setTimeout(() => {
        detect.current.delete(id);
        const kind = guessLanguage(text);
        if (kind) retype(id, kind, false);
      }, 300),
    );
  };

  /** Document tabs that wait for a login to read their document. */
  const waiting = useRef(new Set<number>());
  /** Reads a document tab's document from the server. With `keep`, the
   * tab's unsaved text stays and only the stored copy is read, to tell
   * what changed. */
  const load = async (id: number, ref: DocumentRef, keep = false) => {
    if (!client) {
      // The offline app: the document is read once the user logs in.
      if (!waiting.current.has(id)) {
        waiting.current.add(id);
        patch(id, (t) => ({ loading: "failed", view: "messages", messages: [{ kind: "info", text: `Connect to a server to open ${ref.database} / ${ref.path}.` }, ...t.messages] }));
      }
      return;
    }
    waiting.current.delete(id);
    patch(id, () => ({ loading: "loading", problems: undefined }));
    try {
      const binary = !!tabsRef.current.find((t) => t.id === id)?.document?.binary;
      const { text, version } = await readStored(client, ref, !!binary);
      saved.current.set(id, text);
      const current = (id === activeRef.current && view.current ? view.current.state : states.current.get(id))?.doc.toString();
      if (!keep || current === undefined) {
        const state = binary ? newState(text, storedQuery) : docState(id, text);
        states.current.set(id, state);
        if (id === activeRef.current) setEditorState(state);
      }
      const dirty = keep && current !== undefined && current !== text;
      // A stored stylesheet can also be run from its tab.
      const stylesheet = (!binary && isStylesheet(keep && current !== undefined ? current : text)) || undefined;
      patch(id, (t) => ({ loading: undefined, document: { ...t.document!, version, dirty }, stylesheet, view: stylesheet && !t.stylesheet ? "results" : t.view }));
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      patch(id, (t) => ({ loading: "failed", view: "messages", messages: [{ kind: "error", code: err instanceof UrdrError ? err.code : undefined, text: err.message }, ...t.messages] }));
    }
  };

  // A document changed from outside its tab, by a replace in a whole
  // collection, is read again; one with unsaved changes stays as it is,
  // and saving it compares the two.
  const loadNow = useRef(load);
  loadNow.current = load;
  useEffect(
    () =>
      onStoredChange(({ database, paths }) => {
        const changed = new Set(paths);
        for (const t of tabsRef.current) {
          const d = t.document;
          if (d && !d.dirty && !t.loading && d.database === database && changed.has(d.path)) void loadNow.current(t.id, d);
        }
      }),
    [],
  );

  // Document tabs kept from the last visit read their document again.
  useEffect(() => {
    for (const t of tabs) if (t.document) void load(t.id, t.document, !!t.document.dirty);
    // Only once, for the tabs the workbench started with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** Reads a file tab's text from its project. */
  /** File tabs that wait for a folder on disk to be allowed. */
  const locked = useRef(new Set<number>());
  const loadFile = async (id: number, ref: FileRef) => {
    try {
      const f = await readFile(ref);
      if (!f) throw new Error(`${ref.path} is no longer in the project.`);
      const tab = tabsRef.current.find((t) => t.id === id);
      const state = tab && editsXml(tab) ? docState(id, f.text) : newState(f.text, extensions);
      states.current.set(id, state);
      if (id === activeRef.current) setEditorState(state);
      patch(id, () => ({ loading: undefined, kindWarning: kindMismatch(ref.path, f.text) }));
      locked.current.delete(id);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      // Read again once the folder is allowed; say so once.
      if (e instanceof FolderAccessError) {
        if (locked.current.has(id)) return;
        locked.current.add(id);
      }
      patch(id, (t) => ({ loading: "failed", view: "messages", messages: [{ kind: "error", text: err.message }, ...t.messages] }));
    }
  };

  /** Adds a tab behind the shown one, whose text is still to be read. */
  const addBehind = (document: StoredTab["document"], file: FileRef | undefined, stylesheet?: true): number => {
    const id = Math.max(0, ...tabsRef.current.map((t) => t.id)) + 1;
    states.current.set(id, docState(id, ""));
    const tab: Tab = { id, title: basename(document?.path ?? file!.path), named: true, stylesheet, document, file, context: null, output: "auto", timeoutMs: 0, run: IDLE, explained: UNEXPLAINED, view: stylesheet ? "results" : "problems", messages: [], loading: "loading" };
    tabsRef.current = [...tabsRef.current, tab];
    setTabs((all) => [...all, tab]);
    return id;
  };

  // Project files kept from the last visit are read again.
  useEffect(() => {
    for (const t of tabs) if (t.file) void loadFile(t.id, t.file);
    // Only once, for the tabs the workbench started with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /** A file tab's text is written to its project a moment after the last
   * change, and at once on Ctrl/⌘S or when the tab closes. */
  const writes = useRef(new Map<number, number>());
  /** File tabs whose file changed on disk under them: nothing is written
   * for them until the user picks which text to keep. */
  const [onDisk, setOnDisk] = useState<number>();
  /** The tab being saved to the open project as a new file. */
  const [savingTo, setSavingTo] = useState<number>();
  /** The stylesheet tab whose project's schemas are being chosen. */
  const [schemasFor, setSchemasFor] = useState<number>();
  /** The dialog that names the registers, and what goes on after it. */
  const [namingRegisters, setNamingRegisters] = useState<{ id: number; settings: RegisterSettings; then?: () => void }>();
  /** The stored registers read, each with when. */
  const registersRead = useRef(new Map<string, { at: number; entries: Promise<Entry[]> }>());
  const paused = useRef(new Set<number>());
  const writeNow = (id: number) => {
    window.clearTimeout(writes.current.get(id));
    writes.current.delete(id);
    const tab = tabsRef.current.find((t) => t.id === id);
    if (!tab?.file || tab.loading || paused.current.has(id)) return Promise.resolve();
    const ref = tab.file;
    const text = tabText(id);
    const warning = kindMismatch(ref.path, text);
    if (warning !== tab.kindWarning) patch(id, () => ({ kindWarning: warning }));
    return writeFile(ref, text).catch((e: unknown) => {
      if (e instanceof ChangedOnDiskError) {
        paused.current.add(id);
        setOnDisk(id);
        onStatus("Not kept: the file changed on disk");
        return;
      }
      note(id, { kind: "error", text: `Not kept in the project: ${e instanceof Error ? e.message : String(e)}` }, true);
      onStatus("Not kept");
    });
  };

  /** Settles a file that changed on disk: keeps the tab's text over it,
   * or reads the file's into the tab. */
  const settleOnDisk = async (id: number, keep: "mine" | "disk") => {
    const tab = tabsRef.current.find((t) => t.id === id);
    paused.current.delete(id);
    setOnDisk(undefined);
    if (!tab?.file) return;
    if (keep === "disk") {
      await loadFile(id, tab.file);
      onStatus(`Read ${nameOf(tab.file.path)} from disk`);
      return;
    }
    try {
      await writeFile(tab.file, tabText(id), { force: true });
      onStatus(`Kept in the project at ${clock()}`);
    } catch (e) {
      note(id, { kind: "error", text: `Not kept in the project: ${e instanceof Error ? e.message : String(e)}` }, true);
    }
  };

  // A file tab that could not be read, as when a folder on disk needs
  // allowing again, is read once the project changes.
  useEffect(
    () =>
      onProjectChange(() => {
        for (const t of tabsRef.current) if (t.file && t.loading === "failed" && locked.current.has(t.id)) void loadFile(t.id, t.file);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const writeSoon = (id: number) => {
    window.clearTimeout(writes.current.get(id));
    writes.current.set(id, window.setTimeout(() => void writeNow(id), 400));
  };

  /** Opens a project file in a tab, or switches to its tab. */
  const openFile = (ref: FileRef) => {
    const there = tabs.find((t) => t.file && sameFile(t.file, ref));
    if (there) {
      switchTo(there.id);
      return;
    }
    leaveActive();
    const id = Math.max(0, ...tabs.map((t) => t.id)) + 1;
    const kind = fileKind(ref.path);
    const tab: Tab = {
      id,
      title: nameOf(ref.path),
      named: true,
      file: ref,
      stylesheet: kind === "xslt" || undefined,
      context: kind === "xml" ? null : active.context,
      output: "auto",
      timeoutMs: active.timeoutMs,
      cores: active.cores,
      run: IDLE,
      explained: UNEXPLAINED,
      view: kind === "xml" ? "problems" : "results",
      messages: [],
      loading: "loading",
    };
    states.current.set(id, editsXml(tab) ? docState(id, "") : newState("", extensions));
    tabsRef.current = [...tabsRef.current, tab];
    setTabs((all) => [...all, tab]);
    setActiveId(id);
    setEditorState(states.current.get(id)!);
    void openText(id, ref);
  };

  /** How each stylesheet tab's file is known to be run, as JSON, so that a
   * change of it is told from what was read. */
  const knownRuns = useRef(new Map<number, string>());
  /** Reads a newly opened file, with the settings its project has kept for
   * running it, if it is a stylesheet. */
  const openText = async (id: number, ref: FileRef) => {
    if (fileKind(ref.path) === "xslt") await restoreRun(id, ref).catch(() => {});
    await loadFile(id, ref);
  };
  const restoreRun = async (id: number, ref: FileRef) => {
    const run = (await xsltSettings(ref.project)).runs[ref.path];
    if (!run) return;
    const { source } = run;
    let sourceTab: number | undefined;
    if (source && "file" in source) {
      const from = { project: ref.project, path: source.file };
      sourceTab = tabsRef.current.find((t) => t.file && sameFile(t.file, from))?.id;
      if (sourceTab === undefined && (await readFile(from).catch(() => undefined))) {
        sourceTab = addBehind(undefined, from);
        void loadFile(sourceTab, from);
      }
    }
    patch(id, (t) => ({
      parameters: run.parameters,
      initialTemplate: run.initialTemplate,
      initialMode: run.initialMode,
      assertions: run.assertions,
      // A preview of a document has its source already.
      ...(t.sourceTab === undefined ? { sourceTab, context: source && "database" in source ? source : null } : {}),
    }));
  };
  // A stylesheet's parameters, source and start are kept in its project as
  // they change, and come back when it is opened (Martin's choice).
  useEffect(() => {
    for (const id of knownRuns.current.keys()) if (!tabs.some((t) => t.id === id)) knownRuns.current.delete(id);
    for (const t of tabs) {
      if (!t.stylesheet) continue;
      if (t.loading) {
        // A tab may take the number of one that was closed.
        knownRuns.current.delete(t.id);
        continue;
      }
      if (!t.file) {
        // Kept once it is saved to a project.
        knownRuns.current.set(t.id, "{}");
        continue;
      }
      const before = knownRuns.current.get(t.id);
      const from = t.sourceTab === undefined ? undefined : tabs.find((x) => x.id === t.sourceTab);
      const source: StylesheetRun["source"] =
        t.sourceTab !== undefined && !from
          ? // The source's tab was closed: it stays the source for next time.
            (JSON.parse(before ?? "{}") as StylesheetRun).source
          : from?.file && from.file.project === t.file.project
          ? { file: from.file.path }
          : from?.document
            ? { database: from.document.database, path: from.document.path }
            : t.context
              ? { database: t.context.database, path: t.context.path }
              : undefined;
      const run: StylesheetRun = {
        ...(t.parameters?.trim() ? { parameters: t.parameters } : {}),
        ...(t.initialTemplate ? { initialTemplate: t.initialTemplate } : {}),
        ...(t.initialMode ? { initialMode: t.initialMode } : {}),
        ...(t.assertions ? { assertions: true } : {}),
        ...(source ? { source } : {}),
      };
      const now = JSON.stringify(run);
      if (before === now) continue;
      knownRuns.current.set(t.id, now);
      // What it was opened with is no change.
      if (before === undefined) continue;
      const { project: id, path } = t.file;
      changeXslt(id, (s) => {
        const { [path]: _, ...runs } = s.runs;
        return { ...s, runs: now === "{}" ? runs : { ...runs, [path]: run } };
      }).catch((e: unknown) => onStatus(`Its run settings are not kept: ${e instanceof Error ? e.message : String(e)}`));
    }
  }, [tabs, onStatus]);

  /** Tabs follow a file or folder that moved in its project; changes not
   * written yet go to the new place. A file renamed to another kind, as a
   * schema from .xsd to .xq, is edited and run as its new kind from then
   * on (decision ST-D25), its text unchanged. */
  const fileMoved = (project: string, from: string, to: string) => {
    const moves = (t: Tab) => t.file?.project === project && within(t.file.path, from);
    const pending = tabsRef.current.filter((t) => moves(t) && writes.current.has(t.id)).map((t) => t.id);
    for (const id of pending) window.clearTimeout(writes.current.get(id));
    if (view.current) states.current.set(activeRef.current, view.current.state);
    const rebuilt = new Set<number>();
    const next = tabsRef.current.map((t): Tab => {
      if (!moves(t)) return t;
      const path = to + t.file!.path.slice(from.length);
      const moved: Tab = { ...t, file: { project, path }, title: nameOf(path) };
      const kind = fileKind(path);
      if (kind === fileKind(t.file!.path)) return moved;
      const text = states.current.get(t.id)?.doc.toString() ?? "";
      const changed: Tab = {
        ...moved,
        stylesheet: kind === "xslt" || undefined,
        context: kind === "xml" ? null : t.context,
        view: kind === "xml" ? "problems" : t.view === "problems" ? "results" : t.view,
        problems: undefined,
        schema: undefined,
        outputs: undefined,
        run: IDLE,
        explained: UNEXPLAINED,
        kindWarning: t.loading ? t.kindWarning : kindMismatch(path, text),
      };
      if (editsXml(changed) !== editsXml(t)) {
        // Another editor: XML's, with its checks, or a query's.
        aborts.current.get(t.id)?.abort();
        if (t.tx) {
          void t.tx.tx.rollback().catch(() => {});
          changed.tx = undefined;
          changed.messages = [{ kind: "error", text: `The transaction on ${t.tx.database} is rolled back.`, hint: "The file is no longer a query, so its runs were not saved." }, ...t.messages];
        }
        states.current.set(t.id, editsXml(changed) ? docState(t.id, text) : newState(text, extensions));
        rebuilt.add(t.id);
      }
      return changed;
    });
    tabsRef.current = next;
    setTabs(next);
    if (rebuilt.has(activeRef.current)) setEditorState(states.current.get(activeRef.current)!);
    for (const id of pending) void writeNow(id);
  };

  /** Keeps a tab's text as a new file of the open project. A query or
   * stylesheet tab becomes the file's tab; a stored document's tab stays,
   * and the copy opens in a tab of its own. */
  const saveToProject = async (id: number, ref: FileRef) => {
    const tab = tabsRef.current.find((t) => t.id === id);
    if (!tab) return;
    const text = tabText(id);
    await createFile(ref, text);
    onStatus(`Saved to the project as ${ref.path}`);
    if (tab.document) {
      openFile(ref);
      return;
    }
    if (view.current && id === activeRef.current) states.current.set(id, view.current.state);
    const kind = fileKind(ref.path);
    const next: Tab = { ...tab, file: ref, title: nameOf(ref.path), named: true, stylesheet: kind === "xslt" || undefined, kindWarning: kindMismatch(ref.path, text) };
    if (kind === "xml") Object.assign(next, { context: null, view: "problems", run: IDLE, explained: UNEXPLAINED });
    if (editsXml(next) !== editsXml(tab)) {
      aborts.current.get(id)?.abort();
      if (tab.tx) {
        void tab.tx.tx.rollback().catch(() => {});
        next.tx = undefined;
      }
      states.current.set(id, editsXml(next) ? docState(id, text) : newState(text, extensions));
      if (id === activeRef.current) setEditorState(states.current.get(id)!);
    }
    tabsRef.current = tabsRef.current.map((t) => (t.id === id ? next : t));
    setTabs(tabsRef.current);
  };

  /** Tabs of deleted files close. */
  const fileDeleted = (project: string, path: string) => {
    const gone = (t: Tab) => t.file?.project === project && within(t.file.path, path);
    const all = tabsRef.current;
    if (!all.some(gone)) return;
    // The files are gone, so nothing is written for them any more.
    for (const t of all.filter(gone)) {
      window.clearTimeout(writes.current.get(t.id));
      writes.current.delete(t.id);
    }
    leaveActive();
    for (const t of all.filter(gone)) {
      aborts.current.get(t.id)?.abort();
      if (t.tx) void t.tx.tx.rollback().catch(() => {});
      states.current.delete(t.id);
    }
    let rest = all.filter((t) => !gone(t));
    if (rest.length === 0) {
      // The last tab is emptied, not closed, as closing it would.
      const id = Math.max(...all.map((t) => t.id)) + 1;
      states.current.set(id, newState("", extensions));
      rest = [{ id, title: "Query 1", context: null, output: "auto", timeoutMs: 30_000, run: IDLE, explained: UNEXPLAINED, view: "results", messages: [] }];
    }
    tabsRef.current = rest;
    setTabs(rest);
    if (!rest.some((t) => t.id === activeRef.current)) {
      const i = Math.max(0, all.findIndex((t) => t.id === activeRef.current));
      const next = rest[Math.min(i, rest.length - 1)]!;
      setActiveId(next.id);
      setEditorState(states.current.get(next.id)!);
    }
  };

  const [went, setWent] = useState(0);
  /** Where to put the cursor once a document opened for it is read. */
  const goingTo = useRef<{ id: number; path: string } | undefined>(undefined);
  const openDocument = (ref: StoredDocument, at?: string) => {
    const there = tabs.find((t) => t.document && sameDocument(t.document, ref));
    if (there) {
      goingTo.current = at ? { id: there.id, path: at } : undefined;
      switchTo(there.id);
      setWent((n) => n + 1);
      return;
    }
    leaveActive();
    const id = Math.max(0, ...tabs.map((t) => t.id)) + 1;
    const binary = ref.binary || undefined;
    states.current.set(id, binary ? newState("", storedQuery) : docState(id, ""));
    const document: StoredDocument = { database: ref.database, path: ref.path, binary };
    const tab: Tab = binary
      ? { id, title: basename(ref.path), named: true, context: active.context, output: "auto", timeoutMs: active.timeoutMs, document, run: IDLE, explained: UNEXPLAINED, view: "results", messages: [], loading: "loading" }
      : { id, title: basename(ref.path), context: null, output: "auto", timeoutMs: 0, document, run: IDLE, explained: UNEXPLAINED, view: "problems", messages: [], loading: "loading" };
    // load() reads the tab's kind from here before the next render.
    tabsRef.current = [...tabsRef.current, tab];
    setTabs((all) => [...all, tab]);
    setActiveId(id);
    setEditorState(states.current.get(id)!);
    goingTo.current = at ? { id, path: at } : undefined;
    void load(id, ref);
  };

  const opened = useRef(0);
  // Before the next key, which already belongs in the Search panel.
  useLayoutEffect(() => {
    if (!open?.search || open.n === opened.current) return;
    opened.current = open.n;
    showSearch(open.search);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);
  useEffect(() => {
    if (open && open.n !== opened.current) {
      opened.current = open.n;
      if (open.edit) openDocument(open.edit, open.at);
      else if (open.file) openFile(open.file);
      else if (open.stylesheet) addStylesheet(NEW_STYLESHEET, open.context);
      else if (open.text === undefined) patch(active.id, () => ({ context: open.context }));
      else addTab(open.text, open.context);
    }
    // addTab reads the current tabs; only a new request should run this.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const closeTab = (id: number, discard = false) => {
    const tab = tabs.find((t) => t.id === id);
    if (tab?.document?.dirty && !discard) {
      setClosing(id);
      return;
    }
    if (tab?.tx && !discard) {
      setClosingTx(id);
      return;
    }
    // Closing a tab rolls its transaction back; the server would anyway
    // after its idle timeout, but other work should not wait for that.
    if (tab?.tx) void tab.tx.tx.rollback().catch(() => {});
    // A file tab's last changes go to its project first.
    if (tab?.file) void writeNow(id);
    saved.current.delete(id);
    outlines.current.delete(id);
    aborts.current.get(id)?.abort();
    if (tabs.length === 1) {
      // The last tab is emptied, not closed; a document tab becomes a query.
      states.current.set(id, newState("", extensions));
      patch(id, () => ({ run: IDLE, explained: UNEXPLAINED, messages: [], document: undefined, file: undefined, stylesheet: undefined, outputs: undefined, problems: undefined, loading: undefined, tx: undefined, view: "results", title: "Query 1", named: false }));
      setEditorState(states.current.get(id)!);
      return;
    }
    const i = tabs.findIndex((t) => t.id === id);
    const rest = tabs.filter((t) => t.id !== id);
    states.current.delete(id);
    setTabs(rest);
    if (id === activeId) {
      const next = rest[Math.min(i, rest.length - 1)]!;
      setActiveId(next.id);
      setEditorState(states.current.get(next.id)!);
    }
  };

  const closeOthers = (id: number) => {
    leaveActive();
    // Documents with unsaved changes and open transactions stay open.
    const kept = (t: Tab) => t.id === id || !!t.document?.dirty || !!t.tx;
    for (const t of tabs) {
      if (kept(t)) continue;
      if (t.file) void writeNow(t.id);
      aborts.current.get(t.id)?.abort();
      states.current.delete(t.id);
    }
    setTabs((all) => all.filter(kept));
    setActiveId(id);
    setEditorState(states.current.get(id)!);
  };

  // The active tab as of now, not of this render: a file tab's text is
  // written a moment after the last change, perhaps from another tab.
  const tabText = (id: number) => (id === activeRef.current && view.current ? view.current.state : states.current.get(id))?.doc.toString() ?? "";

  const note = (id: number, m: Message, show = false) => patch(id, (t) => ({ messages: [m, ...t.messages], ...(show ? { view: "messages" as const } : {}) }));

  /** Saves the active document tab. Without `force`, it stops when the
   * stored document changed since Studio read it (the server checks its
   * version), and asks first. */
  const saveDocument = async (force = false, read?: string) => {
    const tab = active;
    const ref = tab.document;
    if (!client || !ref || tab.loading || tab.saving || !canWrite(ref.database, ref.path)) return;
    const id = tab.id;
    const text = tabText(id);
    const wrong = ref.binary ? [] : checkWellFormed(text);
    if (wrong.length) {
      patch(id, () => ({ view: "problems" }));
      onStatus("Not saved: the document is not well-formed");
      return;
    }
    patch(id, () => ({ saving: true }));
    onStatus("Saving…");
    try {
      // The server stores it only if nobody stored or deleted it since
      // Studio read it; a server without versions stores it regardless.
      const known = read ?? ref.version;
      const check = !force && known ? { expectedVersion: known } : {};
      const version = ref.binary ? await client.storeBinary(ref.database, ref.path, text, check) : await client.storeDocument(ref.database, ref.path, text, check);
      saved.current.set(id, text);
      registersRead.current.clear();
      const dirty = tabText(id) !== text;
      patch(id, (t) => ({ saving: false, document: { ...t.document!, version, dirty } }));
      note(id, { kind: "info", text: `Saved at ${clock()}.` });
      onStatus("Saved");
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      patch(id, () => ({ saving: false }));
      if (err instanceof UrdrError && err.isVersionConflict) {
        onStatus("Not saved yet");
        setConflict(id);
        return;
      }
      note(id, err instanceof UrdrError ? { kind: "error", code: err.code, text: err.message.replace(`${err.code}: `, "") } : { kind: "error", text: err.message }, true);
      onStatus(err instanceof UrdrError ? `Not saved: ${err.code}` : "Not saved");
      if (err.name === "ConnectionClosedError" || (err instanceof UrdrError && err.fatal)) onDisconnected();
    }
  };

  /** Puts text into a document or file tab; one undo step takes it back. */
  const putText = (id: number, text: string) => {
    const tab = tabsRef.current.find((t) => t.id === id);
    if (!tab || text === tabText(id)) return;
    if (id === activeRef.current && view.current) view.current.dispatch({ changes: { from: 0, to: view.current.state.doc.length, insert: text } });
    else {
      const state = states.current.get(id);
      if (state) states.current.set(id, state.update({ changes: { from: 0, to: state.doc.length, insert: text } }).state);
    }
  };

  /** Shows a document tab's text beside what is stored now. What others
   * changed since the tab read it, and this user did not, is brought in
   * first (`lib/merge.ts`). */
  const compareStored = async (id: number) => {
    const tab = tabsRef.current.find((t) => t.id === id);
    if (!client || !tab?.document) return;
    const query = !!tab.document.binary;
    const now = await readToCompare(client, tab.document, query);
    const mine = tabText(id);
    const base = saved.current.get(id);
    const merged = base === undefined || editorText(base) === editorText(now.text) ? undefined : mergeTexts(base, mine, now.text);
    setComparing({ id, version: now.version, comparison: { theirs: now.text, mine: merged?.text ?? mine, merged, query } });
  };

  /** Saves what the comparison ended with: the tab now goes on from the
   * version compared with, so a third change meanwhile asks again. */
  const saveCompared = async (text: string) => {
    if (!comparing || comparing.id !== activeId) return;
    const { id, version, comparison } = comparing;
    saved.current.set(id, comparison.theirs);
    putText(id, text);
    patch(id, (t) => ({ document: { ...t.document!, version, dirty: true } }));
    await saveDocument(false, version);
  };

  /** The project whose registers count for a tab: its file's, or else the
   * one open. */
  const registerProject = (tab: Tab) => tab.file?.project ?? project?.id;

  /** Which registers a tab's names point into: the project's, or without
   * any, those this browser was told for the document's database. */
  const registersOf = async (tab: Tab): Promise<RegisterSettings> => {
    const id = registerProject(tab);
    const own = id === undefined ? undefined : await projectRegisters(id);
    if (own?.registers.length || !tab.document) return own ?? databaseRegisters("");
    return databaseRegisters(tab.document.database);
  };

  /** A register's entries. A project's file is read as it is now; a
   * stored one is asked for again after a minute, or once it was saved
   * from here. */
  const readRegister = async (tab: Tab, register: string): Promise<Entry[]> => {
    if (!register.startsWith("/")) {
      const id = registerProject(tab);
      const open = tabsRef.current.find((t) => !t.loading && t.file?.project === id && t.file?.path === register);
      const text = open ? tabText(open.id) : id === undefined ? undefined : (await readFile({ project: id, path: register }))?.text;
      if (text === undefined) throw new Error(`${register} is not in the project.`);
      return entriesOf(text, register);
    }
    if (!client) throw new Error(`Log in to read ${register}.`);
    const had = registersRead.current.get(register);
    if (had && Date.now() - had.at < REGISTER_AGE) return had.entries;
    const entries = storedEntries(client, register);
    registersRead.current.set(register, { at: Date.now(), entries });
    entries.catch(() => registersRead.current.delete(register));
    return entries;
  };

  /** Where a tab's text is, as the settings of registers write a place. */
  const placeOf = (tab: Tab, register: string): string | undefined => {
    if (tab.document) return `/${tab.document.database}/${tab.document.path}`;
    if (!tab.file) return undefined;
    const link = register.startsWith("/") ? projectParts.linkOf?.(tab.file.path) : undefined;
    return link ? `/${link.database}/${link.path}` : tab.file.path;
  };

  const registerSource = (id: number): RegisterSource | undefined => {
    const tab = tabsRef.current.find((t) => t.id === id);
    if (!tab || tab.stylesheet || (!tab.document && !tab.file)) return undefined;
    return {
      async open() {
        const settings = await registersOf(tab);
        if (!settings.registers.length) return undefined;
        return {
          entries: Promise.all(settings.registers.map((r) => readRegister(tab, r))).then((all) => all.flat()),
          pointer: (e) => pointerTo(e, placeOf(tab, e.document), settings),
        };
      },
      settings: (then) => void registersOf(tab).then((settings) => setNamingRegisters({ id, settings, then })),
    };
  };

  /** Indents the active document; one undo step takes it back. */
  const formatDocument = () => {
    const v = view.current;
    if (!editsXml(active) || !v || v.state.readOnly) return;
    // An element the schema lets hold text is kept as written.
    const outline = outlines.current.get(active.id)?.outline;
    const mixed = outline?.found ? (ns: string, local: string) => outline.elements.find((e) => e.local === local && e.namespace === ns)?.text : undefined;
    const out = formatXml(v.state.doc.toString(), mixed);
    if ("error" in out) {
      note(active.id, { kind: "error", text: out.error }, true);
      onStatus("Not formatted");
      return;
    }
    if (out.text !== v.state.doc.toString()) v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: out.text } });
    v.focus();
    onStatus("Formatted");
  };

  /** Puts back the stored document, dropping unsaved changes. */
  const revert = (id: number) => {
    const text = saved.current.get(id);
    const tab = tabs.find((t) => t.id === id);
    if (text === undefined || !tab?.document) return;
    if (id === activeId && view.current) view.current.dispatch({ changes: { from: 0, to: view.current.state.doc.length, insert: text } });
    else states.current.set(id, tab.document.binary ? newState(text, storedQuery) : docState(id, text));
    patch(id, (t) => ({ document: { ...t.document!, dirty: false } }));
  };

  /** Says that running needs a server, in the offline app before a login. */
  const offline = (id: number) => {
    note(id, { kind: "info", text: "A query runs on an Urðr server. Connect to one to run it." }, true);
    onStatus("Connect to a server to run queries");
  };

  const execute = async (mode: "run" | "explain") => {
    const tab = active;
    const id = tab.id;
    const text = (view.current?.state ?? states.current.get(id)!).doc.toString();
    if (!text.trim()) return;
    // A stylesheet runs in the browser while not logged in (decision
    // `offline-transform`); a query needs a server.
    if (tab.stylesheet) {
      if (mode === "run") await transform(tab, text);
      else if (!client) offline(id);
      return;
    }
    if (!client) {
      offline(id);
      return;
    }
    aborts.current.get(id)?.abort();
    const abort = new AbortController();
    aborts.current.set(id, abort);
    const bound = parseVariables(tab.variables);
    if (bound.error) {
      note(id, { kind: "error", text: bound.error }, true);
      onStatus("Not run");
      return;
    }
    const options: QueryOptions = { signal: abort.signal };
    if (Object.keys(bound.variables).length) options.variables = bound.variables;
    if (tab.context) options.context = tab.context;
    if (tab.output !== "auto") options.output = tab.output;
    if (tab.timeoutMs > 0) options.timeoutMs = tab.timeoutMs;
    if (tab.cores) options.cores = tab.cores;
    if (tab.xpath || (tab.file && fileKind(tab.file.path) === "xpath")) options.language = "xpath";
    setHistory(pushHistory(text));
    const title = tab.named ? tab.title : tabName(text) || tab.title;
    // Explain runs nothing, so it does not need the transaction.
    const inTx = mode === "run" ? tab.tx : undefined;
    if (inTx?.ending) return;
    if (mode === "explain") patch(id, () => ({ title, explained: { status: "running" }, view: "plan" }));
    else patch(id, () => ({ title, run: { ...IDLE, status: "running", inTransaction: !!inTx }, view: "results" }));
    onStatus(mode === "explain" ? "Explaining…" : "Running…");
    const started = performance.now();
    try {
      if (mode === "explain") {
        const plan = await client.explain(text, options);
        const elapsedMs = performance.now() - started;
        patch(id, () => ({ explained: { status: "done", plan, elapsedMs } }));
        onStatus(`Plan in ${formatMs(elapsedMs)}`);
      } else {
        // Items arrive in bursts; the list is redrawn once per frame.
        const buffer: Item[] = [];
        let frame = 0;
        let count = 0;
        const flush = () => {
          frame = 0;
          const add = buffer.splice(0);
          patch(id, (t) => ({ run: { ...t.run, items: t.run.items.concat(add) } }));
        };
        const stream = inTx ? inTx.tx.stream(text, options) : client.stream(text, options);
        let next = await stream.next();
        for (; !next.done; next = await stream.next()) {
          const item = next.value;
          buffer.push({ text: item.text(), kind: itemKind(item, tab.output) });
          count++;
          if (!frame) frame = requestAnimationFrame(flush);
        }
        const changed = next.value.documentsChanged;
        if (frame) cancelAnimationFrame(frame);
        flush();
        const elapsedMs = performance.now() - started;
        patch(id, (t) => ({
          run: { ...t.run, status: "done", elapsedMs, changed },
          // The tab's transaction counts every run, also those that
          // changed nothing: each is a step that read its snapshot.
          ...(inTx && t.tx?.tx === inTx.tx ? { tx: { ...t.tx, steps: t.tx.steps + 1, changed: t.tx.changed + changed } } : {}),
        }));
        if (changed > 0) {
          note(id, {
            kind: "info",
            text: inTx
              ? `Changed ${documents(changed)} in the transaction at ${clock()}. Commit to save the changes.`
              : `Changed ${documents(changed)} at ${clock()}. The changes are saved.`,
          });
        }
        finishRun(text, count, elapsedMs);
        onStatus(
          changed > 0
            ? `${inTx ? "Changed" : "Saved changes to"} ${documents(changed)} in ${formatMs(elapsedMs)}${inTx ? ", not committed yet" : ""}`
            : `Done in ${formatMs(elapsedMs)}`,
        );
      }
    } catch (e) {
      const elapsedMs = performance.now() - started;
      if (abort.signal.aborted) {
        patch(id, (t) => ({
          ...(mode === "explain" ? { explained: { status: "cancelled", elapsedMs } } : { run: { ...t.run, status: "cancelled", elapsedMs } }),
          messages: [{ kind: "info", text: `Cancelled after ${formatMs(elapsedMs)}.` }, ...t.messages],
        }));
        onStatus("Cancelled");
        return;
      }
      const err = e instanceof Error ? e : new Error(String(e));
      const m = errorMessage(err, inTx);
      const over = !!inTx && (endsTransaction(err) || err.name === "ConnectionClosedError");
      patch(id, (t) => ({
        ...(mode === "explain" ? { explained: { status: "failed", elapsedMs } } : { run: { ...t.run, status: "failed", elapsedMs } }),
        ...(over && t.tx?.tx === inTx!.tx ? { tx: undefined } : {}),
        view: "messages",
        messages: [m, ...t.messages],
      }));
      onStatus(
        err instanceof UrdrError && err.isWriteConflict
          ? inTx
            ? "Write conflict: the transaction was rolled back"
            : "Write conflict: nothing was changed"
          : m.code
            ? `Failed: ${m.code}`
            : "Failed",
      );
      if (m.span && view.current && !m.span.moduleUri) showError(view.current, m.span, m.text);
      if (err.name === "ConnectionClosedError" || (err instanceof UrdrError && err.fatal)) onDisconnected();
    } finally {
      if (aborts.current.get(id) === abort) aborts.current.delete(id);
    }
  };

  /** Runs a stylesheet tab's text with Transform over its source
   * document, as if stored at its document's place when it has one, so
   * that its imports and relative `doc()` calls resolve there. Not logged
   * in, it runs in the browser, reading its modules and documents from
   * the project (decision `offline-transform`). */
  const transform = async (tab: Tab, text: string, refresh = false) => {
    const id = tab.id;
    if (!client && !VALIDATOR_BUILT) return offline(id);
    const schema = schemaNotStylesheet(text);
    if (schema) {
      note(id, { kind: "error", ...schema }, true);
      onStatus("Not run");
      return;
    }
    const { parameters, error } = parseParameters(tab.parameters);
    if (error) {
      note(id, { kind: "error", text: error }, true);
      onStatus("Not run");
      return;
    }
    aborts.current.get(id)?.abort();
    const abort = new AbortController();
    aborts.current.set(id, abort);
    // The stylesheet's messages, in the order it made them; shown also
    // when it fails, so that a terminating message says why.
    const said: Message[] = [];
    const options: TransformOptions = {
      signal: abort.signal,
      parameters,
      assertions: !!tab.assertions,
      // A mode's warning-on-no-match or warning-on-multiple-match comes
      // among the messages as text starting with "warning: ".
      onMessage: (text) =>
        said.push(
          text.startsWith(MODE_WARNING)
            ? { kind: "info", code: "mode warning", text: text.slice(MODE_WARNING.length), fromStylesheet: true }
            : { kind: "info", code: "xsl:message", text, fromStylesheet: true },
        ),
    };
    const sourceTab = tab.sourceTab !== undefined ? tabsRef.current.find((t) => t.id === tab.sourceTab) : undefined;
    if (tab.sourceTab !== undefined && !sourceTab) {
      note(id, { kind: "error", text: "The tab picked as Source is closed. Pick another Source." }, !refresh);
      onStatus("Not run");
      return;
    }
    if (!client && !sourceTab && tab.context) {
      note(id, { kind: "error", text: `${tab.context.database} / ${tab.context.path} is stored on a server.`, hint: "Connect to run over it, or pick an open tab as Source." }, true);
      onStatus("Not run");
      return;
    }
    if (sourceTab) {
      // The tab's text as it is now, read as if stored where its document
      // is, so its relative URIs resolve as they would once saved.
      options.source = { text: tabText(sourceTab.id), ...(sourceTab.document ? { database: sourceTab.document.database, path: sourceTab.document.path } : {}) };
    } else if (tab.context) options.source = { database: tab.context.database, path: tab.context.path };
    if (tab.initialTemplate?.trim()) options.initialTemplate = tab.initialTemplate.trim();
    else if (tab.initialMode?.trim()) options.initialMode = tab.initialMode.trim();
    if (tab.timeoutMs > 0) options.timeoutMs = tab.timeoutMs;
    if (tab.cores) options.cores = tab.cores;
    const sheet = tab.document ? { database: tab.document.database, path: tab.document.path, text } : { text };
    // A refresh keeps the outputs and the tab's view until the new ones
    // come, so the preview stays while the text is being typed.
    patch(id, (t) =>
      refresh
        ? { run: { ...t.run, status: "running" }, messages: t.messages.filter((m) => !m.fromStylesheet) }
        : { run: { ...IDLE, status: "running" }, outputs: [], view: "results", messages: t.messages.filter((m) => !m.fromStylesheet) },
    );
    onStatus(refresh ? "Refreshing the preview…" : "Transforming…");
    const started = performance.now();
    // In the browser: the files are the project's, read at `project:/`.
    const inBrowser = async (): Promise<Output[]> => {
      const at = (t: Tab, name: string) => (t.file ? projectUri(t.file.path) : `${PROJECT_SCHEME}${name}`);
      const done = await transformOffline(
        {
          stylesheet: text,
          base: at(tab, "stylesheet.xsl"),
          ...(sourceTab ? { source: tabText(sourceTab.id), sourceBase: at(sourceTab, "source.xml") } : {}),
          parameters,
          initialTemplate: options.initialTemplate,
          initialMode: options.initialMode,
          assertions: !!tab.assertions,
        },
        tab.file?.project ?? project?.id,
        abort.signal,
        tab.timeoutMs,
      ).catch((e: unknown) => {
        if (e instanceof OfflineTransformError) e.messages.forEach((m) => options.onMessage!(m));
        throw e;
      });
      done.messages.forEach((m) => options.onMessage!(m));
      return done.outputs;
    };
    try {
      const outputs = client ? (await client.transform(sheet, options)).map((r) => ({ href: r.href, method: r.method, mediaType: r.mediaType, text: r.text() })) : await inBrowser();
      const elapsedMs = performance.now() - started;
      const took = `${formatMs(elapsedMs)}${client ? "" : " in this browser"}`;
      patch(id, (t) => ({ run: { ...t.run, status: "done", elapsedMs }, outputs, messages: [...said, ...t.messages] }));
      onStatus(said.length ? `Done in ${took}, ${said.length} ${said.length === 1 ? "message" : "messages"}` : `Done in ${took}`);
    } catch (e) {
      const elapsedMs = performance.now() - started;
      if (e instanceof DOMException && e.name === "TimeoutError") {
        const m: Message = { kind: "error", text: `The run took longer than its timeout of ${formatMs(tab.timeoutMs)} and was stopped.` };
        patch(id, (t) => ({ run: { ...t.run, status: "failed", elapsedMs }, view: refresh ? t.view : "messages", messages: [m, ...said, ...t.messages] }));
        onStatus("Timed out");
        return;
      }
      if (abort.signal.aborted) {
        patch(id, (t) => ({ run: { ...t.run, status: "cancelled", elapsedMs }, messages: [{ kind: "info", text: `Cancelled after ${formatMs(elapsedMs)}.` }, ...said, ...t.messages] }));
        onStatus("Cancelled");
        return;
      }
      const err = e instanceof Error ? e : new Error(String(e));
      const m: Message =
        err instanceof UrdrError
          ? { kind: "error", code: err.code, text: err.message.replace(`${err.code}: `, ""), span: err.span }
          : err instanceof OfflineTransformError
            ? { kind: "error", code: err.code, text: err.message }
            : { kind: "error", text: err.message };
      patch(id, (t) => ({ run: { ...t.run, status: "failed", elapsedMs }, view: refresh ? t.view : "messages", messages: [m, ...said, ...t.messages] }));
      onStatus(refresh ? `Preview not refreshed: ${m.code ?? "the run failed"}; see Messages` : m.code ? `Failed: ${m.code}` : "Failed");
      // While typing, the cursor stays where it is.
      if (!refresh && m.span && view.current && !m.span.moduleUri && id === activeRef.current) showError(view.current, m.span, m.text);
      if (err.name === "ConnectionClosedError" || (err instanceof UrdrError && err.fatal)) onDisconnected();
    } finally {
      if (aborts.current.get(id) === abort) aborts.current.delete(id);
    }
  };

  const cancel = () => aborts.current.get(active.id)?.abort();

  /** Opens a transaction on `database` for the active query tab. */
  const begin = async (database: string) => {
    const id = active.id;
    if (!client) return offline(id);
    onStatus("Beginning a transaction…");
    try {
      const tx = await client.begin(database);
      patch(id, () => ({ tx: { tx, database, steps: 0, changed: 0 } }));
      note(id, { kind: "info", text: `Began a transaction on ${database} at ${clock()}. Runs in this tab join it until you commit or roll back.` });
      onStatus(`Transaction open on ${database}`);
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      note(id, errorMessage(err, undefined), true);
      onStatus("No transaction");
      if (err.name === "ConnectionClosedError" || (err instanceof UrdrError && err.fatal)) onDisconnected();
    }
  };

  /** Commits or rolls back tab `id`'s transaction. */
  const endTransaction = async (id: number, commit: boolean) => {
    const open = tabs.find((t) => t.id === id)?.tx;
    if (!open || open.ending) return;
    // A run still going in the tab is a step: let it end first.
    if (aborts.current.has(id)) return;
    patch(id, (t) => ({ tx: t.tx && { ...t.tx, ending: true } }));
    onStatus(commit ? "Committing…" : "Rolling back…");
    try {
      if (commit) await open.tx.commit();
      else await open.tx.rollback();
      const what = `${steps(open.steps)}, ${documents(open.changed)} changed`;
      note(id, {
        kind: "info",
        text: commit
          ? `Committed the transaction on ${open.database} at ${clock()} (${what}). The changes are saved.`
          : `Rolled back the transaction on ${open.database} at ${clock()} (${what}). Nothing of it was saved.`,
      });
      onStatus(commit ? "Committed" : "Rolled back");
    } catch (e) {
      const err = e instanceof Error ? e : new Error(String(e));
      note(id, errorMessage(err, open), true);
      onStatus(commit ? "Not committed" : "Not rolled back");
      if (err.name === "ConnectionClosedError" || (err instanceof UrdrError && err.fatal)) onDisconnected();
    } finally {
      // Commit and Rollback end the transaction whatever they answer.
      patch(id, (t) => (t.tx?.tx === open.tx ? { tx: undefined } : {}));
    }
  };

  // A new connection has none of the old one's transactions: the server
  // rolled them back when the old connection closed.
  const firstClient = useRef(client);
  useEffect(() => {
    if (client === firstClient.current) return;
    firstClient.current = client;
    // Documents that waited for a login are read now.
    if (client) for (const t of tabsRef.current) if (t.document && waiting.current.has(t.id)) void load(t.id, t.document, !!t.document.dirty);
    setTabs((all) =>
      all.map((t) =>
        t.tx
          ? { ...t, tx: undefined, messages: [{ kind: "error", text: `The transaction on ${t.tx.database} is over.`, hint: "The connection dropped, so the server rolled the transaction back. None of its steps were saved." }, ...t.messages] }
          : t,
      ),
    );
  }, [client]);

  /** Ctrl/⌘S in a file tab: its text goes to its project at once. */
  const keepFile = async () => {
    if (!active.file || active.loading) return;
    await writeNow(active.id);
    onStatus(`Kept in the project at ${clock()}`);
  };

  const saver = useSaveToDatabase(client, canWrite, onStatus, undefined, async (ref, text) => {
    const tab = tabsRef.current.find((t) => t.file && sameFile(t.file, ref));
    if (!tab) return writeFile(ref, text);
    putText(tab.id, text);
    await writeNow(tab.id);
  });

  /** Saves a project file to the database: an open tab's text, written to
   * the project first, or the file as kept. */
  const saveFileToDatabase = async (ref: FileRef) => {
    const tab = tabsRef.current.find((t) => t.file && sameFile(t.file, ref));
    if (tab?.loading) return;
    let text: string;
    if (tab) {
      text = tabText(tab.id);
      await writeNow(tab.id);
    } else {
      const f = await readFile(ref);
      if (!f) return;
      text = f.text;
    }
    await saver.save(ref, text);
  };

  const namingTab = namingRegisters && tabs.find((t) => t.id === namingRegisters.id);
  /** Places a register may be: the project's XML files, and what is
   * stored, step by step. */
  const suggestRegister = async (typed: string): Promise<Suggestion[]> => {
    const id = namingTab && registerProject(namingTab);
    const files = typed.startsWith("/") || id === undefined ? undefined : await getProject(id).then((p) => p && listEntries(p));
    const own = rank((files?.files ?? []).filter((f) => f.path.endsWith(".xml")).map((f) => ({ value: f.path, detail: "project" })), typed);
    const [, database = "", rest] = /^\/?([^/]*)(?:\/(.*))?$/s.exec(typed) ?? [];
    const places = contextSuggestions(lister);
    const stored = rest === undefined ? (await places.databases(database)).map((d) => ({ value: `/${d.value}/`, label: `/${d.value}/`, detail: "database" })) : (await places.paths(database, rest)).map((p) => ({ ...p, value: `/${database}/${p.value}` }));
    return [...own, ...(typed.startsWith("/") || !own.length ? stored : [])];
  };

  docHandlers.current = {
    register: registerSource,
    onSave: () => {
      if (active.file) void keepFile();
      else if (active.document) void saveDocument();
      else if (project) setSavingTo(active.id);
    },
    onFormat: formatDocument,
    onRun: () => {
      if (active.stylesheet) void execute("run");
    },
    onChange: (id, text) => {
      const dirty = text !== saved.current.get(id);
      const tab = tabs.find((t) => t.id === id);
      if (tab?.document && !tab.loading && !!tab.document.dirty !== dirty) patch(id, (t) => ({ document: { ...t.document!, dirty } }));
      if (tab?.file) writeSoon(id);
      if (tab?.view === "outline") outlineSoon();
      refreshFor(id);
      detectSoon(id, text);
      save(tabs);
    },
    onCursor: (line, column) => onCursor(`Ln ${line}, Col ${column}`),
    onCaretPath: (path) => onCaretPath?.(path),
    onProblems: (id, problems) => patch(id, (t) => ({ problems, schema: problems.some((p) => p.source === "well-formedness") ? undefined : t.schema })),
    validate: async (id, text) => {
      const tab = tabs.find((t) => t.id === id);
      const ref = tab?.document;
      // A project file is checked in the browser, logged in or not: the
      // server cannot see it (decision `offline-validation`).
      const file = tab?.file;
      // A stylesheet's suggestions come from the XSLT schema and the
      // schema of what it writes, both shipped with Studio.
      if (tab?.stylesheet) outlineStylesheet(id, text);
      if (!file && (!ref || !client)) return { problems: [], languages: [] };
      let schema: SchemaCheck;
      let problems: Problem[] = [];
      let languages: readonly string[] = [];
      try {
        let report: { status: string; schemas: readonly string[]; note: string; languages: readonly string[]; issues: readonly SchemaIssue[] };
        if (file) {
          if (!VALIDATOR_BUILT) return { problems: [], languages: [] };
          report = await checkOffline(file.project, file.path, text);
        } else {
          const r = await client!.validate(ref!.database, ref!.path, text, { allowHttp: httpAnswer.current === "allowed" });
          if (r.httpSchemas.length > 0 && httpAnswer.current === undefined) setHttpAsk((asked) => asked ?? r.httpSchemas);
          report = r;
        }
        schema = {
          status: report.status === "no-schema" ? "unchecked" : report.status === "valid" ? "valid" : "invalid",
          schemas: file ? report.schemas.map(projectName) : [...report.schemas],
          note: report.note,
        };
        languages = report.languages;
        problems = schemaProblems(text, report.issues);
      } catch (e) {
        // A schema that does not load or may not be read, or a server
        // without Validate: the text is still well-formed, so say why
        // nothing more was checked.
        schema = { status: "unchecked", schemas: [], note: e instanceof Error ? e.message : String(e) };
      }
      patch(id, () => ({ schema }));
      // A stylesheet's own errors, as you type: compiled in the browser,
      // with the modules it includes and imports, without running it.
      if (tab?.stylesheet && VALIDATOR_BUILT) {
        try {
          const found = await staticCheck("xslt", moduleUri(tab), text, (u) => readModule(u, file?.project ?? project?.id));
          problems = [...problems, ...found.map((p) => stylesheetProblem(text, p))];
        } catch {
          // A Studio built without the module's static checks.
        }
      }
      // Its names, of which the compile says little: it stops at the first
      // error, and meets unknown variables and functions only in a run.
      if (tab?.stylesheet) {
        const found = await checkNames(moduleUri(tab), text, stylesheetReader(tab), () => modulesNear(tab), await ownSchemas(tab)).catch(() => []);
        const names = found.map((n) => ({ n, p: stylesheetProblem(text, { ...n, line: 0, column: 0 }) }));
        // The compile's own word for the same mistake is enough: it gets
        // the fixes. It goes when a stylesheet that includes this one
        // declares the name, which the compile can't know.
        const said = new Set<NameProblem>();
        problems = problems.flatMap((q) => {
          if (q.source !== "xslt") return [q];
          const near = names.filter(({ p }) => p.constraint === q.constraint && p.line === q.line).map(({ n }) => n);
          const named = near.filter((n) => q.message.includes(n.name)).sort((x, y) => y.name.length - x.name.length);
          const same = named[0] ?? near[0];
          if (!same) return [q];
          said.add(same);
          return same.excused ? [] : [{ ...q, fixes: same.fixes }];
        });
        for (const { n, p } of names) {
          if (!n.excused && !said.has(n)) problems.push({ ...p, severity: n.code === "unused" ? "hint" : "warning", fixes: n.fixes });
        }
      }
      const key = schema.schemas.join("\n");
      // A stylesheet is outlined above.
      if (!tab?.stylesheet) {
        if (ref && client) refreshOutline(id, key, () => client.describeSchema(ref.database, ref.path, text, { allowHttp: httpAnswer.current === "allowed" }));
        // A project file's schema is outlined in the browser, as it is
        // checked there.
        else if (file && VALIDATOR_BUILT) refreshOutline(id, key, () => outlineOffline(file.project, file.path, text));
      }
      return { problems, languages };
    },
    stylesheet: (id) => {
      const tab = tabsRef.current.find((t) => t.id === id);
      return tab?.stylesheet ? { uri: moduleUri(tab), read: stylesheetReader(tab), own: () => ownSchemas(tab) } : undefined;
    },
    checkReferences: (id) => !tabs.find((t) => t.id === id)?.stylesheet,
    outline: (id) => {
      // A stylesheet typed into while it is not well-formed is not checked
      // yet: its outline is asked for when suggestions are.
      if (!outlines.current.has(id) && id === activeRef.current && view.current && tabsRef.current.find((t) => t.id === id)?.stylesheet) {
        outlineStylesheet(id, view.current.state.doc.toString());
      }
      return outlines.current.get(id)?.outline;
    },
    docs: (id) => {
      const outline = outlines.current.get(id)?.outline;
      if (!outline?.found || outline.schemas.length === 0) return undefined;
      const known = schemaDocs.current.get(outline.schemas.join("\n"));
      if (known === undefined) readSchemaDocs(outline.schemas, tabsRef.current.find((t) => t.id === id)?.file?.project ?? project?.id);
      return known === "reading" ? undefined : known;
    },
    onShowProblems: () => patch(activeRef.current, () => ({ view: "problems" })),
    onFound: (found) => patch(activeRef.current, () => ({ found, view: "found" })),
    navigate: (_tab, v, what) => navigate(v, what),
    rename: (v) => renameName(v),
  };

  /** Reads the schema texts an outline names, a stored document such as
   * `/archive/letters.xsd`, a project file or a web address, for the
   * documentation they carry (`schemaDocs.ts`). A text that cannot be read
   * is left out. */
  function readSchemaDocs(schemas: string[], projectId: string | undefined) {
    const key = schemas.join("\n");
    schemaDocs.current.set(key, "reading");
    const one = async (s: string): Promise<string | undefined> => {
      const stored = /^\/([^/]+)\/(.+)$/.exec(s);
      if (stored) {
        if (!client) return undefined;
        const ref = { database: stored[1]!, path: stored[2]! };
        try {
          return (await client.retrieveDocumentTextVersioned(ref.database, ref.path)).text;
        } catch {
          return (await readStored(client, ref, true)).text;
        }
      }
      const found = await find(projectId, s);
      return "text" in found ? found.text : undefined;
    };
    void Promise.all(schemas.map((s) => one(s).catch(() => undefined))).then((texts) =>
      schemaDocs.current.set(key, readDocs(texts.filter((t): t is string => t !== undefined))),
    );
  }

  /** Asks for a stylesheet tab's outline: the XSLT schema's and that of
   * what it writes, shipped with Studio or the project's own, made in the
   * browser. */
  function outlineStylesheet(id: number, text: string) {
    const tab = tabsRef.current.find((t) => t.id === id);
    if (!VALIDATOR_BUILT || !tab) return;
    void ownSchemas(tab).then((own) => {
      const mine = own?.schemas ?? {};
      const key = ["xslt", ...outputSchemas(text, mine).map((s) => `${s.file} ${s.as ?? s.namespace}`), JSON.stringify(mine)].join("\n");
      refreshOutline(id, key, () => stylesheetOutlineOffline(text, mine, async (path) => (await ownSchema(own!.project, path)).outline));
    });
  }

  /** The schemas a stylesheet's or query's project has of its own; undefined
   * for one that is in no project, or a project that has none. */
  async function ownSchemas(tab: Pick<StoredTab, "file">): Promise<OwnSchemas | undefined> {
    if (!tab.file) return undefined;
    const { schemas } = await xsltSettings(tab.file.project).catch(() => ({ schemas: {} }));
    return Object.keys(schemas).length ? { project: tab.file.project, schemas } : undefined;
  }

  /** Asks for the outline of a document tab's schema (the server's, or the
   * browser's for a project file) when there
   * is none yet, when validation names other schemas than it did, or when
   * the outline is older than {@link OUTLINE_AGE}: a stored schema can
   * change without the document's hints changing. */
  function refreshOutline(id: number, key: string, describe: () => Promise<SchemaOutline>) {
    const known = outlines.current.get(id);
    if (known && (known.asking || (known.key === key && Date.now() - known.at < OUTLINE_AGE))) return;
    outlines.current.set(id, { outline: known?.outline, key, at: Date.now(), asking: true });
    describe().then(
      (outline) => {
        outlines.current.set(id, { outline, key, at: Date.now(), asking: false });
        // The first outline brings quick fixes to the problems found
        // before it: check the shown tab again.
        if (outline.found && !known?.outline && id === activeRef.current && view.current) recheck(view.current);
      },
      // An older server, or a schema that does not load: suggest from the
      // document's own names, and ask again later.
      () => outlines.current.set(id, { outline: undefined, key, at: Date.now(), asking: false }),
    );
  }

  const language = active.stylesheet
    ? "XSLT"
    : isXml(active)
      ? "XML"
      : active.xpath || fileKind(active.file?.path ?? active.document?.path ?? "") === "xpath"
        ? "XPath 3.1"
        : "XQuery 3.1";
  const scratch = !active.file && !active.document;
  const retypeRef = useRef(retype);
  retypeRef.current = retype;
  const pick = useMemo<LanguagePick>(
    () => ({ value: active.stylesheet ? "xslt" : active.xpath ? "xpath" : "xquery", set: (kind) => retypeRef.current(activeRef.current, kind, true) }),
    [active.stylesheet, active.xpath],
  );
  useEffect(() => onLanguage?.(language, scratch ? pick : undefined), [language, scratch, pick, onLanguage]);
  // Another tab's caret path, or none for a query tab.
  const xmlTab = editsXml(active);
  useEffect(() => {
    const state = view.current?.state ?? states.current.get(active.id);
    onCaretPath?.(xmlTab && state ? caretPath(state) : undefined);
  }, [active.id, xmlTab, onCaretPath]);

  // Permissions can arrive after a document opens.
  const readOnly = active.document ? !!active.loading || !canWrite(active.document.database, active.document.path) : !!active.file && !!active.loading;
  const xmlEditor = editsXml(active);
  useEffect(() => {
    if (view.current && (xmlEditor || active.document)) setReadOnly(view.current, readOnly);
  }, [readOnly, editorState, xmlEditor, active.document]);

  // Leaving the page with unsaved text Studio cannot keep asks first.
  useEffect(() => {
    const onUnload = (e: BeforeUnloadEvent) => {
      // Leaving drops the connection, which rolls back open transactions.
      if (tabs.some((t) => (t.document?.dirty && tabText(t.id).length > KEEP_UNSAVED) || t.tx)) e.preventDefault();
    };
    window.addEventListener("beforeunload", onUnload);
    return () => window.removeEventListener("beforeunload", onUnload);
  });

  handlers.current = {
    onRun: () => void execute("run"),
    onExplain: () => void execute("explain"),
    onChange: (text) => {
      if (active.file) writeSoon(active.id);
      // A stored query file is unsaved while its text differs from the
      // stored one.
      const dirty = text !== saved.current.get(active.id);
      if (active.document && !active.loading && !!active.document.dirty !== dirty) patch(active.id, (t) => ({ document: { ...t.document!, dirty } }));
      detectSoon(active.id, text);
      if (active.view === "outline") outlineSoon();
      save(tabs);
    },
    onCursor: (line, column) => {
      onCursor(`Ln ${line}, Col ${column}`);
      onCaretPath?.(undefined);
    },
    // Logged in, the server explains the query, knowing its databases and
    // extension functions; without a server, the browser checks it.
    checker: () => currentChecker(checker) ?? (VALIDATOR_BUILT ? browserChecker : undefined),
    language: () => (active.xpath || (active.file && fileKind(active.file.path) === "xpath") ? "xpath" : "xquery"),
    navigate: (v, what) => navigate(v, what),
    imported: async (text) => (/\bimport\s+module\b/.test(text) ? importedNames(moduleUri(active), text, stylesheetReader(active)) : []),
    module: () => ({ uri: moduleUri(active), read: stylesheetReader(active), own: () => ownSchemas(active), xpath: handlers.current.language?.() === "xpath" }),
    rename: (v) => renameName(v),
    lister,
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && aborts.current.has(active.id)) cancel();
      // Ctrl/⌘S saves a document tab wherever the focus is on the page,
      // not only in the editor, while the workbench is showing.
      const shown = !!view.current && view.current.dom.offsetParent !== null;
      // A stored query file's editor has no key for it, so this saves it
      // from there too.
      if (shown && active.document && (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "s" && (!view.current!.hasFocus || active.document.binary)) {
        e.preventDefault();
        void saveDocument();
      }
      // A file tab keeps its text in its project; Ctrl/⌘S writes it at
      // once, also from a query editor, which has no key for it.
      if (shown && active.file && (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "s" && !(editsXml(active) && view.current!.hasFocus)) {
        e.preventDefault();
        void keepFile();
      }
      // A query or stylesheet kept only in Studio: Ctrl/⌘S asks for a name
      // to save it under in the open project.
      if (shown && project && !active.file && !active.document && savingTo === undefined && (e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "s" && !(editsXml(active) && view.current!.hasFocus)) {
        e.preventDefault();
        setSavingTo(active.id);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const run = active.run;
  const explained = active.explained;
  const running = run.status === "running" || explained.status === "running";
  const shown = run.showAll ? run.items : run.items.slice(0, FIRST_ITEMS);
  /** The results read as a table, only while they are shown as one. */
  const table = useMemo(() => (active.asTable && run.items.length ? tableOf(run.items) : undefined), [active.asTable, run.items]);
  const tableRows = useMemo(() => (table ? sorted(table, active.sorting) : []), [table, active.sorting]);
  const shownRows = useMemo(() => (run.showAll ? tableRows : tableRows.slice(0, FIRST_ITEMS)), [tableRows, run.showAll]);
  const showSome = table ? shownRows.length : shown.length;
  const showOf = table ? tableRows.length : run.items.length;
  const showUnit = table?.inside ? ["row", "rows"] : ["item", "items"];
  /** All the rows, in the order shown, or made now from the list. */
  const saveCsv = () => {
    const t = table ?? tableOf(run.items);
    saveAs(toCsv(t, table ? tableRows : t.rows), `${active.title}.csv`, "text/csv");
  };
  const copyTable = () => table && void navigator.clipboard?.writeText(toPaste(table, tableRows));

  // Several JSON items are one JSON array, as the HTTP API answers them, so
  // a copied or downloaded result is valid JSON.
  const resultText = () => {
    const texts = run.items.map((i) => i.text);
    return active.output === "json" && texts.length > 1 ? `[\n${texts.join(",\n")}\n]` : texts.join("\n");
  };

  const rename = (id: number, value: string) => {
    setRenaming(undefined);
    const name = value.trim();
    if (name) patch(id, () => ({ title: name, named: true }));
    else patch(id, (t) => ({ title: tabName(states.current.get(id)?.doc.toString() ?? "") || t.title, named: false }));
  };
  const download = () => {
    const ext = active.output === "json" ? "json" : active.output === "text" ? "txt" : active.output.startsWith("x") || active.output === "auto" ? "xml" : active.output;
    saveAs(resultText(), `${active.title}.${ext}`);
  };

  /** The tab bar's + menu: the same kinds as a project's New file. A
   * query or a stylesheet opens in a tab right away, to be saved later; a
   * document or a schema needs a place, so it is made as a file of the open
   * project or, without one, in the database. */
  const addMenu = (): MenuEntry[] => {
    const item = (kind: NewKind, onSelect: () => void, hint?: string, disabled?: boolean): MenuEntry => ({
      label: (
        <span className="kind-item">
          <KindIcon kind={kind} />
          {kindInfo(kind).long}
          {hint !== undefined && "…"}
        </span>
      ),
      hint,
      disabled,
      onSelect,
    });
    const placed = (kind: NewKind) =>
      project && projectParts.newFile
        ? item(kind, () => projectParts.newFile!(kind), `in ${project.name}`)
        : item(kind, () => setNewDocument(kind), client ? "in the database" : "in a project", !client);
    return [
      item("xquery", () => addTab()),
      item("xpath", () => addTab("", undefined, true)),
      item("xslt", () => addStylesheet()),
      "-",
      ...NEW_KINDS.filter((k) => k.file === "xml").map((k) => placed(k.value)),
    ];
  };

  /** Every tab's More menu (the toolbar's "⋯"): what the tab is for,
   * then the editing helpers, then copying and where the file lives, and
   * for a query its results. Save, Format and Run stay on the toolbar. */
  const moreMenu = (): MenuEntry[] => {
    const mod = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl+";
    const command = (run: (v: EditorView) => boolean) => () => {
      const v = view.current;
      if (!v) return;
      v.focus();
      run(v);
    };
    const t = active;
    const ref = t.document;
    const file = t.file;
    const xml = isXml(t);
    const query = !editsXml(t);
    const schema = schemaOf(ref?.path ?? file?.path);
    const writable = !!ref && canWrite(ref.database, ref.path);
    const where = ref ? `${ref.database}/${ref.path}` : file?.path;
    const entries: (MenuEntry | false)[] = [
      // What this kind of tab is for.
      query && !!client?.supportsUpdates && !t.tx && !running && { label: "Begin transaction…", onSelect: () => setBeginOpen(true) },
      xml && !!ref && { label: "Query this document", onSelect: () => addTab("/*\n", { database: ref.database, path: ref.path }) },
      xml && !!ref && { label: "Transform with a new stylesheet", onSelect: () => addStylesheet(NEW_STYLESHEET, { database: ref.database, path: ref.path }) },
      !!t.stylesheet && !!file && VALIDATOR_BUILT && { label: "Schemas…", onSelect: () => setSchemasFor(t.id) },
      !!schema && { label: "Copy link for documents", hint: kindInfo(schema).label, onSelect: () => void navigator.clipboard?.writeText(schemaLink(schema, ref ? `/${ref.database}/${ref.path}` : file!.path)) },
      !!ref?.dirty && writable && { label: ref.binary ? "Revert to the stored file" : "Revert to the stored document", onSelect: () => revert(t.id) },
      !!ref?.dirty && writable && !!client && {
        label: ref.binary ? "Compare with the stored file" : "Compare with the stored document",
        onSelect: () => void compareStored(t.id).catch((e: unknown) => onStatus(`Not compared: ${e instanceof Error ? e.message : String(e)}`)),
      },
      "-",
      { label: "Find and replace", hint: `${mod}F`, onSelect: command(openSearchPanel) },
      { label: "Go to line", hint: actionKey("goToLine"), onSelect: command(gotoLine) },
      { label: "Comment line", hint: actionKey("toggleComment"), onSelect: command(toggleComment) },
      "-",
      query && !ref && !file && { label: "Duplicate tab", onSelect: () => addTab(tabText(t.id), t.context) },
      !!t.stylesheet && !ref && !file && { label: "Duplicate tab", onSelect: () => addStylesheet(tabText(t.id), t.context, t.parameters, t.initialTemplate, t.initialMode) },
      { label: query ? "Copy query" : t.stylesheet ? "Copy stylesheet" : "Copy document", onSelect: () => void navigator.clipboard?.writeText(tabText(t.id)) },
      { label: "Download", hint: fileName(t), onSelect: () => saveAs(tabText(t.id), fileName(t)) },
      !!where && { label: "Copy path", hint: where, onSelect: () => void navigator.clipboard?.writeText(where) },
      !!ref && { label: "Show in Browse", onSelect: () => onReveal(ref) },
      !!project && !!ref && { label: "Save a copy to project…", onSelect: () => setSavingTo(t.id) },
      !!client && !!file && (projectParts.linkOf?.(file.path)
        ? { label: "Update the database copy", hint: `${projectParts.linkOf(file.path)!.database}/${projectParts.linkOf(file.path)!.path}`, onSelect: () => void saveFileToDatabase(file) }
        : { label: "Copy to database…", onSelect: () => void saveFileToDatabase(file) }),
      !!project && !ref && !file && !query && { label: "Save to project…", hint: `${mod}S`, onSelect: () => setSavingTo(t.id) },
      "-",
      query && run.items.length > 0 && { label: "Copy all results", onSelect: () => void navigator.clipboard?.writeText(resultText()) },
      query && run.items.length > 0 && { label: "Download results", onSelect: download },
      query && run.items.length > 0 && { label: "Save results as CSV", onSelect: saveCsv },
    ];
    // No separator first, last or twice in a row.
    const out: MenuEntry[] = [];
    for (const e of entries) if (e && !(e === "-" && (!out.length || out[out.length - 1] === "-"))) out.push(e);
    while (out[out.length - 1] === "-") out.pop();
    return out;
  };

  // The explorer's sections: the open project's files and bookmarks, and
  // the history (ST-13 part 5).
  const projectParts = useProjectTree({
    project,
    active: active.file,
    onOpen: openFile,
    onMoved: fileMoved,
    onDeleted: fileDeleted,
    onSwitch: onSwitchProject,
    onProjects,
    onOpenDocument: (database, path, binary) => openDocument(binary ? { database, path, binary } : { database, path }),
    client,
    onBrowse,
    onSaveToDatabase: (ref) => void saveFileToDatabase(ref),
    onStatus,
  });

  /** The toolbar's "⋯" button with its menu, and the transaction form it
   * opens, the same on every kind of tab. */
  const moreButton = (
    // What the toolbar has no room for: the tab's less frequent actions,
    // and a query's transaction.
    <MoreButton items={moreMenu} buttonRef={beginButton} busy={beginOpen}>
      {beginOpen && (
        <BeginForm
          trigger={beginButton}
          database={active.context?.database ?? ""}
          onDone={(database) => {
            setBeginOpen(false);
            if (database) void begin(database);
          }}
        />
      )}
    </MoreButton>
  );

  /** Evaluates `expression` on the active document tab's text as it is
   * now, in the browser (`editor/xpath.ts`), and lists what it found. */
  const evaluateXPath = async (expression: string) => {
    const tab = active;
    const id = tab.id;
    const v = view.current;
    if (!v || !expression.trim()) return;
    const text = v.state.doc.toString();
    const title = expression.trim();
    patch(id, () => ({ xpathExpression: expression, view: "found", found: { kind: "xpath", title, items: [], total: 0, running: true } }));
    const failed = (error: string) => patch(id, () => ({ found: { kind: "xpath", title, items: [], total: 0, error } }));
    if (!VALIDATOR_BUILT) return failed("This Studio was built without its XPath processor.");
    const abort = new AbortController();
    try {
      const done = await transformOffline(
        {
          stylesheet: xpathStylesheet(expression, text),
          base: `${PROJECT_SCHEME}evaluate-xpath.xsl`,
          source: text,
          sourceBase: tab.file ? projectUri(tab.file.path) : `${PROJECT_SCHEME}${encodeURI(tab.title)}`,
          parameters: {},
          assertions: false,
        },
        tab.file?.project ?? project?.id,
        abort.signal,
        30_000,
      );
      const answer = JSON.parse(done.outputs[0]?.text ?? "{}") as { count: number; items: { path?: string; kind?: string; name?: string; text: string }[] };
      const places = locateAll(text, answer.items.map((i) => (i.path ? locatablePath(i.path) : "")));
      const items: FoundItem[] = answer.items.map((i, n) => {
        const at = i.path ? places[n] : undefined;
        // A value, or a node locate cannot place, has no place to go to.
        return { line: at?.line ?? 0, column: at?.column ?? 0, label: i.path ? readablePath(i.path) : (i.kind ?? "value"), text: i.text };
      });
      patch(id, () => ({ found: { kind: "xpath", title, items, total: answer.count } }));
    } catch (e) {
      const err = e instanceof OfflineTransformError ? `${e.code}: ${e.message}` : e instanceof Error ? e.message : String(e);
      failed(err);
    }
  };

  /** Copies the path of elements to the cursor in the active document tab. */
  const copyXPath = () => {
    const state = view.current?.state;
    const path = state && caretPath(state);
    if (!path) return onStatus("Put the cursor inside an element to copy its XPath");
    void navigator.clipboard?.writeText(path);
    onStatus(`Copied ${path}`);
  };

  /** A stylesheet tab showing a preview runs again a moment after its
   * text, its Source tab's text or a project file changes, so the page
   * follows the edits. */
  const refreshTimers = useRef(new Map<number, number>());
  const transformRef = useRef(transform);
  transformRef.current = transform;
  const refreshSoon = (id: number) => {
    const t = tabsRef.current.find((x) => x.id === id);
    if (!t?.stylesheet || !t.previews?.length || t.loading || t.pendingRun) return;
    window.clearTimeout(refreshTimers.current.get(id));
    refreshTimers.current.set(
      id,
      window.setTimeout(() => {
        refreshTimers.current.delete(id);
        const now = tabsRef.current.find((x) => x.id === id);
        if (now?.stylesheet && now.previews?.length) void transformRef.current(now, tabText(id), true);
      }, REFRESH_DELAY),
    );
  };
  /** Refreshes the previews that read the tab `changed`. */
  const refreshFor = (changed: number) => {
    for (const t of tabsRef.current) if (t.id === changed || t.sourceTab === changed) refreshSoon(t.id);
  };
  useEffect(
    () =>
      onProjectChange(() => {
        for (const t of tabsRef.current) if (t.stylesheet && t.previews?.length) refreshSoon(t.id);
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  // A stylesheet tab opened for a preview runs once its text is read.
  useEffect(() => {
    const t = tabs.find((x) => x.pendingRun && !x.loading);
    if (!t) return;
    patch(t.id, () => ({ pendingRun: undefined }));
    if (t.stylesheet) void transform(t, tabText(t.id));
    else onStatus(`${t.title} is not a stylesheet`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tabs]);

  /** Previews the active XML tab through the stylesheet its
   * `xml-stylesheet` instruction names: a project file or a stored
   * document, opened in a stylesheet tab with this tab as its Source. */
  const previewWithStylesheet = () => {
    const xml = active;
    const href = xmlStylesheetHref(tabText(xml.id));
    if (!href) return onStatus("The document has no xml-stylesheet instruction for an XSLT stylesheet");
    let uri: string;
    try {
      uri = new URL(href, moduleUri(xml)).href;
    } catch {
      return onStatus(`${href} is not an address Studio can read`);
    }
    const projectId = xml.file?.project ?? project?.id;
    const tabOf = () => tabsRef.current.find((t) => (t.file || t.document) && moduleUri(t) === uri && (!t.file || t.file.project === projectId));
    if (!tabOf()) {
      const stored = storedRef(uri);
      if (stored) openDocument({ database: stored.database, path: stored.path });
      else if (uri.startsWith(PROJECT_SCHEME) && projectId !== undefined) openFile({ project: projectId, path: decodeURI(uri.slice(PROJECT_SCHEME.length)) });
      else return onStatus(`${href} is not in the project or the database; open it as a stylesheet tab and pick this tab as its Source`);
    }
    const sheet = tabOf();
    if (!sheet) return;
    patch(sheet.id, () => ({ sourceTab: xml.id, context: null, previews: [0], scripts: undefined, view: "results", pendingRun: true }));
    switchTo(sheet.id);
  };

  /** Reads an included or imported module, for code navigation: an open
   * tab's text as it is now, else the project file, the stored document,
   * or a download. */
  const readModule = async (uri: string, projectId: string | undefined): Promise<string | undefined> => {
    const open = tabsRef.current.find((t) => !t.loading && (t.file || t.document) && moduleUri(t) === uri && (!t.file || t.file.project === projectId));
    if (open) return tabText(open.id);
    const stored = storedRef(uri);
    // A stored module, XML or a binary query file, as stored.
    if (stored) return client ? (await readStored(client, stored, true)).text : undefined;
    const found = await find(projectId, uri);
    return "text" in found ? found.text : undefined;
  };

  /** An HTML output with the project's or database's files it names by a
   * relative address, next to the tab's source, else the stylesheet. */
  const withPreviewFiles = (tab: Tab, html: string, scripts: boolean): Promise<string> => {
    const source = tabsRef.current.find((t) => t.id === tab.sourceTab);
    const base = source && (source.file || source.document) ? moduleUri(source) : tab.context?.path ? storedUri(tab.context.database, tab.context.path) : moduleUri(tab);
    const projectId = tab.file?.project ?? source?.file?.project ?? project?.id;
    return withFiles(html, base, async (uri) => {
      const stored = storedRef(uri);
      if (stored) return client ? (await client.retrieve(stored.database, stored.path)).data : undefined;
      if (!uri.startsWith(PROJECT_SCHEME) || projectId === undefined) return undefined;
      return readBytes({ project: projectId, path: decodeURI(uri.slice(PROJECT_SCHEME.length)) });
    }, scripts);
  };

  /** Texts of stored modules read lately, so that checking as one types
   * does not ask the server for each of them every time. */
  const storedTexts = useRef(new Map<string, { at: number; text: Promise<string | undefined> }>());
  /** Reads modules for a stylesheet tab: as `readModule`, but stored ones
   * at most every half a minute. */
  const stylesheetReader = (tab: ModuleTab) => {
    const projectId = tab.file?.project ?? project?.id;
    return (uri: string): Promise<string | undefined> => {
      const open = tabsRef.current.some((t) => t.document && !t.loading && moduleUri(t) === uri);
      if (!storedRef(uri) || open) return readModule(uri, projectId);
      const had = storedTexts.current.get(uri);
      if (had && Date.now() - had.at < MODULE_AGE) return had.text;
      const text = readModule(uri, projectId).catch(() => undefined);
      storedTexts.current.set(uri, { at: Date.now(), text });
      return text;
    };
  };

  /** The stylesheets that may include or import `tab`'s, or for a query the
   * queries that may import it: those of its project, or of its database,
   * and the open ones. Undefined when the database has too many to look
   * through or can't be read. */
  const moduleLists = useRef(new Map<string, { at: number; uris: Promise<string[] | undefined> }>());
  const modulesNear = async (tab: ModuleTab): Promise<string[] | undefined> => {
    const language = moduleLanguage(tab) ?? "xslt";
    // A query not saved to a project may import the open one's modules.
    const projectId = tab.file?.project ?? (language === "xquery" ? project?.id : undefined);
    const key = `${language} ${tab.document ? `db ${tab.document.database}` : `project ${projectId}`}`;
    let list = moduleLists.current.get(key);
    if (!list || Date.now() - list.at > MODULE_AGE) {
      const uris = tab.document ? storedModules(tab.document.database, language) : projectModules(projectId, language);
      list = { at: Date.now(), uris: uris.catch(() => undefined) };
      moduleLists.current.set(key, list);
    }
    const uris = await list.uris;
    const open = tabsRef.current.filter((t) => moduleLanguage(t) === language && (tab.document ? t.document?.database === tab.document.database : t.file && t.file.project === projectId));
    return uris && [...new Set([...open.map(moduleUri), ...uris])];
  };
  const projectModules = async (id: string | undefined, language: ModuleLanguage): Promise<string[]> => {
    const p = id === undefined ? undefined : await getProject(id);
    return p ? (await listEntries(p)).files.filter((f) => fileKind(f.path) === language).map((f) => projectUri(f.path)) : [];
  };
  const storedModules = async (database: string, language: ModuleLanguage): Promise<string[] | undefined> => {
    if (!client) return undefined;
    const out: string[] = [];
    const folders = [""];
    for (let i = 0; i < folders.length; i++) {
      if (i >= MOST_COLLECTIONS || out.length > MOST_STYLESHEETS) return undefined;
      const folder = folders[i]!;
      const l = await client.listCollection(database, folder);
      const at = (name: string) => (folder ? `${folder}/${name}` : name);
      folders.push(...l.collections.map((c) => at(c.slice(c.lastIndexOf("/") + 1))));
      out.push(...l.resources.filter((r) => fileKind(r.name) === language).map((r) => storedUri(database, at(r.name))));
    }
    return out;
  };

  /** A module's name as Found shows it. */
  const moduleName = (uri: string) => {
    const stored = storedRef(uri);
    return stored ? `${stored.database} / ${stored.path}` : projectName(uri);
  };

  /** Where to select once a tab opened for it has its text. */
  const revealing = useRef<{ id: number; from: number; to: number } | undefined>(undefined);
  const reveal = (id: number, from: number, to = from) => {
    const v = view.current;
    if (id === activeRef.current && v) {
      const length = v.state.doc.length;
      v.dispatch({ selection: { anchor: Math.min(from, length), head: Math.min(to, length) }, scrollIntoView: true });
      v.focus();
      return;
    }
    revealing.current = { id, from, to };
    switchTo(id);
  };
  useEffect(() => {
    const r = revealing.current;
    if (!r || r.id !== activeId || !view.current) return;
    const loading = tabsRef.current.find((t) => t.id === r.id)?.loading;
    if (loading === "loading") return;
    revealing.current = undefined;
    if (!loading) reveal(r.id, r.from, r.to);
    // Runs once the tab's text is in the editor.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editorState, activeId, active.loading]);

  // The same for a document opened at an element. It counts `went` too: a
  // document already open and shown changes nothing else here.
  useEffect(() => {
    const g = goingTo.current;
    if (!g || g.id !== activeId || !view.current) return;
    const loading = tabsRef.current.find((t) => t.id === g.id)?.loading;
    if (loading === "loading") return;
    goingTo.current = undefined;
    const at = loading ? undefined : locateAll(view.current.state.doc.toString(), [g.path])[0];
    if (at) goToProblem(view.current, at);
  }, [editorState, activeId, active.loading, went]);

  /** Opens the module at `uri` in a tab, or switches to its tab, and
   * selects `from`..`to` in it. */
  const openModule = (uri: string, language: ModuleLanguage | undefined, from: number, to = from) => {
    const projectId = active.file?.project ?? project?.id;
    const tabOf = () => tabsRef.current.find((t) => (t.file || t.document) && moduleUri(t) === uri && (!t.file || t.file.project === projectId));
    const there = tabOf();
    if (there) return reveal(there.id, from, to);
    const stored = storedRef(uri);
    // A stored XQuery module is not XML: it opens as a stored query does.
    if (stored) openDocument({ database: stored.database, path: stored.path, binary: language === "xquery" || undefined });
    else if (uri.startsWith(PROJECT_SCHEME) && projectId !== undefined) openFile({ project: projectId, path: decodeURI(uri.slice(PROJECT_SCHEME.length)) });
    else return onStatus(`${uri} cannot be opened here`);
    const opened = tabOf();
    if (opened) revealing.current = { id: opened.id, from, to };
  };

  /** Goes to an entry of the Found list: in the tab, or in another module. */
  const goToItem = (item: FoundItem) => {
    const language = moduleLanguage(active);
    if (item.uri && language) return openModule(item.uri, language, item.from ?? 0, item.to);
    const v = view.current;
    if (!v) return;
    const at = item.from ?? (item.line <= v.state.doc.lines ? Math.min(v.state.doc.line(item.line).from + item.column - 1, v.state.doc.length) : 0);
    reveal(activeRef.current, at, item.to ?? at);
  };

  /** Go to Definition on a TEI pointer into another document, such as
   * `persons.xml#p1` in a document tab: opens that document, found next to
   * the tab's own (in the project, or in the database), at the element
   * with the id. False when the cursor is on no such pointer. */
  const goToOtherDocument = (tab: Tab, v: EditorView): boolean => {
    const pointer = outsidePointerAt(v.state.doc.toString(), v.state.selection.main.head);
    if (!pointer) return false;
    let uri: string;
    try {
      uri = new URL(pointer.document, moduleUri(tab)).href;
    } catch {
      onStatus(`${pointer.document} is not a document's address`);
      return true;
    }
    readModule(uri, tab.file?.project ?? project?.id).then(
      (text) => {
        if (text === undefined) return onStatus(`${pointer.document} could not be found`);
        const at = idDefinition(text, pointer.id);
        if (!at) return onStatus(`No element in ${pointer.document} has the id ${pointer.id}`);
        openModule(uri, undefined, at.from);
      },
      (e: unknown) => onStatus(e instanceof Error ? e.message : String(e)),
    );
    return true;
  };

  /** Go to Definition and Find References in the active stylesheet or
   * XQuery tab, across the modules it includes or imports (ST-12c);
   * false in other tabs. */
  const navigate = (v: EditorView, what: "definition" | "references"): boolean => {
    const tab = tabsRef.current.find((t) => t.id === activeRef.current);
    const language = tab && moduleLanguage(tab);
    if (tab && !language && what === "definition") return goToOtherDocument(tab, v);
    if (!tab || !language) return false;
    const projectId = tab.file?.project ?? project?.id;
    const read = (uri: string) => readModule(uri, projectId);
    const args = [moduleUri(tab), v.state.doc.toString(), v.state.selection.main.head, language, read, moduleName] as const;
    const failed = (e: unknown) => onStatus(e instanceof Error ? e.message : String(e));
    if (what === "definition") {
      goToDefinition(...args).then((r) => {
        if (!r?.go) return onStatus("No declaration found for the name at the cursor");
        if (r.found) patch(tab.id, () => ({ found: r.found, view: "found" }));
        if (r.go.uri) openModule(r.go.uri, language, r.go.from ?? 0, r.go.to);
        else reveal(tab.id, r.go.from ?? 0, r.go.to);
      }, failed);
    } else {
      findReferences(...args).then((found) => {
        if (!found) return onStatus("Put the cursor on a name to find its references");
        patch(tab.id, () => ({ found, view: "found" }));
      }, failed);
    }
    return true;
  };

  /** The schema an ODD in a project file compiles to, being saved: the
   * file's project, its folder, and the names taken there. */
  const [savingOdd, setSavingOdd] = useState<{ tab: number; ref: FileRef; taken: Set<string> }>();
  const compileTab = async (tab: Tab): Promise<string> => {
    const uri = moduleUri(tab);
    const projectId = tab.file?.project ?? project?.id;
    return compileOdd(uri, async (u) => (u === uri ? tabText(tab.id) : readModule(u, projectId)), projectId);
  };
  /** Saves the RELAX NG schema of the active tab's ODD: next to a project
   * file, else as a download. */
  const saveOdd = async (tab: Tab) => {
    if (tab.file) {
      const p = await getProject(tab.file.project);
      const taken = new Set(p ? (await listEntries(p)).files.map((f) => f.path) : []);
      setSavingOdd({ tab: tab.id, ref: { project: tab.file.project, path: `${tab.file.path.replace(/\.odd(\.xml)?$|\.xml$/i, "")}.rng` }, taken });
      return;
    }
    try {
      const url = URL.createObjectURL(new Blob([await compileTab(tab)], { type: "application/xml" }));
      Object.assign(document.createElement("a"), { href: url, download: `${tab.title.replace(/\.odd(\.xml)?$|\.xml$/i, "")}.rng` }).click();
      URL.revokeObjectURL(url);
    } catch (e) {
      note(tab.id, { kind: "error", text: e instanceof Error ? e.message : String(e) }, true);
    }
  };

  /** The name being renamed: where it is, in which text, and the
   * stylesheets or queries that may use it; undefined when they can't all be known. */
  const [renamingName, setRenamingName] = useState<{ tab: number; name: string; offset: number; text: string; language: ModuleLanguage; others: string[] | undefined }>();
  /** Rename on a name the active stylesheet or query declares; false elsewhere. */
  const renameName = (v: EditorView): boolean => {
    const tab = tabsRef.current.find((t) => t.id === activeRef.current);
    const language = tab && moduleLanguage(tab);
    if (!tab || !language) return false;
    const text = v.state.doc.toString();
    const offset = v.state.selection.main.head;
    const name = renamable(moduleUri(tab), text, offset, language);
    if (name === undefined) return false;
    if (v.state.readOnly) {
      onStatus(`You may read this ${MODULE_WORD[language]} but not change it`);
      return true;
    }
    // Looked up afresh: a rename must not miss a stylesheet just added.
    moduleLists.current.clear();
    void modulesNear(tab).then((others) => setRenamingName({ tab: tab.id, name, offset, text, language, others }));
    return true;
  };

  /** Changes a tab's text, shown or not, as an edit of the user's. */
  const editTab = (id: number, changes: Array<{ from: number; to: number; insert: string }>) => {
    if (id === activeRef.current && view.current) {
      view.current.dispatch({ changes, userEvent: "input.rename" });
      return;
    }
    const state = states.current.get(id)!.update({ changes, userEvent: "input.rename" }).state;
    states.current.set(id, state);
    const dirty = state.doc.toString() !== saved.current.get(id);
    patch(id, (t) => (t.document ? { document: { ...t.document, dirty } } : {}));
    if (tabsRef.current.find((t) => t.id === id)?.file) writeSoon(id);
    refreshFor(id);
  };

  /** Opens a stylesheet or query in a tab behind the active one; its id once its
   * text is read. */
  const openBehind = async (uri: string, language: ModuleLanguage, projectId: string | undefined): Promise<number> => {
    const stored = storedRef(uri);
    const file = uri.startsWith(PROJECT_SCHEME) && projectId !== undefined ? { project: projectId, path: decodeURI(uri.slice(PROJECT_SCHEME.length)) } : undefined;
    if (!stored && !file) throw new Error(`${uri} can't be changed from here.`);
    const id = addBehind(stored && { ...stored, ...(language === "xquery" && { binary: true }) }, file, language === "xslt" || undefined);
    await (stored ? load(id, stored) : openText(id, file!));
    return id;
  };

  /** Renames in every module that uses the name, each in a tab, so that
   * each can be looked at and undone; all of them, or none. */
  const applyRename = async (r: NonNullable<typeof renamingName>, newName: string) => {
    const tab = tabsRef.current.find((t) => t.id === r.tab);
    if (!tab || tabText(tab.id) !== r.text) throw new Error(`The ${MODULE_WORD[r.language]} changed meanwhile. Close this and rename again.`);
    const projectId = tab.file?.project ?? project?.id;
    const modules = await renameChanges(moduleUri(tab), r.text, r.offset, newName, r.language, (uri) => readModule(uri, projectId), r.others ?? []);
    if (!modules.length) return;
    for (const m of modules) {
      const stored = storedRef(m.uri);
      // The queries looked through are those next to this one.
      if (r.language === "xquery" && stored?.database !== tab.document?.database) throw new Error(`The name is also used in ${moduleName(m.uri)}, and queries there may use it that this one doesn't know of. Rename it there.`);
      if (stored && !canWrite(stored.database, stored.path)) throw new Error(`The name is also used in ${moduleName(m.uri)}, which you may not change.`);
    }
    const tabOf = (uri: string) => tabsRef.current.find((t) => (t.file || t.document ? moduleUri(t) === uri && (!t.file || t.file.project === projectId) : t.id === tab.id && moduleUri(t) === uri))?.id;
    const places: Array<{ id: number; m: (typeof modules)[number] }> = [];
    for (const m of modules) places.push({ id: tabOf(m.uri) ?? (await openBehind(m.uri, r.language, projectId)), m });
    for (const { id, m } of places) if (tabText(id) !== m.text) throw new Error(`${moduleName(m.uri)} could not be read, or changed meanwhile. Nothing was renamed.`);
    for (const { id, m } of places) editTab(id, m.changes);
    const uses = modules.reduce((n, m) => n + m.changes.length, 0);
    const unsaved = modules.filter((m) => storedRef(m.uri)).length;
    onStatus(`Renamed in ${uses} ${uses === 1 ? "place" : "places"}${modules.length > 1 ? ` in ${modules.length} ${r.language === "xslt" ? "stylesheets" : "queries"}` : ""}${unsaved > 1 ? "; save each of them" : ""}`);
  };

  // ---------- the Search panel ----------

  const [side, setSide] = useState<"files" | "search">("files");
  const [searchFor, setSearchFor] = useState<SearchRequest>();
  /** Shows the Search panel; without a word, for what is selected. */
  function showSearch(what: Omit<SearchRequest, "n">) {
    const s = view.current?.state;
    const selected = s?.sliceDoc(s.selection.main.from, s.selection.main.to) ?? "";
    const find = what.find ?? (what.database === undefined && selected.length <= 200 && !selected.includes("\n") ? selected : "");
    setSide("search");
    setSearchFor((r) => ({ ...what, find: find || undefined, n: (r?.n ?? 0) + 1 }));
  }
  const fileTab = (path: string) => tabsRef.current.find((t) => !t.loading && t.file?.project === project?.id && t.file?.path === path);
  /** A project file's text as it is now: its tab's, if it is open. */
  const fileText = async (path: string): Promise<string | undefined> => {
    const tab = fileTab(path);
    return tab ? tabText(tab.id) : (await readFile({ project: project!.id, path }))?.text;
  };
  /** Changes files of the project: in their tabs, where the change can be
   * undone too, and the others in place. When one cannot be written, those
   * written before it are put back. */
  const changeFiles = async (changes: Change[]) => {
    const texts: string[] = [];
    for (const c of changes) {
      const now = await fileText(c.path);
      const text = now === undefined ? undefined : applyEdits(now, c.edits);
      if (text === undefined) throw new NotReplaced("it was changed since it was read", c.path);
      texts.push(text);
    }
    const written: Array<{ change: Change; before: string }> = [];
    try {
      for (const [i, c] of changes.entries()) {
        if (fileTab(c.path)) continue;
        const ref = { project: project!.id, path: c.path };
        const before = (await readFile(ref))?.text;
        if (before === undefined || applyEdits(before, c.edits) !== texts[i]) throw new NotReplaced("it was changed since it was read", c.path);
        await writeFile(ref, texts[i]!).catch((e: unknown) => {
          throw new NotReplaced(e instanceof Error ? e.message.replace(/\.$/, "") : String(e), c.path);
        });
        written.push({ change: c, before });
      }
    } catch (e) {
      const stuck: string[] = [];
      for (const w of written) await writeFile({ project: project!.id, path: w.change.path }, w.before).catch(() => stuck.push(w.change.path));
      if (stuck.length) throw new Error(`Only part was replaced: ${stuck.join(", ")} could not be put back. ${e instanceof Error ? e.message : String(e)}`);
      throw e;
    }
    // Last, since a tab's change cannot fail.
    for (const c of changes) {
      const tab = fileTab(c.path);
      if (tab && !written.some((w) => w.change === c)) editTab(tab.id, c.edits);
    }
  };
  /** Opens a place the Search panel found. */
  const showPlace = async (at: { database?: string; path: string }, from: number, to: number) => {
    if (at.database === undefined) {
      // The editor counts a line's end as one character, a file may have two.
      const text = (await fileText(at.path).catch(() => undefined)) ?? "";
      const ends = (upTo: number) => text.slice(0, upTo).split("\r\n").length - 1;
      [from, to] = [from - ends(from), to - ends(to)];
    }
    const tabOf = () => tabsRef.current.find((t) => (at.database === undefined ? t.file?.project === project?.id && t.file?.path === at.path : t.document?.database === at.database && t.document?.path === at.path));
    const there = tabOf();
    if (there) return reveal(there.id, from, to);
    if (at.database === undefined) openFile({ project: project!.id, path: at.path });
    else openDocument({ database: at.database, path: at.path });
    const opened = tabOf();
    if (opened) revealing.current = { id: opened.id, from, to };
  };

  // The Outline of a stylesheet or XQuery tab, from its text a moment
  // after the last change.
  const [outlineTick, setOutlineTick] = useState(0);
  const outlineTimer = useRef<number | undefined>(undefined);
  const outlineSoon = () => {
    window.clearTimeout(outlineTimer.current);
    outlineTimer.current = window.setTimeout(() => setOutlineTick((n) => n + 1), 300);
  };
  const activeLanguage = moduleLanguage(active);
  // Without a server a query has no results or plan, only its outline.
  const withoutServer = (t: Tab, v: Tab["view"]) => !client && !editsXml(t) && ((v === "results" && t.run.items.length === 0) || (v === "plan" && t.explained.plan === undefined));
  const shownView = !withoutServer(active, active.view) ? active.view : activeLanguage ? "outline" : "messages";
  const showOutline = shownView === "outline" && !!activeLanguage;
  const outline = useMemo(() => {
    if (!showOutline || !activeLanguage) return [];
    const text = tabText(active.id);
    return outlineOf(text, activeLanguage).map((e) => ({ ...e, line: text.slice(0, e.from).split("\n").length }));
    // outlineTick: the text changed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [showOutline, activeLanguage, active.id, outlineTick, editorState]);

  return (
    <>
      <div className="panel explorer sectioned" style={{ flexBasis: explorerWidth }}>
        <div className="segmented wide side-switch" role="tablist" aria-label="Side panel">
          <button type="button" role="tab" aria-selected={side === "files"} onClick={() => setSide("files")}>
            Files
          </button>
          <button type="button" role="tab" aria-selected={side === "search"} title={`Search and replace (${navigator.platform.startsWith("Mac") ? "⇧⌘F" : "Ctrl+Shift+F"})`} onClick={() => showSearch({})}>
            Search
          </button>
        </div>
        {/* Both stay, so that a search is still there after a look at the files. */}
        <div className="side-view" hidden={side !== "search"}>
          <SearchPanel project={project} client={client} canWrite={canWrite} request={searchFor} readFile={fileText} changeFiles={changeFiles} onShow={(at, from, to) => void showPlace(at, from, to)} />
        </div>
        <div className="side-view" hidden={side !== "files"}>
        <Sections
          name="query"
          initial={{ files: 3, database: 2, history: 2 }}
          sections={[
            { id: "files", label: "Project", title: projectParts.title, tools: projectParts.tools, children: projectParts.files },
            // What belongs to a server shows only while connected to one.
            ...(client && projectParts.bookmarks ? [{ id: "database", label: "In the database", tools: projectParts.bookmarkTools, children: projectParts.bookmarks }] : []),
            ...(client ? [{
              id: "history",
              label: "History",
              tools: history.length > 0 && <HeadButton label="Clear" onClick={() => setHistory(clearHistory())} />,
              children: history.length === 0 ? <div className="empty">Queries you run appear here.</div> : (
        <div className="history-list">
          {history.map((q, i) => (
            <button
              key={i}
              type="button"
              className="row history"
              title={q}
              onClick={() => addTab(q)}
              onContextMenu={(e) =>
                contextMenu.open(e, historyLabel(q), [
                  { label: "Open in a new query", onSelect: () => addTab(q) },
                  { label: "Copy query", onSelect: () => void navigator.clipboard?.writeText(q) },
                  "-",
                  { label: "Remove from history", onSelect: () => setHistory(removeHistory(q)) },
                ])
              }
            >
              <span className="name mono">{historyLabel(q)}</span>
              {runs[q] && <span className="meta">{runMeta(runs[q])}</span>}
            </button>
          ))}
        </div>
              ),
            }] : []),
          ]}
        />
        </div>
        {projectParts.overlays}
        {newDocument && client && (
          <NewDocumentDialog
            client={client}
            kind={newDocument}
            onClose={() => setNewDocument(undefined)}
            onCreated={(ref) => openDocument(ref)}
          />
        )}
      </div>
      <Splitter axis="x" label="Resize the explorer" value={explorerWidth} size={EXPLORER} onChange={setExplorerWidth} />
      <main className="workbench" ref={workbench}>
        <section className="panel editor-panel" aria-label="Editor" ref={editorPanel} style={{ "--editor-height": `${editorHeight}px` } as CSSProperties}>
          <div className="tabstrip">
            {/* While the tabs scroll, a chevron at either end; both stay
                while they do, so the tabs never shift. */}
            {overflow.some && (
              <button type="button" className="tab-scroll left" tabIndex={-1} aria-label="Scroll the tabs left" disabled={!overflow.left} onClick={() => scrollTabs(-1)}>
                <Icon name="chev" size={14} />
              </button>
            )}
            <div
              className="tabs"
              role="tablist"
              aria-label="Queries"
              ref={tabList}
              // A mouse wheel scrolls the tabs sideways; a trackpad already does.
              onWheel={(e) => {
                if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) e.currentTarget.scrollLeft += e.deltaY;
              }}
              onScroll={measureTabs}
            >
              {tabs.map((t) => (
                <div
                  key={t.id}
                  role="tab"
                  tabIndex={t.id === activeId ? 0 : -1}
                  aria-selected={t.id === activeId}
                  className="tab"
                  onClick={() => switchTo(t.id)}
                  onKeyDown={(e) => e.key === "Enter" && switchTo(t.id)}
                  onAuxClick={(e) => e.button === 1 && closeTab(t.id)}
                  title={t.document ? `${t.document.database} / ${t.document.path}` : t.file ? `Project file ${t.file.path}` : undefined}
                  onContextMenu={(e) =>
                    contextMenu.open(e, t.title, t.document ? documentTabMenu(t, t.document) : t.file ? fileTabMenu(t) : t.stylesheet ? stylesheetTabMenu(t) : [
                      { label: "Rename", onSelect: () => setRenaming(t.id) },
                      { label: "Duplicate", onSelect: () => addTab(tabText(t.id), t.context) },
                      { label: "Copy query", onSelect: () => void navigator.clipboard?.writeText(tabText(t.id)) },
                      !!project && { label: "Save to project…", hint: navigator.platform.startsWith("Mac") ? "⌘S" : "Ctrl+S", onSelect: () => setSavingTo(t.id) },
                      "-",
                      { label: "Close", hint: "Middle-click", onSelect: () => closeTab(t.id) },
                      tabs.length > 1 && { label: "Close other tabs", onSelect: () => closeOthers(t.id) },
                    ])
                  }
                >
                  <span className="flare left" />
                  <Icon name={t.file ? iconFor(fileKind(t.file.path)) : t.stylesheet ? "transform" : t.document && !t.document.binary ? "xml" : "query"} size={14} />
                  {renaming === t.id ? (
                    <input
                      className="title rename"
                      aria-label="Tab name"
                      defaultValue={t.title}
                      autoFocus
                      onFocus={(e) => e.target.select()}
                      onClick={(e) => e.stopPropagation()}
                      onBlur={(e) => rename(t.id, e.target.value)}
                      onKeyDown={(e) => {
                        e.stopPropagation();
                        if (e.key === "Enter") rename(t.id, e.currentTarget.value);
                        if (e.key === "Escape") setRenaming(undefined);
                      }}
                    />
                  ) : (
                    <span className="title" title={t.document || t.file ? undefined : "Double-click to rename"} onDoubleClick={() => !t.document && !t.file && setRenaming(t.id)}>
                      {t.title}
                    </span>
                  )}
                  {(t.run.status === "running" || t.explained.status === "running") && <span className="dirty" title="Running" />}
                  {t.document?.dirty && <span className="dirty unsaved" title="Unsaved changes" aria-label="Unsaved changes" />}
                  {t.tx && <span className="dirty unsaved" title={`Transaction open on ${t.tx.database}`} aria-label="Transaction open" />}
                  <span
                    role="button"
                    tabIndex={-1}
                    className="close"
                    aria-label={`Close ${t.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(t.id);
                    }}
                  >
                    <Icon name="x" size={12} />
                  </span>
                  <span className="flare right" />
                </div>
              ))}
            </div>
            {overflow.some && (
              <button type="button" className="tab-scroll right" tabIndex={-1} aria-label="Scroll the tabs right" disabled={!overflow.right} onClick={() => scrollTabs(1)}>
                <Icon name="chev" size={14} />
              </button>
            )}
            {/* The same kinds as a project's New file: a query or a
                stylesheet opens right away, a document asks where it goes. */}
            <button
              type="button"
              className="btn ghost add icon"
              aria-label="New tab"
              title="New tab"
              aria-haspopup="menu"
              aria-expanded={!!addAt}
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setAddAt((m) => (m ? undefined : { x: r.left, y: r.bottom + 4 }));
              }}
            >
              <Icon name="plus" size={14} />
            </button>
            {addAt && <Menu label="New tab" x={addAt.x} y={addAt.y} items={addMenu()} onClose={() => setAddAt(undefined)} />}
          </div>
          {editsXml(active) ? (
            <DocumentBar
              tab={active}
              document={active.document}
              file={active.file}
              onSaveToProject={project && active.stylesheet && !active.file && !active.document ? () => setSavingTo(active.id) : undefined}
              readOnly={readOnly}
              onReveal={() => onReveal(active.document!)}
              onFormat={formatDocument}
              onSave={() => void saveDocument()}
              onProblems={() => patch(active.id, () => ({ view: "problems" }))}
              more={moreButton}
              transform={
                active.stylesheet && (
                  <>
                    <span style={{ position: "relative" }}>
                      <button ref={contextButton} type="button" className="quiet" aria-expanded={contextOpen} onClick={() => setContextOpen((o) => !o)}>
                        Source <span className="value">{sourceSummary(active, tabs)}</span>
                        <Icon name="chevd" size={12} />
                      </button>
                      {contextOpen && (
                        <ContextForm
                          trigger={contextButton}
                          value={active.context}
                          lister={lister}
                          stored={!!client}
                          title="Source document"
                          hint="The document the stylesheet transforms. Without one, name an initial template under Parameters."
                          openTabs={tabs
                            .filter((t) => t.id !== active.id && !t.stylesheet && (!!t.document || (!!t.file && /\.xml$/i.test(t.file.path))))
                            .map((t) => ({ id: t.id, title: t.title, picked: t.id === active.sourceTab }))}
                          onTab={(sourceTab) => {
                            patch(active.id, () => ({ sourceTab, context: null }));
                            setContextOpen(false);
                          }}
                          onDone={(context) => {
                            if (context !== undefined) patch(active.id, () => ({ context, sourceTab: undefined }));
                            setContextOpen(false);
                          }}
                        />
                      )}
                    </span>
                    <span style={{ position: "relative" }}>
                      <button ref={parametersButton} type="button" className="quiet" aria-expanded={parametersOpen} onClick={() => setParametersOpen((o) => !o)}>
                        Parameters <span className="value">{parameterSummary(active)}</span>
                        <Icon name="chevd" size={12} />
                      </button>
                      {parametersOpen && (
                        <ParametersForm
                          trigger={parametersButton}
                          parameters={active.parameters ?? ""}
                          initialTemplate={active.initialTemplate ?? ""}
                          initialMode={active.initialMode ?? ""}
                          assertions={!!active.assertions}
                          onDone={(v) => {
                            if (v) patch(active.id, () => v);
                            setParametersOpen(false);
                          }}
                        />
                      )}
                    </span>
                    <Select
                      variant="quiet"
                      label="Timeout"
                      prefix="Timeout"
                      value={active.timeoutMs}
                      options={TIMEOUTS.some((t) => t.value === active.timeoutMs) ? TIMEOUTS : [...TIMEOUTS, { value: active.timeoutMs, label: formatMs(active.timeoutMs) }]}
                      onChange={(timeoutMs) => patch(active.id, () => ({ timeoutMs }))}
                    />
                    {client && <Select variant="quiet" label="Cores" prefix="Cores" value={active.cores ?? 0} options={CORES} onChange={(cores) => patch(active.id, () => ({ cores: cores || undefined }))} />}
                  </>
                )
              }
              run={
                active.stylesheet &&
                (running ? (
                  <button type="button" className="btn" title="Cancel (Esc)" onClick={cancel}>
                    Cancel
                  </button>
                ) : (
                  <button
                    type="button"
                    className="btn primary"
                    title={client || VALIDATOR_BUILT ? `Run${client ? "" : " in this browser"} (${navigator.platform.startsWith("Mac") ? "⌘Enter" : "Ctrl+Enter"})` : "This Studio was built without its XSLT processor"}
                    disabled={!client && !VALIDATOR_BUILT}
                    onClick={() => void execute("run")}
                  >
                    Run
                  </button>
                ))
              }
            />
          ) : (
          <div className="pickers">
            <Place tab={active} onReveal={() => onReveal(active.document!)} />
            {/* How a query runs, which takes a server. */}
            {client && (
            <>
            <span style={{ position: "relative" }}>
              <button ref={contextButton} type="button" className="quiet" aria-expanded={contextOpen} onClick={() => setContextOpen((o) => !o)}>
                Context <span className="value">{active.context ? `${active.context.database} / ${active.context.path}` : "none"}</span>
                <Icon name="chevd" size={12} />
              </button>
              {contextOpen && (
                <ContextForm
                  trigger={contextButton}
                  value={active.context}
                  lister={lister}
                  onDone={(context) => {
                    if (context !== undefined) patch(active.id, () => ({ context }));
                    setContextOpen(false);
                  }}
                />
              )}
            </span>
            <span style={{ position: "relative" }}>
              <button ref={variablesButton} type="button" className="quiet" aria-expanded={variablesOpen} onClick={() => setVariablesOpen((o) => !o)}>
                Variables <span className="value">{variableSummary(active)}</span>
                <Icon name="chevd" size={12} />
              </button>
              {variablesOpen && (
                <VariablesForm
                  trigger={variablesButton}
                  variables={active.variables ?? ""}
                  onDone={(variables) => {
                    if (variables !== undefined) patch(active.id, () => ({ variables }));
                    setVariablesOpen(false);
                  }}
                />
              )}
            </span>
            <Select variant="quiet" label="Output" prefix="Output" value={active.output} options={OUTPUTS} onChange={(output) => patch(active.id, () => ({ output }))} />
            <Select
              variant="quiet"
              label="Timeout"
              prefix="Timeout"
              value={active.timeoutMs}
              options={TIMEOUTS.some((t) => t.value === active.timeoutMs) ? TIMEOUTS : [...TIMEOUTS, { value: active.timeoutMs, label: formatMs(active.timeoutMs) }]}
              onChange={(timeoutMs) => patch(active.id, () => ({ timeoutMs }))}
            />
            <Select variant="quiet" label="Cores" prefix="Cores" value={active.cores ?? 0} options={CORES} onChange={(cores) => patch(active.id, () => ({ cores: cores || undefined }))} />
            </>
            )}
            <span className="tools">
              {moreButton}
              {active.document && (
                <button
                  type="button"
                  className="btn"
                  title={readOnly ? "You may not write this file" : `Save to ${active.document.database} / ${active.document.path}`}
                  disabled={readOnly || !!active.saving || !client}
                  onClick={() => void saveDocument()}
                >
                  Save
                </button>
              )}
              {project && !active.file && !active.document && (
                <button
                  type="button"
                  className="btn"
                  title={`Keep this query as a file of ${project.name} (${navigator.platform.startsWith("Mac") ? "⌘S" : "Ctrl+S"})`}
                  onClick={() => setSavingTo(active.id)}
                >
                  Save…
                </button>
              )}
              {client && (
                <button type="button" className="btn" title="Explain (Shift+Ctrl+Enter)" disabled={running} onClick={() => void execute("explain")}>
                  Explain
                </button>
              )}
              {running ? (
                <button type="button" className="btn" title="Cancel (Esc)" onClick={cancel}>
                  Cancel
                </button>
              ) : client && (
                <button type="button" className="btn primary" title={`Run (${navigator.platform.startsWith("Mac") ? "⌘Enter" : "Ctrl+Enter"})`} onClick={() => void execute("run")}>
                  Run
                </button>
              )}
            </span>
          </div>
          )}
          {!editsXml(active) && active.tx && (
            <TransactionBar
              tx={active.tx}
              running={running}
              onCommit={() => void endTransaction(active.id, true)}
              onRollback={() => void endTransaction(active.id, false)}
            />
          )}
          {active.kindWarning && (
            <div className="kind-warning" role="note" aria-label="Kind">
              <Icon name="alert" size={14} />
              <span>{active.kindWarning}</span>
            </div>
          )}
          <div style={{ display: "contents" }} onContextMenu={editorMenu}>
            <QueryEditor state={editorState} onView={(v) => (view.current = v)} />
          </div>
        </section>
        <Splitter axis="y" label="Resize the editor" value={editorHeight} size={editorSizes} onChange={setEditorHeight} onReset={resetEditorHeight} />
        <section className="panel results" aria-label={isXml(active) || (!client && !active.stylesheet) ? "Checks" : "Results"}>
          <div className="results-head">
            <div role="tablist" aria-label="Output" style={{ display: "flex", gap: 20 }}>
              {(active.stylesheet
                ? (["results", "problems", "outline", "found", "messages"] as const)
                : isXml(active)
                  ? (["problems", "found", "messages"] as const)
                  : activeLanguage
                    ? (["results", "plan", "outline", "found", "messages"] as const)
                    : (["results", "plan", "messages"] as const)
              ).filter((v) => !withoutServer(active, v)).map((v) => (
                <button key={v} type="button" role="tab" className="ptab" aria-selected={shownView === v} onClick={() => patch(active.id, () => ({ view: v }))}>
                  {v === "results" ? "Results" : v === "plan" ? "Plan" : v === "problems" ? "Problems" : v === "found" ? "Found" : v === "outline" ? "Outline" : "Messages"}
                  {v === "problems" && !!active.problems?.length && <span className="count">{active.problems.length}</span>}
                  {v === "found" && !!active.found?.items.length && <span className="count">{active.found.total}</span>}
                  {v === "results" && run.items.length > 0 && <span className="count">{run.items.length}</span>}
                  {v === "results" && !!active.outputs?.length && <span className="count">{active.outputs.length}</span>}
                  {v === "messages" && active.messages.some((m) => m.kind === "error" || m.fromStylesheet) && <span className="count">{active.messages.length}</span>}
                </button>
              ))}
            </div>
            {shownView === "messages" && active.messages.length > 0 && (
              <span className="info">
                <button type="button" className="btn ghost" onClick={() => patch(active.id, () => ({ messages: [] }))}>
                  Clear
                </button>
              </span>
            )}
            {shownView === "plan" && explained.status === "done" && explained.plan !== undefined && (
              <span className="info">
                {explained.elapsedMs !== undefined && <span>Planned in {formatMs(explained.elapsedMs)}</span>}
                <button type="button" className="btn ghost" aria-pressed={planAsText} onClick={() => setPlanAsText((t) => !t)}>
                  {planAsText ? "Show as tree" : "Show as text"}
                </button>
              </span>
            )}
            {shownView === "results" && active.stylesheet && run.status === "done" && run.elapsedMs !== undefined && (
              <span className="info">
                <span>
                  {active.outputs?.length ?? 0} {active.outputs?.length === 1 ? "output" : "outputs"} · {formatMs(run.elapsedMs)}
                </span>
              </span>
            )}
            {shownView === "results" && run.status === "done" && !!run.changed && run.items.length === 0 && (
              <span className="info">
                <ChangedChip run={run} />
              </span>
            )}
            {shownView === "results" && run.items.length > 0 && (
              <span className="info">
                {run.status === "done" && !!run.changed && <ChangedChip run={run} />}
                <span>
                  {showSome < showOf ? `Showing ${showSome} of ${showOf}` : `${showOf} ${showUnit[showOf === 1 ? 0 : 1]}`}
                  {table?.inside && ` in ${table.inside}`}
                  {running && " so far"}
                </span>
                {showSome < showOf && (
                  <button type="button" className="btn ghost" onClick={() => patch(active.id, (t) => ({ run: { ...t.run, showAll: true } }))}>
                    Load all
                  </button>
                )}
                <button type="button" className="btn ghost" aria-pressed={!!active.asTable} onClick={() => patch(active.id, (t) => ({ asTable: !t.asTable, sorting: undefined }))}>
                  {active.asTable ? "Show as list" : "Show as table"}
                </button>
                <button
                  type="button"
                  className="btn ghost icon"
                  aria-label={table ? "Copy table" : "Copy results"}
                  title={table ? "Copy, to paste into a spreadsheet" : "Copy"}
                  onClick={table ? copyTable : () => void navigator.clipboard?.writeText(resultText())}
                >
                  <Icon name="copy" />
                </button>
                <button type="button" className="btn ghost icon" aria-label={table ? "Save as CSV" : "Download results"} title={table ? "Save as CSV" : "Download"} onClick={table ? saveCsv : download}>
                  <Icon name="download" />
                </button>
              </span>
            )}
          </div>
          <div className="results-body" role="tabpanel" aria-label={shownView}>
            {shownView === "problems" &&
              (active.loading === "loading" ? (
                <div className="placeholder">Opening the document…</div>
              ) : active.loading === "failed" ? (
                <div className="placeholder">The document could not be opened; see Messages.</div>
              ) : active.problems === undefined ? (
                <div className="placeholder">Checking…</div>
              ) : active.problems.length === 0 ? (
                <div className="placeholder ok">
                  <Icon name="check" size={14} />
                  {active.schema?.status === "valid"
                    ? `The document is valid against ${active.schema.schemas.map(basename).join(", ")}.`
                    : active.schema?.note
                      ? `The document is well-formed. Not checked against a schema: ${active.schema.note}`
                      : "The document is well-formed."}
                </div>
              ) : (
                active.problems.map((p, i) => (
                  // A click anywhere in the entry goes to the problem; the
                  // "line …, column …" button is its keyboard stop, and its
                  // click bubbles up here. A drag that selects text, to copy
                  // the message, is left alone.
                  <div
                    key={i}
                    className="message problem"
                    onClick={() => {
                      if (!window.getSelection()?.isCollapsed) return;
                      if (view.current) goToProblem(view.current, p);
                    }}
                  >
                    <span className={`code-name ${p.severity}`}>{p.source === "schema" ? "Schema" : p.source === "references" ? "References" : p.source === "xslt" ? "XSLT" : "Well-formedness"}</span>
                    {p.constraint && <span className="constraint mono">{p.constraint}</span>}
                    <pre>{p.message}</pre>
                    <button type="button" className="where">
                      line {p.line}, column {p.column}
                    </button>
                    {!!p.fixes?.length && !readOnly && (
                      <span className="fixes" role="group" aria-label="Quick fixes">
                        {p.fixes.map((f) => (
                          <button
                            key={f.title}
                            type="button"
                            className="btn ghost small"
                            onClick={(e) => {
                              // Not also a click on the problem.
                              e.stopPropagation();
                              if (!view.current) return;
                              if (!applyFix(view.current, f)) onStatus("The text changed; the fixes are worked out again");
                              // The other fixes were for the text before; the next
                              // check brings the ones that still apply.
                              patch(active.id, (t) => ({ problems: t.problems?.map(({ fixes: _, ...rest }) => rest) }));
                            }}
                          >
                            {f.title}
                          </button>
                        ))}
                      </span>
                    )}
                  </div>
                ))
              ))}
            {shownView === "found" && (
              <FoundList
                found={active.found}
                xpath={editsXml(active)}
                referencesKey={actionKey("findReferences")}
                expression={active.xpathExpression ?? ""}
                onExpression={(xpathExpression) => patch(active.id, () => ({ xpathExpression }))}
                onEvaluate={(e) => void evaluateXPath(e)}
                onGo={goToItem}
              />
            )}
            {showOutline && <OutlineList entries={outline} onGo={(e) => reveal(active.id, e.from, e.to)} />}
            {shownView === "results" && active.stylesheet && (
              <Outputs
                outputs={active.outputs ?? []}
                status={run.status}
                name={active.title}
                hasSource={!!active.context || active.sourceTab !== undefined || !!active.initialTemplate?.trim()}
                previews={active.previews ?? []}
                prepare={(html, scripts) => withPreviewFiles(active, html, scripts)}
                scripts={allowedScripts(active)}
                onScripts={(i, on) => patch(active.id, (t) => ({ scripts: { source: sourceKey(t), at: [...allowedScripts(t).filter((x) => x !== i), ...(on ? [i] : [])] } }))}
                onPreview={(i) => patch(active.id, (t) => ({ scripts: { source: sourceKey(t), at: allowedScripts(t).filter((x) => x !== i) }, previews: t.previews?.includes(i) ? t.previews.filter((x) => x !== i) : [...(t.previews ?? []), i] }))}
              />
            )}
            {shownView === "results" &&
              !active.stylesheet &&
              (run.items.length === 0 ? (
                <div className="placeholder">
                  {run.status === "running"
                    ? "Running…"
                    : run.status === "done"
                      ? run.changed
                        ? run.inTransaction
                          ? `The query changed ${documents(run.changed)} in the transaction. Nothing is saved until you commit.`
                          : `The query changed ${documents(run.changed)}. The changes are saved.`
                        : "The query returned an empty sequence."
                      : run.status === "failed"
                        ? "The query failed; see Messages."
                        : "Run a query to see its results."}
                </div>
              ) : table ? (
                <ResultTable table={table} rows={shownRows} sorting={active.sorting} onSort={(sorting) => patch(active.id, () => ({ sorting }))} onMenu={tableMenu} />
              ) : (
                <ol style={{ listStyle: "none", margin: 0, padding: 0 }}>
                  {shown.map((item, i) => (
                    <ResultRow key={i} item={item} n={i + 1} onMenu={resultMenu} />
                  ))}
                </ol>
              ))}
            {shownView === "plan" &&
              (explained.status === "running" ? (
                <div className="placeholder">Explaining…</div>
              ) : explained.plan !== undefined ? (
                planAsText ? (
                  <pre className="plan">{explained.plan}</pre>
                ) : (
                  <PlanTree key={explained.plan} text={explained.plan} />
                )
              ) : (
                <div className="placeholder">{explained.status === "failed" ? "The plan failed; see Messages." : "Explain a query to see the plan it would run with."}</div>
              ))}
            {shownView === "messages" &&
              (active.messages.length === 0 ? (
                <div className="placeholder">No messages.</div>
              ) : (
                active.messages.map((m, i) => (
                  <div key={i} className="message" role={i === 0 && m.kind === "error" ? "alert" : undefined}>
                    {m.code && <span className="code-name">{m.code}</span>}
                    {m.hint && <span className="hint">{m.hint}</span>}
                    <pre>{m.text}</pre>
                    {m.span &&
                      (m.span.moduleUri ? (
                        <span className="where">
                          in {m.span.moduleUri}, {spanText(m.span)}
                        </span>
                      ) : (
                        <button type="button" className="where" onClick={() => view.current && showError(view.current, m.span!, m.text)}>
                          {spanText(m.span)}
                        </button>
                      ))}
                  </div>
                ))
              ))}
          </div>
          {shownView === "plan" && explained.status === "done" && explained.plan !== undefined && !planAsText && <PlanLegend />}
        </section>
      </main>
      {contextMenu.menu}
      {closing !== undefined && (
        <ConfirmDialog
          title={`Close ${tabs.find((t) => t.id === closing)?.title ?? "the document"}?`}
          action="Close without saving"
          onClose={() => setClosing(undefined)}
          onConfirm={async () => closeTab(closing, true)}
        >
          Its changes are not saved. Closing the tab drops them.
        </ConfirmDialog>
      )}
      {closingTx !== undefined && (
        <ConfirmDialog
          title={`Close ${tabs.find((t) => t.id === closingTx)?.title ?? "the query"}?`}
          action="Roll back and close"
          onClose={() => setClosingTx(undefined)}
          onConfirm={async () => closeTab(closingTx, true)}
        >
          Its transaction on {tabs.find((t) => t.id === closingTx)?.tx?.database} is still open. Closing the tab rolls it back, so none of its steps are saved. To keep them, commit first.
        </ConfirmDialog>
      )}
      {savingOdd && (
        <NameDialog
          title="Save as RELAX NG"
          lead="Compiles the ODD, which may take from a few seconds to a few minutes, and saves the schema in the project, with the ODD's Schematron rules in it."
          label="File"
          action="Save"
          initial={savingOdd.ref.path}
          note={(path) => (savingOdd.taken.has(path) ? "Replaces the file of that name." : undefined)}
          onClose={() => setSavingOdd(undefined)}
          onSubmit={async (path) => {
            const tab = tabsRef.current.find((t) => t.id === savingOdd.tab);
            if (!tab) return;
            const wrong = path.split("/").map(badName).find(Boolean);
            if (wrong) throw new Error(wrong);
            const ref = { project: savingOdd.ref.project, path };
            if (tabsRef.current.some((t) => t.file && sameFile(t.file, ref))) throw new Error(`${path} is open in a tab. Close it first.`);
            const rng = await compileTab(tab);
            if (savingOdd.taken.has(path)) await writeFile(ref, rng, { force: true });
            else await createFile(ref, rng);
            onStatus(`Saved ${path}`);
          }}
        />
      )}
      {namingRegisters && namingTab && (
        <RegistersDialog
          settings={namingRegisters.settings}
          keptIn={registerProject(namingTab) !== undefined ? "Kept with the project." : `Kept in this browser, for documents in ${namingTab.document?.database}.`}
          example={(s, register) => {
            const document = /\.\w+$/.test(register) ? register : `${register.replace(/\/$/, "")}/people.xml`;
            return pointerTo({ id: "ada", tag: "persName", name: "", names: [], detail: "", document }, placeOf(namingTab, register), s);
          }}
          suggest={suggestRegister}
          check={async (register) => {
            registersRead.current.delete(register);
            return (await readRegister(namingTab, register)).length;
          }}
          onSave={async (settings) => {
            const id = registerProject(namingTab);
            if (id !== undefined) await setProjectRegisters(id, settings);
            else if (namingTab.document) setDatabaseRegisters(namingTab.document.database, settings);
            onStatus("Registers saved");
            if (settings.registers.length) window.setTimeout(() => namingRegisters.then?.());
          }}
          onClose={() => {
            setNamingRegisters(undefined);
            view.current?.focus();
          }}
        />
      )}
      {schemasFor !== undefined && tabs.find((t) => t.id === schemasFor)?.file && (
        <StylesheetSchemasDialog
          project={tabs.find((t) => t.id === schemasFor)!.file!.project}
          text={tabText(schemasFor)}
          onClose={() => setSchemasFor(undefined)}
          onSaved={() => {
            onStatus("The project's schemas are kept");
            for (const t of tabsRef.current) if (t.stylesheet && t.file) outlines.current.delete(t.id);
            if (view.current && active.stylesheet) recheck(view.current);
          }}
        />
      )}
      {renamingName && (
        <NameDialog
          title={`Rename ${renamingName.name}`}
          lead={
            !renamingName.others
              ? `The database has too many collections to look through, or can't be read. ${renamingName.language === "xslt" ? "Stylesheets that include" : "Queries that import"} this one and use the name may not be found.`
              : renamingName.language === "xslt"
                ? "Every use changes with it, also in the stylesheets this one includes and those that include it. They open in tabs."
                : "Every use changes with it, also in the modules this query imports and the queries that import it. They open in tabs."
          }
          label="New name"
          action="Rename"
          initial={renamingName.name}
          onClose={() => {
            setRenamingName(undefined);
            // Before the dialog is gone, so that no key is lost between.
            view.current?.focus();
          }}
          onSubmit={(name) => applyRename(renamingName, name)}
        />
      )}
      {httpAsk !== undefined && (
        <ConfirmDialog
          title="Download schemas over plain http?"
          action={project ? "Allow for this project" : "Allow for this visit"}
          cancel="Don't allow"
          onClose={() => answerHttp("refused")}
          onConfirm={async () => answerHttp("allowed")}
        >
          <p>
            This document names {httpAsk.length === 1 ? "a schema" : "schemas"} on plain http:{" "}
            {httpAsk.map((u, i) => (
              <span key={u}>
                {i > 0 && ", "}
                <span className="mono">
                  {u}
                </span>
              </span>
            ))}
            .
          </p>
          <p>
            Plain http is not protected: anyone between the server and the site, such as a public network or a proxy, can read the schema and change it. A changed schema can let mistakes
            through or report errors that are not there, and its Schematron rules run on your documents. The server keeps the first copy it downloads and uses it for everyone until an
            administrator refreshes it in Admin › Schema sites.
          </p>
          <p>
            {project ? "Studio asks once for this project; you can change the answer in the project's Edit dialog." : "Studio asks once for this visit."} If the site also offers https, changing the
            document's address to https:// avoids the risk.
          </p>
        </ConfirmDialog>
      )}
      {saver.dialogs}
      {project && savingTo !== undefined && tabs.some((t) => t.id === savingTo) && (() => {
        const t = tabs.find((t) => t.id === savingTo)!;
        return (
          <SaveToProjectDialog
            project={project}
            initial={t.document ? basename(t.document.path) : t.title}
            kind={t.document ? "xml" : t.stylesheet ? "xslt" : "xquery"}
            copy={!!t.document}
            onClose={() => setSavingTo(undefined)}
            onSubmit={(ref) => saveToProject(t.id, ref)}
          />
        );
      })()}
      {onDisk !== undefined && (
        <Dialog title={`${tabs.find((t) => t.id === onDisk)?.title ?? "The file"} changed on disk`} onClose={() => setOnDisk(undefined)}>
          <div className="dialog-form">
            <div className="dialog-text">
              Another program changed the file since Studio read it. Keep your text to replace the file, or read the file into the tab, dropping your changes. Until you choose, nothing more is written to it.
            </div>
            <div className="buttons">
              <button type="button" className="btn form" onClick={() => void settleOnDisk(onDisk, "disk")}>
                Use the file on disk
              </button>
              <button type="button" className="btn form primary" onClick={() => void settleOnDisk(onDisk, "mine")}>
                Keep mine
              </button>
            </div>
          </div>
        </Dialog>
      )}
      {conflict !== undefined && (
        <ConfirmDialog
          title="The stored document has changed"
          action="Replace it"
          onClose={() => setConflict(undefined)}
          other={client && { label: "Compare…", onAct: () => compareStored(conflict) }}
          onConfirm={async () => {
            if (conflict === activeId) await saveDocument(true);
          }}
        >
          Someone saved or deleted{" "}
          <span className="mono">
            {tabs.find((t) => t.id === conflict)?.title}
          </span>{" "}
          since you opened it. Saving now replaces their version with yours.
        </ConfirmDialog>
      )}
      {comparing && (
        <CompareDialog name={tabs.find((t) => t.id === comparing.id)?.title ?? "document"} comparison={comparing.comparison} onSave={saveCompared} onClose={() => setComparing(undefined)} />
      )}
    </>
  );

  /** The editor's right-click menu: the text actions, then what the tab
   * does, then editing helpers, and for a path in collection("…") or
   * doc("…") under the pointer, where it leads. */
  function editorMenu(e: MouseEvent) {
    const v = view.current;
    if (!v) return;
    const mod = navigator.platform.startsWith("Mac") ? "⌘" : "Ctrl+";
    const text = v.state.doc.toString();
    const xml = editsXml(active);
    const language = moduleLanguage(active);
    const at = v.posAtCoords({ x: e.clientX, y: e.clientY });
    const path = !xml && at !== null ? pathAt(text, at) : undefined;
    const writable = active.document ? canWrite(active.document.database, active.document.path) : false;
    const where = path && (path.path ? `${path.database}/${path.path}` : path.database);
    const command = (run: (view: EditorView) => boolean) => () => {
      v.focus();
      run(v);
    };
    contextMenu.open(e, active.title, [
      ...textActions(e.target),
      "-",
      !xml && { label: "Run", hint: `${mod}Enter`, onSelect: () => void execute("run") },
      !xml && { label: "Explain", hint: `Shift+${mod}Enter`, onSelect: () => void execute("explain") },
      !!active.stylesheet && { label: "Run stylesheet", hint: `${mod}Enter`, onSelect: () => void execute("run") },
      !!active.document && writable && { label: "Save", hint: `${mod}S`, onSelect: () => void saveDocument() },
      xml && !readOnly && { label: "Format", hint: actionKey("format"), onSelect: formatDocument },
      { label: xml ? "Copy text" : "Copy query", onSelect: () => void navigator.clipboard?.writeText(text) },
      !xml && { label: "Open a copy in a new tab", onSelect: () => addTab(text, active.context) },
      "-",
      { label: "Comment line", hint: actionKey("toggleComment"), onSelect: command(toggleComment) },
      { label: "Find and replace", hint: `${mod}F`, onSelect: command(openSearchPanel) },
      { label: "Go to line", hint: actionKey("goToLine"), onSelect: command(gotoLine) },
      xml && !active.stylesheet && !!xmlStylesheetHref(text) && { label: "Preview with its stylesheet", onSelect: previewWithStylesheet },
      xml && !active.stylesheet && VALIDATOR_BUILT && isOdd(text) && { label: "Save as RELAX NG…", onSelect: () => void saveOdd(active) },
      xml && { label: "Copy XPath", onSelect: () => copyXPath() },
      xml && { label: "Evaluate XPath…", onSelect: () => patch(active.id, () => ({ view: "found", found: undefined })) },
      (xml || !!language) && "-",
      !!language && { label: "Go to definition", hint: actionKey("goToDefinition"), onSelect: command((view) => navigate(view, "definition")) },
      !!language && { label: "Find references", hint: actionKey("findReferences"), onSelect: command((view) => navigate(view, "references")) },
      !!language && !readOnly && renamable(moduleUri(active), text, v.state.selection.main.head, language) !== undefined && { label: "Rename name…", hint: actionKey("renameElement"), onSelect: command((view) => renameName(view)) },
      !!language && { label: "Show outline", onSelect: () => patch(active.id, () => ({ view: "outline" })) },
      xml && !language && { label: "Go to id", hint: actionKey("goToDefinition"), onSelect: command((view) => navigate(view, "definition") || elementCommands(() => undefined).goToDefinition(view)) },
      xml && !language && {
        label: "Find pointers to id",
        hint: actionKey("findReferences"),
        onSelect: () => {
          const found = pointersTo(v);
          if (found) patch(active.id, () => ({ found, view: "found" }));
          else onStatus("Put the cursor on an id or a #pointer to find what points to it");
        },
      },
      ...(xml
        ? [
            "-" as const,
            ...ELEMENT_ACTIONS.filter((a) => (!readOnly || READING_ACTIONS.has(a.action)) && (a.action !== "tagFromRegister" || !active.stylesheet)).map((a) => ({
              label: a.label,
              hint: actionKey(a.action),
              onSelect: command(
                elementCommands(
                  () => outlines.current.get(active.id)?.outline,
                  () => registerSource(active.id),
                )[a.action],
              ),
            })),
          ]
        : []),
      !!path && "-",
      !!path && { label: <>Show <span className="mono">{where}</span> in Browse</>, onSelect: () => (path.kind === "document" ? onReveal({ database: path.database, path: path.path }) : onBrowse(path.database, path.path)) },
      !!path && path.kind === "document" && !!path.path && { label: "Use as the query's context", onSelect: () => patch(active.id, () => ({ context: { database: path.database, path: path.path } })) },
      !!path && { label: "Copy path", hint: where, onSelect: () => void navigator.clipboard?.writeText(where!) },
    ]);
  }

  /** A result item's right-click menu. */
  function resultMenu(e: MouseEvent, item: Item, i: number) {
    // Selected text keeps the plain Copy of the text actions.
    const text = textActions(e.target);
    contextMenu.open(e, `Item ${i + 1}`, [
      ...text,
      "-",
      { label: "Copy item", onSelect: () => void navigator.clipboard?.writeText(item.text) },
      { label: "Copy all results", onSelect: () => void navigator.clipboard?.writeText(resultText()) },
      { label: "Download results", onSelect: download },
      { label: "Save results as CSV", onSelect: saveCsv },
    ]);
  }

  function tableMenu(e: MouseEvent, row: Row, column?: string) {
    const cell = column === undefined ? undefined : row.cells.get(column);
    contextMenu.open(e, `Row ${row.n}`, [
      ...textActions(e.target),
      "-",
      !!cell && { label: "Copy cell", hint: column, onSelect: () => void navigator.clipboard?.writeText(cell) },
      !table?.inside && { label: "Copy item", onSelect: () => void navigator.clipboard?.writeText(run.items[row.n - 1]?.text ?? "") },
      { label: "Copy table", onSelect: copyTable },
      { label: "Save as CSV", onSelect: saveCsv },
    ]);
  }

  function stylesheetTabMenu(t: Tab) {
    return [
      { label: "Rename", onSelect: () => setRenaming(t.id) },
      { label: "Duplicate", onSelect: () => addStylesheet(tabText(t.id), t.context, t.parameters, t.initialTemplate, t.initialMode) },
      { label: "Copy stylesheet", onSelect: () => void navigator.clipboard?.writeText(tabText(t.id)) },
      !!project && { label: "Save to project…", hint: navigator.platform.startsWith("Mac") ? "⌘S" : "Ctrl+S", onSelect: () => setSavingTo(t.id) },
      "-" as const,
      { label: "Close", hint: "Middle-click", onSelect: () => closeTab(t.id) },
      tabs.length > 1 && { label: "Close other tabs", onSelect: () => closeOthers(t.id) },
    ];
  }

  function fileTabMenu(t: Tab) {
    const xml = editsXml(t);
    return [
      t.id === activeId && { label: "Keep in the project now", hint: navigator.platform.startsWith("Mac") ? "⌘S" : "Ctrl+S", onSelect: () => void keepFile() },
      t.id === activeId && xml && { label: "Format", hint: "Shift+Alt+F", onSelect: formatDocument },
      !!client && (projectParts.linkOf?.(t.file!.path)
        ? { label: "Update the database copy", hint: `${projectParts.linkOf(t.file!.path)!.database}/${projectParts.linkOf(t.file!.path)!.path}`, onSelect: () => void saveFileToDatabase(t.file!) }
        : { label: "Copy to database…", onSelect: () => void saveFileToDatabase(t.file!) }),
      { label: xml ? "Copy text" : "Copy query", onSelect: () => void navigator.clipboard?.writeText(tabText(t.id)) },
      { label: "Copy path", hint: t.file!.path, onSelect: () => void navigator.clipboard?.writeText(t.file!.path) },
      "-" as const,
      { label: "Close", hint: "Middle-click", onSelect: () => closeTab(t.id) },
      tabs.length > 1 && { label: "Close other tabs", onSelect: () => closeOthers(t.id) },
    ];
  }

  function documentTabMenu(t: Tab, ref: StoredDocument) {
    const writable = canWrite(ref.database, ref.path);
    return [
      t.id === activeId && writable && { label: "Save", hint: navigator.platform.startsWith("Mac") ? "⌘S" : "Ctrl+S", onSelect: () => void saveDocument() },
      t.id === activeId && writable && !ref.binary && { label: "Format", hint: "Shift+Alt+F", onSelect: formatDocument },
      !!ref.dirty && { label: ref.binary ? "Revert to the stored file" : "Revert to the stored document", onSelect: () => revert(t.id) },
      t.id === activeId && !!ref.dirty && writable && !!client && {
        label: ref.binary ? "Compare with the stored file" : "Compare with the stored document",
        onSelect: () => void compareStored(t.id).catch((e: unknown) => onStatus(`Not compared: ${e instanceof Error ? e.message : String(e)}`)),
      },
      !ref.binary && { label: "Query this document", onSelect: () => addTab("/*\n", { database: ref.database, path: ref.path }) },
      ref.binary && { label: "Copy query", onSelect: () => void navigator.clipboard?.writeText(tabText(t.id)) },
      { label: "Show in Browse", onSelect: () => onReveal(ref) },
      !!project && { label: "Save a copy to project…", onSelect: () => setSavingTo(t.id) },
      { label: "Copy path", hint: `${ref.database}/${ref.path}`, onSelect: () => void navigator.clipboard?.writeText(`${ref.database}/${ref.path}`) },
      "-" as const,
      { label: "Close", hint: "Middle-click", onSelect: () => closeTab(t.id) },
      tabs.length > 1 && { label: "Close other tabs", onSelect: () => closeOthers(t.id) },
    ];
  }
}

/** Where a tab's text lives, first on every tab's toolbar: a stored
 * file as database / path (a click shows it in Browse), a project file by
 * its path, or "Unsaved" for a tab kept only in Studio. */
function Place({ tab, onReveal }: { tab: Tab; onReveal(): void }) {
  if (tab.document)
    return (
      <button type="button" className="quiet located" title="Show in Browse" onClick={onReveal}>
        <span className="value mono">
          {tab.document.database} / {tab.document.path}
        </span>
      </button>
    );
  if (tab.file)
    return (
      <span className="quiet located" title="A file of the open project, kept in this browser as you type">
        Project <span className="value mono">{tab.file.path}</span>
      </span>
    );
  return (
    <span className="quiet located" title="Kept only in Studio until you save it">
      <span className="unsaved">Unsaved {tab.stylesheet ? "stylesheet" : "query"}</span>
    </span>
  );
}

/** A document or stylesheet tab's toolbar: where the document is, how its
 * checks went, a stylesheet's pickers, then Format, Save and a
 * stylesheet's Run on the right, all 30 px high like the query toolbar. A
 * stylesheet kept only in Studio has no place and no Save. */
function DocumentBar({
  tab,
  document: ref,
  file,
  onSaveToProject,
  readOnly,
  onReveal,
  onFormat,
  onSave,
  onProblems,
  transform,
  more,
  run,
}: {
  tab: Tab;
  document?: StoredDocument;
  /** A project file's place, shown where a document's would be. */
  file?: FileRef;
  readOnly: boolean;
  onReveal(): void;
  onFormat(): void;
  onSave(): void;
  /** A stylesheet kept only in Studio: Save to project, when one is open. */
  onSaveToProject?(): void;
  onProblems(): void;
  /** A stylesheet's pickers. */
  transform?: ReactNode;
  /** A stylesheet's Run or Cancel. */
  run?: ReactNode;
  /** The "⋯" button and its menu. */
  more?: ReactNode;
}) {
  const problems = tab.problems;
  const valid = tab.schema?.status === "valid";
  const mac = navigator.platform.startsWith("Mac");
  const schema = schemaOf(ref?.path ?? file?.path);
  return (
    <div className="pickers document-bar">
      <Place tab={tab} onReveal={onReveal} />
      {schema && <span className="chip">{kindInfo(schema).long}</span>}
      {tab.loading === undefined && (
        <button
          type="button"
          className={`quiet check-state ${problems === undefined ? "checking" : problems.length ? "bad" : "good"}`}
          aria-label="Problems"
          title={
            problems?.length === 0
              ? valid
                ? `Valid against ${tab.schema!.schemas.join(", ")}`
                : tab.schema?.note
                  ? `Not checked against a schema: ${tab.schema.note}`
                  : undefined
              : undefined
          }
          onClick={onProblems}
        >
          <Icon name={problems?.length ? "alert" : "check"} size={14} />
          {problems === undefined ? "Checking…" : problems.length ? `${problems.length} ${problems.length === 1 ? "problem" : "problems"}` : valid ? "Valid" : "Well-formed"}
        </button>
      )}
      {readOnly && tab.loading === undefined && <span className="chip">Read only</span>}
      {transform}
      <span className="tools">
        {more}
        <button type="button" className="btn" title={readOnly ? "You may not change this file" : "Format (Shift+Alt+F)"} disabled={readOnly} onClick={onFormat}>
          Format
        </button>
        {ref && (
          <button
            type="button"
            className={run ? "btn" : "btn primary"}
            title={readOnly ? "You may not change this file" : ref.dirty ? `Save to ${ref.database} / ${ref.path} (${mac ? "⌘S" : "Ctrl+S"})` : "Nothing to save"}
            disabled={readOnly || tab.saving || !ref.dirty}
            onClick={onSave}
          >
            {tab.saving ? "Saving…" : "Save"}
          </button>
        )}
        {onSaveToProject && (
          <button type="button" className="btn" title={`Keep this stylesheet as a file of the project (${mac ? "⌘S" : "Ctrl+S"})`} onClick={onSaveToProject}>
            Save…
          </button>
        )}
        {run}
      </span>
    </div>
  );
}

/** How many documents a run changed, and whether that is saved yet. */
function ChangedChip({ run }: { run: Run }) {
  return (
    <span className={run.inTransaction ? "chip copper" : "chip"} title={run.inTransaction ? "In the transaction: saved when you commit" : "Saved"}>
      Changed {documents(run.changed ?? 0)}
      {run.inTransaction && " · not committed"}
    </span>
  );
}

/** The strip under a query tab's toolbar while its transaction is open:
 * what it holds, then Roll back and Commit. */
function TransactionBar({ tx, running, onCommit, onRollback }: { tx: OpenTransaction; running: boolean; onCommit(): void; onRollback(): void }) {
  return (
    <div className="transaction-bar" role="status" aria-label="Transaction">
      <span className="state">
        Transaction on <span className="mono">{tx.database}</span>
      </span>
      <span className="meta">
        {steps(tx.steps)} · {documents(tx.changed)} changed · nothing is saved until you commit
      </span>
      <span className="tools">
        <button type="button" className="btn" disabled={running || tx.ending} onClick={onRollback}>
          Roll back
        </button>
        <button type="button" className="btn primary" disabled={running || tx.ending} onClick={onCommit}>
          Commit
        </button>
      </span>
    </div>
  );
}

/** Asks which database a transaction is on; the context's by default. */
function BeginForm({
  trigger,
  database: initial,
  onDone,
}: {
  trigger: RefObject<HTMLButtonElement | null>;
  database: string;
  onDone: (database: string | undefined) => void;
}) {
  const [database, setDatabase] = useState(initial);
  const form = useRef<HTMLFormElement>(null);
  useDismiss([form, trigger], () => onDone(undefined));
  const [at] = useState(() => (trigger.current ? below(trigger.current, 6, POPOVER_WIDTH) : undefined));
  return createPortal(
    <form
      ref={form}
      className="popover"
      aria-label="Begin a transaction"
      style={at && { left: at.left, top: at.top, width: at.width }}
      onSubmit={(e) => {
        e.preventDefault();
        if (database.trim()) onDone(database.trim());
      }}
    >
      <span style={{ color: "var(--muted)" }}>
        The queries you run in this tab then change one database together. Nobody else sees the changes until you commit, and rolling back throws them all away.
      </span>
      <label className="field">
        <span>Database</span>
        <input className="input small" value={database} onChange={(e) => setDatabase(e.target.value)} autoFocus spellCheck={false} />
      </label>
      <div className="buttons">
        <button type="button" className="btn ghost" onClick={() => onDone(undefined)}>
          Cancel
        </button>
        <button type="submit" className="btn primary" disabled={!database.trim()}>
          Begin
        </button>
      </div>
    </form>,
    document.body,
  );
}

/** The context popover's width. */
const POPOVER_WIDTH = 300;

function ContextForm({
  trigger,
  value,
  title = "Context document",
  hint = "Run queries against a stored document, so that // searches it.",
  lister,
  stored = true,
  openTabs,
  onTab,
  onDone,
}: {
  trigger: RefObject<HTMLButtonElement | null>;
  value: StoredTab["context"];
  title?: string;
  hint?: string;
  /** Names on the server, suggested as the user types. */
  lister?: Lister;
  /** Whether a stored document can be named; not without a server. */
  stored?: boolean;
  /** Open tabs whose text may be picked instead of a stored document,
   * with `onTab`: a stylesheet's source, sent as it is, saved or not. */
  openTabs?: { id: number; title: string; picked: boolean }[];
  onTab?: (id: number) => void;
  onDone: (v: StoredTab["context"] | undefined) => void;
}) {
  const [database, setDatabase] = useState(value?.database ?? "");
  const [path, setPath] = useState(value?.path ?? "");
  const form = useRef<HTMLFormElement>(null);
  const databaseList = useRef<HTMLDivElement>(null);
  const pathList = useRef<HTMLDivElement>(null);
  // A press outside or Escape closes it unchanged; the suggestion lists
  // float outside the form but belong to it.
  useDismiss([form, trigger, databaseList, pathList], () => onDone(undefined));
  // Under its button, on the page's body so that its glass blurs.
  const [at] = useState(() => (trigger.current ? below(trigger.current, 6, POPOVER_WIDTH) : undefined));
  const suggestions = useMemo(() => contextSuggestions(lister), [lister]);
  return createPortal(
    <form
      ref={form}
      className="popover"
      aria-label={title}
      style={at && { left: at.left, top: at.top, width: at.width }}
      onSubmit={(e) => {
        e.preventDefault();
        onDone(database.trim() && path.trim() ? { database: database.trim(), path: path.trim().replace(/^\//, "") } : null);
      }}
    >
      <span style={{ color: "var(--muted)" }}>{hint}</span>
      {stored && (
        <>
      <label className="field">
        <span>Database</span>
        <Combobox label="Database" value={database} onChange={setDatabase} suggest={suggestions.databases} listRef={databaseList} autoFocus />
      </label>
      <label className="field">
        <span>Document path</span>
        <Combobox
          label="Document path"
          className="input small mono"
          value={path}
          onChange={setPath}
          suggest={(typed) => suggestions.paths(database.trim(), typed)}
          listRef={pathList}
          placeholder="collection/document.xml"
        />
      </label>
        </>
      )}
      {!stored && !openTabs?.length && <span>Open the document in a tab first.</span>}
      {onTab && !!openTabs?.length && (
        <div className="field" role="group" aria-label="Open tabs">
          <span>{stored ? "Or an open tab" : "An open tab"}, as it is now</span>
          <div className="chips">
            {openTabs.map((t) => (
              <button key={t.id} type="button" className={`btn ghost small${t.picked ? " active" : ""}`} aria-pressed={t.picked} onClick={() => onTab(t.id)}>
                {t.title}
              </button>
            ))}
          </div>
        </div>
      )}
      <div className="buttons">
        <button type="button" className="btn ghost" onClick={() => onDone(null)}>
          Clear
        </button>
        <button type="submit" className="btn primary">
          Apply
        </button>
      </div>
    </form>,
    document.body,
  );
}

/** What the context form suggests: the databases, then one collection
 * level at a time and its XML documents. Listings are kept while the form
 * is open. */
function contextSuggestions(lister: Lister | undefined) {
  const listings = new Map<string, Promise<{ collections: string[]; documents: string[] }>>();
  let databases: Promise<string[]> | undefined;
  return {
    async databases(typed: string): Promise<Suggestion[]> {
      if (!lister) return [];
      databases ??= lister.databases().catch(() => []);
      return rank((await databases).map((d) => ({ value: d })), typed.trim());
    },
    async paths(database: string, typed: string): Promise<Suggestion[]> {
      if (!lister || !database) return [];
      const cut = typed.lastIndexOf("/");
      const dir = typed.slice(0, cut + 1).replace(/^\//, "");
      const key = `${database}\n${dir}`;
      if (!listings.has(key)) listings.set(key, lister.collection(database, dir.replace(/\/$/, "")).catch(() => ({ collections: [], documents: [] })));
      const l = await listings.get(key)!;
      const own = (full: string) => full.slice(full.lastIndexOf("/") + 1);
      return rank(
        [
          ...l.collections.map((c) => ({ value: `${dir}${own(c)}/`, label: `${own(c)}/`, detail: "collection" })),
          ...l.documents.map((d) => ({ value: `${dir}${d}`, label: d, detail: "document" })),
        ],
        typed.slice(cut + 1),
      );
    },
  };
}

/** "2 set" or "none": what the Variables picker shows. */
function variableSummary(tab: Tab): string {
  const n = Object.keys(parseVariables(tab.variables).variables).length;
  return n ? `${n} set` : "none";
}

/** The Variables popover of a query tab: values for the query's external
 * variables, one `name [as TYPE] = value` per line. */
function VariablesForm({
  trigger,
  variables,
  onDone,
}: {
  trigger: RefObject<HTMLButtonElement | null>;
  variables: string;
  onDone: (v: string | undefined) => void;
}) {
  const [text, setText] = useState(variables);
  const error = parseVariables(text).error;
  const form = useRef<HTMLFormElement>(null);
  useDismiss([form, trigger], () => onDone(undefined));
  const [at] = useState(() => (trigger.current ? below(trigger.current, 6, POPOVER_WIDTH + 60) : undefined));
  return createPortal(
    <form
      ref={form}
      className="popover"
      aria-label="External variables"
      style={at && { left: at.left, top: at.top, width: at.width }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!error) onDone(text);
      }}
    >
      <span style={{ color: "var(--muted)" }}>
        Values for variables the query declares <span className="mono">external</span>, one <span className="mono">name = value</span> per line. A value is a string unless you name its type:{" "}
        <span className="mono">n as xs:integer = 41</span>, <span className="mono">day as xs:date = 2026-11-24</span>, <span className="mono">doc as xml = &lt;a/&gt;</span> or <span className="mono">as json</span>. Values never become query text, so user input belongs here.
      </span>
      <label className="field">
        <span>Variables</span>
        <textarea className="input small mono" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="word = všemír" spellCheck={false} autoFocus />
      </label>
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      <div className="buttons">
        <button type="button" className="btn ghost" onClick={() => onDone("")}>
          Clear
        </button>
        <button type="submit" className="btn primary" disabled={!!error}>
          Apply
        </button>
      </div>
    </form>,
    document.body,
  );
}

/** "2 set", "template main", "mode index", "assertions on", or "none":
 * what the Parameters picker shows. */
function parameterSummary(tab: Tab): string {
  const n = Object.keys(parseParameters(tab.parameters).parameters).length;
  const template = tab.initialTemplate?.trim();
  const mode = tab.initialMode?.trim();
  const parts = [n ? `${n} set` : "", template ? `template ${template}` : mode ? `mode ${mode}` : "", tab.assertions ? "assertions on" : ""].filter(Boolean);
  return parts.length ? parts.join(", ") : "none";
}

/** What the Source picker shows: a stored document, an open tab, or "none". */
function sourceSummary(tab: Tab, tabs: Tab[]): string {
  if (tab.sourceTab !== undefined) {
    const from = tabs.find((t) => t.id === tab.sourceTab);
    return from ? `tab ${from.title}` : "closed tab";
  }
  return tab.context ? `${tab.context.database} / ${tab.context.path}` : "none";
}

/** The Parameters popover of a stylesheet tab: its `xsl:param` values,
 * one `name = value` per line, the initial template or mode, and whether
 * `xsl:assert` is checked. */
function ParametersForm({
  trigger,
  parameters,
  initialTemplate,
  initialMode,
  assertions,
  onDone,
}: {
  trigger: RefObject<HTMLButtonElement | null>;
  parameters: string;
  initialTemplate: string;
  initialMode: string;
  assertions: boolean;
  onDone: (v: { parameters: string; initialTemplate: string; initialMode: string; assertions: boolean } | undefined) => void;
}) {
  const [text, setText] = useState(parameters);
  const [template, setTemplate] = useState(initialTemplate);
  const [mode, setMode] = useState(initialMode);
  const [checks, setChecks] = useState(assertions);
  const error =
    parseParameters(text).error ??
    (template.trim() && mode.trim() ? "Name an initial template or an initial mode, not both: a run starts in one of them." : undefined);
  const form = useRef<HTMLFormElement>(null);
  useDismiss([form, trigger], () => onDone(undefined));
  const [at] = useState(() => (trigger.current ? below(trigger.current, 6, POPOVER_WIDTH + 60) : undefined));
  return createPortal(
    <form
      ref={form}
      className="popover"
      aria-label="Stylesheet parameters"
      style={at && { left: at.left, top: at.top, width: at.width }}
      onSubmit={(e) => {
        e.preventDefault();
        if (!error) onDone({ parameters: text, initialTemplate: template.trim(), initialMode: mode.trim(), assertions: checks });
      }}
    >
      <span style={{ color: "var(--muted)" }}>
        Values for the stylesheet&apos;s top-level <span className="mono">xsl:param</span>s, one <span className="mono">name = value</span> per line. Values are strings.
      </span>
      <label className="field">
        <span>Parameters</span>
        <textarea className="input small mono" rows={4} value={text} onChange={(e) => setText(e.target.value)} placeholder="title = Letters" spellCheck={false} autoFocus />
      </label>
      {error && (
        <div className="notice error" role="alert">
          {error}
        </div>
      )}
      <label className="field">
        <span>Initial template</span>
        <input className="input small mono" value={template} onChange={(e) => setTemplate(e.target.value)} placeholder="none: apply templates to the source" spellCheck={false} />
      </label>
      <label className="field">
        <span>Initial mode</span>
        <input className="input small mono" value={mode} onChange={(e) => setMode(e.target.value)} placeholder="none: the default mode" spellCheck={false} />
      </label>
      <label className="check">
        <input type="checkbox" checked={checks} onChange={(e) => setChecks(e.target.checked)} />
        <span>
          Check <span className="mono">xsl:assert</span>: a false assertion stops the run, and its message shows under Messages
        </span>
      </label>
      <div className="buttons">
        <button type="button" className="btn ghost" onClick={() => onDone({ parameters: "", initialTemplate: "", initialMode: "", assertions: false })}>
          Clear
        </button>
        <button type="submit" className="btn primary" disabled={!!error}>
          Apply
        </button>
      </div>
    </form>,
    document.body,
  );
}

/** A stylesheet tab's results: each output with its name and method, as
 * highlighted text or, for HTML, as a page in a sandbox that runs no
 * scripts; it keeps Studio's content security policy, so it loads nothing
 * from other sites. */
function Outputs({
  outputs,
  status,
  name,
  hasSource,
  previews,
  onPreview,
  prepare,
  scripts,
  onScripts,
}: {
  outputs: Output[];
  status: Status;
  name: string;
  hasSource: boolean;
  /** The outputs shown as pages, by their place. */
  previews: number[];
  onPreview(i: number): void;
  /** Puts the files a page names into it. */
  prepare(html: string, scripts: boolean): Promise<string>;
  /** The previews whose scripts the user allowed. */
  scripts: number[];
  onScripts(i: number, on: boolean): void;
}) {
  if (!outputs.length) {
    return (
      <div className="placeholder">
        {status === "running"
          ? "Transforming…"
          : status === "done"
            ? "The stylesheet produced no output."
            : status === "failed"
              ? "The stylesheet failed; see Messages."
              : hasSource
                ? "Run the stylesheet to see its outputs."
                : "Pick a Source document, or name an initial template under Parameters, then Run."}
      </div>
    );
  }
  const download = (o: Output) => {
    const url = URL.createObjectURL(new Blob([o.text], { type: o.mediaType || "text/plain" }));
    Object.assign(document.createElement("a"), { href: url, download: outputFileName(o, name) }).click();
    URL.revokeObjectURL(url);
  };
  return (
    <ol className="outputs">
      {outputs.map((o, i) => {
        const preview = previews.includes(i) && previewable(o);
        const label = o.href || "Principal result";
        return (
          <li key={i} className="output" aria-label={label}>
            <div className="output-head">
              <span className="name mono" title={label}>
                {label}
              </span>
              <span className="meta">
                {[o.method, o.mediaType].filter(Boolean).join(" · ")} · {formatBytes(new TextEncoder().encode(o.text).length)}
              </span>
              <span className="tools">
                {previewable(o) && (
                  <button
                    type="button"
                    className="btn ghost"
                    aria-pressed={preview}
                    title={preview ? undefined : "Shown as a page, and refreshed as you edit the stylesheet or its source"}
                    onClick={() => onPreview(i)}
                  >
                    {preview ? "Show source" : "Preview"}
                  </button>
                )}
                <button type="button" className="btn ghost icon" aria-label={`Copy ${label}`} title="Copy" onClick={() => void navigator.clipboard?.writeText(o.text)}>
                  <Icon name="copy" />
                </button>
                <button type="button" className="btn ghost icon" aria-label={`Download ${label}`} title="Download" onClick={() => download(o)}>
                  <Icon name="download" />
                </button>
              </span>
            </div>
            {preview ? (
              <HtmlPreview title={`Preview of ${label}`} output={o.text} prepare={prepare} scripts={scripts.includes(i)} onScripts={(on) => onScripts(i, on)} />
            ) : (
              <pre>{highlighted(o.text, outputKind(o))}</pre>
            )}
          </li>
        );
      })}
    </ol>
  );
}

function formatBytes(n: number): string {
  return n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;
}

/** The Found tab of a document (ST-12c): an XPath to evaluate on the
 * text, and what it or Find Pointers found, each entry a link to its place. */
function FoundList({
  found,
  xpath,
  referencesKey,
  expression,
  onExpression,
  onEvaluate,
  onGo,
}: {
  found?: Found;
  /** Whether the tab is XML, which an XPath can be evaluated on. */
  xpath: boolean;
  referencesKey?: string;
  expression: string;
  onExpression(e: string): void;
  onEvaluate(e: string): void;
  onGo(item: FoundItem): void;
}) {
  return (
    <>
      {xpath && (
        <form
          className="xpath-bar"
          onSubmit={(e) => {
            e.preventDefault();
            onEvaluate(expression);
          }}
        >
          <input
            className="input small mono"
            aria-label="XPath expression"
            placeholder="XPath, such as //persName[@ref]"
            value={expression}
            autoFocus={!found}
            spellCheck={false}
            onChange={(e) => onExpression(e.target.value)}
          />
          <button type="submit" className="btn small" disabled={!expression.trim() || found?.running}>
            Evaluate
          </button>
        </form>
      )}
      {found && (
        <div className="found-head">
          {found.kind !== "xpath" ? found.title : found.running ? "Evaluating…" : found.error ? "" : `${found.total} ${found.total === 1 ? "result" : "results"}${found.total > found.items.length ? `, the first ${found.items.length} shown` : ""}`}
        </div>
      )}
      {found?.error && (
        <div className="message" role="alert">
          <pre>{found.error}</pre>
        </div>
      )}
      {found && !found.running && !found.error && found.items.length === 0 && <div className="placeholder">{found.kind === "pointers" ? "Nothing points to this id." : found.kind === "xpath" ? "The expression found nothing." : "Nothing uses this name."}</div>}
      {!found && xpath && <div className="placeholder">Type an XPath expression and press Enter. Names without a prefix are in the document's own namespace. A click on a result goes to it.</div>}
      {!found && !xpath && <div className="placeholder">Put the cursor on a function, variable or other name and press {referencesKey ?? "Shift+F12"}: where it is declared and used, in this module and those it imports, is listed here.</div>}
      {found?.items.map((item, i) => (
        <div
          key={i}
          className="message problem found"
          onClick={() => {
            if (!window.getSelection()?.isCollapsed || item.line === 0) return;
            onGo(item);
          }}
        >
          <span className="code-name mono">{item.label}</span>
          {item.text && <pre>{item.text}</pre>}
          {item.line > 0 && (
            <button type="button" className="where">
              {item.where ? `${item.where}, ` : ""}line {item.line}, column {item.column}
            </button>
          )}
        </div>
      ))}
    </>
  );
}

/** The Outline tab of a stylesheet or XQuery tab (ST-12c): what the module
 * declares, in order, each a link to its name. */
function OutlineList({ entries, onGo }: { entries: Array<OutlineEntry & { line: number }>; onGo(e: OutlineEntry): void }) {
  if (!entries.length) return <div className="placeholder">Templates, functions, global variables and parameters, modes, keys and attribute sets the module declares are listed here.</div>;
  return (
    <div role="list" aria-label="Outline">
      {entries.map((e, i) => (
        <div key={i} role="listitem" className="message problem found outline" onClick={() => window.getSelection()?.isCollapsed && onGo(e)}>
          <span className="outline-kind">{KIND_LABEL[e.kind]}</span>
          <span className="code-name mono">{e.label}</span>
          {e.detail && <span className="outline-detail">{e.detail}</span>}
          <button type="button" className="where">
            line {e.line}
          </button>
        </div>
      ))}
    </div>
  );
}

/** The first `ITEM_PREVIEW_CHARS` of `text`, ending at a line break when
 * there is one in its second half, so the cut does not split a line. */
export function itemPreview(text: string): string {
  if (text.length <= ITEM_PREVIEW_CHARS) return text;
  const nl = text.lastIndexOf("\n", ITEM_PREVIEW_CHARS);
  return text.slice(0, nl > ITEM_PREVIEW_CHARS / 2 ? nl : ITEM_PREVIEW_CHARS);
}

/**
 * One result item. It is coloured once, not on every redraw of the list
 * (items stream in and the list redraws once a frame), and a long item
 * shows only its start until the user asks for the rest: in full, it is
 * coloured in blocks the browser lays out only when in sight, or, past
 * `ITEM_COLOUR_LIMIT`, shown as plain text. Copy and Download always take
 * the whole item.
 */
const ResultRow = memo(function ResultRow({ item, n, onMenu }: { item: Item; n: number; onMenu: (e: MouseEvent, item: Item, i: number) => void }) {
  // The item shown in full, so a new run's item at this place starts short.
  const [whole, setWhole] = useState<Item>();
  const full = whole === item;
  const long = item.text.length > ITEM_PREVIEW_CHARS;
  // The same element on every redraw, so React does not compare its spans.
  const body = useMemo(() => {
    if (!long) return <pre>{highlighted(item.text, item.kind)}</pre>;
    if (!full) return <pre>{highlighted(itemPreview(item.text), item.kind)}</pre>;
    return <pre>{item.text.length > ITEM_COLOUR_LIMIT ? item.text : highlightedBlocks(item.text, item.kind, ITEM_BLOCK_CHARS)}</pre>;
  }, [item, long, full]);
  const shownChars = full ? item.text.length : itemPreview(item.text).length;
  return (
    <li className="result" onContextMenu={(e) => onMenu(e, item, n - 1)}>
      <span className="n">{n}</span>
      <div className="item">
        {body}
        {long && (
          <div className="cut">
            {full ? (
              <>
                {item.text.length > ITEM_COLOUR_LIMIT && <span>Shown without colours, as it is long.</span>}
                <button type="button" className="btn ghost" onClick={() => setWhole(undefined)}>
                  Show less
                </button>
              </>
            ) : (
              <>
                <span>
                  Showing the first {shownChars.toLocaleString()} of {item.text.length.toLocaleString()} characters.
                </span>
                <button type="button" className="btn ghost" onClick={() => setWhole(item)}>
                  Show all
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </li>
  );
});
