//! The repository of a project, `.git` in its folder, as the application reads and changes it.
//!
//! Only the plumbing of git is used: it runs no hook, signs nothing, asks nothing, and does not depend on the preferences of the
//! user. The folder of the repository is always given: git never looks for one in the parents.

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsString;
use std::fs;
use std::io::ErrorKind;
use std::path::{Path, PathBuf};
use std::time::Duration;

use serde::{Deserialize, Serialize};
use tempfile::TempDir;

use super::program::{Command, Git};
use super::{safety, GitLimit};
use crate::disk::{failure, Root};
use crate::error::{Error, Result};
use crate::path::EntryPath;
use crate::project_file::PROJECT_FILE;

/// The author of a commit when git does not know the user: the application, which does make it, and no address.
const AUTHOR: &str = "Scribouille";
/// The start of the name of the folder where a synchronisation works, in `.git`.
const WORK: &str = "scribouille-";
/// When to remove what a crash left: git itself never holds a lock this long.
const LEFTOVER_AGE: Duration = Duration::from_secs(60 * 60);
/// A link to another repository.
const SUBMODULE: &str = "160000";

pub struct Repo {
    pub git: Git,
    /// The folder of the project, in the form that git reads on Windows.
    pub folder: PathBuf,
    root: Root,
    config: Vec<(String, String)>,
    ignores_case: bool,
}

/// What a tree has at a path: a file, or a link.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct Item {
    pub mode: String,
    pub id: String,
}

impl Item {
    /// As git writes it. One read from a file could otherwise be an option for git.
    pub fn is_valid(&self) -> bool {
        self.mode.len() == 6 && self.mode.bytes().all(|byte| matches!(byte, b'0'..=b'7')) && is_id(&self.id)
    }
}

/// Whether a text is the name of an object, in SHA-1 or SHA-256.
pub fn is_id(text: &str) -> bool {
    matches!(text.len(), 40 | 64) && text.bytes().all(|byte| byte.is_ascii_hexdigit())
}

pub type Tree = BTreeMap<String, Item>;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum ChangeKind {
    Added,
    Changed,
    Removed,
}

/// How the disk differs from a commit.
#[derive(Debug, Default)]
pub struct Changes {
    pub visible: Vec<(String, ChangeKind)>,
    /// What the application does not show. It is never sent, and the user may not know of it.
    pub hidden: Vec<String>,
}

/// The branch of the project, and its last commit, if any.
#[derive(Debug)]
pub struct Head {
    pub branch: String,
    pub commit: Option<String>,
}

/// Whether the application shows an entry of this path, and sends it: a document, a folder, or `project.json`.
pub fn is_shown(path: &str) -> bool {
    path == PROJECT_FILE || EntryPath::try_from(path.to_string()).is_ok()
}

/// The error for a file that is not the business of a user.
pub fn disk_failure(error: std::io::Error) -> Error {
    failure(error, ".git")
}

impl Repo {
    /// The repository of a folder. None when it has none: one in a parent folder is not the one of the project. Refused when its
    /// configuration could run something, before git works in it.
    pub fn open(git: Git, root: &Root) -> Result<Option<Self>> {
        let folder = dunce::simplified(root.path()).to_path_buf();
        let at = root.path().join(".git");
        match fs::symlink_metadata(&at) {
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(disk_failure(error)),
            // A file: the repository of a worktree or of a submodule is elsewhere.
            Ok(metadata) if !metadata.is_dir() => return Err(GitLimit::Elsewhere.into()),
            Ok(_) => (),
        }
        if at.join("commondir").exists() || at.join("objects/info/alternates").exists() || has_link(&at) {
            return Err(GitLimit::Elsewhere.into());
        }
        if !at.join("HEAD").exists() {
            return Ok(None);
        }
        let config = read_config(&git, &folder)?;
        if let Some((key, _)) = config.iter().find(|(key, _)| !safety::is_harmless(key)) {
            return Err(Error::GitUnsafe { setting: key.clone() });
        }
        Ok(Some(Self {
            git,
            root: root.clone(),
            config,
            ignores_case: root.path().join(".GIT").exists(),
            folder,
        }))
    }

