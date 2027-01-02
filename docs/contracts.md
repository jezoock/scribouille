# Contract between the shell and the interface

What the page can ask to Rust, and what both sides can rely on. The signatures are not copied here: `src-tauri/src/commands.rs` has the 39 commands with what each one does, `src/backend/generated.ts` the same in TypeScript. This page has the rules they do not show.

## Where things are

| What                                            | Where                                                                                 |
| ----------------------------------------------- | ------------------------------------------------------------------------------------- |
| The list of commands, the source of truth       | `src-tauri/src/commands.rs`                                                           |
| Their types and their code, one file per domain | `projects.rs`, `documents.rs`, `tags.rs`, `llm/`, `git/`, `settings.rs`, `closing.rs` |
| Paths, errors, `.scribouille/project.json`      | `path.rs`, `error.rs`, `project_file.rs`                                              |
| Pairs, and the order of the entries             | `pairs.rs`, `order.rs`                                                                |
| The plugins: signature, files, refusals         | `plugins/`, described in [plugins.md](plugins.md)                                     |
| The disk: real paths, safe writes, watch        | `disk.rs`, `watch.rs`, described in [disk.md](disk.md)                                |
| Between the two: arguments, threads, handler    | `ipc.rs`                                                                              |
| The interface                                   | `src/backend/backend.ts` (`Backend`)                                                  |
| Its implementations                             | `src/backend/tauri.ts`, `src/backend/simulation/`                                     |
| The rules below, as tests                       | `test/contract/suite.ts`                                                              |

From `commands.rs`, `build.rs` makes a permission per command, `ipc.rs` makes the commands, and `cargo test` writes `src/backend/generated.ts` and `test/contract/samples.ts`. It fails when it had to change one: commit the new file. In the other direction, `npm test` writes the calls of the client in `test/contract/calls.json` (`npx vitest run --project node -u` to update it), and `cargo test` checks that the commands take them.

**To change the contract**: a line in `commands.rs`, its function in the domain, its permission in `capabilities/default.json`, `cargo test`, then what the type check asks for (`backend.ts`, `tauri.ts`, the simulation, `src/i18n/fr.ts`), and a rule here with its test.

## Calls

- A command rejects with an `Error` (`error.rs`): a stable `code` and its parameters. The interface wraps it in a `BackendError`, and `errorText(error)` gives its text in French. The type of `errors` in `fr.ts` needs a text for every code.
- A function of a domain is a plain function that may block: it runs on a thread of its own, never on the main one. Several can run at the same time.
- A command that sends events while it runs has a channel. Channels keep the order, and an event may arrive before the command returns.
- There are two events for the whole application: `project-changed`, sent with `ipc::project_changed`, and `close-requested`, sent with `ipc::close_requested`.
- A native dialog that the user closes is not an error: the command gives `null` or `false`.

## Rules

The tests have the same names. A test on the Rust side starts with the name of its rule too: `prj_1_…`, `doc_5_…`.

### Projects

- **PRJ-1** A project is a folder that the user chose in a native dialog, or a recent one. The page only knows its id, its name, and its location to show.
- **PRJ-2** One project is open at a time: opening another one closes it. A command about another project is refused (`projectNotOpen`), so a late save never lands in the wrong folder.
- **PRJ-3** Opening a project writes nothing in it. `.scribouille/` is created with the first tag, or the first move that gives an order.
- **PRJ-4** The recent projects are listed the last one first, once each. The id of a folder never changes.
- **PRJ-5** `lastProject` is the project that was open last, and null once the user has closed it.
- **PRJ-6** `project_create` takes a name, a path of one segment, and never uses a folder that exists.
- **PRJ-7** `project-changed` tells what another application changed, and what a synchronisation did. The commands of the page are not told. A listener that was stopped gets nothing more.

### Documents

