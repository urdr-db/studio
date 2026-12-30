# Urðr Studio

A web app for administering Urdr and trying XQuery and XPath (track ST, `core/docs/work-packages/studio.md`). It talks to the server over the Ratatoskr protocol's WebSocket transport with `@urdr/client` (decision `studio-client`), follows the design language in `docs/design.md`, and builds to static files with no server-side code.

This first version has the connect screen and the query workbench: query tabs kept in the browser, CodeMirror with XQuery highlighting, Run (Ctrl+Enter) and Explain (Shift+Ctrl+Enter), the context document, output method and timeout, streamed results with Load all, Cancel (Esc), errors marked at their span, history, and light, dark or system themes. While typing, a drop-down suggests what fits at the cursor and previews the highlighted entry as ghost text (ST-11): keywords, the server's built-in functions (the TypeScript client's `BUILTIN_FUNCTIONS`, made from the server's own table by `URDR_BLESS=1 cargo test -p urdr-xq-functions --test function_catalog`, which fails while the two differ), the query's variables and functions, and databases, collections and documents inside `collection("…")` and `doc("…")`; in document tabs, the element, attribute and value names the document already uses. A moment after the user stops typing, the server explains the query without running it and its syntax or static error is marked where it is, with Studio's own hints beside it, such as an element given to `ft:search` as its query (`src/editor/queryCheck.ts`, decision `live-query-check`); a checker that runs in the browser can take over through `setLocalChecker`. The editor has VS Code's editing keys (ST-12): brackets and quotes in pairs that wrap a selection, Emmet on Ctrl/⌘E, tag pairs renamed together, comments, line moves, several cursors, find and replace and go to line.

The browser (ST-04) shows databases and collections as a tree, lists a collection's documents with their size and dates, previews a document with highlighting, downloads it, and opens a query over a collection or with a document as the context. It creates databases and collections, uploads `.xml` documents (replacing any of the same name) and whole folders into a collection, sub-folders as sub-collections, as `urdr import` does (decision `folder-import`), and deletes documents, collections and databases after asking. Studio asks the server what the logged-in user may do (`ShowPrivileges`) and shows only the actions they may take; the server still checks every request. The Settings page (ST-06) shows the user's own account: their roles, their level on each database and the server-wide rights, worked out from their grants and, for user managers, with the role each comes from; there they change their password and log out, and administrators see their latest sign-ins from the server log. Its Studio section keeps the theme, the saved servers' colours and the query history, in the browser only. A user with `manage-users` also manages users, roles and grants, and restores and deletes backups. Anyone who manages a database can back it up, compact it and check its indexes against its documents (`CheckIndexes`, protocol 1.21, decision `index-check`), from its page in the browser or under Settings › Backups. Under Settings › Indexes, anyone who may read a database sees each collection's value index state and full-text indexes with their definitions (`ListIndexes`, decision `list-indexes`). A manager of a collection declares and drops its full-text indexes; a writer defers its value index for a big import; a manager of the database builds deferred value indexes.

Studio draws its own controls rather than the browser's: drop-downs, menus and popovers on frosted glass, and thin scrollbars. A right-click anywhere opens Studio's menu: on a database, collection, document, query tab or history entry, what can be done with it; in a field, Cut, Copy, Paste and Select all; in the editor also Run, Explain or Save, Copy query, Comment line, Find and Go to line, and for a path in `collection("…")` or `doc("…")` under the pointer, Show in Browse and Use as context; on a result item, Copy item; elsewhere, the page's actions. Its last item, "Open browser menu", lets the next right-click through to the browser, as Shift+right-click always does. Explain shows the plan as a tree of coloured steps that fold, with a legend, or as the server's text. The explorer, the editor and the preview resize by dragging the gap beside them, and keep their size; each page keeps its own explorer width. The browser's Back and Forward buttons move between pages, Browse's collections and guide pages, which Studio keeps in the address's hash (`src/lib/route.ts`, decision `studio-history`); a reloaded address opens its place after the login. The search in the title bar (Ctrl+K) finds commands, databases, collections, documents and guide pages.

The Search page finds words in the stored texts (`src/screens/TextSearch.tsx`, `src/lib/textSearch.ts`). It runs the server's own `ft:search` and `ft:snippet` as a query, with the user's words as an external variable, so it needs nothing new from the server. It asks the server to explain the query first: a plan that reads a full-text index makes counting every hit cheap, and without one the page says that every document was read.

**Search** beside the editor (Ctrl+Shift+F, `src/components/SearchPanel.tsx`) finds and replaces in the files of the open project, one of its folders, or the documents of a database or collection; **Find and replace…** in Browse and on the Search page opens it there. A project's files are read as they are in their tabs, saved or not; for a database, a query names the documents that may hold the word (`src/lib/findRun.ts`). The places are found in the browser, in each text's source, by a worker that can be stopped (`src/lib/replaceFind.ts`, `src/lib/replaceWorker.ts`), so nothing but the places shown changes. In a project, open files change in their tabs and the others in place, and those written are put back when one cannot be. In a database, every document is saved in one transaction, each only if it is still the version that was read, and Undo stores the earlier texts the same way (`src/lib/replace.ts`). Open tabs with these documents read them again, except those with unsaved changes.

