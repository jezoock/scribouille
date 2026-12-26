# The disk

How `projects.rs`, `documents.rs`, `project_file.rs` and `settings.rs` keep the rules of [contracts.md](contracts.md) on a real disk, with `disk.rs` and `watch.rs`.

## Writing a file

A document, `project.json` and `settings.json` are written in the same way (`Draft`):

1. The file is copied by the system next to its place, under a hidden name (`.scribouille-….tmp`). The copy has its permissions, its attributes (the tags of the Finder), its streams on Windows, and on Unix its owner when the system allows it.
2. The copy gets the new content and is flushed to the disk.
3. The revision is compared again.
4. The copy takes the place of the file, in one step for the disk. The folder is flushed.

A failure before the last step leaves the old file whole and removes the copy. Only a crash or a power cut can leave a copy, which nothing shows. A file that is read-only, or that the user may not write, is refused, though its folder would allow to replace it.

A new file is written in the same way, and never takes a place that is taken (`rename_new`): the disk checks it in the same step as the rename. A disk that cannot (some of the network, FAT) leaves an instant between both.

On Windows, a file that another program has open cannot always be replaced. The application tries for about half a second, enough for an antivirus, then fails with `accessDenied`.

What changes in a project runs one at a time (`Folder::change`), the watch included. Two instances of the application, or another program, are only seen by the revision: between the last comparison and the rename, an instant remains.

## Paths

`Root` turns an `EntryPath` into a real place: `resolve` through the links, to read and write; `entry` and `place` for the entry itself, to move, trash and create. The real path has to be an `EntryPath` in its turn, which keeps out what is hidden behind a link, a junction or a short name of Windows.

A move to a name that exists is allowed when it is the same entry under another writing: another case, or other accents (NFC, NFD) on a disk that ignores them.

## Watching

A thread per open project (`Watch`) gets the events of the system (crate `notify`), groups those that come within 100 ms, and tells them with `project-changed`.

- **The changes of the application** are recognised by what is on the disk, not by the time: `Known` has the state in which the application left each entry. An entry still in this state is not told. One that is not is told, and forgotten.
- **"Anything may have changed"** (no path) is told when the system lost some events, when there are more than 500 paths, when the folder of the project went away or came back, and when a big folder took more than half a second to be watched.
- **Without enough watches** (`fs.inotify.max_user_watches` on Linux), the folder is read again every 10 seconds instead.
- The date and the permissions of a file are not a change.

## For the other domains

- `projects::opened(app, &id)` gives the open project, or `projectNotOpen`. Keep the `Arc` during a command: the project may be closed meanwhile. `folder.check(result)` turns a failure into `projectMissing` when the folder is gone.
- `projects::choose_folder` asks the user for a folder, and `projects::open_folder` opens one: a repository that was just cloned, for example.
- Hold `folder.change()` while something else writes in the project, such as git: no save comes in between. What it writes is told to the page as the change of another application, unless `known` is told.
- `project_file::load` and `project_file::update(&folder, &mut change, |file| …)` for the tags. The closure may run again, when another application wrote the file at the same time. An unchanged file is not written.
- `settings::load` and `settings::update(app, |file| …)`, for what the page never gets.
- In a test, `testing.rs` has a computer with a real disk, whose user is played by the test.

## Limits

- The access control list of a document on Windows becomes the one of its folder. A hard link to it keeps the old text.
- Folders deeper than 100 levels are left out of the tree.
- On HFS+, the old disks of macOS, the accents of a name are decomposed: the tags of a project that comes from another system do not find the names that have some.
- A document of more than 100 MiB is not opened, and one of a few megabytes is already slow to show.
