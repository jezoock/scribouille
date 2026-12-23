//! What changes in the folder of the open project, and which of these changes are not the ones of the application itself.

use notify::event::{EventKindMask, ModifyKind};
use notify::{Config, ErrorKind, EventKind, PollWatcher, RecommendedWatcher, RecursiveMode, Watcher};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};
use std::fs::{self, Metadata};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{channel, sync_channel, Receiver, RecvTimeoutError, Sender, SyncSender};
use std::sync::{Arc, Mutex, MutexGuard, PoisonError};
use std::thread;
use std::time::{Duration, Instant, SystemTime};

use crate::disk::{read_file, Root};
use crate::error::{Error, Result};
use crate::path::EntryPath;
use crate::project_file::{PROJECT_FILE, PROJECT_FOLDER};

/// Changes that come closer than this are told together…
const QUIET: Duration = Duration::from_millis(100);
/// …but not later than this after the first one.
const LONGEST_GROUP: Duration = Duration::from_secs(1);
/// More changes than this are told as "anything may have changed".
const MOST_PATHS: usize = 500;
/// How often to look whether the folder of the project itself is still there. Not every system tells it.
const ROOT_CHECK: Duration = Duration::from_secs(2);
/// How often to read the whole folder again when the system cannot watch it.
const POLL: Duration = Duration::from_secs(10);
/// How long the opening of a project waits for the watch of its folder, which takes time in a big one.
const LONGEST_START: Duration = Duration::from_millis(500);

pub type Hash = [u8; 32];

pub fn hash(bytes: &[u8]) -> Hash {
    Sha256::digest(bytes).into()
}

/// Tells an entry from another one that takes its place, and a file from the same one changed, without reading it.
#[derive(Clone, Debug, PartialEq)]
struct Stamp {
    created: Option<SystemTime>,
    inode: u64,
    /// The size and the date of a file. None for a folder, whose date changes with what it holds.
    file: Option<(u64, Option<SystemTime>)>,
}

impl Stamp {
    fn read(path: &Path) -> Option<Self> {
        Some(Self::of(&fs::symlink_metadata(path).ok()?))
    }

    fn of(metadata: &Metadata) -> Self {
        #[cfg(unix)]
        let inode = std::os::unix::fs::MetadataExt::ino(metadata);
        #[cfg(not(unix))]
        let inode = 0;
        Self {
            created: metadata.created().ok(),
            inode,
            file: (!metadata.is_dir()).then(|| (metadata.len(), metadata.modified().ok())),
        }
    }
}

#[derive(Clone, Debug)]
enum State {
    /// A file with these bytes.
    Bytes(Hash),
    /// Created or moved.
    Same(Stamp),
    /// In the trash, or moved to this key.
    Gone(Option<String>),
}

/// The state in which the application has put entries of the project, by key. As long as the disk still has it, the page knows it
/// already: there is nothing to tell. What another application changes is forgotten here, since the page then knows better.
#[derive(Default)]
pub struct Known(BTreeMap<String, State>);

impl Known {
    pub fn wrote(&mut self, key: &str, hash: Hash) {
        self.0.insert(key.into(), State::Bytes(hash));
    }

    pub fn created_folder(&mut self, root: &Root, key: &str) {
        self.set_same(root, key);
    }

    pub fn moved(&mut self, root: &Root, from: &str, to: &str) {
        self.forget(to);
        let inside: Vec<_> = self
            .0
            .keys()
            .filter_map(|key| below(key, from).map(String::from))
            .collect();
        for rest in inside {
            if let Some(state) = self.0.remove(&format!("{from}/{rest}")) {
                self.0.insert(format!("{to}/{rest}"), state);
            }
        }
        match self.0.insert(from.into(), State::Gone(Some(to.into()))) {
            Some(State::Bytes(hash)) => self.wrote(to, hash),
            _ => self.set_same(root, to),
        }
    }

