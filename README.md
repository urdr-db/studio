# Urðr Studio

The web app, offline app and desktop app for [Urdr](https://github.com/urdr-db/database), the XML database: administer servers, browse and edit documents, run XQuery, XPath and XSLT, and read the user guide.

| Folder | What it is |
|---|---|
| `studio/` | The web app (React, CodeMirror, Vite). Builds to static files that `urdr serve --studio DIR` serves, plus the offline app. See `studio/README.md`. |
| `desktop/` | Studio in a Tauri window for macOS, Windows and Linux. See `desktop/README.md`. |
| `docs/` | Studio's architecture, design language, running and desktop notes. |
| `core/` | The database repository, [urdr-db/database](https://github.com/urdr-db/database), as a git submodule pinned to one commit. |
| `extension/` | The [VS Code extension](https://github.com/urdr-db/vs-code-extension), as a pinned git submodule: Studio's editor uses some of its files (`docs/architecture.md`). |
| `Dockerfile` | Studio from this checkout layered onto a published server image. |

## Why `core/`

Studio needs four things from the database repository: the TypeScript client (`core/clients/typescript`), Urdr's validators and XSLT processor compiled to WebAssembly (`core/crates/urdr-validate-wasm`), the user guide that the Guides page shows (`core/docs/guide`), and a `urdr` server for the browser tests. The submodule is a bookmark to one exact commit of the database, so Studio always builds against a known core. Dependabot opens a pull request each day that moves the bookmark to the database's latest `main`; CI runs the browser tests against it before it merges.

A change that needs the core too (a new protocol field, a client method, a validator fix) goes to urdr-db/database first. Once it has merged there, move `core/` to it in the Studio pull request:

```sh
git -C core fetch origin main && git -C core checkout FETCH_HEAD
git add core
```

## Getting started

```sh
git clone --recurse-submodules https://github.com/urdr-db/studio
cd studio
(cd core/clients/typescript && npm ci && npm run build)
cd studio && npm ci && npm run dev     # http://localhost:5173
```

In an existing clone, `git submodule update --init` fetches `core/` and `extension/`. `npm run design` runs Studio with no server and no Rust (design mode). A full build (`npm run build`) also builds the schema validator, which needs Rust; see `studio/README.md`.

## Versions and releases

Studio has its own version numbers, separate from the server's. `docs/compatibility.md` says which server versions each Studio release works with. To release, raise the version in `studio/package.json`, `desktop/package.json` and `desktop/src-tauri/Cargo.toml`, then run **Release** from the Actions tab on `main`: it tags the commit and builds a draft release with the two Studio zips and the desktop installers. Publish the draft by hand. The database's Docker image takes the Studio zip named in its `studio.version` file.

## Licence

Apache-2.0, see `LICENSE`.
