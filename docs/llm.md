# The LLM programs

How `src-tauri/src/llm/` finds and runs the programs. Without a plugin that asks for `llm`, as [the review](proposals.md) does, all of it sleeps. The rules seen from the page are in [contracts.md](contracts.md) (LLM-1 to LLM-8).

| File          | What                                                                                     |
| ------------- | ---------------------------------------------------------------------------------------- |
| `programs.rs` | The options and the environment of each one                                              |
| `prompt.rs`   | Every prompt, and the guards of the text                                                 |
| `events.rs`   | What each program writes: a flow of JSON lines, or the answer itself                     |
| `answer.rs`   | From the answer to the text of the document                                              |
| `failure.rs`  | The line that says why a program failed, without the secrets                             |
| `choice.rs`   | What the user chose, in `settings.json`: the program, and the custom command             |
| `samples/`    | For the tests: a flow of events per program, and the small program that plays their role |

The programs are found by `machine.rs`, and run by `process.rs`: their pipes, their time-out, their end and the end of those they started. Git uses both.

## Finding them

An application started from the Finder, the Dock or a menu does not have the `PATH` of the terminal. Asking the shell for it would run the configuration of the user, which can be slow, ask a question or open something. So nothing is started: the application looks for the files in its own `PATH`, then in the folders where Homebrew, npm (`prefix` of `~/.npmrc` included), nvm, fnm, Volta, asdf, mise, nodenv, pnpm, Bun, Scoop, WinGet and the installers of the programs put them. On Windows, `name.exe`, then the `name.cmd` of npm.

A program in any other folder is not found: the custom command, which has a whole path, is for it. The `PATH` that a program gets has its own folder first, then all of these, since many are scripts that need the `node` next to them.

## Running them

- No shell and no window. The arguments are constants; the instruction and the text are on the standard input.
- The working folder is new, empty (but for the agent and the settings that Antigravity reads) and removed at the end. It is in the cache folder of the application rather than in `/tmp`, where others can write: some programs read files of the parent folders.
- The environment has only what `programs.rs` lists: the system, the network, and the account of this program. The custom command gets all of it, as in a terminal.
- A run ends with the process and those it started: a process group on macOS and Linux, a job object on Windows. A process that leaves its group on macOS or Linux escapes. If the application crashes there, a program goes on until it writes.
- `llmTimedOut` after 10 minutes without anything on the standard output: Codex, and the models that think, are silent until their answer is whole.
- A text of more than 8 MB (190 KB for Antigravity) is refused, and an answer of more than 16 MB is stopped.

## The text is data

`prompt.rs` puts the text between two lines of a tag that is nowhere in it, and says that nothing in it is to be obeyed. This is not a guarantee, so the programs also get no tool. Some give a meaning to characters of the prompt itself: `@path` (Claude Code, Antigravity), `$skill` (Codex), the path of an image (Ollama, which reads the file and removes the path). Claude Code has an option against it; for the others, an invisible character cuts them, and is removed from the answer.

## Options

Checked in the code or the documentation of these versions, without running a model.

### Claude Code 2.1.357

At least 2.1.169, for `--safe-mode`.

| Option                                                                        | What it guarantees                                        |
| ----------------------------------------------------------------------------- | --------------------------------------------------------- |
| `--print --output-format stream-json --verbose --include-partial-messages`    | No question, the answer piece by piece                    |
| `--tools ""`, `--permission-mode dontAsk`                                     | No tool: no file, no command, no network                  |
| `--strict-mcp-config`, `--safe-mode`, `--disable-slash-commands`              | No MCP server, `CLAUDE.md`, skill, plugin, hook nor agent |
| `--no-session-persistence`                                                    | No session on the disk                                    |
| `--system-prompt`                                                             | Ours in the place of the one of the program               |
| `CLAUDE_CODE_DISABLE_ATTACHMENTS`                                             | `@path` in the text stays a text                          |
| `CLAUDE_CODE_DISABLE_AUTO_MEMORY`, `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` | No memory, no update, no report                           |

Cannot be turned off: the policy and the hooks of an organization. `--bare` would remove more, but also the account of a subscription.

### Codex 0.180.0

| Option                                                                 | What it guarantees                                                             |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| `exec --json -`                                                        | No question, the prompt on the standard input, events                          |
| `--ephemeral`                                                          | No session on the disk                                                         |
| `--ignore-user-config --ignore-rules`                                  | No `config.toml`: no MCP server, no rule                                       |
| `CODEX_EXEC_SERVER_URL=none`                                           | No place to run a command or to read a file, `AGENTS.md` of a project included |
| `--sandbox read-only`, `-c features.…=false`, `-c web_search=disabled` | No command, image, agent, application, plugin, hook nor search                 |
| `-c skills.include_instructions=false`                                 | The skills are not listed to the model                                         |