    pub fn trashed(&mut self, key: &str) {
        self.forget(key);
        self.0.insert(key.into(), State::Gone(None));
    }

    fn set_same(&mut self, root: &Root, key: &str) {
        if let Some(stamp) = Stamp::read(&root.join(key)) {
            self.0.insert(key.into(), State::Same(stamp));
        }
    }

    /// Forgets an entry and what it holds.
    fn forget(&mut self, key: &str) {
        self.0.retain(|other, _| other != key && below(other, key).is_none());
    }

    /// Where the entry is now, when it was in a folder that the application moved.
    fn follow(&self, key: &str) -> String {
        let mut key = key.to_string();
        // Each move is followed once: a folder that came back where it was is no longer gone.
        for _ in 0..self.0.len() {
            let moved = ancestors(&key).find_map(|folder| match self.0.get(folder) {
                Some(State::Gone(Some(to))) => Some(format!("{to}{}", &key[folder.len()..])),
                _ => None,
            });
            match moved {
                Some(moved) => key = moved,
                None => break,
            }
        }
        key
    }

    /// Whether the disk has what the application left there.
    fn is_current(&self, root: &Root, key: &str) -> bool {
        let path = root.join(key);
        match self.0.get(key) {
            Some(State::Bytes(known)) => read_file(&path).is_ok_and(|bytes| hash(&bytes) == *known),
            Some(State::Same(stamp)) => Stamp::read(&path).as_ref() == Some(stamp),
            // The disk may find it under another case, when the application changed the one of its name.
            Some(State::Gone(_)) => real_key(root, key).as_deref() != Some(key),
            None => {
                let was_trashed = |folder: &str| matches!(self.0.get(folder), Some(State::Gone(None)));
                ancestors(key).any(was_trashed) && fs::symlink_metadata(path).is_err()
            }
        }
    }
}

/// The path below a folder: `01.md` in `Chapitres` for `Chapitres/01.md`.
fn below<'a>(key: &'a str, folder: &str) -> Option<&'a str> {
    key.strip_prefix(folder)?.strip_prefix('/')
}

/// The folders that hold an entry, the closest first.
fn ancestors(key: &str) -> impl Iterator<Item = &str> {
    key.rmatch_indices('/').map(|(index, _)| &key[..index])
}

/// The key of an entry as its folder writes it: in its own case, and in full where Windows also has a short name. None when it is
/// not there.
fn real_key(root: &Root, key: &str) -> Option<String> {
    let path = root.join(key);
    if fs::symlink_metadata(&path).ok()?.is_symlink() {
        return Some(key.into());
    }
    root.key(&fs::canonicalize(path).ok()?)
}

/// The folder of the open project, which the commands and the watch share.
pub struct Folder {
    pub root: Root,
    known: Mutex<Known>,
    /// The same for every project: a command may still work in the last one while it is opened again.
    one_at_a_time: Arc<Mutex<()>>,
}

/// The right to change something in the folder, alone. What was changed goes in `known`.
pub struct Change<'a> {
    pub known: MutexGuard<'a, Known>,
    _alone: MutexGuard<'a, ()>,
}

impl Folder {
    pub fn new(root: Root, one_at_a_time: Arc<Mutex<()>>) -> Self {
        Self {
            root,
            known: Mutex::default(),
            one_at_a_time,
        }
    }

    /// Waits for the change in progress.
    pub fn change(&self) -> Change<'_> {
        let _alone = lock(&self.one_at_a_time);
        Change {
            known: lock(&self.known),
            _alone,
        }
    }

    /// The result of a command, whose failure may come from the folder of the project itself.
    pub fn check<T>(&self, result: Result<T>) -> Result<T> {
        result.map_err(|error| {
            if self.root.path().is_dir() {
                error
            } else {
                Error::ProjectMissing
            }
        })
    }
}

/// What a mutex guards here is still right after a panic.
pub fn lock<T>(mutex: &Mutex<T>) -> MutexGuard<'_, T> {
    mutex.lock().unwrap_or_else(PoisonError::into_inner)
}

