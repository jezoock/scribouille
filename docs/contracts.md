# Contract between the shell and the interface

What the page can ask to Rust, and what both sides can rely on. The signatures are not copied here: `src-tauri/src/commands.rs` has the 30 commands with what each one does, `src/backend/generated.ts` the same in TypeScript. This page has the rules they do not show.

## Where things are

| What                                            | Where                                                                                 |
| ----------------------------------------------- | ------------------------------------------------------------------------------------- |
| The list of commands, the source of truth       | `src-tauri/src/commands.rs`                                                           |
| Their types and their code, one file per domain | `projects.rs`, `documents.rs`, `tags.rs`, `llm/`, `git/`, `settings.rs`, `closing.rs` |
| Paths, errors, `.scribouille/project.json`      | `path.rs`, `error.rs`, `project_file.rs`                                              |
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
- **PRJ-3** Opening a project writes nothing in it. `.scribouille/` is created with the first tag.
- **PRJ-4** The recent projects are listed the last one first, once each. The id of a folder never changes.
- **PRJ-5** `lastProject` is the project that was open last, and null once the user has closed it.
- **PRJ-6** `project_create` takes a name, a path of one segment, and never uses a folder that exists.
- **PRJ-7** `project-changed` tells what another application changed, and what a synchronisation did. The commands of the page are not told. A listener that was stopped gets nothing more.

### Documents

