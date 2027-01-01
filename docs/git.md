# Git

How `src-tauri/src/git/` keeps the rules GIT of [contracts.md](contracts.md), with the `git` and the accounts of the computer. What the user sees is the plugin [GitHub](plugins.md#github): without it, every command of this page is refused (`asleep`), so git never runs, and the `.git` of a project that is linked stays as it is, a merge that waits included.

| File            | What                                                                       |
| --------------- | -------------------------------------------------------------------------- |
| `mod.rs`        | The commands, and what is in progress                                      |
| `program.rs`    | Finding git, its options and its environment, what its failures mean       |
| `safety.rs`     | What the configuration of a folder may say, and the addresses of GitHub    |
| `repository.rs` | `.git`: its branch, its trees, its index, its commits                      |
| `sync.rs`       | A synchronisation, and the merge that waits                                |
| `merge.rs`      | Two versions of a project put together, in the repository only             |
| `write.rs`      | What a merge changes in the folder                                         |
| `tests.rs`      | Two computers with the real git, and repositories on the disk for a remote |

## Running git

**Git 2.38** (October 2022) or later, for `git merge-tree --write-tree`. It is found as the LLM programs are, without starting a shell. On macOS, `/usr/bin/git` opens an installer when the developer tools are missing: the application uses the program behind it, and says that git is missing when there is none.

- Only the plumbing of git changes something: `commit-tree`, `update-index`, `merge-tree`, `update-ref`… It runs no hook, signs nothing, and does not depend on what the user prefers. `OPTIONS` replaces the rest.
- `GIT_DIR` and `GIT_WORK_TREE` are always given: git never finds the repository of a parent folder.
- The output is read with `-z` and `--porcelain`, and the messages in `LC_ALL=C`.
- No question in a terminal (`GIT_TERMINAL_PROMPT=0`, `BatchMode` of ssh). The credential helpers and their windows work, as set by the user.
- The network ends after 5 minutes without a sign of life, and with the project or the page. The commands that change the repository are short, and are not stopped in the middle.

## A folder from elsewhere

`.git/config` is first read as an ordinary file, from outside the repository, without what it includes. A key that is not in the list of `safety.rs` is refused, so that a setting that a future version of git runs is refused too. `core.fsmonitor` and `core.hooksPath`, which are common, are accepted and replaced. The configuration of the user is trusted, filters included (Git LFS).

A remote whose name is an address is refused: git would take its `pushurl` for the address it is given, and send the texts there. Only `https` and `ssh` are allowed (`GIT_ALLOW_PROTOCOL`). An `origin` out of GitHub is refused too, since the user has not accepted it in the application, and neither are the names that `~/.ssh/config` gives to GitHub. `url.….insteadOf` in the configuration of the user is the way out for both.

Git writes in the files of `.git` that are links, in `~/.bashrc` for example when `logs/HEAD` is one: a repository with a link at its top (`hooks` excepted, since no hook runs), in `refs` or in `logs` is refused, even without a `HEAD`. In `.git/scribouille.json`, what is not the id of a commit or of a file is not a merge that waits: git would take it for an option.

## A synchronisation

1. **Commit** what differs from the last commit and is shown, with an index of its own in `.git/scribouille-…/`. What the user prepared with git for hidden files stays prepared. On a disk that ignores the case of the names, git does not see that one has changed: the names are compared by the application, and a folder takes the new case when it is written on the other computer.
2. **Pull**: `ls-remote`, then `fetch` of the objects only. The branch is the one that the current branch follows, or the one of the same name; a project that was never synchronised takes the main one.
3. **Merge** in the repository only. When the moves that git detects make a conflict about several paths, the paths are merged one by one, without following the moves.
4. **Write**: git makes the files in `.git/scribouille-…/files`. Then no save can come in (`folder.change()`), the disk is compared again with the commit, and the files take their place as in [disk.md](disk.md). If something was saved meanwhile, it is committed and the merge done again. Then the branch moves.
5. **Push**, never forced. When someone else was faster, start again at 2, five times at most.

An end at any point leaves a repository that works. In the middle of 4, the files already written are changes of the user for the next synchronisation, which finds them the same on both sides.

**A merge that waits** is in `.git/scribouille.json`: the commit of the other side, the documents in conflict, and the versions that the user refused. The branch stays at the version of the user, so that git shows an ordinary repository, and a merge made with git ends this one. To show the other side, `git_other_version` writes its file in a folder of `.git`, as a synchronisation would, and reads it there.

**The order of the documents** is merged as the other fields of `project.json`, entry by entry: two computers that move two entries of a folder keep both moves. For the same entry, the place given by the computer that merges is kept. Two entries that got the same rank are in the order of their names, on both computers, until one of them moves.

Without `user.name`, the author is « Scribouille »; without `user.email`, there is no address. Git would make one from the names of the session and of the computer, and GitHub shows them.

## Limits

- **Git LFS**: its files are received when the user has installed it. New ones are not sent, since this is done by a hook: GitHub refuses them (`gitFailed`), and `git push` in a terminal sends them. `.lfsconfig` could otherwise send them elsewhere.
- A branch that needs signed commits or a review refuses the synchronisation (`gitFailed`, with the message of GitHub).
- The documents of another repository inside the project are not sent.
- Names that differ only by the form of their accents (NFC, NFD) are not separated.
- A document that is moved counts as two changes. A document and its folder that move here while the other computer adds something in the folder make two entries again: the folder of the old name comes back with what was added.
- On Windows, a repository that has a name that Windows cannot write is refused (`invalidPath`).
- The repository is never packed (`gc`): git does it when it is used in a terminal.