/// What another application changed.
#[derive(Debug, Default, PartialEq)]
pub struct Changes {
    /// Empty with `tags`: anything may have changed, or the tags only.
    pub paths: Vec<EntryPath>,
    pub tags: bool,
}

impl Changes {
    fn anything() -> Self {
        Self {
            paths: Vec::new(),
            tags: true,
        }
    }
}

enum Message {
    /// The key of an entry, and whether it was created, removed or renamed rather than changed.
    Entry(String, bool),
    /// The system lost some changes.
    Unknown,
    /// The system cannot watch more folders.
    Limit,
    Stop,
}

/// Watches a folder until it is dropped.
pub struct Watch {
    messages: Sender<Message>,
    stopped: Arc<AtomicBool>,
}

impl Watch {
    /// What changes after this returns is told. In a folder so big that the watch is not ready yet, it is once it is, as "anything
    /// may have changed".
    pub fn start(folder: Arc<Folder>, tell: impl Fn(Changes) + Send + 'static) -> Result<Self> {
        let (messages, received) = channel();
        let stopped = Arc::new(AtomicBool::new(false));
        let mut watcher = FolderWatcher {
            folder,
            messages: messages.clone(),
            stopped: stopped.clone(),
            tell,
            identity: None,
            system: None,
        };
        // Without a place to wait: a message is received at once, or not at all.
        let (ready, is_ready) = sync_channel(0);
        thread::Builder::new()
            .name("project watch".into())
            .spawn(move || watcher.run(&received, &ready))
            .map_err(Error::internal)?;
        let _ = is_ready.recv_timeout(LONGEST_START);
        Ok(Self { messages, stopped })
    }
}

impl Drop for Watch {
    fn drop(&mut self) {
        self.stopped.store(true, Ordering::Relaxed);
        let _ = self.messages.send(Message::Stop);
    }
}

struct FolderWatcher<T> {
    folder: Arc<Folder>,
    messages: Sender<Message>,
    stopped: Arc<AtomicBool>,
    tell: T,
    /// The folder that is watched. None: there is none at the path of the project.
    identity: Option<Stamp>,
    system: Option<Box<dyn Watcher + Send>>,
}

impl<T: Fn(Changes)> FolderWatcher<T> {
    fn run(&mut self, received: &Receiver<Message>, ready: &SyncSender<()>) {
        self.watch();
        if ready.send(()).is_err() {
            // The project was opened without waiting.
            self.tell(Changes::anything());
        }
        loop {
            let group = match received.recv_timeout(ROOT_CHECK) {
                Ok(message) => Group::collect(message, received),
                Err(RecvTimeoutError::Timeout) => Group::default(),
                Err(RecvTimeoutError::Disconnected) => return,
            };
            if group.stop {
                return;
            }
            let is_other_folder = Stamp::read(self.folder.root.path()) != self.identity;
            if is_other_folder || group.limit {
                self.watch();
            }
            if is_other_folder || group.limit || group.unknown {
                self.folder.change().known.0.clear();
                self.tell(Changes::anything());
            } else {
                let changes = self.by_others(group.entries);
                self.tell(changes);
            }
        }
    }

    fn tell(&self, changes: Changes) {
        if changes != Changes::default() && !self.stopped.load(Ordering::Relaxed) {
            (self.tell)(changes);
        }
    }

    /// Watches the folder that is now at the path of the project, if any.
    fn watch(&mut self) {
        self.system = None;
        let root = self.folder.root.clone();
        self.identity = Stamp::read(root.path());
        if self.identity.is_none() {
            return;
        }
        let kinds =
            EventKindMask::CREATE | EventKindMask::REMOVE | EventKindMask::MODIFY_DATA | EventKindMask::MODIFY_NAME;
        let config = Config::default()
            .with_follow_symlinks(false)
            .with_event_kinds(kinds)
            .with_poll_interval(POLL);
        self.system = self
            .start::<RecommendedWatcher>(&root, config.clone())
            .or_else(|_| self.start::<PollWatcher>(&root, config))
            .ok();
    }

