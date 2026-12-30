//! The repository of a project, with the `git` of the machine: `docs/git.md` describes how it is used.

mod merge;
mod program;
mod repository;
mod safety;
mod sync;
mod write;

use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, UNIX_EPOCH};

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime};

use crate::disk::{failure, read_file, retry, Root, LARGEST_FILE};
use crate::documents::{self, DocumentType};
use crate::error::{Error, Result};
use crate::machine::Machine;
use crate::page;
use crate::path::EntryPath;
use crate::process::Stop;
use crate::projects::{choose_folder, confirm, open_folder, opened, Project, ProjectId};
use crate::settings::visible;
use crate::watch::lock;
use merge::{Choice, Merged};
use program::{network_failure, Git, IsStopped};
use repository::{Item, Repo, Tree};
use sync::{Exchange, Pending};
use write::Step;

/// A repository of GitHub: `owner/name`. Never an address, since git can run a program for some of them (`ext::…`).
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(try_from = "String", into = "String")]
#[cfg_attr(test, ts(as = "String"))]
pub struct Repository(String);

impl Repository {
    pub fn as_str(&self) -> &str {
        &self.0
    }

    fn name(&self) -> &str {
        self.0.rsplit('/').next().unwrap_or_default()
    }
}

impl TryFrom<String> for Repository {
    type Error = &'static str;

    fn try_from(text: String) -> std::result::Result<Self, Self::Error> {
        let only = |part: &str, punctuation: &[char]| {
            part.chars()
                .all(|character| character.is_ascii_alphanumeric() || punctuation.contains(&character))
        };
        let valid = text.split_once('/').is_some_and(|(owner, name)| {
            (1..=39).contains(&owner.len())
                && (1..=100).contains(&name.len())
                && only(owner, &['-'])
                && only(name, &['-', '_', '.'])
                && !text.starts_with('-')
                && !matches!(name, "." | "..")
        });
        if valid {
            Ok(Self(text))
        } else {
            Err("not a repository of GitHub")
        }
    }
}

impl From<Repository> for String {
    fn from(repository: Repository) -> Self {
        repository.0
    }
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum GitStatus {
    Unavailable {
        /// The version that is installed, when it is too old. Null: git is not installed.
        outdated: Option<String>,
    },
    /// The project has no repository.
    None,
    Repository {
        /// The address of the remote repository, to show only. Null: the project is not linked.
        remote: Option<String>,
        /// The documents to commit, and `project.json`: those that differ from the last commit.
        changes: u32,
        /// The commits to push.
        ahead: u32,
        /// The commits to pull, as of the last synchronisation.
        behind: u32,
        /// The documents that wait for `git_resolve`. The disk has the version of the user, without conflict markers.
        conflicts: Vec<Conflict>,
    },
}

/// A document that both sides changed, in ways that cannot be put together.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Conflict {
    pub path: EntryPath,
    pub kind: ConflictKind,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum ConflictKind {
    BothChanged,
    /// Removed or moved on this computer, changed on the other side: to keep mine is to remove it there too.
    RemovedHere,
    /// Changed on this computer, removed or moved on the other side: to keep theirs is to remove it here too.
    RemovedThere,
}

/// What the application does not synchronise.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum GitLimit {
    /// The project is a part of a bigger repository, whose folder is one of its parents.
    InsideRepository,
    /// The repository of the project is in another folder: a worktree, a submodule.
    Elsewhere,
    /// Other repositories are in this one.
    Submodules,
    /// The repository is not on a branch.
    Detached,
    /// A merge or a rebase, started with git, is not finished.
    Unfinished,
    /// The project is linked to something else than a repository of GitHub, over `https` or `ssh`.
    NotGithub,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct SyncProgress {
    pub step: SyncStep,
    /// From 0 to 100. Null when it is not known.
    pub percent: Option<u8>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum SyncStep {
    Clone,
    Commit,
    Pull,
    Push,
}

/// The version of a document in conflict to keep: the one of the user, or the one of the remote repository.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum ConflictSide {
    Mine,
    Theirs,
}

/// What the page needs to show the two versions of a document in conflict, besides the text of the user, which it reads as any
/// document.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct OtherVersion {
    /// The text of the other side, as `document_read` gives one. Null: it is removed there, or is not a text that the application
    /// edits.
    pub text: Option<String>,
    /// When the file of this computer was last changed, in seconds since 1970. Null: it is removed here.
    pub changed_here: Option<u32>,
    /// When the other side last changed it, or removed it. Null when it is not known.
    pub changed_there: Option<u32>,
}

