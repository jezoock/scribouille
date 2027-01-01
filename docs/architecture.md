# Architecture

What Scribouille is made of, and the choices that are not visible in the code. The plan and the decisions about the product are in the [roadmap](roadmap.md) (in French). How plugins extend it is in [plugins.md](plugins.md).

## Layers

| Layer         | Where                                    | Role                                                                                                              |
| ------------- | ---------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| Desktop shell | `src-tauri/`                             | Tauri 2: the window, the security policy, the commands: disk, Git, CLIs                                           |
| Interface     | `src/`                                   | Stencil components, tag prefix `sc-`, in the light DOM                                                            |
| Theme         | `scss/`                                  | The palette of the application, and one stylesheet for it and its libraries                                       |
| Libraries     | `dot-stash`, `k-meleon`, `mplay3r` (npm) | Generic components (`ds-*`), the text editor (`km-*`), the music player (`mp-*`). Nothing specific to Scribouille |

`npm run build` writes the page in `www/`, which Tauri embeds in the binary (`frontendDist`). The page works in a browser too (`npm start`), with a simulation in the place of the shell.

## Contract between the shell and the interface

The rules, the security and what each task fills in are in [contracts.md](contracts.md), how the LLM programs are run in [llm.md](llm.md), what becomes of their answers in [proposals.md](proposals.md), and how a project is synchronised in [git.md](git.md). The choices behind them:

- **Rust is the source of truth**: `src-tauri/src/commands.rs` has the list of commands with their types. A macro makes from it the commands, their permissions, and the types in TypeScript. The domains are plain functions that know nothing of the IPC.
- **The types are generated with ts-rs**, a development dependency only. tauri-specta would also generate the client, but its version for Tauri 2 is still a release candidate. The arguments of the commands and samples of every result are compared across both languages by the tests, since a generated type can be wrong about what serde writes.
- **`Backend` is given to the components as a property**, from `sc-app` down. `src/backend/load.ts` chooses the desktop client or the simulation, and only loads the chunk of the one it chose.

## Disk

How the application writes a document without ever damaging it, follows the links and watches the open project is in [disk.md](disk.md).

## Libraries

The libraries are Stencil **collections**: when a source file imports one of their modules, Stencil compiles their components with those of the application. `src/libraries.ts` has these imports. The import is erased from the build; it only declares the collection.

- **One Stencil runtime**: the one of the application. The prebuilt loaders of the libraries would each bring their own.
- **One definition of each tag**: `ds-*`, `km-*` and `mp-*` are in the list of components of the application, defined once, loaded when the page first uses them.
- **Everything is local**: each component and each text type of the editor is a chunk in `www/build/`. Nothing to copy, no computed address, no request outside the application.
- **The text types of k-meleon are registered**: Stencil also runs the global script of the collection, which pre-registers `markdown` and `screenplay` as lazy loaders. The second one is never loaded: a screenplay is a document of its [plugin](plugins.md), which brings its own.

`stencil.config.ts` puts the player in a chunk of its own (`bundles`). Without this, Stencil makes one chunk of every component the application uses, and the page would read the player, and the editor, before it shows anything.

mPlay3r is two things of the same version, to update together: the npm package, and the crate `tauri-plugin-mplay3r` (a tag of its repository, in `src-tauri/Cargo.toml`). It is under the PolyForm Noncommercial license, whose text is copied in the build.

The build has a chunk for every component of dot-stash, used or not: about 150 kB on disk, never loaded by the page.

To update a library, install the address of its new release. The lockfile must be written with npm 11 (`npx npm@11 install …`): npm 10 fails on the optional peer dependencies of Vitest. `npm ci` works with both.

## Theme

`scss/_palette.scss` is the only place with color values: a light and a dark set of roles (`--sc-color-surface`, `--sc-color-ink`, `--sc-color-accent`…). `scss/_modes.scss` writes them, and gives a role to every color of dot-stash (`--ds-color-*`) and of k-meleon (`--km-color-*`). Changing the mode changes the roles only. `scss/theme.spec.ts` checks that no color of the libraries is left out, and the contrast of the pairs in use (4.5:1 for a text).

