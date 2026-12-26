//! The projects: a folder chosen by the user, the recent ones, and what changes in the open one.

use serde::{Deserialize, Serialize};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_dialog::{DialogExt, FileDialogBuilder, MessageDialogButtons};

use crate::disk::{failure, Root};
use crate::error::{Error, Result};
use crate::ipc;
use crate::path::EntryPath;
use crate::settings::{self, RecentProject, SettingsStore};
use crate::watch::{lock, Folder, Watch};

/// Names a project without its folder, which the page never sends. Random, made when the folder is first opened, and kept in the
/// settings with it.
#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProjectId(pub String);

/// A folder of the user. One project is open at a time: opening another one closes it.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Project {
    pub id: ProjectId,
    /// The name of the folder.
    pub name: String,
    /// Where the folder is, to show only: `~/Documents/Roman`.
    pub location: String,
}

/// Something changed in the open project, in another application or by a synchronisation. What the commands of the page do is not
/// told.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProjectChange {
    pub project: ProjectId,
    /// The entries that were created, changed or removed; only the folder when a whole folder was. Empty when it is not known:
    /// anything may have changed.
    pub paths: Vec<EntryPath>,
    /// The tags may have changed.
    pub tags: bool,
}

/// The least time to read a question.
const READING_TIME: Duration = Duration::from_secs(1);

/// What the user and the system do, that the tests replace.
pub trait Native: Send + Sync + 'static {
    /// Asks for a folder. None when the user gives up.
    fn choose_folder(&self, title: &str) -> Option<PathBuf>;
    /// Asks for a file. None when the user gives up.
    fn choose_file(&self, title: &str) -> Option<PathBuf>;
    /// Asks a question, whose answer is the name of an action or "Annuler". False when the user gives up.
    fn confirm(&self, title: &str, question: &str, action: &str) -> bool;
    /// Sends an entry to the trash of the system. False when it cannot: the entry is then still there.
    fn trash(&self, path: &Path) -> bool;
}

struct System<R: Runtime>(AppHandle<R>);

impl<R: Runtime> System<R> {
    fn file_dialog(&self, title: &str) -> FileDialogBuilder<R> {
        let dialog = self.0.dialog().file().set_title(title);
        match self.0.get_webview_window("main") {
            Some(window) => dialog.set_parent(&window),
            None => dialog,
        }
    }
}

impl<R: Runtime> Native for System<R> {
    fn choose_folder(&self, title: &str) -> Option<PathBuf> {
        self.file_dialog(title).blocking_pick_folder()?.into_path().ok()
    }

    fn choose_file(&self, title: &str) -> Option<PathBuf> {
        self.file_dialog(title).blocking_pick_file()?.into_path().ok()
    }

    fn confirm(&self, title: &str, question: &str, action: &str) -> bool {
        loop {
            let buttons = MessageDialogButtons::OkCancelCustom(action.into(), "Annuler".into());
            let mut dialog = self.0.dialog().message(question).title(title).buttons(buttons);
            if let Some(window) = self.0.get_webview_window("main") {
                dialog = dialog.parent(&window);
            }
            // The system makes the action the default one, and gives no choice: a page that asks while the user writes could get the
            // Enter meant for the text. Nobody has read the question that fast, so it is asked again.
            let start = Instant::now();
            let is_accepted = dialog.blocking_show();
            if !is_accepted || start.elapsed() > READING_TIME {
                return is_accepted;
            }
        }
    }

    fn trash(&self, path: &Path) -> bool {
        #[allow(unused_mut)]
        let mut context = trash::TrashContext::new();
        // Not through the Finder, which needs an authorisation of the user.
        #[cfg(target_os = "macos")]
        trash::macos::TrashContextExtMacos::set_delete_method(&mut context, trash::macos::DeleteMethod::NsFileManager);
        context.delete(path).is_ok()
    }
}

