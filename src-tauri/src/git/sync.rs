//! A synchronisation: commit, pull, merge, push.
//!
//! Nothing that the user wrote is ever only in the memory of this code. What is on the disk is committed first; what the other side
//! has is in the repository before anything is written; and the disk is compared again with the commit, while no save can come in,
//! just before the merge is written. A synchronisation that ends anywhere, even in the middle of the writing, leaves a repository in
//! which the next one goes on.

use std::collections::{BTreeMap, BTreeSet};
use std::fs;
use std::io::{self, ErrorKind};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tempfile::TempDir;

use super::merge::{self, Choice, Merged, Refused};
use super::program::{network_failure, reason};
use super::repository::{disk_failure, is_id, ChangeKind, Changes, Head, Item, Repo, Tree};
use super::write::{self, Step};
use super::SyncStep;
use crate::disk::Draft;
use crate::error::{Error, Result};
use crate::project_file::PROJECT_FILE;
use crate::watch::{Change, Folder};

/// What GitHub refuses, in bytes.
pub const LARGEST_FILE: u64 = 100 << 20;
/// How many times to start again when someone else sends something at the same time.
const ATTEMPTS: usize = 5;
/// In `.git`: what is known of a merge that waits for the user.
const PENDING: &str = "scribouille.json";

/// A merge that waits for the choices of the user. The repository itself does not know of it: its branch stays at the version of the
/// user, and the other one is in `refs/remotes/origin`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Pending {
    /// The commit of the other side.
    pub theirs: String,
    pub choices: Vec<Choice>,
    #[serde(default)]
    pub refused: Refused,
}

impl Pending {
    fn path(repo: &Repo) -> PathBuf {
        repo.dot_git().join(PENDING)
    }

    /// None when no merge waits, or when the user has ended it with git.
    pub fn load(repo: &Repo) -> Result<Option<Self>> {
        let content = match fs::read(Self::path(repo)) {
            Ok(content) => content,
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(disk_failure(error)),
        };
        // The next synchronisation finds again what a file that is not valid said.
        let pending = serde_json::from_slice::<Self>(&content).ok();
        let Some(pending) = pending.filter(Self::is_valid) else {
            return Ok(None);
        };
        let is_known = |commit: &str| Ok::<_, Error>(repo.commit(commit)?.is_some());
        let is_merged = is_known(&pending.theirs)? && is_known("HEAD")? && repo.is_ancestor(&pending.theirs, "HEAD")?;
        Ok((!is_merged).then_some(pending))
    }

    /// The file may come with a project from elsewhere, and what it says becomes arguments of git.
    fn is_valid(&self) -> bool {
        let mut items = self.choices.iter().filter_map(|choice| choice.theirs.as_ref());
        is_id(&self.theirs) && items.all(Item::is_valid)
    }

    pub fn save(&self, repo: &Repo) -> Result<()> {
        let content = serde_json::to_vec_pretty(self).map_err(Error::internal)?;
        let path = Self::path(repo);
        let draft = Draft::new(&path, &content).map_err(disk_failure)?;
        draft.replace(&path).map_err(disk_failure)
    }

    pub fn clear(repo: &Repo) -> Result<()> {
        match fs::remove_file(Self::path(repo)) {
            Err(error) if error.kind() != ErrorKind::NotFound => Err(disk_failure(error)),
            _ => Ok(()),
        }
    }
}

/// What the remote repository has.
#[derive(Debug, Default)]
struct Remote {
    /// Its branches, with their last commit.
    branches: BTreeMap<String, String>,
    default: Option<String>,
}

pub struct Exchange<'a> {
    pub repo: &'a Repo,
    /// The real folder of the project.
    pub folder: &'a Folder,
    pub address: String,
    pub tell: &'a dyn Fn(SyncStep, Option<u8>),
    work: TempDir,
}