- The mode is the one of the system, until the class `km-theme-light` or `km-theme-dark` on the root element forces one. These are the classes of k-meleon.
- dot-stash has no dark mode. Its grays go from the page (`white`) to the text (`black`): the order is kept in the dark mode, where `--ds-color-gray-white` is dark.
- `scss/index.scss` compiles the skins of the libraries with the engine configured once (`_tokens.scss`). Two skins of dot-stash compute a color in Sass, so it keeps the light mode: the veil of `ds-ajax` and the buttons of `ds-slider`. Set `--ds-ajax-overlay-background` or `--ds-slider-button-background` if the application uses them.
- With less motion (Windows without its animations), dot-stash gives a very short transition to every element, `visibility` included: what appears stays hidden for some frames, and `focus()` does nothing on it. `scss/_motion.scss` leaves transitions to what declares one.
- `stencil.config.ts` has its own small Sass plugin instead of `@stencil/sass`, whose legacy API mixes up files of the same relative name in two themes.

A component keeps its layout in its own stylesheet (`styleUrl`), with the tokens of the engine.

The icons of the application that dot-stash has not (panels, focus, theme) are SVG images of Lucide in `scss/_icons.scss`, given to the engine and drawn by `ds-icon` (`scss/_window.scss`).

## The window

`sc-app` is the window: the welcome screen, or three zones side by side. It owns what concerns the whole window (the project and its choice, the look, the side panels, the focus mode, the error message) and passes what a zone says to another one. The zones never talk to each other.