/// Where the repositories are, and how to get there. The tests have them on their disk.
#[derive(Clone, PartialEq)]
struct Host {
    /// Followed by `owner/name.git`.
    base: String,
    protocols: String,
}

impl Host {
    fn github() -> Self {
        Self {
            base: "https://github.com/".into(),
            protocols: "https:ssh".into(),
        }
    }

    fn address(&self, repository: &Repository) -> String {
        format!("{}{}.git", self.base, repository.as_str())
    }

    /// Whether the application may send something to this address.
    fn accepts(&self, address: &str) -> bool {
        safety::on_github(address).is_some() || (*self != Self::github() && address.starts_with(&self.base))
    }
}

struct State {
    host: Host,
    machine: Box<dyn Fn() -> Machine + Send + Sync>,
    /// The program that was used last.
    program: Mutex<Option<PathBuf>>,
    /// What is in progress: one thing at a time.
    current: Mutex<Option<Arc<Stop>>>,
    /// Tells that `current` is free again.
    ended: Condvar,
}

/// How long to wait for something in progress whose page is gone.
const FAREWELL: Duration = Duration::from_secs(4);

/// Something in progress, until it is dropped.
struct Work<'a> {
    state: &'a State,
    stop: Arc<Stop>,
}

impl State {
    fn begin(&self) -> Result<Work<'_>> {
        let mut current = lock(&self.current);
        if current.as_ref().is_some_and(|stop| stop.is_requested()) {
            current = self.wait(current);
        }
        if current.is_some() {
            return Err(Error::GitBusy);
        }
        let stop = Arc::new(Stop::default());
        *current = Some(stop.clone());
        Ok(Work { state: self, stop })
    }

    /// The page is gone: ends what it asked for.
    fn abandon(&self) {
        if let Some(stop) = &*lock(&self.current) {
            stop.request();
        }
    }

    fn wait<'a>(&'a self, current: MutexGuard<'a, Option<Arc<Stop>>>) -> MutexGuard<'a, Option<Arc<Stop>>> {
        let waited = self
            .ended
            .wait_timeout_while(current, FAREWELL, |current| current.is_some());
        waited.unwrap_or_else(PoisonError::into_inner).0
    }

    fn git(&self, is_stopped: IsStopped) -> Result<Git> {
        Git::find(&(self.machine)(), &self.host.protocols, is_stopped, &self.program)
    }
}

impl Drop for Work<'_> {
    fn drop(&mut self) {
        *lock(&self.state.current) = None;
        self.state.ended.notify_all();
    }
}

/// Starts what this domain needs: its state, and the end of what is in progress with its page.
pub fn setup<R: Runtime>(app: &AppHandle<R>) -> Result<()> {
    install(app, Host::github(), Machine::current)
}

fn install<R: Runtime>(
    app: &AppHandle<R>,
    host: Host,
    machine: impl Fn() -> Machine + Send + Sync + 'static,
) -> Result<()> {
    app.manage(State {
        host,
        machine: Box::new(machine),
        program: Mutex::default(),
        current: Mutex::default(),
        ended: Condvar::new(),
    });
    let abandon = |app: &AppHandle<R>| app.state::<State>().abandon();
    let wait = |app: &AppHandle<R>| {
        let state = app.state::<State>();
        drop(state.wait(lock(&state.current)));
    };
    app.plugin(page::watcher("scribouille-git", abandon, wait))
        .map_err(Error::internal)
}

