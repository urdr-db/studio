# Working on Urðr Studio

Studio is built mostly by AI coding agents. These are the rules for every agent session in this repository.

## Layout

`studio/` is the web app, `desktop/` the Tauri app, `docs/` Studio's own notes. `core/` is the database repository (urdr-db/database) as a git submodule pinned to one commit: read it, build from it, never edit files under it here. `extension/` is the VS Code extension (urdr-db/vs-code-extension), pinned the same way, whose editor files Studio imports as `@urdr/extension/…`: never edit them here either. Decisions named in comments (`studio-serving`, `offline-validation` and so on) are in `core/docs/decisions/`.

## Commands

```sh
git submodule update --init
(cd core/clients/typescript && npm ci && npm run build)
(cd studio && npm ci && npm run build)          # type check, CSS rules, web and offline app; builds the validator (needs Rust)
(cd core && cargo build -p urdr-server)         # the server the browser tests use
(cd studio && npx playwright install chromium && npm run e2e)
(cd desktop/src-tauri && cargo fmt --check && cargo clippy --locked --all-targets -- -D warnings && cargo test --locked)
```

Give every test run a hard time limit (for example `timeout 1200 npm run e2e`), so a hung run is killed and reported.

## Rules

- **Tests define done.** Do not skip, weaken or special-case tests to make CI green. If a test looks wrong, report it.
- **The core lives in urdr-db/database.** When Studio needs something from the server, engine, protocol, TypeScript client, validator or user guide, that change goes to urdr-db/database first, in its own pull request, and needs the maintainer's approval. Then move `core/` to the merged commit here. Never patch `core/` in place.
- **Docs move with code.** Update `studio/README.md`, `desktop/README.md` and `docs/` in the same change, and add a line to `CHANGELOG.md` under the next version.
- **Compatibility.** A change that starts using a request or field older servers lack raises the lower bound in `docs/compatibility.md`.
- **Small pull requests.** One coherent change per pull request.
- **Attribution.** Commits and pull requests in this repository carry no Claude attribution: no `Co-Authored-By` or `Claude-Session` trailers, and no Claude footer in pull request descriptions.

## Commit messages

Imperative subject under 72 characters, prefixed with the area: `studio: …`, `desktop: …`, `core: …` (moving the submodule), `ci: …`.