When a save finds that someone else saved the document meanwhile, **Compare…** shows both versions side by side (`src/components/Compare.tsx`, with CodeMirror's own `@codemirror/merge`). A document tab knows the text both started from, so `src/lib/merge.ts` first brings in what only they changed, line by line; lines both changed stay as the user wrote them and are named in the dialog. Saving checks against the version compared with, so a third change meanwhile asks again. A project file has no such common text: its two versions are shown as they are.

Query results show as a table on request (`src/lib/resultTable.ts`, `src/components/ResultTable.tsx`). It is made in the browser from the text of the items the list shows, so it asks the server nothing.

What's in this collection (`src/screens/Contents.tsx`, `src/lib/contents.ts`) counts elements, attributes and values with ordinary queries that read every document of the place, so it starts from Browse's menu or its own **Count** button and never by itself. The counts stay while other pages show. An odd spelling is a name or value at least 20 times rarer than one that differs by a letter, by case or by punctuation; anything with a digit or under four letters is left alone.

**Tag from the register…** (`src/editor/registerPicker.ts`, `src/lib/registers.ts`, `src/components/Registers.tsx`) reads the entries (`person`, `personGrp`, `place`, `org`, `object` and `event` with an `xml:id`) of the TEI files named as registers, and writes `ref` on the name. Which files they are is kept in the project's record or its `.urdr-studio.json` (`registers`), or without a project in `localStorage` by database. A stored register is read with a query, again after a minute or once something was saved from Studio. A pointer is the register's address as seen from the document and the id, the id alone, or a prefix and the id.

Logs lists every request Studio sent to the server since the page opened, except the checks made as the user types, with how long it took and how it ended; Home's Activity card shows the latest. An administrator can switch it to the server's own log of every session (`readServerLog`, decision `server-log`).
Guides shows the user guide (`docs/guide`), read into Studio when it is built: the pages in the order and groups of the guide's README, with search and an outline, and example queries that open in a new query tab.

The server serves the built app itself at `https://HOST:7878/studio/` when started with `--studio dist` (or the folder of a release's `urdr-studio-VERSION.zip`), and the Docker image does so out of the box; see `docs/running.md`.

## Develop

Studio uses the TypeScript client from this repository (`../core/clients/typescript`, in the pinned database checkout under `core/`, through a file link), not the copy published on npm, so that client must be built before Studio can import `@urdr/client`. `npm run dev` and `npm run design` build it themselves when its build is missing or older than its source (`scripts/client.mjs`); for anything else, build it first:

```sh
(cd ../core/clients/typescript && npm ci && npm run build)
npm ci
npm run dev          # http://localhost:5173
npm run build        # type-checks and writes dist/, and the offline app to dist-app/
npm run build:desktop  # the desktop app's build, to dist-desktop/ (desktop)
```

`npm run build` first builds Studio's schema validator (`npm run validator`): Urdr's validators compiled to WebAssembly, which check project files against their schemas in the browser (decision `offline-validation`). It needs Rust, the `wasm32-unknown-unknown` target (`rustup target add wasm32-unknown-unknown`) and `wasm-bindgen-cli` of the version the crate pins (`cargo install wasm-bindgen-cli --version 0.2.130 --locked`). Run `npm run validator` once before `npm run dev` to have the check there too; without it, project files are not checked against their schemas.

### Design mode: no Rust, no server

To work on how Studio looks, you need neither Rust nor a running Urdr:

```sh
(cd ../core/clients/typescript && npm ci && npm run build)
npm ci
npm run design       # http://localhost:5173, already logged in
```

Studio opens logged in to a stand-in server that lives in the page and answers from sample data: three databases with books, authors and TEI letters, four users and their roles, indexes, backups, a server log and metrics (decision `studio-design-mode`). Changes to styles and components show at once. Creating, uploading and deleting work until the page reloads.

- `?as=editor`, `?as=reader` or `?as=guest` after the address logs in as a user with fewer rights, to see what they see; `?login` shows the login screen, where any address and password work.
- Queries are not evaluated. A query that names `collection("…")` or `doc("…")` returns the sample documents there (or their `title`s), `count(…)` a number, and anything else a fixed mix of items; unbalanced brackets or quotes give a syntax error at their place, and `error()` a runtime error.
- The sample data is in `src/design/fixtures.ts`: change it to see a screen with more, less or odder content. A client method the stand-in lacks fails with a message naming it; add it to `src/design/client.ts`.
- The stand-in is not Urdr. A screen that looks right here still has to pass the end-to-end tests against the real server.

### Against a real server

`npm run dev` serves Studio from its own origin, so start the server with `--allow-origin http://localhost:5173` to let it connect (decision `websocket-origin`). Connect to a server's address (`localhost:7878`, or a full `wss://` URL). The connection always uses TLS. A browser refuses a self-signed certificate without saying why; Studio then links to the server's HTTPS page, where you accept the certificate once.

Saved servers, the open tabs, the query history and the panel sizes live in the browser's local storage. Studio never saves a password there: the browser's own password manager can remember it, and any password an older Studio saved is deleted the next time Studio starts.

## Test

The end-to-end tests run the built app in headless Chromium against a live server (`cargo build -p urdr-server` in `../core`, or set `URDR_BIN`), both from `vite preview` and served by the server under `/studio/`:

```sh
npm run build
npm run e2e
```

## Layout

- `src/screens`: the connect screen, the workbench, the browser and the admin screens.
- `src/guides`: the user guide read at build time, a Markdown renderer, and the examples Studio can open.
- `src/editor`: the CodeMirror setup, and highlighting shared by the editor and the results.
- `src/lib`: themes, saved servers, the session, permissions, and what is kept in the browser; `desktop.ts` is what the desktop app (`desktop`) does in place of the browser.
- `src/components`: icons, dialogs, menus, drop-downs, splitters, the mark and the login illustration.
- `src/styles`: design tokens (`tokens.css`) and the interface (`app.css`).
- `e2e`: Playwright tests.