fn state<R: Runtime>(app: &AppHandle<R>) -> Result<tauri::State<'_, State>> {
    app.try_state()
        .ok_or_else(|| Error::internal("the repositories are not set up"))
}

/// Whether something is in progress for the page.
pub fn is_busy<R: Runtime>(app: &AppHandle<R>) -> bool {
    let state = app.try_state::<State>();
    state.is_some_and(|state| lock(&state.current).as_ref().is_some_and(|stop| !stop.is_requested()))
}

/// Without waiting for what is in progress, nor for a save.
pub fn status<R: Runtime>(app: &AppHandle<R>, project: ProjectId) -> Result<GitStatus> {
    let folder = &opened(app, &project)?.folder;
    let git = match state(app)?.git(Arc::new(|| false)) {
        Err(Error::GitUnavailable) => return Ok(GitStatus::Unavailable { outdated: None }),
        Err(Error::GitTooOld { version }) => {
            return Ok(GitStatus::Unavailable {
                outdated: Some(version),
            })
        }
        git => git?,
    };
    folder.check(read_status(git, &folder.root))
}

fn read_status(git: Git, root: &Root) -> Result<GitStatus> {
    let Some(repo) = Repo::open(git, root)? else {
        return Ok(GitStatus::None);
    };
    let head = repo.head()?;
    let changes = repo.changes(None, true)?.visible.len();
    let (ahead, behind) = match &head.commit {
        Some(commit) => {
            let target = repo.upstream(&head.branch).unwrap_or(&head.branch);
            let theirs = repo.commit(&format!("refs/remotes/origin/{target}"))?;
            repo.distance(commit, theirs.as_deref())?
        }
        None => (0, 0),
    };
    let pending = Pending::load(&repo)?.unwrap_or_default();
    Ok(GitStatus::Repository {
        remote: repo.remote().map(safety::shown),
        changes: changes.try_into().unwrap_or(u32::MAX),
        ahead,
        behind,
        conflicts: pending.choices.iter().map(Choice::conflict).collect(),
    })
}

pub fn link<R: Runtime>(app: &AppHandle<R>, project: ProjectId, repository: Repository) -> Result<bool> {
    let opened = opened(app, &project)?;
    let folder = &opened.folder;
    let state = state(app)?;
    let _work = state.begin()?;
    let git = state.git(Arc::new(|| false))?;
    let root = &folder.root;
    let address = state.host.address(&repository);

    let repo = folder.check(Repo::open(git.clone(), root))?;
    let is_inside = || {
        root.path()
            .ancestors()
            .skip(1)
            .any(|parent| parent.join(".git").exists())
    };
    if repo.is_none() && is_inside() {
        return Err(GitLimit::InsideRepository.into());
    }
    let before = repo.as_ref().and_then(|repo| repo.remote());
    let is_linked = |before: &str| state.host.accepts(before) && safety::is_same(before, &address);
    if before.is_some_and(is_linked) {
        return Ok(true);
    }
    // Both come with the folder.
    let name = visible(&opened.project.name);
    let mut question = format!(
        "Lier le projet « {name} » à ce dépôt ?\n\n{address}\n\nChaque synchronisation y enverra tous les documents du projet. \
         Dans un dépôt public, tout le monde peut les lire."
    );
    if let Some(before) = before {
        question += &format!("\n\nIl ne sera plus lié à {}.", visible(&safety::shown(before)));
    }
    if !confirm(app, "Lier à un dépôt GitHub", &question, "Lier")? {
        return Ok(false);
    }

    let _alone = folder.change();
    if repo.is_none() {
        // Without a model: it could have hooks.
        let arguments = ["init", "--quiet", "--template=", "--initial-branch=main"];
        git.command(arguments, dunce::simplified(root.path())).output()?;
    }
    let Some(repo) = Repo::open(git, root)? else {
        return Err(Error::internal("git made no repository"));
    };
    if repo.setting("remote.origin.url").is_some() {
        // With what is known of its branches.
        repo.run(["remote", "remove", "origin"]).output()?;
    }
    repo.run(["remote", "add", "--", "origin", &address]).output()?;
    Pending::clear(&repo)?;
    Ok(true)
}