    pub fn dot_git(&self) -> PathBuf {
        self.folder.join(".git")
    }

    pub fn ignores_case(&self) -> bool {
        self.ignores_case
    }

    /// The last value of a setting of the repository itself.
    pub fn setting(&self, key: &str) -> Option<&str> {
        let mut config = self.config.iter().rev();
        config.find(|(other, _)| other == key).map(|(_, value)| value.as_str())
    }

    pub fn run<A: Into<OsString>>(&self, arguments: impl IntoIterator<Item = A>) -> Command<'_> {
        let mut all: Vec<OsString> = vec!["-c".into(), format!("core.ignoreCase={}", self.ignores_case).into()];
        if cfg!(windows) {
            all.extend(["-c", "core.fileMode=false"].map(OsString::from));
        }
        all.extend(arguments.into_iter().map(Into::into));
        let command = self.git.command(all, &self.folder);
        command
            .variable("GIT_DIR", self.dot_git())
            .variable("GIT_WORK_TREE", &self.folder)
    }

    /// The same, with an index of its own in the place of the one of the repository.
    pub fn run_with<A: Into<OsString>>(&self, index: &Path, arguments: impl IntoIterator<Item = A>) -> Command<'_> {
        self.run(arguments).variable("GIT_INDEX_FILE", index)
    }

    /// The address of the remote repository.
    pub fn remote(&self) -> Option<&str> {
        let mut config = self.config.iter();
        let address = config.find(|(key, _)| key == "remote.origin.url")?.1.as_str();
        (!address.is_empty()).then_some(address)
    }

    pub fn head(&self) -> Result<Head> {
        let branch = self.run(["symbolic-ref", "--quiet", "HEAD"]).any_output()?;
        let name = branch.text();
        let Some(branch) = name.strip_prefix("refs/heads/") else {
            return Err(match branch.code {
                Some(1) => GitLimit::Detached.into(),
                _ => branch.failure(),
            });
        };
        Ok(Head {
            branch: branch.into(),
            commit: self.commit("HEAD")?,
        })
    }

    /// The commit of a name. None when there is none.
    pub fn commit(&self, name: &str) -> Result<Option<String>> {
        let commit = format!("{name}^{{commit}}");
        let output = self
            .run(["rev-parse", "--verify", "--quiet", "--end-of-options", &commit])
            .any_output()?;
        Ok((output.code == Some(0)).then(|| output.text()))
    }

    /// The branch of the remote repository that this one follows.
    pub fn upstream(&self, branch: &str) -> Option<&str> {
        let is_origin = self.setting(&format!("branch.{branch}.remote")) == Some("origin");
        let merge = self.setting(&format!("branch.{branch}.merge"))?;
        merge.strip_prefix("refs/heads/").filter(|_| is_origin)
    }

    pub fn is_ancestor(&self, commit: &str, of: &str) -> Result<bool> {
        let output = self.run(["merge-base", "--is-ancestor", commit, of]).any_output()?;
        match output.code {
            Some(0) => Ok(true),
            Some(1) => Ok(false),
            _ => Err(output.failure()),
        }
    }

    /// The commits that only the first has, and those that only the second has.
    pub fn distance(&self, ours: &str, theirs: Option<&str>) -> Result<(u32, u32)> {
        let range = theirs.map_or(ours.into(), |theirs| format!("{ours}...{theirs}"));
        let counts = self
            .run(["rev-list", "--left-right", "--count", &range])
            .output()?
            .text();
        let mut counts = counts.split_whitespace().map(|count| count.parse().unwrap_or(0));
        let (left, right) = (counts.next().unwrap_or(0), counts.next().unwrap_or(0));
        // Without a second one, git counts them all on the right.
        Ok(if theirs.is_some() {
            (left, right)
        } else {
            (left + right, 0)
        })
    }

    /// Everything a commit or a tree has.
    pub fn tree(&self, name: Option<&str>) -> Result<Tree> {
        let Some(name) = name else { return Ok(Tree::new()) };
        let output = self.run(["ls-tree", "-r", "-z", "--full-tree", name]).output()?;
        let mut tree = Tree::new();
        for line in output.parts() {
            let Some((item, path)) = line.split_once('\t') else {
                continue;
            };
            let mut item = item.split(' ').map(String::from);
            if let (Some(mode), Some(_), Some(id)) = (item.next(), item.next(), item.next()) {
                if mode == SUBMODULE {
                    return Err(GitLimit::Submodules.into());
                }
                tree.insert(path.into(), Item { mode, id });
            }
        }
        Ok(tree)
    }

    /// What the disk changes in the commit of an index. `is_light`: neither waits for the index nor writes it.
    pub fn changes(&self, index: Option<&Path>, is_light: bool) -> Result<Changes> {
        let arguments = [
            "status",
            "--porcelain=v2",
            "-z",
            "--untracked-files=all",
            "--no-renames",
            "--ignore-submodules=all",
        ];
        let command = match index {
            Some(index) => self.run_with(index, arguments),
            None => self.run(arguments),
        };
        let command = command.variable("GIT_OPTIONAL_LOCKS", if is_light { "0" } else { "1" });
        let mut changes = Changes::default();
        for line in command.output()?.parts() {
            // `1 XY sub mH mI mW hH hI path`, `u XY sub m1 m2 m3 mW h1 h2 h3 path`, `? path`
            let fields = match line.as_bytes().first() {
                Some(b'1') => 9,
                Some(b'u') => 11,
                Some(b'?') => 2,
                _ => continue,
            };
            let Some(path) = line.splitn(fields, ' ').last() else {
                continue;
            };
            let on_disk = fs::symlink_metadata(self.root.join(path));
            let kind = match &on_disk {
                Ok(metadata) if fields == 2 && !metadata.is_dir() => ChangeKind::Added,
                Ok(metadata) if !metadata.is_dir() => ChangeKind::Changed,
                // Gone, or replaced by a folder.
                _ => ChangeKind::Removed,
            };
            // A link is not in the tree that the user sees. Another repository in the folder has a name that ends with a `/`.
            let is_document = on_disk.map_or(true, |metadata| metadata.is_file() || metadata.is_dir());
            if is_shown(path) && is_document {
                changes.visible.push((path.into(), kind));
            } else {
                changes.hidden.push(path.into());
            }
        }
        if self.ignores_case {
            for (old, new) in self.changes_of_case(index)? {
                changes.visible.retain(|(path, _)| *path != old && *path != new);
                changes.visible.push((old, ChangeKind::Removed));
                changes.visible.push((new, ChangeKind::Added));
            }
        }
        Ok(changes)
    }

    /// The documents whose name on the disk has another case than in the index. Git does not see them on such a disk, and the tags
    /// would then have another path than their document on the other computer.
    fn changes_of_case(&self, index: Option<&Path>) -> Result<Vec<(String, String)>> {
        let arguments = ["ls-files", "-z"];
        let command = match index {
            Some(index) => self.run_with(index, arguments),
            None => self.run(arguments),
        };
        let known: BTreeSet<String> = command.output()?.parts().collect();
        let mut on_disk = BTreeMap::new();
        list_documents(self.root.path(), "", &mut on_disk);
        let new_name = |old: &String| on_disk.get(&old.to_lowercase()).filter(|new| !known.contains(*new));
        Ok(known
            .iter()
            .filter_map(|old| Some((old.clone(), new_name(old)?.clone())))
            .collect())
    }

    /// The content of a file of a tree, as it is in the repository.
    pub fn content(&self, item: &Item) -> Result<Vec<u8>> {
        Ok(self.run(["cat-file", "blob", &item.id]).output()?.bytes)
    }

    /// The size of a file of a tree, without reading it.
    pub fn size(&self, item: &Item) -> Result<u64> {
        let output = self.run(["cat-file", "-s", &item.id]).output()?;
        output.text().parse().map_err(Error::internal)
    }

    /// The date of the last commit that changed or removed a path, in the history of a commit.
    pub fn changed_at(&self, commit: &str, path: &str) -> Result<Option<u32>> {
        let arguments = ["--literal-pathspecs", "log", "-1", "--format=%ct", commit, "--", path];
        Ok(self.run(arguments).output()?.text().parse().ok())
    }

    pub fn store(&self, content: Vec<u8>) -> Result<String> {
        let command = self.run(["hash-object", "-w", "--stdin", "--no-filters"]);
        Ok(command.input(content).output()?.text())
    }

    /// Puts these paths in an index, or takes them off it.
    pub fn set_items(&self, index: Option<&Path>, items: &[(String, Option<Item>)]) -> Result<()> {
        if items.is_empty() {
            return Ok(());
        }
        // First what goes away: a file may take the place of a folder.
        let (gone, set): (Vec<_>, Vec<_>) = items.iter().partition(|(_, item)| item.is_none());
        let line = |(path, item): &&(String, Option<Item>)| match item {
            Some(Item { mode, id }) => format!("{mode} {id}\t{path}\0"),
            None => format!("0 {}\t{path}\0", "0".repeat(40)),
        };
        let input: String = gone.iter().chain(&set).map(line).collect();
        let arguments = ["update-index", "-z", "--index-info"];
        let command = match index {
            Some(index) => self.run_with(index, arguments),
            None => self.run(arguments),
        };
        command.input(input).output().map(drop)
    }

    /// Makes a commit, that no branch has yet.
    pub fn commit_tree(&self, tree: &str, parents: &[&str], message: &str) -> Result<String> {
        let mut arguments = vec!["commit-tree", tree, "-F", "-"];
        arguments.extend(parents.iter().flat_map(|parent| ["-p", parent]));
        let mut command = self.run(arguments).input(message);
        for (name, value) in self.identity()? {
            command = command.variable(name, value);
        }
        Ok(command.output()?.text())
    }

    /// What git does not know of the user. It would otherwise make an address from the names of the session and of the computer, or
    /// refuse.
    fn identity(&self) -> Result<Vec<(&'static str, &'static str)>> {
        // Of the user and of the repository.
        let config = self.run(["config", "--list", "-z"]).output()?;
        let config: Vec<_> = config.parts().collect();
        let has = |key: &str| {
            let mut settings = config.iter().filter_map(|setting| setting.split_once('\n'));
            settings.any(|(other, value)| other == key && !value.is_empty())
        };
        let is_set = |name: &str| self.git.variable(name).is_some();
        let mut missing = Vec::new();
        for (role, name, email) in [
            ("author", "GIT_AUTHOR_NAME", "GIT_AUTHOR_EMAIL"),
            ("committer", "GIT_COMMITTER_NAME", "GIT_COMMITTER_EMAIL"),
        ] {
            if !is_set(name) && !has("user.name") && !has(&format!("{role}.name")) {
                missing.push((name, AUTHOR));
            }
            if !is_set(email) && !is_set("EMAIL") && !has("user.email") && !has(&format!("{role}.email")) {
                missing.push((email, ""));
            }
        }
        Ok(missing)
    }

    /// Moves a name to a commit, unless it is no longer at `before`: none, there is no such name.
    pub fn move_ref(&self, name: &str, to: &str, before: Option<&str>) -> Result<()> {
        let arguments = ["update-ref", "-m", "scribouille", name, to, before.unwrap_or_default()];
        self.run(arguments).output().map(drop)
    }

    /// Makes the index of the repository the one of its last commit, for what the application shows and for `others`. What the user
    /// has put there of the hidden files stays.
    pub fn align_index(&self, others: &dyn Fn(&str) -> bool) -> Result<()> {
        if !self.dot_git().join("index").exists() {
            self.run(["read-tree", "HEAD"]).output()?;
        } else {
            let command = self.run([
                "diff-index",
                "--cached",
                "--raw",
                "--no-renames",
                "--no-abbrev",
                "-z",
                "HEAD",
            ]);
            let output = command.output()?;
            let parts: Vec<_> = output.parts().collect();
            let mut items = Vec::new();
            for pair in parts.chunks(2) {
                // `:mode mode id id status`, then the path: the commit first.
                let [change, path] = pair else { continue };
                let change: Vec<_> = change.trim_start_matches(':').split(' ').collect();
                if let ([mode, _, id, ..], true) = (&change[..], is_shown(path) || others(path)) {
                    let (mode, id) = (mode.to_string(), id.to_string());
                    items.push((path.clone(), (mode != "000000").then_some(Item { mode, id })));
                }
            }
            self.set_items(None, &items)?;
        }
        // Its status says that some files changed, which is not a failure.
        self.run(["update-index", "-q", "--refresh"]).any_output().map(drop)
    }

    /// A folder of `.git` to work in, removed when it is dropped.
    pub fn work_folder(&self) -> Result<TempDir> {
        let mut builder = tempfile::Builder::new();
        builder.prefix(WORK).tempdir_in(self.dot_git()).map_err(disk_failure)
    }

    /// Removes what a crash left some time ago: the locks that git takes for this branch, and our folders.
    pub fn remove_leftovers(&self, branch: &str) {
        let is_old = |path: &Path| {
            let modified = fs::symlink_metadata(path).and_then(|metadata| metadata.modified());
            modified.is_ok_and(|time| time.elapsed().is_ok_and(|age| age > LEFTOVER_AGE))
        };
        let at = self.dot_git();
        let branch = format!("refs/heads/{branch}.lock");
        for lock in ["index.lock", "HEAD.lock", "config.lock", "shallow.lock", &branch] {
            let lock = at.join(lock);
            if is_old(&lock) {
                let _ = fs::remove_file(lock);
            }
        }
        for entry in fs::read_dir(at).into_iter().flatten().flatten() {
            let is_ours = entry.file_name().to_string_lossy().starts_with(WORK);
            if is_ours && is_old(&entry.path()) {
                let _ = fs::remove_dir_all(entry.path());
            }
        }
    }

    /// Refuses when something that the user started with git is not finished.
    pub fn check_finished(&self) -> Result<()> {
        let signs = [
            "MERGE_HEAD",
            "CHERRY_PICK_HEAD",
            "REVERT_HEAD",
            "rebase-merge",
            "rebase-apply",
        ];
        if signs.iter().any(|sign| self.dot_git().join(sign).exists()) {
            return Err(GitLimit::Unfinished.into());
        }
        Ok(())
    }
}

