//! What the tests of the domains share: a computer with a real disk, whose user and trash are played by the test.

use serde_json::Value;
use std::collections::VecDeque;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::test::{mock_app, MockRuntime};
use tauri::{App, AppHandle, Listener, Manager};

use crate::error::Result;
use crate::ipc::PROJECT_CHANGED;
use crate::path::EntryPath;
use crate::projects::{self, Native, Project, ProjectId, Projects};
use crate::settings::SettingsStore;
use crate::watch::{lock, Folder};

/// Held by a test that changes the types of document: their list is the one of the whole process.
pub static DOCUMENT_TYPES: Mutex<()> = Mutex::new(());

/// A folder of its own, removed at the end of the test.
pub struct TemporaryFolder(PathBuf);

impl TemporaryFolder {
    pub fn new() -> Self {
        let folder = std::env::temp_dir().join(format!("scribouille-test-{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir(&folder).expect("a temporary folder");
        Self(fs::canonicalize(folder).expect("its real path"))
    }

    pub fn path(&self) -> &Path {
        &self.0
    }
}

impl Drop for TemporaryFolder {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.0);
    }
}

#[derive(Clone, Default)]
struct Person {
    folders: Arc<Mutex<VecDeque<Option<PathBuf>>>>,
    files: Arc<Mutex<VecDeque<Option<PathBuf>>>>,
    has_no_trash: Arc<AtomicBool>,
    /// The name of the entry that cannot go to the trash.
    kept: Arc<Mutex<Option<String>>>,
    refuses: Arc<AtomicBool>,
    questions: Arc<Mutex<Vec<String>>>,
}

impl Native for Person {
    fn choose_folder(&self, _title: &str) -> Option<PathBuf> {
        lock(&self.folders).pop_front().expect("the test chooses a folder")
    }

    fn choose_file(&self, _title: &str) -> Option<PathBuf> {
        lock(&self.files).pop_front().expect("the test chooses a file")
    }

    fn confirm(&self, _title: &str, question: &str, _action: &str) -> bool {
        lock(&self.questions).push(question.into());
        !self.refuses.swap(false, Ordering::Relaxed)
    }

    fn trash(&self, path: &Path) -> bool {
        let is_kept = lock(&self.kept).as_deref() == path.file_name().and_then(|name| name.to_str());
        !is_kept && !self.has_no_trash.load(Ordering::Relaxed) && {
            let trash = path
                .ancestors()
                .find(|folder| folder.join("trash").is_dir())
                .expect("the trash of the test");
            fs::rename(path, trash.join("trash").join(uuid::Uuid::new_v4().to_string())).is_ok()
        }
    }
}

/// The application, with a page that only listens.
pub struct Computer {
    app: App<MockRuntime>,
    person: Person,
    changes: Arc<Mutex<Vec<Value>>>,
    disk: TemporaryFolder,
}

impl Computer {
    pub fn new() -> Self {
        let disk = TemporaryFolder::new();
        for folder in ["trash", "projects"] {
            fs::create_dir(disk.path().join(folder)).expect(folder);
        }
        let app = mock_app();
        let person = Person::default();
        app.manage(SettingsStore::new(disk.path().join("config")));
        app.manage(Projects::new(person.clone()));

        let changes = Arc::new(Mutex::new(Vec::new()));
        let heard = changes.clone();
        app.listen_any(PROJECT_CHANGED, move |event| {
            lock(&heard).push(serde_json::from_str(event.payload()).expect("JSON"));
        });
        Self {
            app,
            person,
            changes,
            disk,
        }
    }

    pub fn app(&self) -> &AppHandle<MockRuntime> {
        self.app.handle()
    }

    pub fn config(&self) -> PathBuf {
        self.disk.path().join("config")
    }

    /// The user chooses this folder in the next dialog, or gives up.
    pub fn choose(&self, folder: Option<&Path>) {
        lock(&self.person.folders).push_back(folder.map(Path::to_path_buf));
    }

    /// The user chooses this file in the next dialog, or gives up.
    pub fn choose_file(&self, file: Option<&Path>) {
        lock(&self.person.files).push_back(file.map(Path::to_path_buf));
    }

    /// The user gives up at the next question.
    pub fn refuse(&self) {
        self.person.refuses.store(true, Ordering::Relaxed);
    }

    /// The questions that the user got since the last call.
    pub fn questions(&self) -> Vec<String> {
        std::mem::take(&mut *lock(&self.person.questions))
    }

    pub fn remove_trash(&self) {
        self.person.has_no_trash.store(true, Ordering::Relaxed);
    }

    /// The entry of this name cannot go to the trash.
    pub fn keep_from_trash(&self, name: &str) {
        *lock(&self.person.kept) = Some(name.into());
    }