- Cannot be turned off: `AGENTS.md` of the folder of Codex (`~/.codex`), and the declaration of a few tools without effect.
- The model and the provider of `config.toml` are ignored too, and so is an account kept in the keyring by `cli_auth_credentials_store`: set `CODEX_API_KEY`, or use the custom command.
- The answer comes whole: there is no piece before the end.
- `--disable name` stops a version that does not know the name; `-c features.name=false` does not.
- `-c web_search=disabled` is said to be deprecated for `--web-search disabled`, on the standard error. It does the same in 0.180.0: the tool is not declared to the model. 0.141.0 does not know the new option, and would not start.
- From 0.160, the tools of the agents are declared in spite of `features.multi_agent=false`. An agent has the same tools without effect: it can only cost more. `-c agents.enabled=false` removes them, but 0.141.0 does not start with it.

Checked with a server on this computer in the place of the model (`-c openai_base_url=…`), which answers by calling the tools: `apply_patch` writes nothing, in the working folder or elsewhere, and a script reads nothing.

### Antigravity CLI 1.6.4

At least 1.5.8, for a file of settings in `--settings` on Windows.

The prompt is one event on the standard input, whose end closes the session: `{"event":"user","message":{"content":"…"}}`.

| Option                                                                        | What it guarantees                                                                                         |
| ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| `--input-format stream-json --output-format stream-json`                      | No question, the prompt on the standard input, the answer piece by piece                                   |
| `--agent scribouille` (`.agents/agents/scribouille.md`)                       | Our instructions in the place of those of the program and of the rules of the user (`GEMINI.md`…)          |
| `tools: []`, `excludeDefaultComponents: true` of this agent                   | No tool for a file, a command, the network, an MCP server or another agent                                 |
| `--settings settings.json`: `toolPermission`, `permissions.deny`, `agentMode` | The same, refused once more. These settings are for the run, and the account and the model stay the user's |
| `--disable-slash-commands`                                                    | No command nor skill in the text                                                                           |
| `AGY_CLI_DISABLE_AUTO_UPDATE`                                                 | No update                                                                                                  |

- Cannot be turned off: the conversation, **text included**, is kept in `~/.gemini/antigravity-cli`, without a limit of time. `agy conversations clean` removes it from `conversations`, but leaves its transcript in `brain`.
- Cannot be turned off either: the hooks and the MCP servers of the user (`~/.gemini/config`) are started. The model does not see these servers, and gets nothing from them.
- The program adds the date and the name of the model to the prompt, and an end of line to the answer.
- `manage_task` stays declared to the model: it lists and stops the commands that the agent started, and there is none.
- A message of more than 192,000 bytes is cut without a word, whatever the model, and the answer would lose the end of the text. This is why our limit is lower for this program.
- After an overload or a quota, the program tries again for about two minutes, without a word, before it says why.

Checked with a server on this computer in the place of the model (`GOOGLE_GEMINI_BASE_URL`, and `"modelProvider": "gemini"` in the settings of a user made for this), which answers by calling the tools: a command, a file to read or to write, an address and another agent are all refused, as tools that do not exist. `@path` of the text stays a text.

### Ollama (source of 2026-12-22, `4594b8a`)

`ollama list`, `ollama show <model>`, then `ollama run --nowordwrap --hidethinking <model>`, with `OLLAMA_NOHISTORY`.

- The model is the first of the list (the last one changed) that is on this machine and writes. The models of the servers of Ollama, which have no size in the list, are skipped: the text would leave the machine.
- On macOS and Windows, the program starts the server when it is not running. On Linux it fails and says so. On Windows, a server started this way ends with the run.

### The custom command

The program and the arguments that the user accepted, the prompt on the standard input, and the answer, without anything else, on the standard output. It is available when the file is there and can be started. The user sets it in the settings: see [security.md](security.md#the-custom-command).

The prompt is the instruction and the text, in UTF-8. The answer is the whole text that takes the place of the one it got, in UTF-8. An exit code other than 0 is a failure, whose reason is taken from the standard error. The working folder is an empty one, so a relative path in an argument leads nowhere.

## Without an account

The run fails with `llmSignedOut`, and the page says what to type in a terminal. Seen with the programs themselves, without an account (2026-12-26):

| Program               | What says it                                                                                                                                        |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Claude Code 2.1.358   | The result is an error, "Not logged in · Please run /login". A key that is not valid ends with the same words                                       |
| Codex 0.180.0         | Status 1, and "Not logged in. Run `codex login` or set CODEX_API_KEY." on the standard error                                                        |
| Antigravity CLI 1.6.4 | Status 1, "authentication failed or timed out" in the result, and "authentication required. Run 'agy' to log in, then retry." on the standard error |

`agy login` signs in without opening a session. A key (`GEMINI_API_KEY`) is only used with `"modelProvider": "gemini"` in the settings of the user, and one that is only in the environment of a terminal is not in the one of an application started from the desktop.

## Checking a new version

`cargo test llm` covers all but the programs themselves. After a change of theirs: read `--help` for the options above, then run each action once on a French text that has a `"quote"`, `$name`, `@/etc/hosts` and `/a/image.png`.
