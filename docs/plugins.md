# Plugins

What the technical trial T26 found, and the draft of the contract for T27. Nothing of this is in the application yet: the prototype is at commit [`743921f`](https://github.com/jezoock/scribouille/commit/743921f8c37f0bf0ed70a71175937732421868b2), and the next ones remove it, since it runs whatever is put in its folder.

## Answer

**Go, with conditions.** A plugin that is in a folder of the disk, and not in the binary, can add a text type and a view. It ran in the compiled application on Linux (WebKitGTK) and on Windows (WebView2 158), without a new source in the content security policy. The fallback (every plugin shipped with the application) is not needed.

The conditions, all for T27 and T28:

1. **Only signed plugins run.** Rust checks a signature of the owner at the download and at each start, and the SHA-256 of a file each time it serves it.
2. **The policy gets two directives more**, `worker-src 'none'` and `frame-src 'none'`. They only take rights away. Without them, a file of a plugin reaches the network: see [The network](#the-network).
3. **Rust serves `.js` and `.css` only**, by an exact list.
4. **A plugin is trusted code.** Once it runs, nothing separates it from the application nor from the other plugins. A permission says what is awake, not who may call it. So: the official catalogue only, until there is an isolation.

In this page, _measured_ is what ran, with the numbers of the trial; _read_ is what the code of a library says; _supposed_ is neither. macOS only compiles in the CI: that it behaves as Linux does is supposed.

## 1. Serving the files

**Choice: our own provider of assets** (`Context::set_assets`). `/plugins/<id>/<version>/<file>` has the origin of the page, so `'self'` covers it. The provider keeps the one of Tauri and gives it every other address.

- _Measured_, on both systems: `import()`, a relative import between two files of a plugin, a `<link>`, `fetch`. The types are `text/javascript` and `text/css`.
- An address is looked up in a list made from the manifests, and never joined to a folder: nothing to escape from. The paths of a manifest are `EntryPath`s, and a file whose real place is another one (a link) is left out. _Measured_: a file that is not listed, one that changed, `plugin.json`, another version, `..`, `%2e%2e`, `..%2f` and `..%5c` give nothing of the disk. The link has no test yet.
- The bytes that are hashed are those that are served: a file changed in between is not a hole.
- **A file that is missing is a `200` with `index.html`**, as for any address (_measured_). Its import fails all the same. A plugin cannot rely on a `404`.
- **Tauri guesses the type** from the name, then from the first bytes: `photo.png` that holds HTML would be a page (_read_). And it sends the policy with `.html` files only. Hence condition 3. A plugin puts its images in its CSS, as `data:`.
- `tauri dev` takes the page from the server of Stencil, without this provider (_read_): there, T27 has to serve the plugins of the repository another way, and the same for `npm start`.

A custom scheme (`plugin://`, `http://plugin.localhost` on Windows) was not tried: it needs a new source in `script-src` and `style-src`, and CORS, for nothing more. It would come back with an isolation, where another origin is what is wanted.

### The network

The policy of the page does not follow what is not the page. _Measured_, on both systems, with a server of the test:

| A file of the plugin, used as                       | Today                   | With the two directives |
| --------------------------------------------------- | ----------------------- | ----------------------- |
| A script of the page that calls `fetch`             | Blocked (`connect-src`) | Blocked                 |
| `new Worker('/plugins/…/worker.js')`                | **The request leaves**  | Blocked                 |
| `<iframe src="/plugins/…/image.svg">` with a script | **The request leaves**  | Blocked                 |

Without plugins, a script of the page has no file of its own to do this with. No library of the page starts a worker or opens a frame (_read_), so the application loses nothing.

## 2. The code of a plugin

**Choice: one ES module that exports `activate(api)`, loaded with `import()`.** Its elements are its own business: written by hand, or in Stencil with the output `dist-custom-elements` and `externalRuntime: false`. The official plugins take Stencil, as the components they come from.

| A small component               | Minified | gzip   | What it costs to the author                                                                |
| ------------------------------- | -------- | ------ | ------------------------------------------------------------------------------------------ |
| By hand                         | 0.1 kB   | 0.1 kB | No JSX, no state                                                                           |
| Stencil, built by Stencil       | 14 kB    | 6 kB   | Nothing. The runtime is in the file, without what the component does not use               |
| Stencil, bundled by Vite        | 63 kB    | 22 kB  | The runtime is whole: to avoid                                                             |
| Stencil, the runtime of the app | –        | –      | Not tried: the page has the lazy runtime, under names that change with each build (_read_) |

- _Measured_: a component with its own runtime lives beside those of the application. Its `<style>` has the nonce: Stencil reads it in the page.
- **The `ds-*` and `km-*` of the application are used by their tag**, with their types from the packages. _Measured_ with `ds-icon`, and with `<km-editor>` in a component of the plugin: a document typed in its card, then saved. The build has every component of dot-stash, used or not, so all of them are there.
- **A plugin never imports the components of dot-stash or k-meleon.** A tag that exists is not defined again (_read_), so this only adds weight: 551 kB for the editor. The build of the official plugins must refuse it.
- **The theme**: the custom properties `--sc-*` work in the CSS of the plugin, and follow the mode by themselves. They become a contract: renaming one breaks plugins.
- Two plugins must not use the same tag: the prefix is the id of the plugin (`columns-card`).

## 3. A text type

**Choice: the text type is a module of k-meleon (`k-meleon/types/<name>`) in the plugin, and the manifest names it.** The application registers a loader for it at the start; the code of the plugin runs when a first document needs it.

_Measured_ with the screenplay, taken out of the build of the application:

- the plugin has `k-meleon/types/screenplay` as it is published: 68 kB, 33 kB minified. It has neither ProseMirror nor the core of the editor, but a few functions of it, which are harmless: the registry is on `globalThis`, and the editor checks again a type that another copy made;
- nothing of the plugin runs until the document is opened;
- typing, saving, undo, the toolbar with its French labels, and a trial conversion to Markdown work as before;
- `readValue` and `writeValue` of the application take the type of the plugin: the protection of the documents ([editor.md](editor.md)) works.

**So the host shares no module**, and needs no import map. What a plugin needs of the application comes through `api`.

Left to do:

- `rewriting.ts` knows the harmless rewrites of each type. It goes with the type: `lines(source)`, optional. Without it, a document that the editor would write in another way opens in the source view, which is safe.
- The names, icons, menus and shortcuts of the screenplay are in `fr.ts`, `nodes.ts`, `sc-documents.tsx` and `shortcut-list.ts`: they go to the manifest and to the plugin.
- **T32 moves three browser scenarios with the plugin**, which need the type: "follows a rename that only changes the case, or the type" (`sc-editor`), "changes a screenplay and a plain text" (`sc-review`), "formats a screenplay" (`sc-settings`). They failed in the CI while the prototype was in, as expected.
- k-meleon has no way to take a type out of its registry, nor public access to `load`, `readValue` and `writeValue`. The prototype goes around this with the symbol of the registry and internal paths. A generic, optional addition there would be better.

## 4. The types of document

**Choice (not built): Rust keeps the list, and the signed manifests add to it.** `DocumentType::of` reads the closed list, then the types of the plugins that are installed and on. The page still cannot add one.

- `DocumentType` becomes a name (`"screenplay"`), checked by Rust against the list. In TypeScript, `'markdown' | 'plain' | (string & {})`.
- Refused in a manifest: an extension that the application or another plugin has, one that is not `[a-z0-9]{1,16}`, and those that a system runs or opens as a page (`exe`, `bat`, `cmd`, `ps1`, `sh`, `js`, `lnk`, `desktop`, `html`, `svg`…), even signed. DOC-1 to DOC-11 apply to all.
- Without its plugin, a `.fountain` is what any other file is today: in the tree, with its tags, moved and synchronised, but not opened. Rust knows the extensions of the official plugins, so the page can say "installez Scénario" without the network.
- `git_other_version` uses the same function. The instructions for a type (`llm/prompt.rs`) stay in Rust, and an unknown type gets those of plain text.

## 5. A view

**Choice: the application gives an empty element, in the place of the tree and of the editor, which are hidden and not removed.** The plugin fills it in `mount(element)`, which gives the function that empties it.

_Measured_: a list of the documents, each in a card, one of them edited in place; back to the editor on a document; the plugin stopped, then started again, without a restart.

- **What cannot be undone in a page**: a module stays in memory, and an element stays defined. Stopping takes away the views, the styles and the listeners, which is enough. For an update or a removal, the page loads again (`location.reload()`, after the same save as for a closed project). _Measured_: the new version is there, then no plugin, and the application did not restart. The version is in the address, so no old file comes back.
- **A view must not write behind the editor.** `project-changed` does not tell the page what the page itself wrote. _Measured_: a document written by the view kept its old text in its tab, whose next save is then a conflict (DOC-5). So a plugin never gets `document_write`: it gets the live document (`OpenDocument`) that the tabs use, with its autosave and its conflicts. This is the largest work of T27 for the columns: these documents must go out of `sc-editor`.

## 6. Native code that sleeps

**Choice: a check in `ipc.rs`.** A command says which domain it is of (`llm::`, `git::`, already in `commands.rs`). The macro refuses it with a typed error while no plugin that is on asks for this domain.

- _Measured_, with a filter in front of the handler: `llm_providers` is refused, then works once the manifest asks for `llm`, while the others work all along.
- The commands of mPlay3r do not go through this handler. A wrapper around its Tauri plugin, 40 lines, does the same (_measured_).
- Capabilities added at run time (`add_capability`) were left out: Tauri has no way to take one back (_read_), so a plugin could not be stopped, and `capabilities/default.json` would no longer be the whole list.
- The crate of mPlay3r starts its server of `127.0.0.1` on Linux with the application, awake or not (_read_). T33 has to ask mPlay3r to start it at the first use.
- A command that is awake is awake for the whole page. This makes the application smaller for an attack, and does not protect it from a plugin.

## 7. Trust

**Choice: a signature of the owner on each manifest, which has the SHA-256 of each file. Both are checked by Rust.**

- A SHA-256 alone, in a catalogue that comes from the same GitHub account as the files, only proves that the download is whole. Who takes the account changes both.
- The private key stays on the computer of the owner, **not in the secrets of GitHub**, or it would add nothing. The application has two public keys, the second one kept aside for the day the first is lost.
- Tools: minisign. `npx tauri signer` makes the keys and signs (its file is a minisign signature in base64), the crate `minisign-verify` checks. _Measured_: one accepts the other, a changed manifest is refused, and the binary grows by 36 kB.

| When                         | What Rust checks                                                                                                                                |
| ---------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| The user opens the catalogue | Its signature, and that its number is not lower than the last one seen: an old catalogue would hide an update                                   |
| Download                     | The signature of the manifest, that its id and version are those asked for, not older than the installed one; the size and SHA-256 of each file |
| Each start                   | The signature of the manifest again. The folder is one that any program of the user can write                                                   |
| Each file served             | Its SHA-256                                                                                                                                     |

A program of the user can still replace the application itself: this limit is the one of [security.md](security.md#known-limits).

**The download**: `ureq` with `native-tls`, from an address that Rust makes (constant host and repository, id and version checked), to `github.com` and `*.githubusercontent.com` only, with a limit of size. No archive: a manifest and its few files, so no code to unpack. The page never gives an address.

| On Linux, alone in a small program | More in the binary | Good to know                                                                                                         |
| ---------------------------------- | ------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `ureq` with `native-tls`           | 0.48 MB            | Uses OpenSSL of the system: `libssl3t64` in the dependencies of the `.deb`. Windows has its own (_supposed_ smaller) |
| `ureq` with `rustls`, its default  | 2.13 MB            | Refused the certificate of the network of the trial, that the system accepts: its own list of authorities            |
| `curl` of the system               | 0                  | Not on every Linux, and one more program to trust                                                                    |

**For other authors, later**: another origin and no access to the commands, so a frame or a web view of its own, with an API of messages; permissions that Rust can check, which then knows who calls; a review, and a way to withdraw a plugin. On Windows, Tauri also puts its scripts in the frames (_read_): a web view with its own name and capability is the safer start. The API below only passes data and promises, to be ready for it, except `mount`.

## 8. Weight

_Measured_, without the player, the reviews, GitHub, the screenplay (and HTML and RTF, never used), with their settings:

| What                                                | 0.1.0   | Base    |
| --------------------------------------------------- | ------- | ------- |
| The page, on the disk                               | 1861 kB | 1469 kB |
| The page, compressed as in the binary (Brotli)      | 463 kB  | 355 kB  |
| The binary for Linux, native code kept (choice D11) | 6.12 MB | 6.01 MB |

The base would then gain the loader, the signature and the download, about 0.5 MB: **the application does not get lighter on the disk**. What it gains is less on the screen and less code that runs. The native code of mPlay3r alone is 0.28 MB. The page also has the block builder of k-meleon (`km-block-builder`), never used: a better saving than most plugins.

The player as a plugin: 227 kB minified, 72 kB with gzip, and its stylesheet (38 kB with its libraries).

## Draft of the contract (T27)

### The manifest

`plugin.json`, with its signature `plugin.json.minisig`, in `plugins/<id>/<version>/` of the local data folder of the application:

```json
{
  "id": "screenplay",
  "version": "1.0.0",
  "api": 1,
  "app": "0.2.0",
  "name": "Scénario",
  "description": "Écrire un scénario, au format Fountain",
  "main": "main.js",
  "styles": ["style.css"],
  "needs": [],
  "textTypes": [{ "name": "screenplay", "extensions": ["fountain"], "label": "Scénario", "icon": "screenplay" }],
  "files": { "main.js": "<sha256>", "style.css": "<sha256>" }
}
```

`app` is the oldest version it works with. An `api` that the application does not know: the plugin is not started, and the settings say to update. A field that is not known is ignored, except in `needs`.

### The points of extension

What the manifest declares is shown without running the plugin.

| Point     | In the manifest                            | In `activate`                                           | First used by           |
| --------- | ------------------------------------------ | ------------------------------------------------------- | ----------------------- |
| Text type | `textTypes`: name, extensions, label, icon | `registerTextType(type, { lines? })`                    | Screenplay              |
| View      | `views`: id, label, icon, shortcut         | `registerView(id, { mount, focus, save })`              | Columns                 |
| Panel     | `panels`: id, label, icon, side, `under`   | `registerPanel(id, { mount, focus })`                   | Music; GitHub (`under`) |
| Bar       | `bar`: id, label                           | `registerBar(id, { mount })`                            | Music                   |
| Settings  | `settings`: id, label                      | `registerSettings(id, { mount })`                       | All but the screenplay  |
| Shortcuts | `shortcuts`: id, label, keys               | `registerShortcut(id, run)`                             | All                     |
| In a text | `editorPanels`: id, label, icon, shortcut  | `registerEditorPanel(id, { mount(element, document) })` | Review                  |

- `mount(element)` gives the function that undoes it. A panel is mounted once and then hidden, never moved: the music goes on. A plugin with a line of the bar starts after the first display.
- **The review** is inside the editor: it reads the text or the selection, puts a proposal in the place of the text (`cover`), and replaces it in one undo step. This is what `readContent` and `replaceContent` of `sc-document` do.
- A shortcut that the application, the editor or another plugin has is refused, and the settings show it.

### The API

```ts
interface PluginApi {
  readonly version: 1;
  registerTextType(…): void; // and the other points above

  readonly project: { readonly id: string; readonly name: string } | null;
  onProject(listener: (project: Project | null) => void): Stop;

  readonly entries: {
    // Order and pairs of T31 included: a view never computes them.
    tree(): Promise<Entry[]>;
    onChange(listener: () => void): Stop;
    create(…): Promise<EntryPath>;
    move(…): Promise<void>; // saves first, and the tags follow
    trash(…): Promise<boolean>; // asks the user, as the tree does
  };
  readonly documents: {
    /** The same live document as in the tabs: autosave, conflicts, undo. */
    use(path: EntryPath): Promise<LiveDocument>;
    show(path: EntryPath): void;
    saveAll(): Promise<boolean>;
  };
  readonly native: { llm?: Llm; git?: Git }; // what `needs` asked for
  readonly storage: { get(key: string): unknown; set(key: string, value: unknown): void }; // of this plugin
  announce(text: string): void;
  report(error: unknown, context?: string): void;
  confirm(question: Question): Promise<boolean>;
}
```

The errors, `errorText` and the native questions stay those of the application. A plugin brings its own texts, in French.

### The permissions

`needs` has names that Rust knows: `llm` (starts a program of the computer), `git` (GitHub), `music` (reads the audio files that the user chose), `llmApi` (T38: sends a text to a service, with the key in Rust). The catalogue says each one in plain words before the installation. An update that asks for one more asks the user again. As said above, this is information and economy, not a wall.

Everything else (read and write the documents of the open project) is what any plugin can do, and the catalogue says so once.

### The life of a plugin

| Step        | What happens                                                                                                                                                                                      |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Install** | Rust downloads in a hidden folder, checks everything, then renames it. `plugins/installed.json` says which version is used, and whether it is on. It can start at once                            |
| **Start**   | At the start, Rust reads and checks the manifests, and the page declares what they say. `activate(api)` runs when a point is first used. An error stops this plugin only, and the settings say it |
| **Stop**    | Save, then unmount, then the function that `activate` gave, then the styles. Rust puts its commands to sleep. A document of its type is closed                                                    |
| **Update**  | Only when the user asks. The new version is installed beside, then the page loads again. The old one is removed at the next start                                                                 |
| **Remove**  | Stop, the folder goes away, the page loads again. Its settings stay, unless the user says otherwise. No document is touched                                                                       |

A plugin that prevents the start must not lock the user out: a start that never reached the first display starts the next one without plugins, and says so.

### What T27 to T29 have to try

- The live documents out of `sc-editor`, shared by the tabs and a view: the first risk, for T36 and T37.
- Stencil and `dist-custom-elements` for a real zone: `sc-review` and its texts, without `src/i18n/fr.ts` of the application.
- The player in a plugin, with its own copy of its components, on Windows: only its size was measured.
- A signed manifest and a download, from the application itself, on both systems.
