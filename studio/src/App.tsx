import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import type { DocumentRef } from "@urdr/client";
import { Icon } from "./components/Icon";
import { Mark } from "./components/Mark";
import { useContextMenu } from "./components/Menu";
import { Search, SEARCH_KEY, type Command } from "./components/Search";
import { textActions } from "./lib/editmenu";
import { nextTheme, useTheme } from "./lib/theme";
import { PRESETS, setKeymapPreset } from "./editor/keymaps";
import { hasKeptSession, logOut, renewToken, resumeSession, RENEW_EVERY_MS, type Session } from "./lib/session";
import { loadPermissions, UNKNOWN, type Permissions } from "./lib/perms";
import { canManage, keepMode, modeFor, type Mode } from "./lib/mode";
import { Admin, type Section } from "./screens/Admin";
import { Browse } from "./screens/Browse";
import { Connect } from "./screens/Connect";
import { Guides } from "./screens/Guides";
import { Home } from "./screens/Home";
import { Logs } from "./screens/Logs";
import { Contents, type ContentsPlace } from "./screens/Contents";
import { TextSearch, type SearchPlace } from "./screens/TextSearch";
import { TAB_LANGUAGES, Workbench, type LanguagePick, type OpenRequest } from "./screens/Workbench";
import { Select } from "./components/Select";
import { ProjectsPage } from "./screens/ProjectsPage";
import { useProjects } from "./components/Projects";
import { openProjectId, setOpenProjectId } from "./lib/projects";
import { forgetTabs } from "./lib/storage";
import { DESIGN, OFFLINE_APP } from "./lib/app";
import { fromHash, sameExceptDocument, toHash, type Route } from "./lib/route";

const isMac = navigator.platform.startsWith("Mac");

/** Ctrl+K's commands that pick the editor's keys (issue #666). */
const keymapCommands: Command[] = PRESETS.map((p) => ({
  label: `Keys: ${p.label}`,
  words: "keymap keyboard shortcuts bindings editor preset oxygen xmlspy vs code",
  icon: "keyboard",
  run: () => setKeymapPreset(p.value),
}));

/** The place the address named when Studio opened, shown after the
 * first login. */
let start = fromHash(window.location.hash);

/** The pages that show without a server; the others are about databases. */
const WITHOUT_SERVER: ReadonlySet<Route["page"]> = new Set(["home", "query", "projects", "guides"] as const);

/**
 * The cursor's line and column for the status line. It changes on every
 * key, so it lives outside App's state: only the status line's own span
 * draws again, not every page.
 */
function store<T>(initial: T) {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set(v: T) {
      if (v === value) return;
      value = v;
      for (const f of listeners) f();
    },
    subscribe(f: () => void) {
      listeners.add(f);
      return () => void listeners.delete(f);
    },
  };
}

const cursor = store("Ln 1, Col 1");

/** The path of elements to the caret in a document tab (ST-12c), apart
 * from the cursor for the same reason. */
const caretPath = store<string | undefined>(undefined);

function CursorPosition() {
  return <span>{useSyncExternalStore(cursor.subscribe, cursor.get)}</span>;
}

/** The caret's path in the status line; a click copies it. */
function CaretPath({ onCopied }: { onCopied(path: string): void }) {
  const path = useSyncExternalStore(caretPath.subscribe, caretPath.get);
  if (!path) return null;
  return (
    <button
      type="button"
      className="caret-path"
      title="Copy XPath"
      aria-label={`Copy XPath ${path}`}
      onClick={() => {
        void navigator.clipboard?.writeText(path);
        onCopied(path);
      }}
    >
      {path}
    </button>
  );
}

const THEME_ICON = { system: "monitor", light: "sun", dark: "moon" } as const;
const THEME_NAME = { system: "System", light: "Light", dark: "Dark" } as const;

const DESIGN_CHECKING = DESIGN && new URLSearchParams(globalThis.location?.search ?? "").has("checking");

