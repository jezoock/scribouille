# Architecture

What Scribouille is made of, and the choices that are not visible in the code. The plan and the decisions about the product are in the [roadmap](roadmap.md) (in French).

## Layers

| Layer         | Where                         | Role                                                                                   |
| ------------- | ----------------------------- | -------------------------------------------------------------------------------------- |
| Desktop shell | `src-tauri/`                  | Tauri 2: the window, the security policy, the commands: disk, Git, CLIs                |
| Interface     | `src/`                        | Stencil components, tag prefix `sc-`, in the light DOM                                 |
| Theme         | `scss/`                       | The palette of the application, and one stylesheet for it and its libraries            |
| Libraries     | `dot-stash`, `k-meleon` (npm) | Generic components (`ds-*`), the text editor (`km-*`). Nothing specific to Scribouille |

`npm run build` writes the page in `www/`, which Tauri embeds in the binary (`frontendDist`). The page works in a browser too (`npm start`), with a simulation in the place of the shell.

## Contract between the shell and the interface

The rules, the security and what each task fills in are in [contracts.md](contracts.md). The choices behind them:

- **Rust is the source of truth**: `src-tauri/src/commands.rs` has the list of commands with their types. A macro makes from it the commands, their permissions, and the types in TypeScript. The domains are plain functions that know nothing of the IPC.
- **The types are generated with ts-rs**, a development dependency only. tauri-specta would also generate the client, but its version for Tauri 2 is still a release candidate. The arguments of the commands and samples of every result are compared across both languages by the tests, since a generated type can be wrong about what serde writes.
- **`Backend` is given to the components as a property**, from `sc-app` down. `src/backend/load.ts` chooses the desktop client or the simulation, and only loads the chunk of the one it chose.

## Disk

How the application writes a document without ever damaging it, follows the links and watches the open project is in [disk.md](disk.md).

## Libraries

Both libraries are Stencil **collections**: when a source file imports one of their modules, Stencil compiles their components with those of the application. `src/libraries.ts` has these imports, one per library. The import is erased from the build; it only declares the collection.

- **One Stencil runtime**: the one of the application. The prebuilt loaders of the libraries would each bring their own.
- **One definition of each tag**: `ds-*` and `km-*` are in the list of components of the application, defined once, loaded when the page first uses them.
- **Everything is local**: each component and each text type of the editor is a chunk in `www/build/`. Nothing to copy, no computed address, no request outside the application.
- **The text types of k-meleon are registered**: Stencil also runs the global script of the collection, which pre-registers `markdown` and `screenplay` as lazy loaders.

The build has a chunk for every component of dot-stash, used or not: about 150 kB on disk, never loaded by the page.

To update a library, install the address of its new release. The lockfile must be written with npm 11 (`npx npm@11 install …`): npm 10 fails on the optional peer dependencies of Vitest. `npm ci` works with both.

## Theme

`scss/_palette.scss` is the only place with color values: a light and a dark set of roles (`--sc-color-surface`, `--sc-color-ink`, `--sc-color-accent`…). `scss/_modes.scss` writes them, and gives a role to every color of dot-stash (`--ds-color-*`) and of k-meleon (`--km-color-*`). Changing the mode changes the roles only. `scss/theme.spec.ts` checks that no color of the libraries is left out, and the contrast of the pairs in use (4.5:1 for a text).

- The mode is the one of the system, until the class `km-theme-light` or `km-theme-dark` on the root element forces one. These are the classes of k-meleon.
- dot-stash has no dark mode. Its grays go from the page (`white`) to the text (`black`): the order is kept in the dark mode, where `--ds-color-gray-white` is dark.
- `scss/index.scss` compiles the skins of both libraries with the engine configured once (`_tokens.scss`). Two skins of dot-stash compute a color in Sass, so it keeps the light mode: the veil of `ds-ajax` and the buttons of `ds-slider`. Set `--ds-ajax-overlay-background` or `--ds-slider-button-background` if the application uses them.
- `stencil.config.ts` has its own small Sass plugin instead of `@stencil/sass`, whose legacy API mixes up files of the same relative name in two themes.

A component keeps its layout in its own stylesheet (`styleUrl`), with the tokens of the engine.

## Content security policy

The policy is in `src-tauri/tauri.conf.json`: everything comes from the application, no inline script, no remote origin. `connect-src` has the two origins of the IPC of Tauri (`ipc:`, and `http://ipc.localhost` on Windows).

Stencil adds the styles of the components as `<style>` elements, which `style-src 'self'` blocks. They are allowed by a nonce rather than by `'unsafe-inline'`: `src/index.html` has `<meta name="csp-nonce" content="__TAURI_STYLE_NONCE__">`, Tauri replaces this token with the nonce it adds to the policy when it serves the page, and Stencil sets the nonce on its styles. The token is internal to Tauri, so a Rust test (`src-tauri/src/lib.rs`) checks the result on the embedded page. A `style="…"` attribute in markup stays blocked; `element.style` is allowed.

`tauri dev` serves the page from the Stencil server, without the policy: check a change that could break it with a build (`npm run desktop:build -- --no-bundle`).

`src-tauri/capabilities/default.json` gives the page the commands of the contract, one by one, and listening to the events. The permissions of the commands are written by the build in `src-tauri/permissions/autogenerated/`, which is not committed.

## Tests

| Command                | What                                                                                                                                   |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`             | Components in a simulated DOM, the contract on the simulation, the theme compiled with Sass, the version equal in every file           |
| `npm run test:browser` | The build (`www/`) in Chromium: the editor, the keyboard, the colors of both modes                                                     |
| `cargo test`           | The shell, its permissions, the generated types. `--features tauri/custom-protocol` embeds the page, without it its tests are left out |
