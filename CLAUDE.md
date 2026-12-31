# Scribouille

A distraction-free writing app: Tauri 2 (Rust), Stencil 4, dot-stash (`ds-*`), k-meleon (`<km-editor>`). Read `docs/roadmap.md` (the plan and the decisions, in French) and `docs/architecture.md` before a change, and `docs/contracts.md` before one that touches Rust or `src/backend/`.

## Commands

```sh
npm ci
npm start                    # the page in a browser, http://localhost:3333
npm run desktop:dev          # the desktop app
npm run desktop:build        # add `-- --no-bundle` to compile only
npm run desktop:test         # for the e2e tests: it accepts the plugins signed with their key. Never a release
npm run desktop:release      # with the licences: what release.yml builds. See "Releases" in docs/architecture.md

npm run format               # Prettier; CI runs format:check
npm run lint && npm run lint:css
npm run build                # www/, and src/components.d.ts (generated, needed by the type check)
npm run typecheck
npm test                     # unit tests, contract, theme, versions
npm run test:browser         # needs the build; CHROMIUM_PATH=… for an installed Chromium
npm run start:site           # the website, http://localhost:4000/scribouille/
npm run test:site            # builds it and opens every page: links, images, network, width, axe. CHROMIUM_PATH too
npm run screenshots:site     # needs the build: takes its images again. Look at them, then commit them
npm run test:e2e             # the compiled application, on Linux: needs `desktop:test` or SCRIBOUILLE_BINARY=…

npm run build:plugins        # plugins/dist/, the official plugins: `npm run build` does it too
node scripts/plugin.mjs <folder> --key <private key>   # builds and signs a plugin: docs/plugins.md
node scripts/catalogue.mjs build                       # the catalogue of the plugins: only its owner signs and publishes it

cd src-tauri                 # needs the build of the page
cargo fmt
cargo clippy --all-targets --features tauri/custom-protocol -- -D warnings
cargo test --features tauri/custom-protocol   # also updates the generated types, and fails when it did: commit them
```

Add or update an npm package with npm 11 (`npx npm@11 install …`): npm 10 fails to write this lockfile.

## Where things go

- `src/components/sc-<name>/`: a component, its stylesheet, `.spec.tsx` (simulated DOM), `.browser.ts` (Chromium).
- `src/i18n/fr.ts`: every text of the interface.
- `src/libraries.ts`: the libraries whose components the build includes.
- `scss/_palette.scss`: every color, light and dark. `scss/theme.spec.ts` checks the contrast.
- `src/backend/`: what the interface asks to the shell (`Backend`), the desktop client, the simulation. `generated.ts` is written by `cargo test`.
- `src/documents/`: the live documents of the project, that the tabs and any other view share. The page writes the text of a document through them only.
- `test/contract/`: the rules of `docs/contracts.md` as tests, and the files both languages check.
- `test/e2e/`: what a writer does with the compiled application, on a home folder of its own.
- `site/`: the website, on GitHub Pages. `guide/*.md` is the user guide, in French; `docs/` and `CHANGELOG.md` are rendered from where they are.
- `plugins/<id>/`: an official plugin, with its tests. It imports types and pure functions of `src/` only.
- `src/plugins/`: what a plugin gets (`api.ts`), and the host. `test/plugins/sample/` is an example.
- `src-tauri/src/commands.rs`: every command of the shell. A file per domain (`documents.rs`, `llm.rs`…) does the work. `src-tauri/capabilities/`: what the page may call.

## Rules

- One task of the roadmap, one branch, one pull request, merged by the owner. Never push to `main`.
- Nothing specific to this app in dot-stash, k-meleon or mPlay3r: a change there is generic, optional and has its own pull request.
- Texts of the interface in French, in `src/i18n/`. Code, comments, commits and technical docs in English. README and roadmap in French.
- The guide (`site/guide/`) and its screenshots describe the **last published version**. A task that changes the application leaves them alone; the pull request of the release updates them.
- Components: tag prefix `sc-`, light DOM, classes `sc-<block>__<element>`, custom properties `--sc-*`. No color value outside the palette.
- Security: keep the content security policy as strict as it is (no `unsafe-*`, no remote origin, no `style` attribute in markup). A capability lists exact permissions, never a `default` set. Any script of the page can call the commands: they never take an absolute path, a program or an address.
- The version is the same in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, `Cargo.lock` and `tauri.conf.json` (a test checks it).
- The app never damages a document of the user, and never makes a network request the user did not ask for.