impl<'a> Exchange<'a> {
    pub fn new(
        repo: &'a Repo,
        folder: &'a Folder,
        address: String,
        tell: &'a dyn Fn(SyncStep, Option<u8>),
    ) -> Result<Self> {
        let work = repo.work_folder()?;
        Ok(Self {
            repo,
            folder,
            address,
            tell,
            work,
        })
    }

    /// The index of the last commit, that the disk is compared with. The one of the user is left alone until the end.
    fn index(&self) -> PathBuf {
        self.work.path().join("index")
    }

    /// Ends when both sides have the same, or when a conflict waits for the user.
    pub fn run(&self) -> Result<()> {
        let head = self.repo.head()?;
        self.repo.check_finished()?;
        self.repo.remove_leftovers(&head.branch);

        (self.tell)(SyncStep::Commit, None);
        let mut ours = self.commit(&self.folder.change(), &head, &|_| true, &[])?;
        for _ in 0..ATTEMPTS {
            (self.tell)(SyncStep::Pull, None);
            let remote = self.look()?;
            let target = self.target(&head.branch, &remote)?;
            let theirs = remote.branches.get(&target);
            match theirs {
                Some(theirs) if !self.fetch(&target, theirs)? => continue,
                _ => self.remember(&head.branch, &target, theirs.map(String::as_str))?,
            }
            if let Some(theirs) = theirs {
                if !self.integrate(&head, &mut ours, theirs)? {
                    return Ok(());
                }
            }
            let Some(ours) = &ours else { return Ok(()) };
            if theirs == Some(ours) {
                return Ok(());
            }
            (self.tell)(SyncStep::Push, None);
            if self.push(ours, &target)? {
                return self.remember(&head.branch, &target, Some(ours));
            }
        }
        Err(Error::GitFailed {
            detail: "the repository changed again and again".into(),
        })
    }

    /// Commits what the application shows of the folder, when it changed, and gives the last commit. `also`: files that git ignores
    /// and that the other side has. The caller holds the right to change the folder, so that a move is whole.
    pub fn commit(
        &self,
        _alone: &Change,
        head: &Head,
        is_wanted: &dyn Fn(&str) -> bool,
        also: &[String],
    ) -> Result<Option<String>> {
        let repo = self.repo;
        let index = self.index();
        // It may have moved since: this is called again when the disk changes.
        let before = repo.commit("HEAD")?;
        if !index.exists() {
            // What git knows of the files on the disk, not to read them all again.
            match copy_index(&repo.dot_git().join("index"), &index) {
                Err(error) if error.kind() != ErrorKind::NotFound => return Err(disk_failure(error)),
                _ => (),
            }
        }
        let arguments: &[&str] = match &before {
            Some(_) => &["read-tree", "--reset", "HEAD"],
            None => &["read-tree", "--empty"],
        };
        repo.run_with(&index, arguments).output()?;

        let mut changes = repo.changes(Some(&index), false)?.visible;
        changes.retain(|(path, _)| is_wanted(path));
        changes.extend(also.iter().map(|path| (path.clone(), ChangeKind::Added)));
        for (path, kind) in &changes {
            let size = fs::metadata(self.folder.root.join(path)).map_or(0, |metadata| metadata.len());
            if *kind != ChangeKind::Removed && size > LARGEST_FILE {
                return Err(Error::GitFileTooLarge { path: path.clone() });
            }
        }
        if !changes.is_empty() {
            // What is gone first, by its name: the disk may have the same one in another case.
            let (gone, here): (Vec<_>, Vec<_>) = changes.iter().partition(|(_, kind)| *kind == ChangeKind::Removed);
            let gone: Vec<_> = gone.into_iter().map(|(path, _)| (path.clone(), None)).collect();
            repo.set_items(Some(&index), &gone)?;
            let paths: String = here.iter().map(|(path, _)| format!("{path}\0")).collect();
            let arguments = ["update-index", "--add", "--remove", "--replace", "-z", "--stdin"];
            repo.run_with(&index, arguments).input(paths).output()?;
        }
        let tree = repo.run_with(&index, ["write-tree"]).output()?.text();
        let last_tree = match &before {
            Some(_) => repo.run(["rev-parse", "HEAD^{tree}"]).output()?.text(),
            None => repo.run(["mktree"]).output()?.text(),
        };
        let commit = if tree == last_tree {
            before
        } else {
            let parents: Vec<_> = before.as_deref().into_iter().collect();
            let commit = repo.commit_tree(&tree, &parents, &message(&changes))?;
            repo.move_ref(&format!("refs/heads/{}", head.branch), &commit, before.as_deref())?;
            Some(commit)
        };
        if commit.is_some() {
            repo.align_index(&|_| false)?;
        }
        Ok(commit)
    }