- **DOC-1** Every path is an `EntryPath`: see [Paths](#paths). Another one is refused (`invalidPath`) before anything is done.
- **DOC-2** The tree has the folders and the files, without the hidden ones (a name that starts with a dot). The type of a file comes from its extension, in the only list there is: `DocumentType::EXTENSIONS`. A file without a type is shown and cannot be opened.
- **DOC-3** The page gets a text without byte order mark, with `\n` at the end of its lines. Writing the same text leaves the file as it is, to the byte.
- **DOC-4** A write gives the file its own byte order mark and ends of lines back. A file that ended with a newline still does; a file that did not still does not, whatever the text ends with. The format is the one of the revision `base`, so it survives a save of an empty document. A file that mixes both ends of lines gets the one it has most, when its text changes.
- **DOC-5** A write starts from a revision. When the file is no longer the one of this revision, the write is a `conflict`, or `notFound` when the file is gone, and nothing is written. There is no forced write: read again, then write.
- **DOC-6** A revision stands for the bytes of the file, not for its date or its path: the same bytes are the same revision, also after a move. Its content is private to the backend.
- **DOC-7** A document that is not UTF-8 is refused (`notUtf8`), and what has no type is `notEditable`. Neither is ever written.
- **DOC-8** A creation never replaces anything, and its folder must exist. A new document has `\n`, no byte order mark, and a final newline unless it is empty.
- **DOC-9** A move never replaces anything, except to change the case of the same name. It takes a folder with all it holds, and not into itself (`invalidPath`).
- **DOC-10** `entry_trash` uses the trash of the system. Without one, it fails (`trashUnavailable`) and deletes nothing.
- **DOC-11** A file of more than 100 MiB is not read (`tooLarge`), nor written: a document, or `project.json`. The application could not show it, and one from elsewhere could take all the memory.

### Tags

- **TAG-1** The tags are listed by name. `tag_assign` replaces the tags of an entry; an empty list removes them.
- **TAG-2** The name of a tag has no space around it and is not taken, in any case (`tagExists`). When another hand gave one name to two tags, each one can keep it and still change its color. Its id is made by the backend and never changes.
- **TAG-3** The tags belong to a path. They follow what the page moves, with those of all a folder holds, and go away with what it sends to the trash. Read them again after both.
- **TAG-4** What another application moves or removes leaves its tags at the old path: they come back with the entry, for example after a change of branch.
- **TAG-5** `project.json` keeps the fields that the application does not know.
- **TAG-6** A `project.json` that is not valid (`projectFileInvalid`) or from a newer version (`projectFileTooRecent`) is never replaced. The documents can still be read and written; moving or trashing an entry fails, since its tags could not follow.
- **TAG-7** A change of `project.json` by another hand has `tags: true`, and is not in `paths`.

### LLM

- **LLM-1** `llm_providers` lists every provider, available or not, in the order of `ProviderId`.
- **LLM-2** A run sends any number of `output`, then `done`, `cancelled` or `failed`, once. The text of `done` is the one to use: the pieces show the progress.
- **LLM-3** `llm_cancel` ends the run with `cancelled`, and its process with it. Cancelling a run that has ended or never existed does nothing.
- **LLM-4** One run at a time (`llmBusy`).
- **LLM-5** A run that started never rejects: it ends with `failed` and a typed error.
- **LLM-6** A run that cannot start rejects (`llmUnavailable`), and sends no event.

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

- **SET-1** `settings_write` changes the `preferences` only: the theme, the size and the font of the text, and the program of the reviews. A size or a font that is not in the file is the default one.
- **SET-2** The custom command changes only through `settings_choose_command`, once the user has chosen the program and accepted the whole command. It is then the program of the reviews (`preferences.provider`), in the same write. When the user gives up, or when it fails, nothing changes. See [the custom command](#the-custom-command).

### Window

- **WIN-1** The user closes the window, or quits: nothing closes yet. The page is asked (`close-requested`), saves everything, and answers with `window_close`. The window closes when `saved` is true.
- **WIN-2** When `saved` is false, or when the page has not answered after 5 seconds, the user chooses in a native dialog: try again, close without saving, or go back to the text. So the user is never trapped, and never loses a text without being told.
- **WIN-3** `window_close` does nothing when the user is not closing the window: a script of the page cannot close it.

The system does not wait for the application at the end of the session, nor when it is quit from the Dock of macOS: see `closing.rs`. What was typed since the last autosave may then be lost.

## The life of a document

What `sc-editor` does with these commands, for each open document ([editor.md](editor.md)):

1. **Read**: keep the text and its `revision`. The document is saved.
2. **Edit**: the document is to be saved.
3. **Autosave**: after a pause, `document_write` with the last revision; the answer is the next one. One write at a time for a document: a change made in between waits for the next one. Save before closing a tab, a project or the window, and before a synchronisation.
4. **Failure**: the text stays in the editor, still to be saved. Never close the tab.
5. **Conflict**, from a write: stop the autosave of this document and let the user choose. _Keep mine_: read again, then write the text with this new revision. _Take theirs_: read again and replace the text. _Keep both_: `document_create` under another name.
6. **Change on the disk** (`project-changed` with the path, a folder above it, or no path at all): read again. The same revision: nothing to do. Another one: replace the text when everything was saved, else it is a conflict. `notFound`: keep the text, and offer to create the document again.
7. **Move**, from the application: save, move, then go on with the new path and the same revision. The type may change with the extension.

## Files

`.scribouille/project.json`, versioned with the project (`project_file.rs`). Keys are sorted, to be easy to merge:

```json
{
  "version": 1,
  "tags": { "0b1e…": { "name": "À relire", "color": "orange" } },
  "entries": { "Chapitres/01.md": { "tags": ["0b1e…"] } }
}
```

`settings.json`, in the configuration folder of the application (`settings.rs`): the settings, and the folders of the recent projects, which the page never gets. When it cannot be read, a copy is kept and the application starts with the default settings.

A field that an older version can ignore does not change `version`. Another change does, and the application then reads the older versions too.

## Security

**Any script of the page can call any command**, and the page has code of three libraries. So a command never trusts the page.

- Nothing can be called without a permission in `capabilities/default.json`, which lists the commands one by one, and none of the permissions of Tauri except listening to events. The player is the exception: see [Music](#music). A test calls every command, and some that are not listed.
- The page never sends an absolute path, a program or its arguments, or the address of a repository. Folders come from native dialogs, documents are `EntryPath`s in the open project, an LLM is a `ProviderId`, a repository is `owner/name`.
- What would let a script send the texts elsewhere or run something needs a native confirmation: `git_link`, `settings_choose_command`. The system makes the action the default button, and gives no choice, so `projects::confirm` asks again when it is accepted in less than a second: an Enter meant for the text accepts nothing.
- A project that comes from elsewhere has its own `.git/config`, which can name programs to run or another server: it is read before git works there, and only what is known to be harmless is accepted (GIT-3).
- The content security policy has no remote origin: only this computer, for the IPC and for the music (`media-src`). A Rust test has the list.

What remains possible for a script of the page, and is accepted: to read, change and send to the trash the documents of the open project, to open a recent project, to run an installed LLM, and to synchronise a project with the repository that the user has accepted. With the player, also to play a file that the user has already chosen, to change its playlist, and to open one of its dialogs. This is why the player has no addon: one would be such a script, written by someone else.

### Music

The commands of mPlay3r are those of its Tauri plugin (`tauri-plugin-mplay3r`), not of `commands.rs`. The capability has `mplay3r:allow-player`, the permission of its eight commands, and not `mplay3r:default`, which a new version could widen. Sharing on the local network (`allow-lan-sharing`) and writing the tags of MP3 files (`allow-write-tags`) are not given, and a test checks that they are refused.

Two of these commands go against the rule that the page never sends a path. They are accepted for what the plugin does with it:

- `resolve_audio_paths` takes absolute paths, to find the playlist again at the next start. It opens a file only when it is in the list of those that the user chose in a native dialog, or that a playlist chosen there cites, and only with an audio extension (`mp3`, `flac`, `wav`, `ogg`, `oga`, `opus`, `m4a`, `aac`, `webm`). The others are left out of the answer, whether they exist or not. The page cannot write this list (`mplay3r/authorized-paths.json`).
- `save_persisted_state` writes a text of the page in one file, `mplay3r/state.json`. It names no file. When the text has a path that the user never chose, the plugin marks it, and the next start takes no authorization from it.

The others take no path. `pick_audio_files`, `pick_audio_folder` and `pick_playlist_file` open a native dialog, and `save_playlist_file` writes what the page gives where the user says: the page only proposes a name, without a folder. `get_app_info` gives the folder of the data of the player, which is a real path; `load_persisted_state` those of the tracks. This is more than the page knows elsewhere, and only about the music.

A file is then played by its address, which gives nothing but the files opened since the start. On Linux, it is a server that only listens to `127.0.0.1`, with a new secret in its address at each start, which is not written on the disk.

### Paths

`EntryPath` (`path.rs`) refuses, on every system: an empty path or segment, `.` and `..`, an absolute path, a drive, `\`, control characters, the names that Windows reserves (`nul.md`), and any name that starts with a dot, which the tree does not show. So the page cannot reach `.git` or `.scribouille`, even written in another way (`.GIT`, `GIT~1`), nor put in `.github/workflows` a file that the user would send to GitHub without seeing it. On Windows, also `< > : " | ? *` and a final dot or space. `test/contract/paths.json` has the cases, for Rust and the simulation.

A path that is allowed can still go through a link. The rules for the disk, which T08 applies:

- Links are not listed in the tree.
- Before any access, resolve the real path of the entry, or of its folder when the entry is to be created. Outside the real folder of the project, or in a hidden folder of it (`GITHUB~1` is `.github` on Windows): `outsideProject`.
- A move or a trash acts on the link itself, never on what it points to.
- A file whose name is not an `EntryPath` is left out of the tree.

### The custom command

1. The page calls `settings_choose_command` with the arguments the user typed. It never names a program.
2. Rust opens a native dialog where the user chooses the program.
3. Rust shows, in a native question, the whole path of the program and each argument, with its number, on its own line.
4. Accepted, the command is saved in `settings.json`. A run starts this program with these arguments, without a shell, and the text on its standard input.

What the question shows is what runs:

- Control and direction characters, and those that are drawn as nothing, become their code (`[U+202E]`). The spaces that could be missed become `␣`. An empty argument is `(vide)`.
- A line of more than 60 characters is folded, and what follows starts with `↳`: a system may let a long word leave the screen.
- What does not hold in 20 lines, path included, is refused (`invalidArgument`), and so is an argument with a null character or an end of line. This is checked before the first dialog, then again with the path.
- The default button is the one that accepts: the native dialogs give no choice. What protects from an Enter meant for something else is the second question of `projects::confirm`.

Also:

- `notAProgram`: what the user chose cannot be started, or its path is not UTF-8 and could not be written in the settings. A program is an absolute path to a file, executable on macOS and Linux, and `.exe`, `.com`, `.cmd` or `.bat` on Windows. For the last two, the standard library of Rust escapes the arguments for `cmd.exe`, and refuses to start when it cannot.
- A second call while the user is asked gives null, and opens nothing.
- On macOS, the dialog gives the target of a link. When a known folder of programs ([llm.md](llm.md#finding-them)) has a link of the same name to the same file, this link is what is shown and saved: the target of a Homebrew program has its version in its path, and goes away with the next update. A link of another name is not looked for.
- When the program is gone, `llm_providers` says that `custom` is not available. The command stays in the settings: it works again when the program comes back.
- The file itself can change after the question: only its path is accepted, as for any program.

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

**T14** is done: the interface (`sc-github`, see architecture.md). What it relies on, and the next tasks can use:

- It saves the open documents before `git.sync`, `git.resolve` and the reading of a conflict, then follows `project-changed`.
- When `resolve` leaves `conflicts` empty, it calls `sync` again by itself: this ends the merge.
- `git.otherVersion` (GIT-8) gives the text of the other side; "keep both" is `documents.create` beside the document, then `resolve` with `mine`.
- There is no way to cancel a synchronisation or a clone but to close the project or the application.