/// The state of this domain.
pub struct Projects {
    native: Box<dyn Native>,
    opened: Mutex<Option<Arc<OpenProject>>>,
    /// Held while a project is opened or closed, so that the settings and the open project agree.
    switching: Mutex<()>,
    /// Held while something changes in a project: see `Folder::change`.
    one_at_a_time: Arc<Mutex<()>>,
}

impl Projects {
    pub fn new(native: impl Native) -> Self {
        Self {
            native: Box::new(native),
            opened: Mutex::default(),
            switching: Mutex::default(),
            one_at_a_time: Arc::default(),
        }
    }
}

/// The open project, as the other domains use it.
pub struct OpenProject {
    pub project: Project,
    pub folder: Arc<Folder>,
    _watch: Watch,
}

/// Starts what this domain needs: its state, its plugins.
pub fn setup<R: Runtime>(app: &AppHandle<R>) -> Result<()> {
    app.plugin(tauri_plugin_dialog::init()).map_err(Error::internal)?;
    let folder = app.path().app_config_dir().map_err(Error::internal)?;
    app.manage(SettingsStore::new(folder));
    app.manage(Projects::new(System(app.clone())));
    Ok(())
}

fn state<R: Runtime>(app: &AppHandle<R>) -> Result<tauri::State<'_, Projects>> {
    app.try_state()
        .ok_or_else(|| Error::internal("the projects are not set up"))
}

/// The open project, when it is this one.
pub fn opened<R: Runtime>(app: &AppHandle<R>, project: &ProjectId) -> Result<Arc<OpenProject>> {
    let opened = lock(&state(app)?.opened).clone();
    opened
        .filter(|opened| opened.project.id == *project)
        .ok_or(Error::ProjectNotOpen)
}

/// Asks the user for a folder. None when the user gives up.
pub fn choose_folder<R: Runtime>(app: &AppHandle<R>, title: &str) -> Result<Option<PathBuf>> {
    Ok(state(app)?.native.choose_folder(title))
}

/// Asks the user for a file. None when the user gives up.
pub fn choose_file<R: Runtime>(app: &AppHandle<R>, title: &str) -> Result<Option<PathBuf>> {
    Ok(state(app)?.native.choose_file(title))
}

/// Asks the user to accept an action. False when the user gives up.
pub fn confirm<R: Runtime>(app: &AppHandle<R>, title: &str, question: &str, action: &str) -> Result<bool> {
    Ok(state(app)?.native.confirm(title, question, action))
}

/// Sends an entry to the trash of the system. False when it cannot.
pub fn send_to_trash<R: Runtime>(app: &AppHandle<R>, path: &Path) -> Result<bool> {
    Ok(state(app)?.native.trash(path))
}

pub fn open<R: Runtime>(app: &AppHandle<R>) -> Result<Option<Project>> {
    match choose_folder(app, "Ouvrir un dossier")? {
        Some(folder) => open_folder(app, &folder).map(Some),
        None => Ok(None),
    }
}

pub fn create<R: Runtime>(app: &AppHandle<R>, name: EntryPath) -> Result<Option<Project>> {
    if name.parent().is_some() {
        return Err(Error::InvalidPath { path: name.into() });
    }
    let Some(parent) = choose_folder(app, &format!("Où créer « {name} » ?"))? else {
        return Ok(None);
    };
    let folder = parent.join(name.as_str());
    fs::create_dir(&folder).map_err(|error| failure(error, &name))?;
    open_folder(app, &folder).map(Some)
}

pub fn recent<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<Project>> {
    let recent = settings::load(app)?.recent_projects;
    Ok(recent.iter().map(|project| describe(app, project)).collect())
}

pub fn reopen<R: Runtime>(app: &AppHandle<R>, project: ProjectId) -> Result<Project> {
    let mut recent = settings::load(app)?.recent_projects.into_iter();
    let recent = recent
        .find(|recent| recent.id == project)
        .ok_or(Error::ProjectNotOpen)?;
    enter(app, recent)
}