    /// Puts the version of the other side in the project. False when the user has to choose first: nothing is then written.
    fn integrate(&self, head: &Head, ours: &mut Option<String>, theirs: &str) -> Result<bool> {
        let repo = self.repo;
        let index = self.index();
        let next = self.work.path().join("next");
        let mut also: Vec<String> = Vec::new();
        for attempt in 0..ATTEMPTS {
            // First without preventing the saves. When one came in between, everything is done again without letting another one in.
            let mut alone = None;
            if attempt > 0 {
                let change = self.folder.change();
                *ours = self.commit(&change, head, &|_| true, &also)?;
                alone = Some(change);
            }
            let mine = repo.tree(ours.as_deref())?;
            let refused = Pending::load(repo)?.unwrap_or_default().refused;
            let (merged, parents) = match ours.as_deref() {
                Some(ours) if repo.is_ancestor(theirs, ours)? => {
                    Pending::clear(repo)?;
                    return Ok(true);
                }
                Some(ours) if !repo.is_ancestor(ours, theirs)? => (
                    merge::merge(repo, &next, ours, theirs, &refused)?,
                    vec![ours.to_string(), theirs.into()],
                ),
                _ => (merge::fit(repo, &next, &mine, theirs)?, vec![theirs.into()]),
            };
            let (tree, notes) = match merged {
                Merged::Tree { id, notes } => (id, notes),
                Merged::Choices(choices) => {
                    let theirs = theirs.into();
                    let pending = Pending {
                        theirs,
                        choices,
                        refused,
                    };
                    pending.save(repo)?;
                    return Ok(false);
                }
            };

            let steps = steps(&mine, &repo.tree(Some(&tree))?);
            let files = self.work.path().join("files");
            write::prepare(repo, &next, &files, &steps)?;
            let _alone = alone.unwrap_or_else(|| self.folder.change());
            let Changes { visible, hidden } = repo.changes(Some(&index), false)?;
            if !visible.is_empty() {
                continue;
            }
            let hidden = hidden.into_iter().collect();
            let plan = write::plan(&self.folder.root, steps, &hidden, repo.ignores_case())?;
            if !plan.in_the_way.is_empty() {
                also.extend(plan.in_the_way);
                continue;
            }

            let is_same =
                parents.len() == 1 && repo.run(["rev-parse", &format!("{theirs}^{{tree}}")]).output()?.text() == tree;
            let next_head = if is_same {
                theirs.into()
            } else {
                let parents: Vec<_> = parents.iter().map(String::as_str).collect();
                repo.commit_tree(&tree, &parents, &merge_message(&notes))?
            };
            write::write(&self.folder.root, &files, &plan.steps, &|| repo.git.check())?;
            repo.move_ref(&format!("refs/heads/{}", head.branch), &next_head, ours.as_deref())?;
            repo.align_index(&|path| plan.paths.contains(path))?;
            Pending::clear(repo)?;
            *ours = Some(next_head);
            return Ok(true);
        }
        Err(Error::GitFailed {
            detail: "the files changed again and again".into(),
        })
    }

