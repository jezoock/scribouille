# Security

Who may attack a writer through the application, what protects, and what does not. The rules are tests: `cargo test` has the hostile projects, repositories and arguments, with the number of their rule in [contracts.md](contracts.md).

| Who                                                 | What stops them                                                                                                                                                                                                      | Where                                                                          |
| --------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| A folder received from someone else                 | Links are never followed out of the project, its `project.json` is checked, a file over 100 MiB is not read, a pipe or a device is not opened                                                                        | `disk.rs`, `project_file.rs`, [disk.md](disk.md)                               |
| Its `.git`                                          | Its settings are read before git works there, and only the harmless ones are accepted. A repository with links inside, or whose objects are elsewhere, is refused. A merge that waits is only believed with real ids | `git/safety.rs`, `git/repository.rs`, [git.md](git.md#a-folder-from-elsewhere) |
| What a repository sends                             | Git itself refuses `..`, `.git` and its other writings; what it makes is then written with the rules of the disk                                                                                                     | `git/sync.rs`                                                                  |
| A document                                          | A link is a text: a click opens nothing, `javascript:` is refused. A picture from the network is not loaded. Pasted HTML goes through the formats of the editor                                                      | k-meleon, the policy below                                                     |
| The answer of an LLM, or an instruction in a text   | The programs run without a tool, in an empty folder. The answer is a text, that the user reads and accepts before it is written                                                                                      | `llm/`, [llm.md](llm.md), [proposals.md](proposals.md)                         |
| Who reads the files of the user                     | The keys of the online services are in the Credential Manager of Windows, and nowhere else. A program of the user can still ask for them, see [below](#the-keys-of-the-online-services)                              | `llm/online/keychain.rs`                                                       |
| A program with the name of ours in a project        | Programs are only looked for in the absolute folders of `PATH` and in known ones, never in the current folder. The path found is the one that is started, without a shell                                            | `machine.rs`, `process.rs`                                                     |
| A script that runs in the page in spite of the rest | The list below. It cannot leave the page, open a window, nor reach the network                                                                                                                                       | `capabilities/default.json`, `page.rs`, the policy of `tauri.conf.json`        |
| Who changes the catalogue, on GitHub or on its way  | The catalogue and each plugin are signed by the owner, whose key is not on GitHub. The number of the catalogue only grows, and a plugin is never replaced by an older one                                            | `plugins/change.rs`, [plugins.md](plugins.md#installing-updating-removing)     |
| A plugin, or a program that writes in their folder  | Only what a key of the application signed runs, and each file is checked again when the page gets it. A release has no key yet                                                                                       | `plugins/`, [plugins.md](plugins.md#trust)                                     |
| Another account of the computer                     | The folder of the settings and the working folder of a run are only for the user (macOS and Linux; Windows does it for the folders of the user)                                                                      | `settings.rs`, `llm/run.rs`                                                    |

The application connects to nothing by itself: git, for a clone or a synchronisation that the user starts with the plugin GitHub (without it, `git` is never run), the program or the online service of a review, and [the catalogue of the plugins](#where-it-connects) are what uses the network. Nothing is logged. The credentials of GitHub stay with git: the application never asks, sees nor shows them, and an address is shown without what it could hold before its `@`.

## The page

**Any script of the page can call any command**, and the page has code of three libraries. So a command never trusts the page.

- Nothing can be called without a permission in `capabilities/default.json`, which lists the commands one by one, and none of the permissions of Tauri except listening to events. The player is the exception: see [Music](#music). A test calls every command, and some that are not listed.
- The page never sends an absolute path, a program or its arguments, or the address of a repository. Folders come from native dialogs, documents are `EntryPath`s in the open project, an LLM is a `ProviderId`, its model is one of the list that the service gave, a repository is `owner/name`.
- What would let a script send the texts elsewhere or run something needs a native confirmation: `git_link`, `llm_choose_command`, `llm_save_key`. The system makes the action the default button, and gives no choice, so `projects::confirm` asks again when it is accepted in less than a second: an Enter meant for the text accepts nothing.
- A project that comes from elsewhere has its own `.git/config`, which can name programs to run or another server: it is read before git works there, and only what is known to be harmless is accepted (GIT-3).
- The content security policy has no remote origin: only this computer, for the IPC and for the music (`media-src`). A Rust test has the list.
- A plugin that runs is a script of the page like the others, so only the owner signs them. Its files are `.js` and `.css` of an exact list. `worker-src` and `frame-src` are `'none'`: the policy of the page does not follow them, and a file of a plugin would reach the network through one.
- The commands of a domain that no plugin asks for are refused (`asleep`). Without a plugin that reviews, no script can run an LLM, nor ask for a custom command; without the one of GitHub, none can synchronise a project: see [Native code that sleeps](plugins.md#native-code-that-sleeps).
- The page never goes elsewhere: `page.rs` refuses any address but its own. The policy does not cover this case, and an address can carry a text.

What remains possible for such a script, and is accepted: to read, change and send to the trash the documents of the open project, to install, turn off or remove a plugin of the catalogue, which the owner has signed, to open a recent project, to run an installed LLM, or an online service with the key that the user gave, to change its model or remove its key, and to synchronise a project with the repository that the user has accepted. With the player, also to play a file that the user has already chosen, to change its playlist, and to open one of its dialogs. This is why the player has no addon: one would be such a script, written by someone else.

## Where it connects

The application makes requests itself in two places, and only when the user asks: `plugins/download.rs` for the plugins, and `llm/online/request.rs` for a review by an online service. Both take the client of `network.rs`: HTTPS only, with the certificates of the system, a redirect is an error, a proxy given by the variables of the system is used, no cookie, and 15 s to connect.

### The plugins

When the user opens the catalogue of the plugins, installs or updates one.

- **One host, one folder**: `https://raw.githubusercontent.com/jezoock/scribouille/main/catalogue/`, a constant of Rust. What follows is made of the id, the version and the paths of files that Rust has checked. The page never gives an address.
- **It says nothing of the user**: a `GET` with the name of the application. GitHub sees the address of the computer, and which plugin is asked.
- **What comes is bounded**: 1 MiB for the catalogue, the sizes of the rules for a plugin, and 20 s for a file, with one more for each 50 kB that it may have. Nothing is used before its signature or its SHA-256 is checked.

### The online services

When the user saves a key, asks for the models again, or starts a review.

- **Three hosts**: `api.anthropic.com`, `api.openai.com` and `api.mistral.ai`, constants of Rust. The page gives the id of a service and of a model, and never an address nor a header.
- **What is sent**: the key, the model, our instruction and the text to review. Nothing says who the user is or what the project is, but the service knows the account of the key.
- **What comes is bounded**, and is a text as the answer of a program: [llm.md](llm.md#the-online-services).

## The keys of the online services

1. The page calls `llm_save_key` with the service and the text that the user typed.
2. Rust removes what is around it, and refuses what cannot be in a header.
3. A native question names the service, and says that the texts go to it and that the account of the key pays. **Who has the account can see what it gets**: a script that could save a key of its own would read the texts of the next reviews. This is what the question is for, so it asks to accept only after giving a key oneself.
4. Accepted, Rust asks the service for its models. When it answers, the key goes to the Credential Manager of Windows, under `scribouille/` and the id of the service, for this user and this computer.

Then:

- No command gives the key back, and no error, no debug form of a type and no log has it. It is not in `settings.json`, nor in the environment of a program. What a service says of a key it refuses is not shown, since it may repeat a part of it.
- The page has the key while the user types it, and a script of the page could read it there. The field is emptied as soon as it is sent.
- Removing a key asks nothing. A model that was chosen goes with it, so a key that comes later cannot take over the reviews without a new choice.
- **Another program of the user can read it**, as all that the Credential Manager keeps: it protects from the other accounts, and from a copy of the files.
- There is no keychain on macOS and Linux yet: the services are not available there, and a key is never written in a file.

## Paths

`EntryPath` (`path.rs`) refuses, on every system: an empty path or segment, `.` and `..`, an absolute path, a drive, `\`, control characters, the names that Windows reserves (`nul.md`), and any name that starts with a dot, which the tree does not show. So the page cannot reach `.git` or `.scribouille`, even written in another way (`.GIT`, `GIT~1`), nor put in `.github/workflows` a file that the user would send to GitHub without seeing it. On Windows, also `< > : " | ? *` and a final dot or space. `test/contract/paths.json` has the cases, for Rust and the simulation.

A path that is allowed can still go through a link. The rules for the disk, which T08 applies:

- Links are not listed in the tree.
- Before any access, resolve the real path of the entry, or of its folder when the entry is to be created. Outside the real folder of the project, or in a hidden folder of it (`GITHUB~1` is `.github` on Windows): `outsideProject`.
- A move or a trash acts on the link itself, never on what it points to.
- A file whose name is not an `EntryPath` is left out of the tree.

## The custom command

1. The page calls `llm_choose_command` with the arguments the user typed. It never names a program.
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

## Music

The commands of mPlay3r are those of its Tauri plugin (`tauri-plugin-mplay3r`), not of `commands.rs`. They are refused (`asleep`) unless a plugin that is ready asks for `music`: see [Native code that sleeps](plugins.md#native-code-that-sleeps). The capability has `mplay3r:allow-player`, the permission of its eight commands, and not `mplay3r:default`, which a new version could widen. Sharing on the local network (`allow-lan-sharing`) and writing the tags of MP3 files (`allow-write-tags`) are not given, and a test checks that they are refused.

Two of these commands go against the rule that the page never sends a path. They are accepted for what the plugin does with it:

- `resolve_audio_paths` takes absolute paths, to find the playlist again at the next start. It opens a file only when it is in the list of those that the user chose in a native dialog, or that a playlist chosen there cites, and only with an audio extension (`mp3`, `flac`, `wav`, `ogg`, `oga`, `opus`, `m4a`, `aac`, `webm`). The others are left out of the answer, whether they exist or not. The page cannot write this list (`mplay3r/authorized-paths.json`).
- `save_persisted_state` writes a text of the page in one file, `mplay3r/state.json`. It names no file. When the text has a path that the user never chose, the plugin marks it, and the next start takes no authorization from it.

The others take no path. `pick_audio_files`, `pick_audio_folder` and `pick_playlist_file` open a native dialog, and `save_playlist_file` writes what the page gives where the user says: the page only proposes a name, without a folder. `get_app_info` gives the folder of the data of the player, which is a real path; `load_persisted_state` those of the tracks. This is more than the page knows elsewhere, and only about the music.

A file is then played by its address, which gives nothing but the files opened since the start. On Linux, it is a server that only listens to `127.0.0.1`, with a new secret in its address at each start, which is not written on the disk.

**The crate is in the application, with or without the plugin of the music**, and does a few things at each start, that only mPlay3r could put off:

- it reads `mplay3r/authorized-paths.json` and `mplay3r/state.json`, and writes the first one when it is not there;
- it registers the address `mplay3r:`, and starts its server on Linux. While its commands sleep, no file is opened, so both have nothing to give. When the plugin is turned off, the files opened since the start keep their address until the application ends.

## Known limits

- **Another program of the user**, running with the same rights, can replace a folder by a link between the check and the write. A folder that was only received cannot: nothing runs in it. Such a program can also turn a plugin off, put back an older version that was signed, or make the application accept an older catalogue: `installed.json` is not signed.
- **The network from a script of the page**: the policy has no word for WebRTC nor for the names that a browser looks up in advance, and `media-src` lets a script call a server of this computer. Neither gives an answer to read, but the first two could carry a few words out. Chromium, and so the application on Windows, also opens a connection for a frame that the policy refuses. It sends nothing through it, but the name of a server can carry words too.
- **The programs of the reviews** do what their version does. The options are checked for the versions of [llm.md](llm.md), and a later one could ignore them. What the service does with a text is between the user and it.
- **Git LFS**, when the user has installed it, follows the address of the `.lfsconfig` of a repository: a synchronisation can then ask files to a server that is not GitHub. It sends no text.
- **A repository on GitHub already in the `.git` of a received folder** is not confirmed in a native question, since GitHub is the only host: its name is in the strip of the plugin GitHub, and nothing is sent before the user asks. Read it before the first synchronisation.
- **The settings are not encrypted**: the page says not to put a password in the arguments of the custom command.
- **The music**: mPlay3r decodes the files with the web view of the system, whose updates are those of the system.

## Before a release

How to make one is in [architecture.md](architecture.md#releases).

`npm audit`, and `cargo audit` in `src-tauri` (`cargo install cargo-audit`). `strace -f -e trace=connect` on the application, without a synchronisation, a review nor the catalogue, shows nothing but `127.0.0.1`.