    fn start<W: Watcher + Send + 'static>(
        &self,
        root: &Root,
        config: Config,
    ) -> notify::Result<Box<dyn Watcher + Send>> {
        let messages = self.messages.clone();
        let handler = {
            let root = root.clone();
            move |event| {
                to_messages(&root, event)
                    .into_iter()
                    .for_each(|message| drop(messages.send(message)))
            }
        };
        let mut watcher = W::new(handler, config)?;
        watcher.watch(root.path(), RecursiveMode::Recursive)?;
        Ok(Box::new(watcher))
    }

    /// The changes that are not the ones of the application.
    fn by_others(&self, entries: BTreeMap<String, bool>) -> Changes {
        if entries.len() > MOST_PATHS {
            self.folder.change().known.0.clear();
            return Changes::anything();
        }
        let root = &self.folder.root;
        // A command that has written a file, but not yet said it, would pass for another application.
        let mut change = self.folder.change();
        let known = &mut change.known;
        let mut tags = false;
        let mut changed = BTreeSet::new();
        for (key, is_structure) in entries {
            // The date of a folder changes with what it holds, which has its own message.
            if !is_structure && root.join(&key).is_dir() {
                continue;
            }
            if key == PROJECT_FOLDER || key == PROJECT_FILE {
                if !known.is_current(root, PROJECT_FILE) {
                    known.forget(PROJECT_FILE);
                    tags = true;
                }
                continue;
            }
            let key = known.follow(&key);
            let key = real_key(root, &key).unwrap_or(key);
            if !known.is_current(root, &key) {
                known.forget(&key);
                changed.insert(key);
            }
        }
        let is_whole = |key: &str| !ancestors(key).any(|folder| changed.contains(folder));
        let paths = changed
            .iter()
            .filter(|key| is_whole(key))
            .filter_map(|key| key.clone().try_into().ok())
            .collect();
        Changes { paths, tags }
    }
}

/// The messages for an event of the system. What the tree does not show is left out, apart from `project.json`.
fn to_messages(root: &Root, event: notify::Result<notify::Event>) -> Vec<Message> {
    match event {
        Ok(event) if event.need_rescan() => vec![Message::Unknown],
        Ok(event) => {
            let is_structure =
                !matches!(event.kind, EventKind::Modify(ref kind) if !matches!(kind, ModifyKind::Name(_)));
            let is_shown =
                |key: &String| key == PROJECT_FOLDER || key == PROJECT_FILE || EntryPath::try_from(key.clone()).is_ok();
            let keys = event.paths.iter().filter_map(|path| root.key(path)).filter(is_shown);
            keys.map(|key| Message::Entry(key, is_structure)).collect()
        }
        Err(error) if matches!(error.kind, ErrorKind::MaxFilesWatch) => vec![Message::Limit],
        Err(_) => vec![Message::Unknown],
    }
}

/// The messages that come together.
#[derive(Default)]
struct Group {
    entries: BTreeMap<String, bool>,
    unknown: bool,
    limit: bool,
    stop: bool,
}

impl Group {
    fn collect(first: Message, received: &Receiver<Message>) -> Self {
        let mut group = Self::default();
        let end = Instant::now() + LONGEST_GROUP;
        let mut next = Some(first);
        while let Some(message) = next {
            match message {
                Message::Entry(key, is_structure) => *group.entries.entry(key).or_default() |= is_structure,
                Message::Unknown => group.unknown = true,
                Message::Limit => group.limit = true,
                Message::Stop => {
                    group.stop = true;
                    break;
                }
            }
            let left = end.saturating_duration_since(Instant::now());
            next = if left.is_zero() {
                None
            } else {
                received.recv_timeout(QUIET.min(left)).ok()
            };
        }
        group
    }
}

#[cfg(test)]
mod tests;