    /// Puts one version of the other side on the disk, after a commit of the one of the user.
    pub fn take(&self, choice: &Choice) -> Result<()> {
        let repo = self.repo;
        let head = repo.head()?;
        let alone = self.folder.change();
        let path = choice.path.as_str();
        let ours = self.commit(&alone, &head, &|changed| changed == path, &[])?;
        let mine = repo.tree(ours.as_deref())?;
        let mut next = mine.clone();
        match &choice.theirs {
            Some(item) => drop(next.insert(path.into(), item.clone())),
            None => drop(next.remove(path)),
        }
        let steps = steps(&mine, &next);
        let index = self.work.path().join("next");
        fs::copy(self.index(), &index).map_err(disk_failure)?;
        let items: Vec<_> = steps.iter().map(|step| (step.path.clone(), step.new.clone())).collect();
        repo.set_items(Some(&index), &items)?;
        let files = self.work.path().join("files");
        write::prepare(repo, &index, &files, &steps)?;
        let plan = write::plan(&self.folder.root, steps, &BTreeSet::new(), repo.ignores_case())?;
        if let Some(path) = plan.in_the_way.into_iter().next() {
            return Err(Error::AlreadyExists { path });
        }
        write::write(&self.folder.root, &files, &plan.steps, &|| Ok(()))
    }

    /// Asks the remote repository for its branches.
    fn look(&self) -> Result<Remote> {
        let arguments = ["ls-remote", "--symref", "--", &self.address, "HEAD", "refs/heads/*"];
        let output = self.network(&arguments, &mut |_| {})?;
        if output.code != Some(0) {
            return Err(network_failure(&output.errors));
        }
        let mut remote = Remote::default();
        for line in output.text().lines() {
            let Some((value, name)) = line.split_once('\t') else {
                continue;
            };
            let branch = |name: &str| name.strip_prefix("refs/heads/").map(String::from);
            if let (Some(target), "HEAD") = (value.strip_prefix("ref: "), name) {
                remote.default = branch(target);
            } else if let Some(name) = branch(name) {
                remote.branches.insert(name, value.into());
            }
        }
        Ok(remote)
    }

    /// The branch of the remote repository to synchronise with. A new project joins the main one, whatever its name.
    fn target(&self, branch: &str, remote: &Remote) -> Result<String> {
        if let Some(upstream) = self.repo.upstream(branch) {
            return Ok(upstream.into());
        }
        if !remote.branches.contains_key(branch) {
            let known = self
                .repo
                .run(["for-each-ref", "--count=1", "refs/remotes/origin/"])
                .output()?;
            let default = remote.default.iter().find(|name| remote.branches.contains_key(*name));
            let only = remote.branches.keys().next().filter(|_| remote.branches.len() == 1);
            if let (true, Some(target)) = (known.bytes.is_empty(), default.or(only)) {
                return Ok(target.clone());
            }
        }
        Ok(branch.into())
    }

    /// Gets a commit, unless the repository has it. False when the branch moved elsewhere in the meantime.
    fn fetch(&self, target: &str, commit: &str) -> Result<bool> {
        if self.has_all_of(commit)? {
            return Ok(true);
        }
        let mut arguments = vec![
            "fetch",
            "--no-tags",
            "--no-write-fetch-head",
            "--no-recurse-submodules",
            "--no-auto-maintenance",
            "--progress",
        ];
        if self.repo.dot_git().join("shallow").exists() {
            // Without the whole history, both sides would have nothing in common.
            arguments.push("--unshallow");
        }
        let branch = format!("refs/heads/{target}");
        arguments.extend(["--", &self.address, &branch]);
        let output = self.network(&arguments, &mut |percent| (self.tell)(SyncStep::Pull, Some(percent)))?;
        if output.code != Some(0) && !output.errors.contains("couldn't find remote ref") {
            return Err(network_failure(&output.errors));
        }
        self.has_all_of(commit)
    }

    /// Whether the repository has a commit, with all it holds: a transfer that was stopped may leave a part of it.
    fn has_all_of(&self, commit: &str) -> Result<bool> {
        Ok(self.repo.commit(commit)?.is_some() && {
            let arguments = ["rev-list", "--objects", "--quiet", commit, "--not", "--all"];
            self.repo.run(arguments).any_output()?.code == Some(0)
        })
    }