pub fn clone<R: Runtime>(
    app: &AppHandle<R>,
    repository: Repository,
    events: Channel<SyncProgress>,
) -> Result<Option<Project>> {
    let state = state(app)?;
    let work = state.begin()?;
    let stop = work.stop.clone();
    let git = state.git(Arc::new(move || stop.is_requested()))?;
    let name = repository.name();
    // `.git` for example.
    let name = EntryPath::try_from(name.to_string()).map_err(|_| Error::InvalidPath { path: name.into() })?;
    let Some(parent) = choose_folder(app, &format!("Où cloner « {name} » ?"))? else {
        return Ok(None);
    };
    let folder = parent.join(name.as_str());
    fs::create_dir(&folder).map_err(|error| failure(error, &name))?;
    let cloned = fill(&git, &folder, &state.host.address(&repository), &events)
        // The page is gone, and the project would open without it.
        .and_then(|()| git.check())
        .and_then(|()| open_folder(app, &folder));
    if cloned.is_err() {
        // It was made above: nothing in it is from the user.
        let _ = retry(|| fs::remove_dir_all(&folder));
    }
    cloned.map(Some)
}

/// Clones a repository in an empty folder.
fn fill(git: &Git, folder: &Path, address: &str, events: &Channel<SyncProgress>) -> Result<()> {
    let tell = |step, percent| {
        // It fails when the page is gone, which ends this in another way.
        let _ = events.send(SyncProgress { step, percent });
    };
    tell(SyncStep::Clone, None);
    let folder = dunce::canonicalize(folder).map_err(|error| failure(error, folder.display()))?;
    let options = [
        "clone",
        "--no-checkout",
        "--template=",
        "--origin=origin",
        "--no-recurse-submodules",
        "--progress",
        "--",
        address,
    ];
    let arguments = options.map(OsString::from).into_iter().chain([folder.clone().into()]);
    let output = git
        .command(arguments, &folder)
        .network(&mut |percent| tell(SyncStep::Clone, Some(percent)))?;
    if output.code != Some(0) {
        return Err(network_failure(&output.errors));
    }

    let root = Root::new(&folder).map_err(|error| failure(error, folder.display()))?;
    let repo = Repo::open(git.clone(), &root)?.ok_or_else(|| Error::internal("git made no repository"))?;
    if repo.head()?.commit.is_none() {
        // Nothing was ever sent to it.
        return Ok(());
    }
    // As a synchronisation writes them, for the names that this disk cannot hold together.
    let work = repo.work_folder()?;
    let (index, files) = (work.path().join("index"), work.path().join("files"));
    let Merged::Tree { id, .. } = merge::fit(&repo, &index, &Tree::new(), "HEAD")? else {
        return Err(Error::internal("nothing to choose in a clone"));
    };
    let steps = sync::steps(&Tree::new(), &repo.tree(Some(&id))?);
    write::prepare(&repo, &index, &files, &steps)?;
    write::write(&root, &files, &steps, &|| git.check())?;
    repo.align_index(&|_| true)
}

pub fn sync<R: Runtime>(app: &AppHandle<R>, project: ProjectId, events: Channel<SyncProgress>) -> Result<GitStatus> {
    let tell = |step, percent| {
        // It fails when the page is gone, which ends this in another way.
        let _ = events.send(SyncProgress { step, percent });
    };
    change(app, &project, &tell, |sync| sync.run())
}

