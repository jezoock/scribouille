# Plugins

How a plugin extends the application: what is true now, then what is still a draft, with the task that builds it. The reasons and the measures come from the trial (T26), whose prototype is at commit [`743921f`](https://github.com/jezoock/scribouille/commit/743921f8c37f0bf0ed70a71175937732421868b2).

**Now**: the settings install, update, turn off and remove the signed plugins of the catalogue. The application starts those that are installed, and shows what they add: types of document, views, panels, a line of the bar, sections of the settings, buttons of the welcome screen, shortcuts, panels in the text. The [official ones](#the-official-ones), the screenplay, the music, the review and GitHub, are in `plugins/`. There is no catalogue and no key yet: a release starts no plugin, and its catalogue is empty.

| What                                                 | Where                                                                      |
| ---------------------------------------------------- | -------------------------------------------------------------------------- |
| The folder, the refusals, what sleeps                | `src-tauri/src/plugins/mod.rs`                                             |
| The manifest and its rules                           | `src-tauri/src/plugins/manifest.rs`                                        |
| The catalogue, the download, each change             | `catalogue.rs`, `download.rs` and `change.rs`, in `src-tauri/src/plugins/` |
| Their settings                                       | `src/components/sc-settings-plugins/`                                      |
| The public keys                                      | `src-tauri/src/plugins/keys.rs`                                            |
| The files that the page gets                         | `src-tauri/src/plugins/assets.rs`                                          |
| What a plugin exports and gets, for its authors      | `src/plugins/api.ts`                                                       |
| A plugin that runs, and all those of the window      | `src/plugins/plugin.ts`, `src/plugins/host.ts`                             |
| The shortcuts, and those that are refused            | `src/plugins/shortcuts.ts`                                                 |
| A start without plugins, after one that never ended  | `src/plugins/start.ts`                                                     |
| A place of the window that a plugin fills            | `sc-plugin-zone`, in `src/components/`; `sc-app` has the places            |
| A panel in the text, and what it gets                | `src/components/sc-editor/text-panel.ts`                                   |
| The types of document, those of the plugins included | `DocumentType` in `src-tauri/src/documents.rs`, `src/document-types.ts`    |
| The build, the signature, the publication            | `scripts/plugin.mjs`, `scripts/catalogue.mjs`                              |
| An example, that the tests use                       | `test/plugins/sample/`                                                     |

## The folder

`plugins/`, in the local data folder of the application (`~/.local/share/io.github.jezoock.scribouille` on Linux, `%LOCALAPPDATA%\io.github.jezoock.scribouille` on Windows, `~/Library/Application Support/io.github.jezoock.scribouille` on macOS):

- `installed.json` says which version of each plugin is in use, and whether it is on, and the number of the last catalogue: `{ "version": 1, "catalogue": 4, "plugins": { "columns": { "version": "1.0.0", "on": true } } }`. Without it, or when it cannot be read, there is no plugin;
- `<id>/<version>/` has `plugin.json`, its signature `plugin.json.sig`, and the files.

Rust reads it when the application starts and after each change, and believes nothing of it: any program of the user can write there. `plugin_list` then says of each plugin whether it is `ready`, `off`, or `refused` with a reason. One that is refused changes nothing for the others. At the start, Rust also removes what `installed.json` does not name: an installation that was cut short, and the old versions.

| Reason        | When                                                                                   |
| ------------- | -------------------------------------------------------------------------------------- |
| `missing`     | There is no manifest at this version                                                   |
| `signature`   | The manifest is not signed by a key of the application. Its name is then not even told |
| `api`         | It is made for another version of the API: the application, or the plugin, is too old  |
| `application` | It needs a later version of the application                                            |
| `manifest`    | It breaks a rule below, or its folder is not the one of its id and version             |
| `file`        | A file is missing, is not the one that was signed, is a link, or is over 8 MiB         |
| `taken`       | The application, or a plugin whose id comes first, already has this type or extension  |

## The manifest

```json
{
  "id": "screenplay",
  "version": "1.0.0",
  "api": 1,
  "app": "0.2.0",
  "name": "Scénario",
  "description": "Écrire un scénario au format Fountain, dans la police du métier",
  "main": "main.js",
  "styles": ["style.css"],
  "needs": [],
  "textTypes": [
    {
      "name": "screenplay",
      "extensions": ["fountain"],
      "label": "Scénario",
      "newLabel": "Nouveau scénario",
      "icon": "screenplay",
      "shortcuts": [{ "id": "scene-heading", "label": "Intitulé de scène", "keys": "Mod-1" }]
    }
  ],
  "files": { "main.js": "<sha256>", "style.css": "<sha256>" }
}
```

Its types are generated from Rust: `PluginManifest` in `src/backend/generated.ts`. What it declares is known without running the plugin. A point that is not there is an empty list, and a field that is not known is ignored: a plugin for a later application still works here.

- **`id`**, and the name or the id of each point: words of `a-z` and `0-9`, a letter first, with a hyphen between two words, 32 characters at most. The id is also the name of the folder and the prefix of the elements.
- **`version`** and **`app`**: three numbers, `1.10.2`, and nothing else. `app` is the oldest version of the application that it works with.
- **`api`**: `1`.
- **`needs`**: the native code that it uses, `llm`, `git` or `music`. A name that Rust does not know is refused.
- **`files`**: every file that the page may get, with its SHA-256, 100 at most. `.js` and `.css` only, in a path that keeps the rules of an [`EntryPath`](security.md#paths) and is made of `a-z`, `A-Z`, `0-9`, `-`, `_` and `.`. `main` and `styles` are in this list.
- **The points**: 20 of a kind at most, each with a text of 60 characters at most.
- **`extensions`**: `[a-z0-9]{1,16}`, and none of those that a system runs or opens as a page (`exe`, `sh`, `js`, `html`, `svg`…), even signed.
- **`icon`**: the name of one that the application draws (`scss/_window.scss`, `scss/_icons.scss`, and `ds-icon`): a plugin cannot bring its own, since its styles are not there before it runs. The tabs of the panels only show their label.
- **`shortcut`** and **`keys`**: as in `src/components/keys.ts`, `Mod-Shift-l`, with `Mod`, `Ctrl` or `Alt`: a letter alone is to be typed. The `shortcuts` of a text type may be any key (`Tab`, `Enter`): they are the ones that its editor has by itself, which the tab "Raccourcis" lists, and which another plugin cannot take. Those of a panel only work when the keyboard is in it, and may be any key too.

## The files

The page gets them at `/plugins/<id>/<version>/<file>`, from our own provider of assets (`Context::set_assets`), which leaves every other address to the one of Tauri. This is the origin of the page, so `'self'` covers it: the policy has no new source.

- An address is looked up in the list made from the manifests, and never joined to a folder: there is nothing to escape from. A link is not followed, even to the right file.
- The bytes that are hashed are those that are served: a file that changes after the start is no longer given.
- **A file that is missing is a `200` with `index.html`**, as for any address of Tauri. Its import fails all the same. A plugin cannot rely on a `404`.
- **Only `.js` and `.css`**: Tauri guesses the type from the name, then from the first bytes, and sends the policy with `.html` files only. A plugin puts its images in its CSS, as `data:`.
- **`worker-src 'none'` and `frame-src 'none'`** are for the plugins. The policy of the page does not follow a worker nor a frame: in the trial, the request of both left the computer. No library of the page uses one.

## The code

The module `main` exports `activate(api)`, which runs once, when a point of the plugin is first used, and may give the function that stops it. `src/plugins/api.ts` has the types and what each function does.

```ts
import { screenplay } from 'k-meleon/types/screenplay';
import type { Activate } from '../../src/plugins/api';
import { lines } from './lines';

export const activate: Activate = api => {
  api.registerTextType(screenplay, { lines });
};
```

- **A plugin registers what its manifest declares, once.** Anything else is refused, and so is a point that it declares and does not register.
- **An error is its own.** When it cannot start, what it did is undone, the user is told once, and the others go on. A document of its type is then edited as a plain text.
- **It has 10 seconds to start**, and as much to save. After that it has failed: neither a document nor the user waits for it. What it does later is undone at once.
- **It stops in the opposite order**: the function that `activate` gave, which still has everything, then its listeners, then its styles. Its module stays in memory and its elements stay defined, without a use: a page cannot forget them. So an update or a removal needs the page to load again.
- **`api.project` and `api.onProject`** give the project that is open. **`api.native`** has what `needs` asked for. **`api.storage`** keeps JSON on this computer, apart from the other plugins. **`api.announce`** and **`api.report`** reach the user as the application does, and `api.report` gives what takes the message back once it is no longer true. **`api.confirm(question)`** asks a question in a dialog of the application: false when the user gives up. **`api.openSettings(id)`** opens the settings on a section of the plugin.
- **`api.documents`**: `use(path)` gives the live document of the tabs ([editor.md](editor.md#the-live-documents)), once it is read, and the plugin releases it. `mount(element, document, { readonly: true })` puts the page of such a document in an element of the plugin: the text as the editor shows it, as high as it is, which follows the document. A plugin never brings k-meleon. `front` is the path of the one in front in the text, and `show(path)` leaves the view for the text, with this one in front. `saveAll()` saves everything before something else reads the files, and is false when something could not be, which the user sees. Never call it from `save()` of a view, which it waits for.
- **`api.entries`**: `tree()` gives the whole project as the tree has it, with the order, the pairs, the names and the tags: a view never computes them. `create(path, text)` makes a document that the tree then shows, and rejects with `alreadyExists` when the name is taken. `onChange(listener)` tells that the project changed, by the application or by another one, without what: a plugin that reads something again waits for a pause. `nameOf(path)` is the name that the tree shows. What the user types is not told: the event `kmInput` of the editor reaches the window.
- **What a command rejects with** has its code in `reason.details`. A plugin does not import `src/backend/errors.ts`, which has all the texts of the application.
- The errors and the native questions stay those of the application: **`api.errorText(reason)`** gives the text of an error, for a message where the user is. A plugin brings its own texts, in French, and never `src/i18n/fr.ts`.

### A text type

It is a text type of k-meleon. The application gives its loader to the registry of the editor, and nothing of the plugin runs before a first document needs it. The host shares no module, and needs no import map: `k-meleon/types/screenplay` is 33 kB minified in a plugin, without ProseMirror.

`registerTextType(type, { lines })`: `lines(source)` gives the lines of a text in the one form that two harmless writings of it have. The application compares them to protect a document that the editor would write in another way ([editor.md](editor.md)). Without it, such a document opens in the source view, which is safe.

Rust has the list of the types and gives them to every command (PLG-2 in [contracts.md](contracts.md#plugins)). The page cannot add one. Without its plugin, a document is any other file: in the tree, moved and synchronised, but not opened.

For the extensions of the official plugins, the application knows which plugin it is: `DocumentType::OFFICIAL` in `src-tauri/src/documents.rs`, given to the page as `officialTypes`. Without this plugin, such a document keeps its name without the extension, its folder and its place, so that turning a plugin off does not change what a move or the trash takes. Opened, it has its tab, which names the plugin and leads to `Réglages > Plugins`, without the network. The tab is kept, and has the text again when the plugin is back. A new official type needs its line there.

The skin of the type is in the `style.scss` of its plugin, and not in the one of the application (`scss/index.scss`): it is there before the first document is shown.

### What it shows

The application gives an empty element. `mount(element)` fills it, and may give the function that empties it.

| Point    | In the manifest                                         | Where, and how long                                                                                                          |
| -------- | ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| View     | `views`: id, label, icon, `shortcut`                    | In the place of the tree and of the text. From the first time it is shown until its project closes                           |
| Panel    | `panels`: id, label, icon, `side`, `under`, `shortcuts` | At the `left` or at the `right`. From the first time it is seen, as long as the window                                       |
| Bar      | `bar`: id, label                                        | In the bar, one beside the other. After the first display, also without a project. Filled again each time the bar comes back |
| Settings | `settings`: id, label                                   | A tab after those of the application. From the first time it is shown until the settings close                               |
| Welcome  | `welcome`: id, label                                    | A button of the welcome screen, and what it opens. Until the plugin closes it, or a project is open                          |
| Shortcut | `shortcuts`: id, label, `keys`                          | In the whole window, also without a project, never while a dialog is open                                                    |
| In text  | `editorPanels`: id, label, icon, `shortcut`             | A button beside the tabs, and [in the text](#a-panel-in-the-text). From the first press until its project closes             |

- **A plugin starts when one of its places is first shown**, or one of its shortcuts pressed. One that has a line of the bar starts right after the first display, never before, and its panels are filled then, hidden: what plays does not wait for its panel to be seen.
- **Nothing is moved.** A view or a panel that is not seen is hidden, and goes on.
- **A view** is chosen in the bar, or with its shortcut, which goes back to the text too. `view.save()` is called before the user leaves the view, and for each view of the project before the project or the window closes: false keeps the user there, so the view has to say why. An error, or no answer, is told and keeps nobody: the documents are saved by the application. The view that a project was left in is found again at the next start.
- **A view must not write behind the editor**: it uses the live documents, and never gets `document_write`. When a document cannot be saved, the text comes back in the place of the view, with the message that says why.
- **A panel** shares its side with the others, one at a time, under tabs that the arrows go through; alone, it has no tab. With `under`, it is always seen with its side, under the others, as GitHub is; it is then filled as soon as a project is open, even if the side is folded, since it may have something to ask. The right side is only there with a plugin that has a panel for it. The `shortcuts` of a panel (id, label, `keys`) are only listed: the panel listens to its own keys.
- **`focus()`** is called when the keyboard has to go there. Until then, the element of the application has it, so it is never lost.
- **A panel where something waits for the user** calls `place.setWaiting(sentence)`, which `mount(element, place)` gives. While its side is out of sight, the button that shows it has a mark, described by the sentence, and so has the button that leaves the focus mode. `setWaiting(undefined)` takes it back, and so does a panel that fails.
- **An action of the welcome screen** is a button that the application draws, so the plugin only starts when it is pressed. `mount(element, screen)` opens what it wants, most often a dialog, then calls `screen.openProject(project)`, or `screen.close()`, which gives the keyboard back to the button.
- **A dialog of a plugin** is the one of the application, which has its rules for the keyboard, Escape and a click beside: `Dialog` and `openDialog` of `src/components/dialog.tsx`, with `dialog.scss`. They bring nothing else in the plugin. It stays on the screen when the side that holds it is hidden.
- **A section of the settings** whose native dialogs are open calls `settings.setBusy(true)`, which `mount(element, settings)` gives: the settings stay there until `setBusy(false)`, or until this section fails or goes away.
- **A place that cannot be filled** says so, and a view gives its place back to the text. The next time that the user asks for it, the plugin tries again.
- **A shortcut is refused** when the application, the editor, the system, a panel of a plugin or a plugin before it has these keys (`shortcuts.ts`). The tab "Raccourcis" of the settings lists those of the plugins, and says what has the keys of one that is refused. Prefer `Mod-Shift` and a letter: with `Alt`, a Mac and a French keyboard type a character.

### A panel in the text

`registerEditorPanel(id, panel)`: something that the user opens from the text, and that reads or changes it. Its button is beside the tabs, with the label of the manifest, and is disabled, with the reason, when no text is in front.

```ts
api.registerEditorPanel('words', {
  mount: (element, place) => { … }, // what fills the element is in the column of the text, under it
  toggle: () => { … }, // the button or the shortcut: open, go to what there is, or close
  focus: () => { … }, // only for one that covers the text
});
```

- **`place.document`** is the one in front, **`place.documents`** those that have a tab and are read, and `place.onChange` tells that one of them changed, was moved, or is no longer there. An `OpenDocument` is the same object as long as its tab is there: keep it, and compare it.
- **`document.read()`** gives the text as the editor has it, without the front matter, with its selection. **`document.replace(text, read)`** changes the selection or the whole text in one undo step, and gives `false`, without a change, when this text is no longer the one that was read.
- **`place.rewrite(text, form)`** gives what the editor would write for a text of this type, and the first line that it cannot keep: compare such texts, and only real changes are left. With `asIs` (a plain text, the source view), a text is written as it is.
- **`place.cover(document)`** gives the place of the text of this document to the panel, each time it is in front; `place.cover()` gives it back. The element is then a column of the height of the text: what is in it says how it fills it (`flex: 1`). Otherwise, the element has no box of its own: put a line under the text, or something over it with `position: absolute`, which starts from the column of the tabs and of the text.
- **The keyboard is never lost**: the element has it when the text goes, until the plugin takes it. `place.focusText()` puts it back in the text, or in the panel that covers it.
- **`toggle` has 10 seconds.** What is longer (a program that works) goes on by itself, and the panel shows it.
- **Whatever it does wrong, the text comes back.** When `mount`, `toggle`, `focus` or a listener fails, or does not end, the element is emptied, the text has its place and the keyboard, and the user is told. The next press fills the element again. An error in an event of its own elements is not seen by the application: the button still closes the panel, and a tab that is closed then opened shows the text.
- **It does not take the keyboard from elsewhere**: when its plugin was slow to start and the user went on with something else, the press does nothing.

### A start that never ends

A plugin that stops the page at each start would lock the user out. So `sc-app` leaves a mark in `localStorage` (`sc-start`) before the plugins can run, and removes it 10 seconds after the first display, or when the window closes or loads again: a page that is stopped does none of these. When the mark is there at the next start, this one is without plugins and says so, and where one can be turned off or removed: the settings list them as usual. The one after has them again. The page that loads again after a change of the plugins ends its start as usual.

Their documents are then plain texts, and what they kept is untouched. An application that is killed in its first 10 seconds also starts once without plugins: this costs nothing, and nothing can tell the two apart. The web view writes the mark on the disk a moment after the page, up to some seconds: ended before that, the application starts with its plugins again.

### Its elements

They are its own business: written by hand, or in Stencil, as those they come from.

- **The `ds-*` and `km-*` of the application are used by their tag.** A plugin never imports their components, which would be one more copy, never used: 551 kB for the editor.
- The tag of its own elements starts with its id: `columns-card`.
- An element in Stencil has no `componentOnReady` in a plugin: to put the keyboard in one that was just made, give it a method that waits for its `componentDidLoad`, as `sample-card` does.
- **The custom properties `--sc-*`** work in its CSS and follow the mode. They are a contract: renaming one breaks plugins. So are the few classes that the official ones use: `sc-settings__section` and `sc-settings__note` in the settings, `sc-document__choice` for a button that looks like a link, `sc-editor.--focus` for the focus mode.

## Installing, updating, removing

`Réglages > Plugins` shows what is installed. Nothing is asked to the network before the button of the catalogue, and the page only sends an id and a version, which must be in the catalogue it was given.

| Step             | What happens                                                                                                                                                                                                                                                                |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Catalogue**    | One file, `catalogue.json`. Its signature is checked, and its number is not lower than the last one seen                                                                                                                                                                    |
| **Install**      | Rust downloads the plugin in a hidden folder and checks it: the manifest is signed, has this id and this version, says the same `needs` as the catalogue, and each file has its SHA-256. The folder is then renamed, checked as at the start, and `installed.json` names it |
| **Update**       | The same, only when the user asks. The old version stays in use until `installed.json` names the new one, and goes away at the next start. An update that needs more native code asks first                                                                                 |
| **Turn on, off** | `installed.json` only                                                                                                                                                                                                                                                       |
| **Remove**       | `installed.json`, then the folder. What the plugin kept with `api.storage` stays. No document is touched                                                                                                                                                                    |

- **The page loads again after each change**, since it cannot forget a module: `sc-app` saves every text first (nothing changes when it cannot), and the settings open again on what was done (`sc-settings-plugins/change.ts`). This ends what the plugins do: the music, a proposal that waits. A change is refused while an LLM or a synchronisation works.
- **When something fails, nothing has changed.** Only the write of `installed.json` counts, and it is atomic. A second application that starts meanwhile removes what is being installed: the installation fails, and can be done again.
- **The download** (`download.rs`): [where it connects](security.md#where-it-connects). `ureq` and the TLS of the system, less than `rustls` in the binary. No archive, so no code to unpack.
- A plugin that this version of the application cannot have is in the catalogue, with the reason.

## Native code that sleeps

`ipc.rs` refuses the commands of a domain (`llm::`, `git::`) with the error `asleep`, while no plugin that is ready asks for it in `needs`. The application uses none of them by itself: without a plugin, they all sleep.

The choice of the program of the reviews and of the custom command is in the domain `llm` too, so a page without a plugin that reviews cannot even ask for a command. They stay in `settings.json`, as the first version wrote them, and nothing of the settings changes them: a plugin that comes back finds them.

A domain that is awake is awake for the whole page. This leaves less to attack in an application without plugins. It does not protect it from a plugin.

- **mPlay3r has its own Tauri plugin**, whose commands do not go through `ipc.rs`. `Sleeping` (`src-tauri/src/plugins/sleeping.rs`) wraps it: every command is refused with the same error, unless a plugin that is ready asks for `music`. What it does without being asked goes on: see [Music](security.md#music).
- Capabilities added at run time (`add_capability`) were left out: Tauri has no way to take one back.

## Build a plugin

```sh
node scripts/plugin.mjs plugins/screenplay --key ~/scribouille-1.key
```

The folder has a `plugin.json` without `main`, `styles` nor `files`, an `index.ts` that exports `activate`, and maybe `style.scss` (or `.css`) and Stencil components (`.tsx`). The result is in `plugins/dist/<id>/<version>/`, or in the folder of `--out`: one module `main.js`, `style.css`, and the signed manifest.

- The build refuses the components of dot-stash and of k-meleon, and a tag that does not start with the id. One exception, by its name in `scripts/plugin.mjs`: `music` has the elements of mPlay3r (`mp-*`, `mplay3r-app`), which nothing else has.
- The components have their own runtime of Stencil, cut down to what they use: 14 kB for a small one. Those of the application cannot be shared: it has the lazy runtime, under names that change with each build.
- Without `--key`, it is not signed.
- To try it, copy the folder in `plugins/`, write `installed.json`, and start an application that has the public key. With the key of the tests, that is `npm run desktop:test`, and `--key test/plugins/protects-nothing.key`.

### The official ones

They are in `plugins/<id>/`, with their tests beside them (`*.spec.ts`, `*.browser.ts`), and checked as `src/` is. `npm run build` also builds them, without a signature, in `plugins/dist/`, which has their list as the page gets it (`list.json`). After a change, `npm run build:plugins` is enough. Everything takes them from there:

- `npm start`, whose simulation has them all, installed. `tauri dev` has the plugins that Rust finds, whose files the server of Stencil does not have: use the compiled application;
- a browser test: `controls.setPlugins(await officialPlugins('screenplay'))` and `app.pluginLoader = officialLoader` (`test/plugins/official.ts`);
- a scenario: `await installOfficial(computer.pluginsFolder, 'screenplay')`, signed with the key of the tests (`test/plugins/tools.ts`);
- the images of the site.

| Plugin       | What it adds                                                                                                                                    |
| ------------ | ----------------------------------------------------------------------------------------------------------------------------------------------- |
| `screenplay` | The type of the `.fountain`: `index.ts`, the lines that protect a document (`lines.ts`), its page (`style.scss`), its shortcuts in the manifest |
| `music`      | The player mPlay3r: see [below](#the-music)                                                                                                     |
| `review`     | The review of a text by a program or a service of the user: see [proposals.md](proposals.md)                                                    |
| `github`     | The synchronisation with GitHub: see [below](#github)                                                                                           |
| `columns`    | The view « Colonnes », in the way of Gingko Writer: see [below](#the-columns)                                                                   |

`version` is `0.1.0` and `app` is `0.1.0` in their manifests, since an application refuses a plugin made for a later one. The release 0.2.0 (T39) puts `version` at `1.0.0` and `app` at `0.2.0`, once the application is at `0.2.0`: `0.1.0` has no plugins.

The page of the application without them is 1578 kB on the disk, and the files of the five are 434 kB. **The whole does not get lighter**: less on the screen and less code that runs is what it gains.

### The music

`plugins/music/` is the player mPlay3r: the panel « Musique » at the right, a line in the bar, the section « Son » of the settings, and the keys of the player.

- **One player for the life of the window**, in `music-panel`. The line of the bar (`mp-mini`) and `music-settings` find it by its id, `music-player`. The plugin has a line in the bar, so its panel is filled right after the first display, hidden, and never removed: what plays goes on when the panel folds, in the focus mode, in a view, without a project and in another one.
- **mPlay3r is a collection of Stencil**: the import of its types makes the build compile its elements with those of the plugin, with one runtime. It uses the `ds-*` of the application by their tag. Importing `mplay3r/components/*` instead would bring its prebuilt copy, a second time.
- **The mouse on the line leaves the keyboard in the text.** The keys of the player (Space, Z, X, the arrows…) only work when the keyboard is in its panel. The manifest lists them for the settings, and a browser test presses each one: a new version of mPlay3r may ask for a change there.
- **Colors**: `palette="inherit"` takes the tokens of dot-stash, so those of the palette, in both modes. The skin is in `style.scss`, with the tokens of the application.
- **No addon**: `allowPlugins={false}` removes the Store and the plugins of mPlay3r, and the content security policy would block them.
- **Its settings** are in those of the application: `music-panel` takes the click of the gear of the player on its way down, before the player has it, and the plugin calls `api.openSettings`. They use the public methods of the player and `mpStateChange`, with its own `<mp-equalizer>`. The player saves them. `toggleTimeDisplay` is the only change that it does not tell.
- **Messages**: those of the player are toasts, which do not show while its panel is hidden. Then the plugin reports `mpError` in the window, and takes it back when a track plays. The player has no event for its other messages (a file that is not found at the start, a dialog that fails): they are only seen in the panel.
- **Its state** (`mplay3r/` in the configuration folder of the application) is written 200 ms after a change, and before the process exits. A change made in the last 200 ms before the window closes is lost.
- **Files dropped on the window** do not reach the page: Tauri takes them. The player gets them in a browser only.
- **Language**: the line and the settings are in French (`fr.ts`), the rest of the player is in English.
- **Weight**: 188 kB of module (61 kB with gzip) and 38 kB of style, of which most is the player itself. The page of the application is 246 kB lighter without it, and its first display quicker.

### GitHub

`plugins/github/` is what the user sees of [git.md](git.md): the strip under the documents (`github-strip`) with the link (`github-link`) and the choice between two versions (`github-choice`), the button of the welcome screen (`github-clone`), and the section « GitHub » of the settings (`github-settings`). The native code, its questions and the texts of its errors stay in the application.

- **The strip** is a new element for each project: nothing that it was told of another one is left. It reads `git.status` when its project opens, after `entries.onChange` (grouped), after a pause in the typing when nothing was to send, and after its own operations. Never the network without a click.
- **Turned off, or removed**: `git` sleeps, and nothing of GitHub is on the screen but in the catalogue. The link and a merge that waits are in `.git`, which nobody touches: with the plugin again, the strip is as it was left.
- **The strip and the section** tell each other what they change: a link made in one is at once in the other (`index.ts`).
- **Weight**: 60 kB (20 kB with gzip). The page of the application is 41 kB lighter without it.

## Publishing

The catalogue is the folder `catalogue/` of the branch `main`: GitHub gives its files as they are, so **merging is publishing**. There is none yet.

```text
catalogue/
  catalogue.json                { "signed": "<the list, as a text>", "signature": "…" }
  columns/1.0.0/plugin.json     and its signature, plugin.json.sig, and its files
```

1. **Build**, on any computer, without a key. It builds each version of `plugins/` that is not signed yet, and writes `catalogue/list.json`: the last version of each plugin, and the next number.

   ```sh
   node scripts/catalogue.mjs build
   ```

   Commit `catalogue/` on a branch, for the owner.

2. **Sign**, on the computer of the owner, without a build (after `npm ci`). Look at what is signed: the `plugin.json` of each new version, and `list.json`. The password is asked for each.

   ```sh
   node scripts/catalogue.mjs sign --key "$HOME/scribouille-1.key"
   ```

   It does `npx tauri signer sign --private-key-path "$HOME/scribouille-1.key" <file>` for each file that it names, which also works by hand. `node scripts/catalogue.mjs sign`, without a key, then puts the list and its signature in `catalogue.json`.

3. **Check, commit, merge.** A test of Rust installs the whole catalogue with the keys of `OWNER`, and fails when a file or a signature is wrong:

   ```sh
   cargo test --features tauri/custom-protocol the_catalogue_of_the_repository
   ```

- **A version that is signed never changes**: change the version in `plugins/<id>/plugin.json`. The old folders can go in a later publication.
- To take a plugin out of the catalogue, remove its folder and do the three steps. Those who have it keep it.
- **An application refuses a catalogue whose number is lower than the last one it saw.** So never publish an older `catalogue.json` again: publish a new one.
- GitHub keeps a file for a few minutes: a new version is not there at once.

## Trust

**A plugin is trusted code.** Once it runs, nothing separates it from the application nor from the other plugins: `needs` says what is awake, not who may call it. So only the plugins of the owner run, until there is an isolation.

- **The signature is on the manifest, which has the SHA-256 of each file.** A SHA-256 in a catalogue of the same GitHub account would only prove that the download is whole.
- **The private keys stay with the owner, and not in the secrets of GitHub**, or they would add nothing: who takes the account would have both.
- The application accepts any of its public keys. It has two, the second one kept aside for the day when the first is lost.
- The format is minisign: `npx tauri signer` signs (a minisign file in base64), and the crate `minisign-verify` checks.

### The keys of the owner

They are not made yet. Once, on the computer of the owner, out of the repository, each with its own password. The commands are the same in PowerShell, where `npx.cmd` takes the place of `npx` when the system refuses to run a script:

```sh
npx tauri signer generate -w "$HOME/scribouille-1.key"
npx tauri signer generate -w "$HOME/scribouille-2.key"
```

1. Put the content of the two `.pub` files in `OWNER`, in `src-tauri/src/plugins/keys.rs`, as two texts, and commit it.
2. Keep the second private key and its password somewhere else than the first ones. Who loses both can only publish an application with new keys, and sign every plugin again.
3. Sign with the first one: `scripts/plugin.mjs` asks for its password. `TAURI_SIGNING_PRIVATE_KEY_PASSWORD` can have it instead.

### The key of the tests

`test/plugins/protects-nothing.key` is in the repository, without a password: **anyone can sign with it**. The application accepts it with the feature `test-plugin-key` of Cargo only, which `npm run desktop:test` sets for the end-to-end tests. With this feature, `SCRIBOUILLE_TEST_CATALOGUE=<port>` also takes the catalogue from `http://127.0.0.1:<port>/`, and `SCRIBOUILLE_TEST_SERVICES=<port>` sends the reviews of the online services there, with keys of their own. Three things keep all of this out of a release: `desktop:release` does not set the feature, it fails when `scripts/release-keys.mjs` finds one of them in the binary, and a scenario checks that this script finds them in the application of the tests.

### The columns

`plugins/columns/` is the view « Colonnes » (Ctrl+Shift+L): the whole project in cards, a column for each depth, with the children of every card of the column before, in groups. What decides is in two pure modules: `columns.ts` (the columns, where a key goes, which card is active after a change) and `first-lines.ts` (what a card shows at rest). `columns-view` has the keyboard, the place of the columns and what is near the screen; `columns-card` has one entry.

- **At rest, a card has no editor**: its first lines are read from the source, without the marks. The active one has the page of the application (`documents.mount`), 120 ms after the keyboard came on it, so that the cards it only goes over cost nothing.
- **Only the cards near the screen read their text**, one window away at most, and again only after a change. Those that leave the screen keep their document, so 200 of them at most: each change that has no path (a tag, the order) makes the store read every live document again. Further, a card keeps its first lines and reads again when it comes back.
- **The keys** are in `commandOf`: the arrows, Home, End, Page Up and Page Down, and Enter, which opens the tab. With Ctrl, Alt or Shift, F2 and Delete are free for T37. The manifest has no place to list the keys of a view, so the settings only show its shortcut.
- **The active card, its parents and its first child** (or the last one that the user was on) are on one line, a fifth under the top. The wheel leaves the columns where they are until the next key.
- **It opens** on the document in front in the text, or else where it was left in this project, which `api.storage` keeps.
- **A document that waits for a choice** (a conflict, deleted by another program) says so in its card. Its tab has the message: Enter leads to it.
- **Measures**, 1000 documents of 3 kB in the simulation, in Chromium: the cards are there 0.1 s (a tree of three depths) to 0.35 s (all in one folder) after the shortcut, with the 28 to 66 texts that are near. A key is painted after 5 to 30 ms. After each card was seen, a change without a path reads 140 to 185 documents again, instead of 1000 without the limit.
- **Weight**: 35 kB (13 kB with gzip). The page of the application is 2 kB heavier for the API and the icon.

## Still a draft

### More of the API

```ts
interface PluginApi {
  readonly entries: {
    move(…): Promise<void>; // saves first, and the tags follow
    trash(…): Promise<boolean>; // asks the user, as the tree does
  };
}
```

- **`move`** and **`trash`** (T37). `create` then also takes the place of the document in the order, and `documents.mount` gives a text to write in, with its message when it waits for a choice.

### For other authors, later

Another origin and no access to the commands, so a frame or a web view of its own, with an API of messages; permissions that Rust can check, which then knows who calls; a review, and a way to withdraw a plugin. On Windows, Tauri also puts its scripts in the frames: a web view with its own name and capability is the safer start. The API only passes data and promises, to be ready for it, except `mount`.