    /// Notes what the remote repository has, and that this branch follows this one.
    fn remember(&self, branch: &str, target: &str, commit: Option<&str>) -> Result<()> {
        let repo = self.repo;
        let name = format!("refs/remotes/origin/{target}");
        let arguments = match commit {
            Some(commit) => vec!["update-ref", &name, commit],
            None => vec!["update-ref", "-d", &name],
        };
        repo.run(arguments).output()?;
        if commit.is_some() && repo.upstream(branch) != Some(target) {
            let merge = format!("refs/heads/{target}");
            for (key, value) in [("remote", "origin"), ("merge", &merge)] {
                repo.run(["config", "--replace-all", &format!("branch.{branch}.{key}"), value])
                    .output()?;
            }
        }
        Ok(())
    }

    /// Sends the commits. False when the remote repository has something new: it is never forced.
    fn push(&self, commit: &str, target: &str) -> Result<bool> {
        let refs = format!("{commit}:refs/heads/{target}");
        let arguments = [
            "push",
            "--porcelain",
            "--progress",
            "--no-verify",
            "--no-signed",
            "--no-follow-tags",
            "--recurse-submodules=no",
            "--",
            &self.address,
            &refs,
        ];
        let output = self.network(&arguments, &mut |percent| (self.tell)(SyncStep::Push, Some(percent)))?;
        if output.code == Some(0) {
            return Ok(true);
        }
        let text = output.text();
        let Some(refusal) = text.lines().find(|line| line.starts_with('!')) else {
            return Err(network_failure(&output.errors));
        };
        let is_late = [
            "fetch first",
            "non-fast-forward",
            "stale info",
            "lock ref",
            "failed to update ref",
            "reference already exists",
        ];
        if is_late.iter().any(|reason| refusal.contains(reason)) {
            return Ok(false);
        }
        // The rules of the repository: a protected branch, a secret in a file…
        let said = output.errors.lines().any(|line| line.starts_with("remote: error: "));
        let detail = if said {
            reason(&output.errors)
        } else {
            reason(refusal.rsplit('\t').next().unwrap_or(refusal))
        };
        Err(Error::GitFailed { detail })
    }

    fn network(&self, arguments: &[&str], progress: &mut dyn FnMut(u8)) -> Result<super::program::Output> {
        self.repo.run(arguments).network(progress)
    }
}

/// Copies an index with its date: git reads again the files that are not older than it, which may have changed in the same instant.
fn copy_index(from: &Path, to: &Path) -> io::Result<()> {
    let date = fs::metadata(from)?.modified()?;
    fs::copy(from, to)?;
    fs::OpenOptions::new().write(true).open(to)?.set_modified(date)
}

/// What goes from a tree to another one.
pub fn steps(from: &Tree, to: &Tree) -> Vec<Step> {
    let paths: BTreeSet<_> = from.keys().chain(to.keys()).collect();
    let step = |path: &String| Step {
        path: path.clone(),
        old: from.get(path).cloned(),
        new: to.get(path).cloned(),
    };
    paths
        .into_iter()
        .map(step)
        .filter(|step| step.old != step.new)
        .collect()
}

/// The message of a commit, for someone who reads the history on GitHub.
fn message(changes: &[(String, ChangeKind)]) -> String {
    let documents: Vec<_> = changes.iter().filter(|(path, _)| path != PROJECT_FILE).collect();
    match documents[..] {
        [] => "Met à jour les tags".into(),
        [(path, kind)] => {
            let verb = match kind {
                ChangeKind::Added => "Ajoute",
                ChangeKind::Changed => "Modifie",
                ChangeKind::Removed => "Supprime",
            };
            format!("{verb} « {path} »")
        }
        _ => format!("Met à jour {} documents", documents.len()),
    }
}

fn merge_message(notes: &[String]) -> String {
    let mut message = String::from("Réunit les changements de deux ordinateurs");
    if !notes.is_empty() {
        message.push_str("\n\n");
        message.push_str(&notes.join("\n"));
    }
    message
}