export function App() {
  const [theme, setTheme] = useTheme();
  const [session, setSession] = useState<Session>();
  // A reload logs in again with the token this tab kept (decision
  // `login-tokens`); the login screen waits for that.
  // Design mode shows the check for a few seconds with `?checking`, then
  // the login, to look at both.
  const [holdCheck, setHoldCheck] = useState(DESIGN_CHECKING);
  useEffect(() => {
    if (!holdCheck) return;
    const timer = setTimeout(() => setHoldCheck(false), 5000);
    return () => clearTimeout(timer);
  }, [holdCheck]);
  const [resuming, setResuming] = useState(() => hasKeptSession() && !DESIGN_CHECKING);
  useEffect(() => {
    if (!resuming) return;
    void resumeSession().then((s) => {
      if (s) {
        setSession(s);
        setLoggingIn(false);
        // A reload reopens the place its address names.
        if (start) goRef.current(start);
        start = undefined;
      }
      setResuming(false);
    });
    // Runs once, on the first render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  // The kept token lasts an hour: swap it for a fresh one while logged in.
  useEffect(() => {
    if (!session) return;
    const timer = setInterval(() => void renewToken(session), RENEW_EVERY_MS);
    return () => clearInterval(timer);
  }, [session]);
  // The offline and desktop apps (ST-13 part 4, ST-D22) open as an editor,
  // with the login screen shown over it when asked for, or when the address
  // names a place on a server.
  const [loggingIn, setLoggingIn] = useState(() => OFFLINE_APP && !!start && !WITHOUT_SERVER.has(start.page));
  const [connected, setConnected] = useState(true);
  const [status, setStatus] = useState("Ready");
  const [language, setLanguage] = useState<{ label: string; pick?: LanguagePick }>({ label: "XQuery 3.1" });
  // The app opens the last project, ready to edit; without one, Home.
  const [page, setPage] = useState<Route["page"]>(() => (OFFLINE_APP && openProjectId() ? "query" : "home"));
  // The project open in Query (ST-13): one at a time. Each project keeps
  // its own tabs, so every project opened this visit keeps its workbench
  // mounted, with its runs and transactions; "" is the scratch space.
  const { projects } = useProjects();
  const [projectId, setProjectId] = useState(openProjectId);
  const [workbenches, setWorkbenches] = useState<string[]>(() => [projectId ?? ""]);
  const [creating, setCreating] = useState(0);
  const project = projects?.find((p) => p.id === projectId);
  const openProject = (id: string | undefined) => {
    setProjectId(id);
    setOpenProjectId(id);
    setWorkbenches((w) => (w.includes(id ?? "") ? w : [...w, id ?? ""]));
    setPage("query");
  };
  /** Back to the scratch space; the page shown stays. */
  const closeProject = () => {
    setProjectId(undefined);
    setOpenProjectId(undefined);
    setWorkbenches((w) => (w.includes("") ? w : [...w, ""]));
  };
  const projectDeleted = (id: string) => {
    forgetTabs(id);
    setWorkbenches((w) => w.filter((k) => k !== id));
    if (projectId === id) {
      setProjectId(undefined);
      setOpenProjectId(undefined);
      setWorkbenches((w) => (w.includes("") ? w : [...w, ""]));
    }
  };
  // A project deleted elsewhere, or never there, is not open. Checked
  // when the list is read again, not when a project opens: a new project
  // opens before the list that has it arrives.
  useEffect(() => {
    if (projects && projectId && !projects.some((p) => p.id === projectId)) {
      projectDeleted(projectId);
      if (!session) setPage((p) => (p === "query" ? "home" : p));
    }
    // projectDeleted only sets state; projectId is read as it is now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projects]);
  const showProjects = (create?: boolean) => {
    if (create) setCreating((n) => n + 1);
    setPage("projects");
  };
  const [guide, setGuide] = useState<{ file: string; n: number }>();
  // Guides keep their place once opened.
  const [read, setRead] = useState(false);
  const [goto, setGoto] = useState<{ database: string; path?: string; document?: string; n: number }>();
  // Where Browse and Guides are, for the address.
  const [browseAt, setBrowseAt] = useState<{ database: string; path: string; document?: string }>();
  const [guideAt, setGuideAt] = useState<string>();
  // The Search page: what it was asked to find, and what it searched last.
  const [searchFor, setSearchFor] = useState<SearchPlace & { n: number }>();
  const [searchedAt, setSearchedAt] = useState<SearchPlace>();
  const [searched, setSearched] = useState(false);
  // What is inside a collection, kept while other pages show, so that it
  // is not counted again.
  const [contents, setContents] = useState<ContentsPlace & { count: boolean; n: number }>();
  const lookInside = (database: string, collection: string, count: boolean) => {
    setContents((c) => (!count && c?.database === database && c.collection === collection ? c : { database, collection, count, n: (c?.n ?? 0) + 1 }));
    setPage("contents");
  };
  // The browser loads on its first visit and then keeps its place.
  const [browsed, setBrowsed] = useState(false);
  useEffect(() => {
    if (page === "browse") setBrowsed(true);
    if (page === "guides") setRead(true);
    if (page === "search") setSearched(true);
  }, [page]);
  const reloadPermissions = () => {
    if (session) void loadPermissions(session.client).then(setPerms);
  };
  const [perms, setPerms] = useState<Permissions>(UNKNOWN);
  // Edit or Manage (decision `studio-modes`): picked from the login and its
  // rights, and switched in the title bar by anyone who manages something.
  const [modeChanged, setModeChanged] = useState(0);
  const switchable = !!session && canManage(perms);
  const mode: Mode = useMemo(
    () => modeFor(session && { address: session.address, user: session.user }, perms),
    // `modeChanged` reads the kept choice again after a switch.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [session, perms, modeChanged],
  );
  const setMode = (m: Mode) => {
    if (!session) return;
    keepMode({ address: session.address, user: session.user }, m);
    setModeChanged((n) => n + 1);
  };
  // A short note with an action that undoes what Studio just did.
  const [toast, setToast] = useState<{ text: string; undo?: { label: string; run(): void }; n: number }>();
  useEffect(() => {
    if (!toast) return;
    const timer = setTimeout(() => setToast(undefined), 8000);
    return () => clearTimeout(timer);
  }, [toast]);
  // The Settings section a command asked for.
  const [section, setSection] = useState<{ section: Section; n: number }>();
  // Whether the Logs page opens at its Metrics, as from Home's warning.
  const [atMetrics, setAtMetrics] = useState(false);
  useEffect(() => {
    if (page !== "logs") setAtMetrics(false);
  }, [page]);
  /**
   * Opens a page that only Manage shows. From Edit it switches to Manage
   * and says so, with a way back; a user who cannot switch (who manages
   * nothing) just gets the page, where the server decides what shows.
   */
  const openManaged = (what: string, open: () => void) => {
    if (switchable && mode === "edit") {
      // Back to where the user was; Logs itself would switch again.
      const from = page === "logs" ? "home" : page;
      setMode("manage");
      setToast((n) => ({
        text: `Switched to Manage to open ${what}.`,
        undo: {
          label: "Back to Edit",
          run: () => {
            setMode("edit");
            setPage(from);
            setToast(undefined);
          },
        },
        n: (n?.n ?? 0) + 1,
      }));
    }
    open();
  };
  // An address or Back that lands on Logs from Edit switches the same way.
  useEffect(() => {
    if (page === "logs" && switchable && mode === "edit") openManaged("Logs", () => {});
    // Runs when the page or the mode changes; the rest is read as it is.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [page, mode, switchable]);
  // A section asked for is shown once; Settings opened later starts afresh.
  useEffect(() => {
    if (page !== "admin") setSection(undefined);
  }, [page]);
  const openSection = (s: Section, what: string) =>
    openManaged(what, () => {
      setSection((x) => ({ section: s, n: (x?.n ?? 0) + 1 }));
      setPage("admin");
    });
  // A request for the workbench of the project open when it was made.
  const [open, setOpen] = useState<OpenRequest & { to: string }>();

  useEffect(() => {
    // A new login starts Browse afresh, unless it opens on Browse (an
    // address that named a place there).
    setBrowsed(page === "browse");
    setSearched(page === "search");
    setContents((c) => (page === "contents" ? c : undefined));
    setPerms(UNKNOWN);
    if (session) void loadPermissions(session.client).then(setPerms);
    // Only a new session resets Browse; `page` is read as it is now.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session]);

  const openQuery = (text: string, context: DocumentRef | null) => {
    setOpen((o) => ({ text, context, n: (o?.n ?? 0) + 1, to: projectId ?? "" }));
    setPage("query");
  };
  const newStylesheet = () => {
    setOpen((o) => ({ stylesheet: true, context: null, n: (o?.n ?? 0) + 1, to: projectId ?? "" }));
    setPage("query");
  };
  const browse = (database: string, path = "", document?: string) => {
    if (!session) {
      setStatus("Log in to a server to browse its databases");
      return;
    }
    setGoto((g) => ({ database, path, document, n: (g?.n ?? 0) + 1 }));
    setPage("browse");
  };
  const searchTexts = (place: SearchPlace) => {
    setSearchFor((x) => ({ ...place, n: (x?.n ?? 0) + 1 }));
    setPage("search");
  };
  /** Shows the Search panel beside the editor. */
  const searchBeside = (search: OpenRequest["search"]) => {
    setOpen((o) => ({ search, context: null, n: (o?.n ?? 0) + 1, to: projectId ?? "" }));
    setPage("query");
  };
  const besideNow = useRef(searchBeside);
  besideNow.current = searchBeside;
  // Ctrl+Shift+F or ⇧⌘F from anywhere, as in other code editors.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() !== "f" || !e.shiftKey || e.altKey || !(isMac ? e.metaKey && !e.ctrlKey : e.ctrlKey)) return;
      // Not over a dialog, nor before Studio is open.
      if (!document.querySelector(".window") || document.querySelector(".scrim")) return;
      e.preventDefault();
      // At once, so that the next key is already typed in the panel.
      flushSync(() => besideNow.current({}));
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const openGuide = (file: string) => {
    setGuide((g) => ({ file, n: (g?.n ?? 0) + 1 }));
    setPage("guides");
  };

  // Studio's menu where nothing under the pointer has one of its own:
  // the text actions, then the page's.
  const fallbackMenu = useContextMenu();
  const onContextMenu = (e: MouseEvent) => {
    const text = textActions(e.target);
    const page = session
      ? [
          { label: "Search Studio", hint: SEARCH_KEY, onSelect: () => document.querySelector<HTMLElement>('[aria-label="Search Studio"]')?.focus() },
          { label: "New query", onSelect: () => openQuery("", null) },
        ]
      : [];
    fallbackMenu.open(e, text.length ? "Edit" : "Studio", [...text, "-", ...page]);
  };

  const commands = useMemo((): Command[] => {
    const go = (label: string, to: typeof page, icon: Command["icon"], words?: string): Command => ({ label, words, icon, run: () => setPage(to) });
    if (!session) {
      // The offline app before a login: what works without a server.
      return [
        { label: "New query", words: "tab xquery", icon: "query", badge: "plus", run: () => openQuery("", null) },
        { label: "New stylesheet", words: "xslt transform tab", icon: "transform", badge: "plus", run: () => newStylesheet() },
        go("Go to Home", "home", "home"),
        go("Go to the editor", "query", "query", "workbench query files"),
        go("Go to Projects", "projects", "project", "files folders own"),
        { label: "New project", words: "files folders", icon: "project", badge: "plus", run: () => showProjects(true) },
        go("Go to Guides", "guides", "book", "help documentation user guide"),
        { label: "Theme: follow the system", words: "appearance", icon: "monitor", run: () => setTheme("system") },
        { label: "Theme: light", words: "appearance", icon: "sun", run: () => setTheme("light") },
        { label: "Theme: dark", words: "appearance", icon: "moon", run: () => setTheme("dark") },
        ...keymapCommands,
        { label: "Connect to a server", words: "log in urdr database sign in", icon: "server", run: () => setLoggingIn(true) },
      ];
    }
    // Pages only Manage shows: found from Edit too, marked, and opening
    // one switches to Manage (decision `studio-modes`).
    const hint = switchable && mode === "edit" ? "Manage" : undefined;
    const section = (label: string, s: Section, words: string): Command => ({ label, words, hint, icon: "settings", run: () => openSection(s, label.replace(/^Go to /, "")) });
    const managed: Command[] = [
      { label: "Go to Logs", words: "requests history metrics server log", hint, icon: "logs", run: () => openManaged("Logs", () => setPage("logs")) },
      ...(perms.canManageUsers() ? [section("Go to Users", "users", "settings people accounts"), section("Go to Roles", "roles", "settings grants permissions")] : []),
      ...(switchable ? [section("Go to Backups", "backups", "settings restore"), section("Go to Indexes", "indexes", "settings full-text range value")] : []),
      ...(perms.isAdmin()
        ? [
            section("Go to Schema sites", "schemas", "settings schema download allow"),
            section("Go to Folders and hosts", "sandbox", "settings sandbox files folder host network allow open"),
            section("Go to Limits", "limits", "settings limits cores threads server maximum"),
          ]
        : []),
    ];
    return [
      { label: "New query", words: "tab xquery", icon: "query", badge: "plus", run: () => openQuery("", null) },
      { label: "New stylesheet", words: "xslt transform tab", icon: "transform", badge: "plus", run: () => newStylesheet() },
      go("Go to Home", "home", "home"),
      go("Go to Query", "query", "query", "workbench editor"),
      go("Go to Projects", "projects", "project", "files folders own"),
      { label: "New project", words: "files folders", icon: "project", badge: "plus", run: () => showProjects(true) },
      go("Go to Browse", "browse", "db", "databases collections documents"),
      go("Go to Search", "search", "search", "find words text full-text"),
      go("Go to Settings", "admin", "settings", "account password theme servers preferences"),
      ...managed,
      go("Go to Guides", "guides", "book", "help documentation user guide"),
      ...(switchable
        ? [
            mode === "edit"
              ? { label: "Switch to Manage", words: "mode admin administer server", icon: "settings" as const, run: () => setMode("manage") }
              : { label: "Switch to Edit", words: "mode editor writing hide admin", icon: "query" as const, run: () => setMode("edit") },
          ]
        : []),
      { label: "Theme: follow the system", words: "appearance", icon: "monitor", run: () => setTheme("system") },
      { label: "Theme: light", words: "appearance", icon: "sun", run: () => setTheme("light") },
      { label: "Theme: dark", words: "appearance", icon: "moon", run: () => setTheme("dark") },
      ...keymapCommands,
      {
        label: "Disconnect",
        words: "log out sign out leave",
        icon: "logout",
        run: () => {
          void logOut(session);
          setSession(undefined);
        },
      },
    ];
    // The other functions only call state setters and read what is listed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session, setTheme, perms, mode, switchable, page]);

  const themeButton = (
    <button
      type="button"
      className="item"
      aria-label={`Theme: ${THEME_NAME[theme]}`}
      title={`Theme: ${THEME_NAME[theme]}`}
      onClick={() => setTheme(nextTheme(theme))}
    >
      <Icon name={THEME_ICON[theme]} size={18} />
    </button>
  );

  // Back and Forward (decision `studio-history`): each page, Browse's
  // database and collection, and the guide page shown are kept in the
  // address's hash. A new place adds a history entry; one that only adds
  // detail to the last (the document previewed, the guide page a bare
  // Guides opened on) replaces it.
  const hash = toHash({
    page,
    ...(page === "browse" && browseAt ? browseAt : {}),
    ...(page === "search" && searchedAt ? { database: searchedAt.database, path: searchedAt.collection, text: searchedAt.text } : {}),
    ...(page === "contents" && contents ? { database: contents.database, path: contents.collection } : {}),
    ...(page === "guides" && guideAt ? { guide: guideAt } : {}),
  });
  // While Studio gets to the place Back or Forward chose, it passes through
  // others (a collection before its previewed document), so the address
  // is left alone until the user does something, or for a few seconds.
  const restoring = useRef<number | undefined>(undefined);
  // Bumped when restoring ends, so that the address is brought up to date;
  // `gaveUp` when Studio could not get there in time.
  const [settled, setSettled] = useState({ n: 0, gaveUp: false });
  const settle = useCallback((gaveUp: boolean) => {
    if (restoring.current === undefined) return;
    window.clearTimeout(restoring.current);
    restoring.current = undefined;
    setSettled((s) => ({ n: s.n + 1, gaveUp }));
  }, []);
  const inStudio = !!session || (OFFLINE_APP && !resuming && !loggingIn);
  useEffect(() => {
    // The login screen leaves the address alone, to open it afterwards.
    if (!inStudio || restoring.current !== undefined) return;
    const now = window.location.hash;
    if (hash === now) return;
    // A bare page ("#/guides") that now names its place, another document
    // previewed in the same collection, or a place Studio could not get
    // back to replaces the entry.
    const refines = !now || settled.gaveUp || (/^#\/[a-z]+$/.test(now) && hash.startsWith(`${now}/`)) || sameExceptDocument(now, hash);
    if (refines) window.history.replaceState(null, "", hash);
    else window.history.pushState(null, "", hash);
  }, [hash, inStudio, settled]);
  useEffect(() => {
    const onInput = () => settle(false);
    window.addEventListener("pointerdown", onInput, true);
    window.addEventListener("keydown", onInput, true);
    return () => {
      window.removeEventListener("pointerdown", onInput, true);
      window.removeEventListener("keydown", onInput, true);
    };
  }, [settle]);
  /** Goes to `r`, which the address already names. */
  const go = (r: Route) => {
    window.clearTimeout(restoring.current);
    restoring.current = window.setTimeout(() => settle(true), 3000);
    setPage(r.page);
    if (r.page === "browse" && r.database) setGoto((g) => ({ database: r.database!, path: r.path ?? "", document: r.document, n: (g?.n ?? 0) + 1 }));
    if (r.page === "search" && r.database) setSearchFor((x) => ({ database: r.database, collection: r.path, text: r.text, n: (x?.n ?? 0) + 1 }));
    if (r.page === "contents" && r.database) lookInside(r.database, r.path ?? "", false);
    if (r.page === "guides" && r.guide) setGuide((g) => ({ file: r.guide!, n: (g?.n ?? 0) + 1 }));
  };
  const goRef = useRef(go);
  goRef.current = go;
  useEffect(() => {
    const onPop = () => {
      const r = fromHash(window.location.hash);
      if (!r) return;
      goRef.current(r);
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // The app has no login to wait for: a place its address names that needs
  // no server opens at once.
  useEffect(() => {
    if (!OFFLINE_APP || resuming || session || !start || !WITHOUT_SERVER.has(start.page)) return;
    goRef.current(start);
    start = undefined;
  }, [resuming, session]);

  const login = (
    <Connect
      checking={resuming || holdCheck}
      onConnected={(s) => {
        setSession(s);
        setLoggingIn(false);
        // A login from an address that names a place goes there; one from
        // the app keeps the page that was open.
        if (start) go(start);
        else if (!OFFLINE_APP) setPage("home");
        start = undefined;
        setConnected(true);
        setStatus("Ready");
      }}
      onBack={
        OFFLINE_APP
          ? () => {
              start = undefined;
              setLoggingIn(false);
            }
          : undefined
      }
    />
  );
  // While a kept login is checked the login screen shows, its form aside;
  // the same screen stays if the check fails, so its ink does not restart.
  if (resuming || holdCheck || (!session && !OFFLINE_APP)) {
    return (
      <div style={{ display: "contents" }} onContextMenu={onContextMenu}>
        {fallbackMenu.menu}
        {login}
      </div>
    );
  }

  const leave = () => {
    void logOut(session);
    setSession(undefined);
    // The app stays an editor, back in the project if one is open.
    if (OFFLINE_APP && !WITHOUT_SERVER.has(page)) setPage(projectId ? "query" : "home");
  };
  // Without a server only the pages that work offline show.
  const shown = !session && !WITHOUT_SERVER.has(page) ? (projectId ? "query" : "home") : page;

  return (
    <>
    {loggingIn && !session && <div style={{ display: "contents" }}>{login}</div>}
    <div className="window" style={loggingIn && !session ? { display: "none" } : undefined} onContextMenu={onContextMenu}>
      {fallbackMenu.menu}
      <header className="titlebar">
        <span className="side">
          <span className="app">Urðr</span>
        </span>
        <Search client={session?.client} commands={commands} onBrowse={browse} onGuide={openGuide} onSearchTexts={(text) => searchTexts({ text })} />
        {session ? (
          <span className="side">
            {switchable && (
              <>
                <span className="segmented mode" role="radiogroup" aria-label="Studio mode">
                  <button type="button" role="radio" aria-checked={mode === "edit"} title="Edit: projects, queries, stylesheets and documents" onClick={() => setMode("edit")}>
                    Edit
                  </button>
                  <button type="button" role="radio" aria-checked={mode === "manage"} title="Manage: users, backups, indexes and server logs" onClick={() => setMode("manage")}>
                    Manage
                  </button>
                </span>
                <span className="mode-rule" aria-hidden="true" />
              </>
            )}
            <span className="user">{session.user}</span>
            <span className="avatar" aria-hidden="true">
              {session.user.slice(0, 2)}
            </span>
            <button type="button" className="btn ghost icon" aria-label="Disconnect" title="Disconnect" onClick={leave}>
              <Icon name="logout" />
            </button>
          </span>
        ) : (
          <span className="side">
            <button type="button" className="btn" onClick={() => setLoggingIn(true)}>
              Connect to a server
            </button>
          </span>
        )}
      </header>
      <div className="body">
        <nav className="rail" aria-label="Main">
          <button type="button" className="mark" aria-label="Home" title="Home" aria-current={shown === "home" ? "page" : undefined} onClick={() => setPage("home")}>
            <Mark size={20} />
          </button>
          <button type="button" className="item" aria-label={session ? "Query" : "Editor"} title={session ? "Query" : "Editor"} aria-current={shown === "query" ? "page" : undefined} onClick={() => setPage("query")}>
            <Icon name={session ? "query" : "edit"} size={18} />
          </button>
          <button type="button" className="item" aria-label="Projects" title="Projects" aria-current={shown === "projects" ? "page" : undefined} onClick={() => setPage("projects")}>
            <Icon name="project" size={18} />
          </button>
          {session && (
            <>
              <button type="button" className="item" aria-label="Browse" title="Browse" aria-current={page === "browse" || page === "contents" ? "page" : undefined} onClick={() => setPage("browse")}>
                <Icon name="db" size={18} />
              </button>
              <button type="button" className="item" aria-label="Search" title="Search" aria-current={page === "search" ? "page" : undefined} onClick={() => setPage("search")}>
                <Icon name="search" size={18} />
              </button>
              <button type="button" className="item" aria-label="Settings" title="Settings" aria-current={page === "admin" ? "page" : undefined} onClick={() => setPage("admin")}>
                <Icon name="settings" size={18} />
              </button>
              {mode === "manage" && (
                <button type="button" className="item" aria-label="Logs" title="Logs" aria-current={page === "logs" ? "page" : undefined} onClick={() => setPage("logs")}>
                  <Icon name="logs" size={18} />
                </button>
              )}
            </>
          )}
          <button type="button" className="item" aria-label="Guides" title="Guides" aria-current={shown === "guides" ? "page" : undefined} onClick={() => setPage("guides")}>
            <Icon name="book" size={18} />
          </button>
          <span className="bottom">{themeButton}</span>
        </nav>
        {shown === "home" && (
          <div className="page">
            <Home
              server={session && { client: session.client, user: session.user, address: session.address, perms }}
              projects={projects}
              openProject={project}
              mode={mode}
              onOpenProject={openProject}
              onProjects={showProjects}
              onQuery={(text) => openQuery(text, null)}
              onNewQuery={() => openQuery("", null)}
              onLogs={() => setPage("logs")}
              onMetrics={() => {
                setAtMetrics(true);
                setPage("logs");
              }}
              onGuide={(file) => (file ? openGuide(file) : setPage("guides"))}
              onBrowse={(database) => (database ? browse(database) : setPage("browse"))}
            />
          </div>
        )}
        {/* Query and Browse stay mounted, so they keep their state. */}
        {workbenches.map((key) => {
          const current = key === (projectId ?? "");
          const own = key ? projects?.find((p) => p.id === key) : undefined;
          // A project's workbench waits for the project to be read.
          if (key && !own) return null;
          return (
            <div key={key} className="page" hidden={shown !== "query" || !current}>
              <Workbench
                client={session?.client}
                project={own}
                onSwitchProject={openProject}
                onProjects={showProjects}
                onBrowse={(database, path) => browse(database, path)}
                open={open?.to === key ? open : undefined}
                canWrite={(database, path) => perms.canWrite(database, path)}
                onReveal={(ref) => {
                  const cut = ref.path.lastIndexOf("/");
                  browse(ref.database, cut < 0 ? "" : ref.path.slice(0, cut), ref.path.slice(cut + 1));
                }}
                onStatus={(s) => {
                  if (current) setStatus(s);
                }}
                onCursor={(c) => {
                  if (current) cursor.set(c);
                }}
                onCaretPath={(p) => {
                  if (current) caretPath.set(p);
                }}
                onLanguage={(label, pick) => {
                  // The same object when nothing changed, or each render would
                  // set it again.
                  if (current) setLanguage((was) => (was.label === label && was.pick === pick ? was : { label, pick }));
                }}
                onDisconnected={() => setConnected(false)}
              />
            </div>
          );
        })}
        {shown === "projects" && (
          <div className="page">
            <ProjectsPage open={projectId} create={creating} onCreating={() => setCreating(0)} onOpen={openProject} onClose={closeProject} onDeleted={projectDeleted} />
          </div>
        )}
        {session && browsed && (
          <div className="page" hidden={page !== "browse"}>
            <Browse
              client={session.client}
              perms={perms}
              manage={mode === "manage"}
              onQuery={openQuery}
              onEdit={(edit) => {
                setOpen((o) => ({ edit, context: null, n: (o?.n ?? 0) + 1, to: projectId ?? "" }));
                setPage("query");
              }}
              onTransform={(context) => {
                setOpen((o) => ({ stylesheet: true, context, n: (o?.n ?? 0) + 1, to: projectId ?? "" }));
                setPage("query");
              }}
              onReplace={(database, collection) => searchBeside({ database, collection, replace: true })}
              onContents={(database, collection) => lookInside(database, collection, true)}
              onContext={(context) => {
                setOpen((o) => ({ context, n: (o?.n ?? 0) + 1, to: projectId ?? "" }));
                setPage("query");
              }}
              goto={goto}
              onLocation={setBrowseAt}
              project={project}
              onOpenFile={(file) => {
                setOpen((o) => ({ file, context: null, n: (o?.n ?? 0) + 1, to: projectId ?? "" }));
                setPage("query");
              }}
            />
          </div>
        )}
        {session && contents && (
          <div className="page" hidden={page !== "contents"}>
            <Contents client={session.client} goto={contents} onBrowse={(p) => browse(p.database, p.collection)} onQuery={(text) => openQuery(text, null)} />
          </div>
        )}
        {session && searched && (
          <div className="page" hidden={page !== "search"}>
            <TextSearch
              client={session.client}
              goto={searchFor}
              canWrite={(database, path) => perms.canWrite(database, path)}
              onReplace={(database, collection, find) => searchBeside({ database, collection, find, replace: true })}
              onLocation={setSearchedAt}
              onOpen={(edit, at) => {
                setOpen((o) => ({ edit, at, context: null, n: (o?.n ?? 0) + 1, to: projectId ?? "" }));
                setPage("query");
              }}
              onReveal={(ref) => {
                const cut = ref.path.lastIndexOf("/");
                browse(ref.database, cut < 0 ? "" : ref.path.slice(0, cut), ref.path.slice(cut + 1));
              }}
              onQuery={(text) => openQuery(text, null)}
              onGuide={openGuide}
            />
          </div>
        )}
        {session && page === "logs" && (
          <div className="page">
            <Logs client={session.client} canReadServer={perms.isAdmin()} onQuery={openQuery} atMetrics={atMetrics} />
          </div>
        )}
        {read && (
          <div className="page" hidden={shown !== "guides"}>
            <Guides goto={guide} onQuery={openQuery} onPage={setGuideAt} />
          </div>
        )}
        {session && page === "admin" && (
          <div className="page">
            <Admin
              client={session.client}
              session={session}
              perms={perms}
              theme={theme}
              onTheme={setTheme}
              onChanged={reloadPermissions}
              onLogOut={leave}
              mode={mode}
              goto={section}
            />
          </div>
        )}
      </div>
      <footer className="statusline">
        {session ? (
          <>
            <span className={connected ? "dot" : "dot off"} style={{ "--server": session.color } as CSSProperties} aria-hidden="true" />
            <span className="first">{connected ? "Connected" : "Disconnected"}</span>
            <span className="server" title={session.name}>
              <span className="address">{session.address}</span> · {session.user}
            </span>
          </>
        ) : null}
        <span role="status" className={session ? undefined : "first"}>{status}</span>
        {shown === "query" && (
          <>
            <CaretPath onCopied={(p) => setStatus(`Copied ${p}`)} />
            {language.pick ? (
              <span className="right">
                <Select variant="quiet" label="Language" value={language.pick.value} options={TAB_LANGUAGES} onChange={(v) => language.pick?.set(v)} />
              </span>
            ) : (
              <span className="right">{language.label}</span>
            )}
            <CursorPosition />
          </>
        )}
      </footer>
      {toast && (
        <div key={toast.n} className="toast" role="status">
          <span>{toast.text}</span>
          {toast.undo && (
            <button type="button" onClick={toast.undo.run}>
              {toast.undo.label}
            </button>
          )}
        </div>
      )}
    </div>
    </>
  );
}