| Component        | What                                                   | Lives                                                  |
| ---------------- | ------------------------------------------------------ | ------------------------------------------------------ |
| `sc-welcome`     | Without an open project: open, create, recent projects | While no project is open                               |
| `sc-projects`    | The chooser of the projects, in a dialog               | While it is open                                       |
| `sc-documents`   | Left panel: the tree of the documents, its `sc-menu`   | As long as its project: a new one for each             |
| `sc-editor`      | Middle: the documents in tabs ([editor.md](editor.md)) | As long as its project: a new one for each             |
| `sc-review`      | In the text: an LLM ([proposals.md](proposals.md))     | With `sc-editor`                                       |
| `sc-music`       | Right panel: the whole player ([Music](#music))        | As long as the application, also on the welcome screen |
| `sc-github`      | Left panel, under the tree: GitHub ([git.md](git.md))  | As long as its project: a new one for each             |
| `sc-splitter`    | Separator of a panel: WAI-ARIA window splitter         | With the panels                                        |
| `sc-settings`    | The settings, in a dialog ([Settings](#settings))      | While it is open                                       |
| `sc-settings-*`  | One of its tabs: appearance, AI, sound, data, plugins  | From the first time its tab is shown                   |
| `sc-plugin-zone` | What a plugin puts in a place of the window            | See [plugins.md](plugins.md#what-it-shows)             |
| `sc-question`    | A question of a plugin, in a dialog                    | Until the answer                                       |

- **A zone is never moved nor removed** when a panel folds, the focus mode starts, the window shrinks or the project changes: it is hidden. An element that is moved loses the focus, and an `<iframe>` or a player would start again. So the children of `.sc-app__workspace` are always the same, in the same places; a browser test checks it.
- **The documents belong to the project, not to a zone**: `sc-app` makes a `DocumentStore` (`src/documents/`) for each project, gives it to `sc-editor`, and closes it when it leaves the project. Whatever shows a document takes it there, so that its text, its autosave and its conflict are the same everywhere ([editor.md](editor.md#the-live-documents)).
- **One project at a time, without closing**: the name of the project above the tree (a button of `sc-app`), or Ctrl+Shift+O from anywhere, opens `sc-projects`. `sc-app` does what is chosen there: it saves every document, then opens the other project over the open one, which the shell closes by itself (PRJ-2) and keeps when the other cannot be opened. The zones of a project are keyed by its id, so nothing of one is left in the other, and what they still say once removed is not listened to. The chooser stays, modal, until this is done: nothing can be typed between the save and the change. Then the keyboard goes to the text when a tab is back, else to the tree (`sc-documents.focusTree`). The bar shows the name only when the tree does not.
- **Shared with the welcome screen** (`components/projects.tsx`): the list of the recent projects, how one is opened, and the name of a new one.
- **Panels**: at the first start, the documents are open and the music is closed. Their open state and width are in `localStorage` (`sc-layout`), a detail of the window and not a setting of the contract (`sc-app/layout.ts`). The text keeps 480 px beside them. Under 920 px of window (`narrowBelow`), they open over the text, one at a time, closed at first; this is not kept. A zoom of the web view counts as a smaller window.
- **Focus mode**: only the text and the button that leaves it. Not kept between two starts.
- **What the plugins add** ([plugins.md](plugins.md#what-it-shows)) is known before the first display, and is empty without a plugin that is ready: neither the host (`src/plugins/host.ts`) nor these components are then loaded. The components that Stencil waits for before the first display have nothing of a plugin: its places are filled after (`displayed`).
- **A view of a plugin** takes the place of the text and of the whole left side, which goes with the text: Ctrl+Shift+D, and its button, go back to both. The right side stays beside the view, or opens over it in a narrow window. The focus mode leaves only the view. Escape does what it does with the text, and never leaves the view. The keys of the tabs do nothing, except Ctrl+S, which saves every document. `sc-app` shows the text again when a document cannot be saved, or when one that the view released gets its tab (`scDocumentKept`).
- **What waits for the page** (`pending` in `sc-app`), mostly to move the keyboard, waits for the page that has the new state: Stencil tells a page as rendered once what is new in it is loaded, and the state may be another one by then.
- **Shortcuts** (`sc-app/shortcuts.ts`, read and named by `keys.ts`), with Command on a Mac in the place of Ctrl: Ctrl+Shift+O another project (not P, which prints in WebView2), Ctrl+Shift+F focus mode, Ctrl+Shift+D documents, Ctrl+Shift+M music; Ctrl+comma the settings, also without a project and in the focus mode; and Ctrl+Shift+K the review by an LLM (`sc-editor/shortcuts.ts`). Escape leaves the focus mode, or closes a panel that is over the text, unless the focus is where Escape already means something (a field, a dialog, a menu, the editor). `<km-editor>` uses none of these: a new shortcut has to be checked against the `keymap` of its text types, and added to the list of the settings (`sc-settings/shortcut-list.ts`).
- **Errors**: a zone emits `scError` (`ErrorDetail`: what the backend rejected with, and an optional sentence before it). `sc-app` shows it with `errorText` in one message that does not take the focus.

### Between the zones

The types of the details are in `src/zones.ts`.

| From           | To         | How                                                                                           |
| -------------- | ---------- | --------------------------------------------------------------------------------------------- |
| `sc-app`       | every zone | `backend`; `project` for `sc-documents` and `sc-editor`                                       |
| `sc-app`       | documents  | `focusTree()` after a change of project without a document                                    |
| `sc-app`       | the text   | `hasDocument()` after a change of project: whether the tabs of the last time have one         |
| `sc-projects`  | `sc-app`   | property `choose(choice)`, waited for; event `scProjectsClose`                                |
| `sc-documents` | the text   | event `scOpenDocument { path }` → `sc-editor.openDocument(path)`                              |
| `sc-documents` | the text   | property `save()`: called, and waited for, before a move or a trash                           |
| `sc-documents` | the text   | event `scEntryMoved { from, to }` → `sc-editor.entryMoved(from, to)`, `to` null for the trash |
| the text       | documents  | event `scCurrentDocument` (path or null) → property `current`                                 |
| the text       | documents  | event `scEntryCreated { path }` → `sc-documents.readAgain()`                                  |
| `sc-app`       | the text   | `save()` before the project closes or gives its place: false keeps the project                |
| `sc-app`       | the text   | property `store`: the live documents of the project                                           |
| `sc-app`       | the text   | `focusText()` when the keyboard has to go back to the text                                    |
| `sc-app`       | the text   | property `focusMode`: hide the tabs and the toolbar                                           |
| `sc-github`    | the text   | property `save()`: called before a synchronisation and before a choice between two versions   |
| `sc-github`    | documents  | event `scEntryCreated { path }` (a version kept beside) → `sc-documents.readAgain()`          |
| `sc-github`    | `sc-app`   | event `scAnnounce` (a sentence) → the status region, which a folded panel does not hide       |
| `sc-github`    | `sc-app`   | event `scChoicesWaiting` (a number) → a mark on the button that shows the panel               |
| `sc-documents` | the strip  | event `scProjectWritten` after each change it makes (a tag included) → `sc-github.refresh()`  |
| the text       | the strip  | event `scEntryCreated { path }` → `sc-github.refresh()`                                       |
| the text       | `sc-app`   | event `scDocumentKept` (a path): a document that only a view had needs its tab                |
| `sc-music`     | `sc-app`   | event `scMusicFailed` (what the player says, or undefined once it plays) → the message        |

`sc-app` takes nothing else from a zone: one that needs more gets it in an amendment of this table.

### For the next tasks

A task fills in the folder of its zone, and adds its texts to `src/i18n/fr.ts` and the components of the libraries it renders to `src/libraries.ts`. It does not change `sc-app`, `sc-splitter`, `sc-welcome`, `layout.ts`, the other zones, nor the names and details of the properties, methods and events above.

- **T10** is done: `sc-documents` is the tree (`ds-tree`, one node selected at a time) with its menu, the question before the trash and the choice of a folder. It reads `backend.documents.tree` again after each of its changes and on `project-changed`, never shows what the disk does not have, and keeps the open folders of each project in `localStorage` (`sc-expanded:<id>`). The sibling order is the one of T31. The tree is made by the pure function `toNodes` (`sc-documents/nodes.ts`, keys are the paths); the `sc-*` badges are only read aloud. `sc-menu` follows the WAI-ARIA menu pattern and knows nothing of documents.
- **T12** is done: the tags. Read with the tree (without them when they cannot be read), they are badges of a `tag-<color>` type, drawn as marks of the roles `--sc-color-tag-<color>`, with their names on the row that has the keyboard. A menu of a node puts them; the button of the header filters, once the project has a tag (any of the tags, `filterEntries` in `sc-documents/tags.ts`) and sorts (kept in `sc-sort:<id>`). While a filter is on, what the user makes or changes stays shown, and the folders opened are not those kept. For the next tasks: a `MenuItem` can be a checkbox that leaves the menu open (`checkbox`) and have a colored `mark`; `Dialog` can do without an `action`.
- **T31** is done: a document and the folder of its name are one node (PAR-1), whose key is the path of the document. The click and Enter open its text; the chevron and the arrows fold it. What is open is kept as paths of folders, so that a folder that gets or loses its text stays open. A pair that moves emits `scEntryMoved` once for each of its two paths. The menu of the header has three orders: free (by default, the one that `tree_read` gives), by name, by tag. With the free order and no filter, a move also gives the place (`beside` of `entry_move`): dropped or pasted between two nodes, or with Alt+↑ and Alt+↓, and a new document comes after the one selected. In a folder that is closed, and with another order or a filter, only the folder changes. The page never sees a rank.
- **T14** is done: `sc-github` is the strip under the tree, with the dialogs `sc-github-link` and `sc-github-choice`; `sc-github-clone` is on the welcome screen. It reads `git.status` when its project opens, after `project-changed` (grouped), after a pause in the typing when nothing was to send, and after its own operations. For **T17**: `differences(before, after)` (`src/differences.ts`) is a pure function that gives what two texts share and where they differ, by lines then by words; `sc-github-choice` shows how to draw it.
- **T11** is done: see [editor.md](editor.md), also for what T17 can use. `openDocument` shows a document in its tab; when `save` is false, the document that could not be saved is in front, with a message that says why.
- **T15** is done: see [Music](#music).
- **T17** is done: see [proposals.md](proposals.md). `sc-app` and the other zones know nothing of it. `controls.scriptNextRun` of the simulation scripts a run (`answer`, `until`, `error`, `endless`).
- **T18** is done: see [Settings](#settings).

### Music

`<mplay3r-app>` is in `sc-music`, and `<mp-mini>` in the bar: one line (previous, play or pause, next, the name of the track) that controls the player by its id, `sc-player`, seen or not. The line goes with the bar in the focus mode, the player stays and goes on.

- **It starts after the first display** (`displayed` in `sc-app`). The player is loaded once it has read its state and looked for its files. Stencil shows a component once its children are loaded: with the player among them, a slow disk would hold the whole window back. It is then never removed.
- **The mouse on the line leaves the keyboard in the text**, as the other buttons of the bar do. The keys of the player (Space, Z, X, the arrows…) only work when the focus is in it.
- **Colors**: `palette="inherit"` takes the tokens of dot-stash, so those of the palette, in both modes. There is no style of the player here, only the place of the line and of the panel.
- **No addon**: `allowPlugins={false}` removes the Store and the plugins, and the content security policy would block them.
- **Its settings** are in those of the application: `sc-music` takes the click of the gear of the player on its way down, before the player has it, and says `scMusicSettings`.
- **Messages**: those of the player are toasts, which do not show while its panel is hidden. Then `sc-app` shows `mpError` in its own message, never in the place of one of the application, and removes it when the panel opens or when a track plays. The player has no event for its other messages (a file that is not found at the start, a dialog that fails): they are only seen in the panel.
- **Its state** (`mplay3r/` in the configuration folder of the application) is written 200 ms after a change, and before the process exits. A change made in the last 200 ms before the window closes is lost.
- **Files dropped on the window** do not reach the page: Tauri takes them. The player gets them in a browser only. The tree moves its documents with the pointer events, which neither sees.
- **Language**: the line is in French (`fr.player`), the rest of the player is in English.

### Settings

`sc-settings` is one dialog with six tabs (WAI-ARIA tabs), then those of the plugins: the frame, and one component for each section. Nothing is validated: each choice is applied, then saved. A section is made when its tab is first shown, then only hidden: what is typed there stays.

- **`sc-app` opens it, keeps the tab seen last, and applies the preferences** (`applyPreferences`, `src/preferences.ts`): the class of the theme, and `data-text-size` and `data-text-font` on the root element, from which `scss/_writing.scss` gives `--sc-font-size-writing` and `--sc-font-family-writing`. It gives the focus back where it was: the text finds its selection again by itself (`focusText`).
- **Appearance** (`sc-settings-appearance`): the fonts are those of the system. A type of document may keep its own, as the screenplay of its plugin, which has the one of the trade; its source takes the font of the settings.
- **AI** (`sc-settings-ai`): the program that reviews the texts, and the custom command.
- **Sound** (`sc-settings-sound`): what the player `sc-player` has, through its public methods and `mpStateChange`, with its own `<mp-equalizer>`. The player saves it: nothing of it is in `settings.json`. `toggleTimeDisplay` is the only change that the player does not tell.
- **Data** (`sc-settings-data`): the repository of the open project, linked with the same form as the strip under the tree (`sc-github-link`, here without its offer to synchronise). Then `sc-app` tells the strip (`linked()` of `sc-github`). `git.status` is read each time the tab is shown.
- **Plugins** (`sc-settings-plugins`): those that are installed, and the catalogue once the user asks for it. A change ends with the page that loads again: see [Installing](plugins.md#installing-updating-removing).
- **Shortcuts** (`shortcuts.tsx`, `shortcut-list.ts`): those of the application come from where they are used. Those of `<km-editor>` and of mPlay3r are written there: a test compares the first with the library, and a browser test presses them. A new version of these libraries may ask for a change there. Those of the plugins, and of their types of document, come from their manifests.
- **The writes wait for each other** (`SavedPreferences`). Each one reads the settings, changes one field and writes them, so two quick choices are both kept. When one fails, the choice comes back to what is saved, and its section says why.
- **No event for the others**: the panel of the review reads the settings and the programs again each time it opens, and so does the dialog.
- **Shared with others**: the list of the programs with the panel of the review (`programs.tsx`, `choices.scss`), the frame with the dialogs of GitHub (`dialog.tsx`, `dialog.scss`). `sc-documents` keeps its own smaller frame.
- **The arguments** of the custom command are typed one per line, and the blank lines are left out: an empty argument cannot be typed. The rest is in [security.md](security.md#the-custom-command).

### Closing the window

Rust holds the closing (`src-tauri/src/closing.rs`), and the page has no permission on the window: `close-requested` → `sc-app` saves as for the closing of a project → `window_close`. When a text is not saved, or when the page says nothing for 5 seconds, a native dialog lets the user choose. The rules are WIN-1 to WIN-3 in contracts.md.

On macOS, the application has its own menu. The one of Tauri has a "Quit" that ends the process without closing the window first, and a "Close Window" on Cmd+W, which here closes a document. "Quitter" (Cmd+Q) closes the window as its button does. No event that can wait exists for the end of the session (on any system) nor for "Quit" in the Dock: the autosave, and the save when the window loses the focus, are what is left.

## Content security policy

The policy is in `src-tauri/tauri.conf.json`: everything comes from the application, no inline script, no remote origin, no worker and no frame. The files of the plugins have the origin of the page. `media-src` has the addresses that mPlay3r gives to the files of the user, all on this computer: `mplay3r:` on macOS, `http://mplay3r.localhost` on Windows, and `http://127.0.0.1:*` on Linux, where WebKitGTK only plays files that a server gives. `connect-src` has the two origins of the IPC of Tauri (`ipc:`, and `http://ipc.localhost` on Windows).

Stencil adds the styles of the components as `<style>` elements, which `style-src 'self'` blocks. They are allowed by a nonce rather than by `'unsafe-inline'`: `src/index.html` has `<meta name="csp-nonce" content="__TAURI_STYLE_NONCE__">`, Tauri replaces this token with the nonce it adds to the policy when it serves the page, and Stencil sets the nonce on its styles. The token is internal to Tauri, so a Rust test (`src-tauri/src/lib.rs`) checks the result on the embedded page. A `style="…"` attribute in markup stays blocked; `element.style` is allowed.

`tauri dev` serves the page from the Stencil server, without the policy: check a change that could break it with a build (`npm run desktop:build -- --no-bundle`).

`src-tauri/capabilities/default.json` gives the page the commands of the contract, one by one, listening to the events, and `mplay3r:allow-player`. The permissions of the commands are written by the build in `src-tauri/permissions/autogenerated/`, which is not committed.

## Tests

| Command                | What                                                                                                                                                                                                                                        |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm test`             | Components in a simulated DOM, the contract on the simulation, the theme compiled with Sass, the version equal in every file                                                                                                                |
| `npm run test:browser` | The build (`www/`) in Chromium: the editor, the panels, the focus mode, the keyboard, a narrow window, the colors of both modes. `accessibility.browser.ts` checks WCAG 2.2 A and AA with axe-core on every state: add a line for a new one |
| `npm run test:site`    | The website: see [below](#the-website)                                                                                                                                                                                                      |
| `npm run test:e2e`     | The compiled application, on a real disk: see below                                                                                                                                                                                         |
| `cargo test`           | The shell, its permissions, the generated types. `--features tauri/custom-protocol` embeds the page, without it its tests are left out                                                                                                      |

Whatever takes the keyboard after a wait first looks whether the user went elsewhere (`watchKeyboard`, `focusNode` of `sc-documents`): without this, a quick user loses keys, and so does a test on a busy machine.

### End to end

`test/e2e/` starts the application as a user does, and does what a writer does: the page, the shell, the disk, git and an LLM program together.

```sh
npm run desktop:test
npm run test:e2e
```

`desktop:test` compiles the application as a release, but it also accepts the plugins signed with the key of the tests: see [the key of the tests](plugins.md#the-key-of-the-tests). The CI compiles the application once in each job, this one. `SCRIBOUILLE_BINARY` gives another binary, such as the one of `cargo build --features tauri/custom-protocol,test-plugin-key` (after `npm run build`), which compiles faster. On Debian and Ubuntu, it needs `webkitgtk-webdriver` (`webkit2gtk-driver` before Ubuntu 26.04), `xvfb xdotool xclip x11-xkb-utils python3 git`, and `imagemagick` for the images of the whole screen.

| File              | What                                                                                                |
| ----------------- | --------------------------------------------------------------------------------------------------- |
| `computer.ts`     | `scenario`, and what it gets: a `Computer` (files, settings, programs) that starts an `Application` |
| `webdriver.ts`    | WebDriver over HTTP, and `until`                                                                    |
| `linux.ts`        | WebKitWebDriver, a screen (Xvfb), real keys and native dialogs (xdotool)                            |
| `windows.ts`      | Edge WebDriver, which also gives the keys                                                           |
| `fake-claude.mjs` | Claude Code for the application: an answer, no account, or a run that does not end                  |
| `*.e2e.ts`        | The scenarios                                                                                       |

- **Nothing of who runs it changes**: each scenario has its own home folder, variables, `PATH` and screen, and no network. What the page keeps (`localStorage`) is there from a start to the next one of the same scenario, as for the user, and never in another scenario. GitHub is a bare repository on the disk, that the git of the scenario reaches with `insteadOf` and a script in the place of `ssh`.
- **On Windows**, no variable moves the folder of the settings: the tests erase it, and the one of the data, which has the web view (`EBWebView`), so they refuse to start unless `CI` is set. The scenarios with a native dialog or git are left out (`onLinuxOnly`). WebView2 refuses to be driven in a program that runs as an administrator, as those of the CI do: gsudo takes these rights away. Its driver must have the version of WebView2, not the one of Edge. On macOS, the web view has no WebDriver.
- **At the end of each scenario**, the page must have blocked nothing (content security policy) and left no error. The test listens once the window is displayed: what happens before is not seen.
- **A scenario that fails** leaves `test-results/<its name>/`: the page, the whole screen, what the application wrote. The CI keeps it with the run. There is no second try.

To add a scenario, write what the user does and wait for what the user sees (`sees`, `until`) or for what is on the disk (`expect.poll`), never for a time. Good to know:

- After a change of focus, the editor puts its selection back for some 20 ms: `canWrite` waits for it. Do not type before.
- WebKit keeps the keys while the page is busy, but not a click nor the end of the window, which may come before the last letters: `type` waits for its text to be in the page. After `press`, wait for what it does.
- What is to happen before an autosave (1 s) is done while `type` is still under way: see `another-program.e2e.ts`.
- The question of a native window is asked again when it is accepted in less than a second: `answer` takes this time.
- On Linux, the web view does not see the end of a key that opened a native window, and gives the next press of the same key as a repeat, which `ds-trigger` ignores. After a native window, click.
- On Linux, `type` presses the keys of a French keyboard, which has no capital letter with an accent and no typographic apostrophe: xdotool changes the keyboard for a letter that is missing, and may lose it.

## Releases

`.github/workflows/release.yml` makes them. When `main` has a version without a release, it builds the installers, installs and starts each one, and makes a **draft** with them, their checksums and the notes of `CHANGELOG.md`. The owner tries an installer, then publishes the draft: this makes the tag. A draft thrown away is made again with "Run workflow".

1. Change the version in its five files (a test compares them), and write its notes in `CHANGELOG.md`, under `## <version> (<a few words>)`.
2. Update the guide (`site/guide/`) for this version, and take its screenshots again (`npm run screenshots:site`): see [The website](#the-website).
3. Do what [security.md](security.md#before-a-release) asks.
4. Merge the pull request, try the draft, publish it.

| System  | Installer                                                  | Good to know                                                                                             |
| ------- | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| Windows | NSIS, for one user, without the rights of an administrator | Downloads WebView2 when the computer does not have it                                                    |
| Linux   | `.deb`                                                     | Built on Ubuntu 24.04, whose libc it asks for. The sound comes from the GStreamer packages it depends on |

- **Nothing is signed by a known publisher**, which needs a paid certificate: Windows asks the user to confirm the first start.
- **No installer for macOS for now**: the runners of GitHub for it were missing for the first release. `tauri.conf.json` keeps its settings, and the CI still compiles the application there. The job, which made a `.dmg` for both processors, is in `release.yml` at 364de72.
- **No AppImage**: it would have to contain GStreamer and its codecs, or the music would depend on those of the system by chance.
- **`npm run desktop:release`** adds `LICENSES.txt`, which `scripts/licences.mjs` writes from the packages of npm and Cargo. `desktop:build` does not need it. It also fails when the application accepts the key of the tests.

## The website

`site/` is https://jezoock.github.io/scribouille/, which `.github/workflows/pages.yml` builds, tests and deploys from `main`. No framework: `build.mjs` writes plain pages in `site/dist/` with `marked` and Sass.

| Where                          | What                                                                                                                |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `landing.mjs`, `scribble.mjs`  | The first page, and its drawing                                                                                     |
| `guide/*.md`                   | The user guide. `{{version}}` is the version of `package.json`, `![alt](name)` a screenshot of `images/`            |
| `layout.mjs`, `site.scss`      | What every page has around its text, and the style, with the colors of `scss/_palette.scss`                         |
| `build.mjs`                    | The pages and their order. It also renders `docs/*.md` and `CHANGELOG.md` where they are: a new doc is a line there |
| `screenshots.mjs`, `novel.mjs` | The images, from the real page with its simulation, and the project they show                                       |
| `test.mjs`                     | What a visitor gets, in Chromium                                                                                    |

- **Links in Markdown are those of the repository**: `../../docs/git.md` becomes the page of the site, any other file its address on GitHub, and one that does not exist stops the build. The anchors are those of GitHub.
- **No script, no other origin**: the content security policy of the pages allows nothing else than their style, fonts and images.
- **The spaces and apostrophes of French** are put by the build, out of the code.
- The typeface is Spectral, copied from `@fontsource/spectral` 6.0.1 with its license (`fonts/`).