    /// How many entries are in the trash.
    pub fn trashed(&self) -> usize {
        fs::read_dir(self.disk.path().join("trash")).expect("the trash").count()
    }

    /// Where the projects of the test are.
    pub fn projects(&self) -> PathBuf {
        self.disk.path().join("projects")
    }

    /// A folder of the disk with these files.
    pub fn folder(&self, name: &str, files: &[(&str, &[u8])]) -> PathBuf {
        let folder = self.projects().join(name);
        fs::create_dir_all(&folder).expect("the folder of the project");
        for (path, content) in files {
            write(&folder, path, content);
        }
        folder
    }

    /// Opens a project with these files, as a user who chooses its folder.
    pub fn open(&self, name: &str, files: &[(&str, &[u8])]) -> Opened {
        let folder = self.folder(name, files);
        self.choose(Some(&folder));
        let project = projects::open(self.app())
            .expect("the project opens")
            .expect("a folder is chosen");
        Opened {
            app: self.app().clone(),
            project,
            folder,
        }
    }

    /// The changes told to the page, once there is one that is right.
    pub fn wait_for_change(&self, is_right: impl Fn(&Value) -> bool) -> Vec<Value> {
        let end = Instant::now() + Duration::from_secs(15);
        loop {
            let changes = lock(&self.changes).clone();
            if changes.iter().any(&is_right) {
                return changes;
            }
            assert!(Instant::now() < end, "only got {changes:?}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// Forgets the changes told so far, including the ones of the last instants.
    pub fn settle(&self) {
        std::thread::sleep(Duration::from_millis(600));
        lock(&self.changes).clear();
    }

    /// The changes told since `settle`, with the ones of the last instants.
    pub fn changes(&self) -> Vec<Value> {
        std::thread::sleep(Duration::from_millis(600));
        lock(&self.changes).clone()
    }
}

/// An open project.
pub struct Opened {
    app: AppHandle<MockRuntime>,
    pub project: Project,
    pub folder: PathBuf,
}

impl Opened {
    /// A project that was opened in another way than `Computer::open`.
    pub fn new(computer: &Computer, project: Project, folder: PathBuf) -> Self {
        let app = computer.app().clone();
        Self { app, project, folder }
    }

    pub fn app(&self) -> &AppHandle<MockRuntime> {
        &self.app
    }

    pub fn id(&self) -> ProjectId {
        self.project.id.clone()
    }

    pub fn shared(&self) -> Arc<Folder> {
        projects::opened(self.app(), &self.project.id)
            .expect("the project is open")
            .folder
            .clone()
    }

    pub fn write_file(&self, path: &str, content: &[u8]) {
        write(&self.folder, path, content);
    }

    pub fn read_file(&self, path: &str) -> Vec<u8> {
        fs::read(self.folder.join(path)).expect(path)
    }

    /// Every file and folder, hidden or not.
    pub fn all_files(&self) -> Vec<String> {
        fn add(folder: &Path, root: &Path, files: &mut Vec<String>) {
            for entry in fs::read_dir(folder).expect("the folder").flatten() {
                let path = entry.path();
                files.push(
                    path.strip_prefix(root)
                        .expect("inside")
                        .to_string_lossy()
                        .replace('\\', "/"),
                );
                if entry.file_type().expect("a type").is_dir() {
                    add(&path, root, files);
                }
            }
        }
        let mut files = Vec::new();
        add(&self.folder, &self.folder, &mut files);
        files.sort();
        files
    }
}

pub fn path(text: &str) -> EntryPath {
    EntryPath::try_from(text.to_string()).expect(text)
}

/// The code of the error of a command.
pub fn code<T: std::fmt::Debug>(result: Result<T>) -> String {
    let error = serde_json::to_value(result.expect_err("the command is refused")).expect("JSON");
    error["code"].as_str().expect("a code").into()
}

/// Writes a file as most applications do, in place, and creates its folders.
pub fn write(folder: &Path, path: &str, content: &[u8]) {
    let path = folder.join(path);
    fs::create_dir_all(path.parent().expect("a folder")).expect("the folder of the file");
    fs::write(&path, content).expect("the file");
}

/// Makes a link to a file or a folder. False on a Windows where the user may not.
pub fn link(target: &Path, at: &Path) -> bool {
    #[cfg(unix)]
    let result = std::os::unix::fs::symlink(target, at);
    #[cfg(windows)]
    let result = if target.is_dir() {
        std::os::windows::fs::symlink_dir(target, at)
    } else {
        std::os::windows::fs::symlink_file(target, at)
    };
    match result {
        // ERROR_PRIVILEGE_NOT_HELD
        Err(error) if cfg!(windows) && error.raw_os_error() == Some(1314) => {
            eprintln!("not tested: this user may not create a link");
            false
        }
        result => {
            result.expect("the link");
            true
        }
    }
}