- **DOC-1** Every path is an `EntryPath`: see [Paths](security.md#paths). Another one is refused (`invalidPath`) before anything is done.
- **DOC-2** The tree has the folders and the files, without the hidden ones (a name that starts with a dot). A document and its folder are one entry (PAR-1). The type of a file comes from its extension, in the only list there is: `DocumentType::EXTENSIONS`, then the official plugins (`DocumentType::OFFICIAL`), then the other plugins (PLG-2). A file without a type is shown and cannot be opened.
- **DOC-3** The page gets a text without byte order mark, with `\n` at the end of its lines. Writing the same text leaves the file as it is, to the byte.
- **DOC-4** A write gives the file its own byte order mark and ends of lines back. A file that ended with a newline still does; a file that did not still does not, whatever the text ends with. The format is the one of the revision `base`, so it survives a save of an empty document. A file that mixes both ends of lines gets the one it has most, when its text changes.
- **DOC-5** A write starts from a revision. When the file is no longer the one of this revision, the write is a `conflict`, or `notFound` when the file is gone, and nothing is written. There is no forced write: read again, then write.
- **DOC-6** A revision stands for the bytes of the file, not for its date or its path: the same bytes are the same revision, also after a move. Its content is private to the backend.
- **DOC-7** A document that is not UTF-8 is refused (`notUtf8`), and what has no type is `notEditable`. Neither is ever written.
- **DOC-8** A creation never replaces anything, and its folder must exist, or be the one of a document (PAR-4). A new document has `\n`, no byte order mark, and a final newline unless it is empty.
- **DOC-9** A move never replaces anything, except to change the case of the same name. It takes a folder with all it holds, and not into itself (`invalidPath`).
- **DOC-10** `entry_trash` uses the trash of the system. Without one, it fails (`trashUnavailable`) and deletes nothing.
- **DOC-11** A file of more than 100 MiB is not read (`tooLarge`), nor written: a document, or `project.json`. The application could not show it, and one from elsewhere could take all the memory.

### Pairs

A document can have children, as a card of Gingko Writer does, with ordinary files only.

- **PAR-1** A document and a folder of the same name in the same folder (`Chapitre 1.md` and `Chapitre 1/`) are one entry, a pair, whose path is the one of the document. `folder` is where the children of a document go, whether it exists or not; `children` is null when it does not. The names are the same to the byte: neither another case nor another writing of the accents makes a pair. When several documents have the name, the first extension of the list (DOC-2) makes the pair, and the others are entries without children, with a null `folder`. A document of an official plugin that is not there has a null type and still makes its pair, at the same place in the list. A link is not a folder.
- **PAR-2** `entry_move` and `entry_trash` take both parts, with the tags and the order. The path of the folder names the pair too. When one part of a move fails, the other is put back and nothing has changed. If it cannot be put back, or when the document cannot follow its folder in the trash, the error says where each part is (`moveIncomplete`, `trashIncomplete`), and `project-changed` tells what did change. Nothing is ever deleted.
- **PAR-3** A move never makes a pair nor breaks one. It is refused as for a name that exists (`alreadyExists`) when an entry would become the document or the folder of another one, and `notEditable` when a document that has a folder would no longer be a document. Another extension keeps the pair. A creation makes a pair on purpose: this is how a folder gets a text. It never takes the folder of another document (`alreadyExists`).
- **PAR-4** What is created in the folder of a document, or moved there, makes this folder when it does not exist. A folder that becomes empty stays.
- **PAR-5** Another application, or a synchronisation, can make and break pairs: the tree says what the disk has. The two parts may then both have tags: the pair has those of both, and the next `tag_assign` puts them on the document. In the same way, a pair whose document has no rank has the one of its folder.

### Order

- **ORD-1** `tree_read` gives the entries of each folder in their order: those that have a rank, then the others as when nobody has moved anything, that is the folders, then the files and the pairs, by name as a French reader sorts them (2 before 10). Two equal ranks are in the order of the names, always the same. Without a `project.json` that can be read, the order is the one of the names.
- **ORD-2** `entry_move` with `beside` puts the entry before or after another one of the folder it goes to. With `from` equal to `to`, only the order changes. No file is ever renamed for the order. When the other one is not there, it is `notFound` and nothing is moved.
- **ORD-3** A move changes the rank of the entry, and gives one to those before it that have none. It changes the others only when two ranks are equal or when there is no more room between them. In a folder without any rank, a place that is already the one of the name writes nothing. Without `beside`, an entry keeps its rank in its folder, and loses it in another one: it is then with those that have none.
- **ORD-4** What is not a rank (see [Files](#files)) is the same as none: it is ignored, and kept until the entry gets a rank.

### Tags

- **TAG-1** The tags are listed by name. `tag_assign` replaces the tags of an entry; an empty list removes them.
- **TAG-2** The name of a tag has no space around it and is not taken, in any case (`tagExists`). When another hand gave one name to two tags, each one can keep it and still change its color. Its id is made by the backend and never changes.
- **TAG-3** The tags belong to a path. They follow what the page moves, with those of all a folder holds, and go away with what it sends to the trash. Read them again after both.
- **TAG-4** What another application moves or removes leaves its tags at the old path: they come back with the entry, for example after a change of branch.
- **TAG-5** `project.json` keeps the fields that the application does not know.
- **TAG-6** A `project.json` that is not valid (`projectFileInvalid`) or from a newer version (`projectFileTooRecent`) is never replaced. The documents can still be read and written; moving or trashing an entry fails, since its tags could not follow.
- **TAG-7** A change of `project.json` by another hand has `tags: true`, and is not in `paths`. The order may have changed too.

### LLM

- **LLM-1** `llm_providers` lists every provider, available or not, in the order of `ProviderId`: the programs, then the online services, which are the ones with a `service`.
- **LLM-2** A run sends any number of `output`, then `done`, `cancelled` or `failed`, once. The text of `done` is the one to use: the pieces show the progress.
- **LLM-3** `llm_cancel` ends the run with `cancelled`, and its process with it. Cancelling a run that has ended or never existed does nothing.
- **LLM-4** One run at a time (`llmBusy`).
- **LLM-5** A run that started never rejects: it ends with `failed` and a typed error.
- **LLM-6** A run that cannot start rejects (`llmUnavailable`), and sends no event.
- **LLM-7** `llm_choice` gives the program of the reviews and the custom command, that `settings.json` keeps with the rest. `llm_choose` changes the program only. The commands of the settings neither read nor change them, and the file keeps them when this domain sleeps.
- **LLM-8** The custom command changes only through `llm_choose_command`, once the user has chosen the program and accepted the whole command. It is then the program of the reviews, in the same write. When the user gives up, or when it fails, nothing changes. See [the custom command](security.md#the-custom-command).
- **LLM-9** `llm_save_key` takes the key of an online service, without the spaces and the ends of line around it. What cannot be a key is refused before anything is asked (`invalidArgument`). Then the user accepts a native question that names the service, and the service gives its models with this key: only after both is the key kept. When the user gives up it answers `false`, and then or when it fails, nothing changes. No command gives a key back, whole or not. See [the keys](security.md#the-keys-of-the-online-services).
- **LLM-10** `llm_choose_model` takes a model of the list that the service gave, and makes this service the one of the reviews, in the same write. A service is available with a key and a model. It is no longer when its key is removed, here or by another hand, nor when a newer list does not have the model: nothing takes its place until the user chooses. `llm_remove_key` on a service without a key does nothing.
- **LLM-11** `llmRefused` says why an online service did not answer: `reason` is for the page to say what to do, and `detail` is what the service says, without the key, or nothing. An answer that is cut, filtered or refused is `failed`, never `done`.

### Git

The user sees two computers and one button. [git.md](git.md) says how it is done.

- **GIT-1** A project is linked to a repository of GitHub, named `owner/name`, after a native confirmation that shows the whole address, and the previous one when there was one. Nothing goes to the network before the first synchronisation. The link is the remote `origin` of the git repository of the project, and nothing else: it is not in `project.json`. The same link again is `true`, without a question. `git_status` never uses the network, and says `unavailable` when git is missing or too old.
- **GIT-2** `git_sync` sends what the page shows: the entries that are `EntryPath`s, and `project.json`. What git ignores (`.gitignore`) is not sent. A hidden file (`.env`, a workflow) is neither sent nor changed in the repository, and is not in `changes`. The bytes are those of the disk, whatever the user has set in git, unless the `.gitattributes` of the project says otherwise. A file that GitHub would refuse (more than 100 MiB) stops before anything is committed (`gitFileTooLarge`).
- **GIT-3** Opening, showing or synchronising a project never runs what its folder says. A setting of its repository that could do so is refused (`gitUnsafe`), by every command. So is what the application does not synchronise, with a `reason` (`gitUnsupported`): a project inside a bigger repository, whose status is `none`; a worktree; submodules; no branch; a merge started with git; an `origin` that is not on GitHub over `https` or `ssh`.
- **GIT-4** `git_clone` makes a new folder, named after the repository, in the one that the user chooses, and opens it. It never uses a folder that exists (`alreadyExists`), and leaves nothing when it fails.
- **GIT-5** `git_sync` commits, pulls and pushes when the user asks, and tells its steps, which may come several times when someone else sends something meanwhile. It never forces anything. The documents can be saved meanwhile: such a save is neither lost nor hidden, and goes with this synchronisation or the next one. What it writes is told by `project-changed`. When the network fails, the work is committed, and `ahead` counts it.
- **GIT-6** What both sides changed is put together: the lines of a text, the fields of `project.json`, and two names that cannot be together (a file and a folder, or the case) by giving another one to a file. Otherwise the document is in `conflicts`: the disk keeps the version of the user, without conflict markers, and nothing is written nor sent. `git_resolve` chooses for one document. `theirs` commits the version of the user, then writes the other one at once; `mine` changes nothing on the disk. **The merge ends at the next `git_sync`**, once `conflicts` is empty: until then `behind` is not 0. The conflicts and the choices survive a restart. A document is asked again only when the other side changes it again. A hidden file is never in `conflicts`: the version of this computer is kept, the other one stays in the history, and the message of the commit says so. No version that a synchronisation has seen is ever lost: it is on the disk or in the history.
- **GIT-7** One link, clone, synchronisation or resolution at a time (`gitBusy`). It ends when the project closes or the page goes away (`projectNotOpen`), and the repository still works: the next synchronisation goes on. `git_status` does not wait for it.
- **GIT-8** `git_other_version` shows the other side of a document that is in `conflicts`, and of nothing else (`notFound`); it writes nothing in the project. `text` is what `git_resolve` with `theirs` would write (`.gitattributes` and Git LFS included), read by the rules of `document_read` (DOC-3, DOC-7); it is null when the other side has removed it, when its type is not one that the application edits, when it is not UTF-8, when it is a link, or over 100 MiB. `changedHere` is the date of the file, `changedThere` of the last commit of the other side that changed or removed it.

### Settings

- **SET-1** `settings_write` changes the `preferences` only: the theme, the size and the font of the text. A size or a font that is not in the file is the default one.

### Plugins

The page gets the files of the plugins from their address, not from a command: see [plugins.md](plugins.md).

- **PLG-1** `plugin_list` gives every plugin that is installed, in the order of the ids, as it was when the application started or after the last change: `ready` or `off` with its manifest, or `refused` with the reason. A plugin that is refused never hides the others, nor stops the application.
- **PLG-2** The text types of the plugins that are ready are types of document like those of the application, for every command and for the simulation. They come after them in the list, in the order of the ids: an extension of the application makes the pair first (PAR-1). Without its plugin, a document is any other file. Those of an official plugin keep their folder and their place (PAR-1), and opening one is refused (`notEditable`).
- **PLG-3** `plugin_catalogue` asks GitHub, and nothing else of the application does it by itself. It is empty when nothing is published yet, or when the application has no key: it then asks nothing. A plugin that this version of the application cannot have is there, with the reason. A catalogue without a good signature (`catalogueInvalid`) or older than the last one (`catalogueOutdated`) is refused.
- **PLG-4** `plugin_install` takes a plugin of the last catalogue that was read, at its version, and nothing else (`invalidArgument`). A new plugin is on. It is never older than the one it replaces. When something is wrong (`pluginRefused`, `gitOffline`…), nothing has changed.
- **PLG-5** `plugin_switch` turns a plugin on or off, and an update leaves it so.
- **PLG-6** `plugin_remove` removes a plugin, and touches no document.
- **PLG-7** The three commands that change something give the new list, and count at once for every command. The page then loads again, since it cannot forget a module: so they are refused while an LLM (`llmBusy`) or git (`gitBusy`) works, and the page saves everything first.

A command of a domain that sleeps (`llm`, `git`, and `music` for the commands of mPlay3r) is refused (`asleep`) before it does anything, unless a plugin that is ready asks for this domain in its `needs`. The application uses none of them by itself.

### Window

- **WIN-1** The user closes the window, or quits: nothing closes yet. The page is asked (`close-requested`), saves everything, and answers with `window_close`. The window closes when `saved` is true.
- **WIN-2** When `saved` is false, or when the page has not answered after 5 seconds, the user chooses in a native dialog: try again, close without saving, or go back to the text. So the user is never trapped, and never loses a text without being told.
- **WIN-3** `window_close` does nothing when the user is not closing the window: a script of the page cannot close it.

The system does not wait for the application at the end of the session, nor when it is quit from the Dock of macOS: see `closing.rs`. What was typed since the last autosave may then be lost.

## The life of a document

What the page (`src/documents/`) does with these commands, for each open document ([editor.md](editor.md)):

1. **Read**: keep the text and its `revision`. The document is saved.
2. **Edit**: the document is to be saved.
3. **Autosave**: after a pause, `document_write` with the last revision; the answer is the next one. One write at a time for a document: a change made in between waits for the next one. Save before closing a document, a project or the window, and before a synchronisation.
4. **Failure**: the text stays in the editor, still to be saved. Never close the document.
5. **Conflict**, from a write: stop the autosave of this document and let the user choose. _Keep mine_: read again, then write the text with this new revision. _Take theirs_: read again and replace the text. _Keep both_: `document_create` under another name.
6. **Change on the disk** (`project-changed` with the path, a folder above it, or no path at all): read again. The same revision: nothing to do. Another one: replace the text when everything was saved, else it is a conflict. `notFound`: keep the text, and offer to create the document again.
7. **Move**, from the application: save, move, then go on with the new path and the same revision. So do the documents under a folder that moves, the one of a pair included. The type may change with the extension.

## Files

`.scribouille/project.json`, versioned with the project (`project_file.rs`). Keys are sorted, to be easy to merge:

```json
{
  "version": 1,
  "tags": { "0b1e…": { "name": "À relire", "color": "orange" } },
  "entries": { "Chapitres/01.md": { "tags": ["0b1e…"], "rank": "i" } }
}
```

`rank` is the place of an entry in its folder: 1 to 64 characters of `0-9a-z`, the last one not a `0`, compared as texts. Between two ranks there is always another one, so moving an entry changes only its own, and two computers rarely change the same line. Version 0.1.0 ignores this field and keeps it, moves included, so `version` is still 1: an entry that 0.1.0 moved to another folder has a rank that means nothing there, which only gives it a place.

`settings.json`, in the configuration folder of the application (`settings.rs`): the settings, and the folders of the recent projects, which the page never gets. When it cannot be read, a copy is kept and the application starts with the default settings.

A field that an older version can ignore does not change `version`. Another change does, and the application then reads the older versions too.

## Security

Any script of the page can call any command, so a command never trusts the page: it takes no absolute path, no program and no address. See [security.md](security.md) before a new command or a new argument.

## For the next tasks

A task fills in the functions of its domain. The `setup` function of `projects.rs` and `llm.rs` is where it puts its state (`app.manage`) and its plugins, so that `lib.rs` does not change. `Cargo.toml` has a place for the crates of each domain. A domain that grows can become a folder.

Not to change without amending the contract, in its own commit: `commands.rs`, `ipc.rs`, the public types of the domains, `src/backend/backend.ts`, the generated files, and the rules above.

### T08: projects and files

Done: [disk.md](disk.md) says how, and what the other domains use of it.

### T09: the interface

- **Use** the property `backend` of `sc-app`, and give it to the components that need it, as a property. Never import `tauri.ts` or the simulation in a component.
- A test gives `createSimulation()`, whose `controls` play the user, the disk and the failures. `npm start` has the same one, with the sample project.
- `settings.write` saves the preferences and `errorText` says an error.
- **Do not change** `src/backend/`. The colors of the tags (`TagColor`) are roles to add to the palette with T12.

### T16: the LLMs

Done: [llm.md](llm.md) says how each program is found and run, and what it is not allowed to do. `Provider` has no model: a choice of model is an amendment of the contract.

### T13: git

Done: [git.md](git.md) says how git is run, what a synchronisation does step by step, and what it does not do.

**T14** is done: the interface, now the plugin [GitHub](plugins.md#github). What it relies on, and the next tasks can use:

- It saves the open documents before `git.sync`, `git.resolve` and the reading of a conflict, then follows `project-changed`.
- When `resolve` leaves `conflicts` empty, it calls `sync` again by itself: this ends the merge.
- `git.otherVersion` (GIT-8) gives the text of the other side; "keep both" is `documents.create` beside the document, then `resolve` with `mine`.
- There is no way to cancel a synchronisation or a clone but to close the project or the application.