/// Whether git would write through a link, in a file that is not one of the repository: its journal in `~/.bashrc`, for example. What
/// it writes in the other folders has names of its own.
fn has_link(dot_git: &Path) -> bool {
    fn is_there(folder: &Path, is_deep: bool) -> bool {
        let mut entries = fs::read_dir(folder).into_iter().flatten().flatten();
        entries.any(|entry| match entry.file_type() {
            // Never read: see `OPTIONS`.
            Ok(kind) if kind.is_symlink() => is_deep || entry.file_name() != "hooks",
            Ok(kind) => is_deep && kind.is_dir() && is_there(&entry.path(), true),
            Err(_) => false,
        })
    }
    is_there(dot_git, false) || ["refs", "logs"].iter().any(|name| is_there(&dot_git.join(name), true))
}

/// The paths of the documents of a folder, by their form in lower case.
fn list_documents(folder: &Path, key: &str, documents: &mut BTreeMap<String, String>) {
    for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
        let path = format!("{key}{}", entry.file_name().to_string_lossy());
        match entry.file_type() {
            Ok(kind) if is_shown(&path) && kind.is_dir() => {
                list_documents(&entry.path(), &format!("{path}/"), documents);
            }
            Ok(kind) if is_shown(&path) && kind.is_file() => drop(documents.insert(path.to_lowercase(), path)),
            _ => (),
        }
    }
}

/// The settings of the repository, in lower case but for the names in them. Read as an ordinary file, from outside the repository:
/// nothing in it applies, and no file it includes is read.
fn read_config(git: &Git, folder: &Path) -> Result<Vec<(String, String)>> {
    let mut config = Vec::new();
    for name in [".git/config", ".git/config.worktree"] {
        let file = folder.join(name);
        if !file.is_file() {
            continue;
        }
        let mut arguments: Vec<OsString> = ["config", "--no-includes", "--list", "-z", "--file"]
            .map(OsString::from)
            .into();
        arguments.push(file.into());
        let nowhere = folder.join(".git/scribouille-none");
        let output = git.command(arguments, folder).variable("GIT_DIR", nowhere).output()?;
        config.extend(output.parts().map(|setting| match setting.split_once('\n') {
            Some((key, value)) => (key.into(), value.into()),
            None => (setting, String::new()),
        }));
    }
    Ok(config)
}