pub fn close<R: Runtime>(app: &AppHandle<R>, project: ProjectId) -> Result<()> {
    let state = state(app)?;
    let _switching = lock(&state.switching);
    opened(app, &project)?;
    settings::update(app, |file| file.last_project = None)?;
    *lock(&state.opened) = None;
    Ok(())
}

/// Opens a folder that the user chose, with the id it already has if it was opened before.
pub fn open_folder<R: Runtime>(app: &AppHandle<R>, folder: &Path) -> Result<Project> {
    // The real folder, so that it is always the same whatever the way to it.
    let folder = dunce::canonicalize(folder).map_err(|error| failure(error, folder.display()))?;
    if folder.to_str().is_none() {
        // It could not be written in the settings.
        return Err(Error::InvalidPath {
            path: folder.display().to_string(),
        });
    }
    let recent = settings::load(app)?.recent_projects;
    let known = recent
        .into_iter()
        .find(|recent| is_same_folder(&recent.folder, &folder));
    let project = known.unwrap_or_else(|| RecentProject {
        id: ProjectId(uuid::Uuid::new_v4().to_string()),
        folder,
    });
    enter(app, project)
}

/// The disk is only read when the names are the same in another case: a disk of the network may take long to answer.
fn is_same_folder(folder: &Path, other: &Path) -> bool {
    let lower_case = |path: &Path| path.to_string_lossy().to_lowercase();
    folder == other
        || (lower_case(folder) == lower_case(other) && same_file::is_same_file(folder, other).unwrap_or(false))
}

/// Opens a project in the place of the one that is open, which stays open when this fails.
fn enter<R: Runtime>(app: &AppHandle<R>, recent: RecentProject) -> Result<Project> {
    let state = state(app)?;
    let _switching = lock(&state.switching);
    let project = describe(app, &recent);
    let root = Root::new(&recent.folder).map_err(|error| match failure(error, &project.location) {
        Error::NotFound { .. } => Error::ProjectMissing,
        error => error,
    })?;

    let current = opened(app, &project.id)
        .ok()
        .filter(|current| current.folder.root == root);
    let next = match current {
        Some(current) => current,
        None => {
            let folder = Arc::new(Folder::new(root, state.one_at_a_time.clone()));
            let (app, id) = (app.clone(), project.id.clone());
            let watch = Watch::start(folder.clone(), move |changes| {
                let project = id.clone();
                let (paths, tags) = (changes.paths, changes.tags);
                // It only fails when the window is closing.
                let _ = ipc::project_changed(&app, &ProjectChange { project, paths, tags });
            })?;
            Arc::new(OpenProject {
                project: project.clone(),
                folder,
                _watch: watch,
            })
        }
    };
    settings::update(app, |file| {
        file.last_project = Some(recent.id.clone());
        file.recent_projects.retain(|other| other.id != recent.id);
        file.recent_projects.insert(0, recent.clone());
    })?;
    *lock(&state.opened) = Some(next);
    Ok(project)
}

fn describe<R: Runtime>(app: &AppHandle<R>, recent: &RecentProject) -> Project {
    let folder = &recent.folder;
    let home = app.path().home_dir().ok();
    let in_home = home.and_then(|home| folder.strip_prefix(home).ok().map(|rest| Path::new("~").join(rest)));
    let location = in_home.as_ref().unwrap_or(folder).display().to_string();
    Project {
        id: recent.id.clone(),
        // The root of a disk has no name.
        name: folder
            .file_name()
            .unwrap_or(folder.as_os_str())
            .to_string_lossy()
            .into(),
        // A folder of the network on Windows, as the user knows it.
        location: location
            .strip_prefix(r"\\?\UNC\")
            .map(|share| format!(r"\\{share}"))
            .unwrap_or(location),
    }
}

#[cfg(test)]
mod tests;