pub fn resolve<R: Runtime>(
    app: &AppHandle<R>,
    project: ProjectId,
    path: EntryPath,
    keep: ConflictSide,
) -> Result<GitStatus> {
    change(app, &project, &|_, _| {}, |sync| {
        let missing = || Error::NotFound { path: path.to_string() };
        let mut pending = Pending::load(sync.repo)?.ok_or_else(missing)?;
        let place = pending.choices.iter().position(|choice| choice.path == path);
        let choice = pending.choices.remove(place.ok_or_else(missing)?);
        match keep {
            ConflictSide::Theirs => sync.take(&choice)?,
            ConflictSide::Mine => drop(pending.refused.insert(path.to_string(), choice.theirs)),
        }
        pending.save(sync.repo)
    })
}

/// Only for a document that waits for a choice. Writes nothing in the project.
pub fn other_version<R: Runtime>(app: &AppHandle<R>, project: ProjectId, path: EntryPath) -> Result<OtherVersion> {
    let current = opened(app, &project)?;
    let is_stopped = {
        let (app, project) = (app.clone(), project.clone());
        move || opened(&app, &project).is_err()
    };
    let git = state(app)?.git(Arc::new(is_stopped))?;
    let folder = &current.folder;
    folder.check((|| {
        let repo = Repo::open(git, &folder.root)?.ok_or(Error::GitNotLinked)?;
        let missing = || Error::NotFound { path: path.to_string() };
        let pending = Pending::load(&repo)?.ok_or_else(missing)?;
        let choice = pending.choices.iter().find(|choice| choice.path == path);
        let choice = choice.ok_or_else(missing)?;
        let text = match &choice.theirs {
            Some(item) => text_of(&repo, &path, item)?,
            None => None,
        };
        let changed_here = fs::metadata(folder.root.path().join(path.as_str()))
            .and_then(|metadata| metadata.modified())
            .ok()
            .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
            .and_then(|since| since.as_secs().try_into().ok());
        Ok(OtherVersion {
            text,
            changed_here,
            changed_there: repo.changed_at(&pending.theirs, path.as_str())?,
        })
    })())
}

/// The text of a file of the other side, as `git_resolve` would write it. None when it is not one that the application edits.
fn text_of(repo: &Repo, path: &EntryPath, item: &Item) -> Result<Option<String>> {
    // Not a link, and not a file that no one can read in a window.
    if DocumentType::of(path).is_none() || !item.mode.starts_with("100") || repo.size(item)? > LARGEST_FILE {
        return Ok(None);
    }
    let work = repo.work_folder()?;
    let (index, files) = (work.path().join("index"), work.path().join("files"));
    let step = Step {
        path: path.to_string(),
        old: None,
        new: Some(item.clone()),
    };
    repo.set_items(Some(&index), &[(step.path.clone(), step.new.clone())])?;
    write::prepare(repo, &index, &files, &[step])?;
    let bytes = read_file(&files.join(path.as_str())).map_err(|error| failure(error, path))?;
    Ok(documents::text_of(&bytes))
}

/// Runs something on the repository of the open project, and gives the state it ends with. It ends early when the project closes.
fn change<R: Runtime>(
    app: &AppHandle<R>,
    project: &ProjectId,
    tell: &dyn Fn(SyncStep, Option<u8>),
    run: impl FnOnce(&Exchange) -> Result<()>,
) -> Result<GitStatus> {
    let current = opened(app, project)?;
    let state = state(app)?;
    let work = state.begin()?;
    let is_stopped = {
        let (app, project, stop) = (app.clone(), project.clone(), work.stop.clone());
        move || stop.is_requested() || opened(&app, &project).is_err()
    };
    let folder = &current.folder;
    let git = state.git(Arc::new(is_stopped))?;
    folder.check((|| {
        let repo = Repo::open(git.clone(), &folder.root)?.ok_or(Error::GitNotLinked)?;
        let address = repo.remote().ok_or(Error::GitNotLinked)?.to_string();
        if !state.host.accepts(&address) {
            return Err(GitLimit::NotGithub.into());
        }
        run(&Exchange::new(&repo, folder, address, tell)?)?;
        read_status(git, &folder.root)
    })())
}

#[cfg(test)]
mod tests;
