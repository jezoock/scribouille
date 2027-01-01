//! The folders and the documents of a project.

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{self, ErrorKind};
use std::path::Path;
use std::sync::{PoisonError, RwLock};
use tauri::{AppHandle, Runtime};

use crate::disk::{failure, is_same_entry, read_file, rename_new, rename_same, Draft, Place};
use crate::error::{Error, Result};
use crate::order;
use crate::pairs::{node_at, Kind, Names, Node};
use crate::path::EntryPath;
use crate::project_file::{self, ProjectFile};
use crate::projects::{opened, send_to_trash, ProjectId};
use crate::watch::{hash, Change, Folder, Hash};

/// What a document is written in: a text type of k-meleon. A type of a plugin is a name that a manifest gives, never the page.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(type = "'markdown' | 'plain' | (string & {})"))]
#[serde(try_from = "String", into = "String")]
pub enum DocumentType {
    Markdown,
    Plain,
    OfPlugin(String),
}

/// What edits a type of document that the application does not.
#[derive(Clone, Copy, Debug, Serialize)]
pub struct OfficialPlugin {
    id: &'static str,
    name: &'static str,
}

/// The types of the plugins that are ready, by extension.
static OF_PLUGINS: RwLock<Vec<(String, DocumentType)>> = RwLock::new(Vec::new());

impl DocumentType {
    /// The extensions the application edits by itself, the first ones of the list. The interface reads them in
    /// `src/backend/generated.ts`, and those of the plugins in their manifests.
    pub const EXTENSIONS: &[(&str, Self)] = &[("md", Self::Markdown), ("txt", Self::Plain)];

    /// The extensions of the official plugins, whose place in the list is after those of the application: a document keeps its folder,
    /// its name and its order when its plugin is not there. It then has no type.
    pub const OFFICIAL: &[(&str, OfficialPlugin)] = &[(
        "fountain",
        OfficialPlugin {
            id: "screenplay",
            name: "Scénario",
        },
    )];

    /// The type of a document, from its extension in any case. None: the application cannot edit it.
    pub fn of(path: &EntryPath) -> Option<Self> {
        Self::find(path.name()).and_then(|(_, _, document_type)| document_type)
    }

    /// The name of a document without its extension, and the place of this one in the list. Also when its plugin is not there.
    pub fn split(name: &str) -> Option<(&str, usize)> {
        Self::find(name).map(|(stem, place, _)| (stem, place))
    }

    fn find(name: &str) -> Option<(&str, usize, Option<Self>)> {
        let (stem, extension) = name.rsplit_once('.')?;
        let of_plugins = OF_PLUGINS.read().unwrap_or_else(PoisonError::into_inner);
        let own = Self::EXTENSIONS.iter().map(|(known, own)| (*known, Some(own)));
        let official = Self::OFFICIAL.iter().map(|(known, _)| (*known, None));
        let added = of_plugins.iter().map(|(known, added)| (known.as_str(), Some(added)));
        let all = own.chain(official).chain(added).enumerate();
        let mut same = all.filter(|(_, (known, _))| known.eq_ignore_ascii_case(extension));
        let (place, (_, document_type)) = same.next()?;
        // The place of an official plugin, which is with the others when it is there.
        let document_type = document_type.or_else(|| same.find_map(|(_, (_, document_type))| document_type));
        Some((stem, place, document_type.cloned()))
    }

    /// Adds the types of the plugins (an extension, a name), in the place of those that were added before.
    pub fn add(types: Vec<(String, String)>) {
        let types = types
            .into_iter()
            .map(|(extension, name)| (extension, Self::OfPlugin(name)));
        *OF_PLUGINS.write().unwrap_or_else(PoisonError::into_inner) = types.collect();
    }

    fn name(&self) -> &str {
        match self {
            Self::Markdown => "markdown",
            Self::Plain => "plain",
            Self::OfPlugin(name) => name,
        }
    }

    /// The type of the application that has this name.
    pub fn of_the_application(name: &str) -> Option<Self> {
        let mut types = Self::EXTENSIONS.iter().map(|(_, document_type)| document_type);
        types.find(|known| known.name() == name).cloned()
    }
}

/// Not a type of the application, nor of a plugin that is ready.
#[derive(Debug, thiserror::Error)]
#[error("not a type of document")]
pub struct UnknownType;

impl TryFrom<String> for DocumentType {
    type Error = UnknownType;

    fn try_from(name: String) -> std::result::Result<Self, UnknownType> {
        let of_plugins = OF_PLUGINS.read().unwrap_or_else(PoisonError::into_inner);
        let mut of_plugins = of_plugins.iter().map(|(_, document_type)| document_type);
        Self::of_the_application(&name)
            .or_else(|| of_plugins.find(|document_type| document_type.name() == name).cloned())
            .ok_or(UnknownType)
    }
}

impl From<DocumentType> for String {
    fn from(document_type: DocumentType) -> Self {
        document_type.name().into()
    }
}

/// A folder or a file of the project. The hidden ones, whose name starts with a dot, the links and the names that are not an
/// `EntryPath` are left out. A document and the folder of the same name beside it are one entry: a `file` with `children`.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Entry {
    Folder {
        path: EntryPath,
        children: Vec<Entry>,
    },
    File {
        path: EntryPath,
        /// Null: the application shows the file but cannot edit it.
        #[serde(rename = "type")]
        document_type: Option<DocumentType>,
        /// Where its children go: the folder of its name, that exists or not. Null: it cannot have any.
        folder: Option<EntryPath>,
        /// What `folder` holds. Null: the folder does not exist.
        children: Option<Vec<Entry>>,
    },
}

/// A place in the order of a folder: just before or after another of its entries.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Beside {
    pub path: EntryPath,
    pub side: Side,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum Side {
    Before,
    After,
}

/// Names what a document holds, to know whether it changed. Two revisions of a document are equal when its bytes are the same,
/// wherever it was moved. Only the backend knows what is in it.
#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Revision(pub String);

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct DocumentContent {
    /// The text without its byte order mark, and with `\n` at the end of its lines. A write gives the file its own format back.
    pub text: String,
    pub revision: Revision,
    #[serde(rename = "type")]
    pub document_type: DocumentType,
}

/// What a file keeps when its text changes.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Format {
    byte_order_mark: bool,
    windows_lines: bool,
    final_newline: bool,
}

impl Format {
    const NEW: Self = Self {
        byte_order_mark: false,
        windows_lines: false,
        final_newline: true,
    };

    /// The text for the page, and the format of the file.
    fn decode(bytes: &[u8]) -> Option<(String, Self)> {
        let text = std::str::from_utf8(bytes).ok()?;
        let (byte_order_mark, text) = match text.strip_prefix('\u{feff}') {
            Some(text) => (true, text),
            None => (false, text),
        };
        let lines = text.matches('\n').count();
        let format = Self {
            byte_order_mark,
            windows_lines: text.matches("\r\n").count() * 2 > lines,
            final_newline: text.is_empty() || text.ends_with('\n'),
        };
        Some((text.replace("\r\n", "\n"), format))
    }

    fn encode(self, text: &str) -> Vec<u8> {
        let mut text = text.replace("\r\n", "\n");
        if !self.final_newline {
            text.truncate(text.trim_end_matches('\n').len());
        } else if !text.is_empty() && !text.ends_with('\n') {
            text.push('\n');
        }
        if self.windows_lines {
            text = text.replace('\n', "\r\n");
        }
        if self.byte_order_mark {
            text.insert(0, '\u{feff}');
        }
        text.into_bytes()
    }
}

impl Revision {
    /// The hash of the bytes, then a letter for each part of the format: `5df6…:bwn`.
    fn new(hash: &Hash, format: Format) -> Self {
        let mut text: String = hash.iter().map(|byte| format!("{byte:02x}")).collect();
        text.push(':');
        let parts = [
            (format.byte_order_mark, 'b'),
            (format.windows_lines, 'w'),
            (format.final_newline, 'n'),
        ];
        text.extend(parts.iter().filter(|(is_set, _)| *is_set).map(|(_, letter)| letter));
        Self(text)
    }

    /// The format, and whether the bytes are the ones of the revision.
    fn parse(&self, bytes: &[u8]) -> Result<(Format, bool)> {
        let format = self.0.split_once(':').map(|(_, letters)| Format {
            byte_order_mark: letters.contains('b'),
            windows_lines: letters.contains('w'),
            final_newline: letters.contains('n'),
        });
        let format = format.ok_or_else(|| Error::InvalidArgument { name: "base".into() })?;
        Ok((format, Self::new(&hash(bytes), format) == *self))
    }
}

/// The text of the content of a document, as `read` gives it. None when it is not UTF-8.
pub fn text_of(bytes: &[u8]) -> Option<String> {
    Format::decode(bytes).map(|(text, _)| text)
}

/// Deeper folders are left out of the tree. No project of a person has some; the code that goes through the tree could not stand it.
const DEEPEST_FOLDER: usize = 100;

pub fn tree<R: Runtime>(app: &AppHandle<R>, project: ProjectId) -> Result<Vec<Entry>> {
    let folder = &opened(app, &project)?.folder;
    // Without a file that can be read, the documents still can.
    let file = project_file::load(folder).unwrap_or_default();
    let entries = children(&file, folder.root.path(), None, 0);
    folder.check(entries.map_err(|error| failure(error, folder.root.name())))
}

fn children(file: &ProjectFile, folder: &Path, parent: Option<&EntryPath>, depth: usize) -> io::Result<Vec<Entry>> {
    let mut nodes = Names::read(folder)?.nodes(parent);
    order::sort(&mut nodes, file);
    let inside = |path: &EntryPath| {
        // A folder that cannot be read does not hide the others.
        let children = || children(file, &folder.join(path.name()), Some(path), depth + 1).unwrap_or_default();
        (depth < DEEPEST_FOLDER).then(children)
    };
    let entry = |node: Node| {
        if node.is_folder {
            let children = inside(&node.path)?;
            return Some(Entry::Folder {
                path: node.path,
                children,
            });
        }
        Some(Entry::File {
            document_type: DocumentType::of(&node.path),
            children: node.pair().and_then(inside),
            path: node.path,
            folder: node.folder,
        })
    };
    Ok(nodes.into_iter().filter_map(entry).collect())
}

pub fn create_folder<R: Runtime>(app: &AppHandle<R>, project: ProjectId, path: EntryPath) -> Result<()> {
    let folder = &opened(app, &project)?.folder;
    let create = || {
        let mut change = folder.change();
        let room = Room::free(folder, &path)?;
        room.fill(folder, &mut change, |change| {
            fs::create_dir(&room.place.path).map_err(|error| failure(error, &path))?;
            change.known.created_folder(&folder.root, &room.place.key);
            Ok(())
        })
    };
    folder.check(create())
}

/// Where an entry is to go.
struct Room {
    place: Place,
    /// Its folder, when it is the one of a document that has none yet: it is made with the first entry.
    missing: Option<(EntryPath, Place)>,
}

impl Room {
    fn of(folder: &Folder, path: &EntryPath) -> Result<Self> {
        let error = match folder.root.place(path) {
            Ok(place) => return Ok(Self { place, missing: None }),
            Err(error) => error,
        };
        let missing = path.parent().and_then(|parent| {
            let place = folder.root.place(&parent).ok()?;
            let is_missing = fs::symlink_metadata(&place.path).is_err();
            let names = Names::read(place.path.parent()?).ok()?;
            (is_missing && names.document_of(parent.name()).is_some()).then_some((parent, place))
        });
        let Some((parent, folder)) = missing else {
            return Err(error);
        };
        let place = Place {
            path: folder.path.join(path.name()),
            key: format!("{}/{}", folder.key, path.name()),
        };
        Ok(Self {
            place,
            missing: Some((parent, folder)),
        })
    }

    /// The room of an entry to create.
    fn free(folder: &Folder, path: &EntryPath) -> Result<Self> {
        let room = Self::of(folder, path);
        // The simplest reason first: something has this name.
        match room {
            Ok(room) if fs::symlink_metadata(&room.place.path).is_ok() => {
                Err(Error::AlreadyExists { path: path.to_string() })
            }
            room => room,
        }
    }

    /// What is in the folder.
    fn names(&self) -> io::Result<Names> {
        match (&self.missing, self.place.path.parent()) {
            (None, Some(folder)) => Names::read(folder),
            _ => Ok(Names::default()),
        }
    }

    /// Puts something there. A folder that was made for it does not stay without it.
    fn fill<'a, T>(
        &self,
        folder: &Folder,
        change: &mut Change<'a>,
        work: impl FnOnce(&mut Change<'a>) -> Result<T>,
    ) -> Result<T> {
        let Some((path, missing)) = &self.missing else {
            return work(change);
        };
        fs::create_dir(&missing.path).map_err(|error| failure(error, path))?;
        let result = work(change);
        if result.is_ok() {
            change.known.created_folder(&folder.root, &missing.key);
        } else {
            // Refused when something is there.
            let _ = fs::remove_dir(&missing.path);
        }
        result
    }
}

pub fn rename<R: Runtime>(
    app: &AppHandle<R>,
    project: ProjectId,
    from: EntryPath,
    to: EntryPath,
    beside: Option<Beside>,
) -> Result<()> {
    let folder = &opened(app, &project)?.folder;
    folder.check(move_entry(folder, from, to, beside.as_ref()))
}

/// One of the two parts of a pair, or an entry by itself.
struct Move {
    from: EntryPath,
    to: EntryPath,
    source: Place,
    target: Place,
    /// Another writing of the same name, for the disk.
    is_same: bool,
}

impl Move {
    fn new(folder: &Folder, room: &Room, from: EntryPath, to: EntryPath) -> Result<Self> {
        let source = folder.root.entry(&from)?;
        let target = room.place.beside(to.name());
        if target.path.starts_with(&source.path) && target.path != source.path {
            return Err(Error::InvalidPath { path: to.into() });
        }
        let is_same = is_same_entry(&source.path, &target.path);
        if !is_same && from != to && fs::symlink_metadata(&target.path).is_ok() {
            return Err(Error::AlreadyExists { path: to.into() });
        }
        Ok(Self {
            from,
            to,
            source,
            target,
            is_same,
        })
    }

    fn rename(&self, from: &Place, to: &Place) -> io::Result<()> {
        let rename = if self.is_same { rename_same } else { rename_new };
        rename(&from.path, &to.path)
    }
}

/// Puts the parts back where they were, the last one first, and gives how many could not be.
fn put_back(parts: &[Move]) -> usize {
    let is_back = |part: &&Move| part.rename(&part.target, &part.source).is_ok();
    parts.len() - parts.iter().rev().take_while(is_back).count()
}

/// What is told when the parts of a pair could not all be moved nor all put back: the folder is the first one.
fn separated(parts: &[Move]) -> Error {
    let path =
        |part: Option<&Move>, at: fn(&Move) -> &EntryPath| part.map(|part| at(part).to_string()).unwrap_or_default();
    Error::MoveIncomplete {
        path: path(parts.last(), |part| &part.from),
        folder: path(parts.first(), |part| &part.to),
    }
}

fn move_entry(folder: &Folder, from: EntryPath, to: EntryPath, beside: Option<&Beside>) -> Result<()> {
    let mut change = folder.change();
    folder.root.entry(&from)?;
    let node = node_at(folder, &from);
    // The folder of a pair names its document.
    let (from, to) = match &node {
        Some(node) if node.path != from => {
            let extension = &node.path.as_str()[from.as_str().len()..];
            let to = format!("{to}{extension}");
            let to = EntryPath::try_from(to.clone()).map_err(|_| Error::InvalidPath { path: to })?;
            (node.path.clone(), to)
        }
        _ => (from, to),
    };
    if from == to && beside.is_none() {
        return Ok(());
    }
    // The folder that a document does not have yet counts too: the document would be its own child.
    let own = node.as_ref().and_then(|node| node.folder.as_ref());
    if to.below(&from).is_some() || own.is_some_and(|own| to.below(own).is_some()) {
        return Err(Error::InvalidPath { path: to.into() });
    }

    let room = Room::of(folder, &to)?;
    // The folder first: on Windows, a file that is open in it stops everything before anything has moved.
    let mut parts = Vec::new();
    if let Some(pair) = node.as_ref().and_then(Node::pair) {
        if DocumentType::split(to.name()).is_none() {
            return Err(Error::NotEditable { path: to.into() });
        }
        let name = to.without_extension();
        let name = name.ok_or_else(|| Error::InvalidPath { path: to.to_string() })?;
        parts.push(Move::new(folder, &room, pair.clone(), name)?);
    }
    let is_pair = !parts.is_empty();
    parts.push(Move::new(folder, &room, from.clone(), to.clone())?);
    let nodes = nodes_after(&room, &parts, is_pair)?;
    if let Some(beside) = beside {
        if !nodes.iter().any(|node| node.path != to && node.is(&beside.path)) {
            return Err(Error::NotFound {
                path: beside.path.to_string(),
            });
        }
    }
    // Before the move: with a file that cannot be read, the tags could not follow.
    project_file::load(folder)?;

    parts.retain(|part| part.from != part.to);
    room.fill(folder, &mut change, |change| {
        for (at, part) in parts.iter().enumerate() {
            if let Err(error) = part.rename(&part.source, &part.target) {
                let is_back = put_back(&parts[..at]) == 0;
                return Err(if is_back {
                    failure_of_move(error, &part.from, &part.to)
                } else {
                    separated(&parts)
                });
            }
        }
        let written = project_file::update(folder, change, |file| {
            for part in &parts {
                file.relocate(&part.from, Some(&part.to));
            }
            let Some(node) = nodes.iter().find(|node| node.path == to) else {
                return Ok(());
            };
            // A rank has no meaning in another folder.
            if from.parent() != to.parent() {
                order::set_rank(file, node, None);
            }
            if let Some(beside) = beside {
                order::put_beside(file, &nodes, &to, beside);
            }
            Ok(())
        });
        if let Err(error) = written {
            match put_back(&parts) {
                0 => return Err(error),
                // The entry is at its new path, and its tags at the old one, as after a move by another application.
                left if left == parts.len() => (),
                _ => return Err(separated(&parts)),
            }
        }
        for part in &parts {
            change.known.moved(&folder.root, &part.source.key, &part.target.key);
        }
        Ok(())
    })
}

/// The entries of the folder once these parts are there. Refused when a document would get the folder of another one, or lose its own.
fn nodes_after(room: &Room, parts: &[Move], is_pair: bool) -> Result<Vec<Node>> {
    let failed = |error| failure(error, &parts[0].to);
    let mut names = room.names().map_err(failed)?;
    let mut kinds = Vec::new();
    for part in parts {
        let metadata = fs::symlink_metadata(&part.source.path).map_err(|error| failure(error, &part.from))?;
        kinds.push(Kind::from(metadata.file_type()));
        if part.source.path.parent() == part.target.path.parent() {
            names.remove(part.from.name());
        }
    }
    for (part, kind) in parts.iter().zip(&kinds) {
        names.insert(part.to.name(), *kind);
    }
    let to = &parts[parts.len() - 1].to;
    let parent = to.parent();
    let nodes = names.nodes(parent.as_ref());
    let has_folder = nodes.iter().any(|node| node.path == *to && node.has_folder);
    let is_taken = kinds.last() == Some(&Kind::Folder) && names.document_of(to.name()).is_some();
    if has_folder == is_pair && !is_taken {
        return Ok(nodes);
    }
    // The folder of the new name, or the document that has it.
    let other = if has_folder {
        to.without_extension()
    } else {
        let folder = &parts[0].to;
        names.document_of(folder.name()).and_then(|name| {
            let path = parent.map_or(name.into(), |parent| format!("{parent}/{name}"));
            path.try_into().ok()
        })
    };
    let path = other.as_ref().unwrap_or(to).to_string();
    Err(Error::AlreadyExists { path })
}

fn failure_of_move(error: io::Error, from: &EntryPath, to: &EntryPath) -> Error {
    let is_about_target = matches!(error.kind(), ErrorKind::AlreadyExists | ErrorKind::InvalidFilename);
    failure(error, if is_about_target { to } else { from })
}

pub fn trash<R: Runtime>(app: &AppHandle<R>, project: ProjectId, path: EntryPath) -> Result<()> {
    let folder = &opened(app, &project)?.folder;
    let trash = || {
        let mut change = folder.change();
        folder.root.entry(&path)?;
        let node = node_at(folder, &path);
        // The folder of a pair first, since a file that is open in it stops it on Windows. Nothing comes back from the trash of the
        // three systems: when the document cannot follow, each part is whole where it is.
        let pair = node.as_ref().and_then(Node::pair);
        let document = node.as_ref().map_or(&path, |node| &node.path);
        let parts: Vec<_> = pair.into_iter().chain([document]).collect();
        let places = parts.iter().map(|part| folder.root.entry(part));
        let places = places.collect::<Result<Vec<_>>>()?;
        project_file::load(folder)?;
        for (at, place) in places.iter().enumerate() {
            if !send_to_trash(app, &place.path)? {
                let path = document.to_string();
                return Err(if at == 0 {
                    Error::TrashUnavailable { path }
                } else {
                    Error::TrashIncomplete { path }
                });
            }
        }
        for place in &places {
            change.known.trashed(&place.key);
        }
        // The entry is in the trash, whatever happens to its tags: at worst they stay, as when another application removes it.
        let _ = project_file::update(folder, &mut change, |file| {
            for part in &parts {
                file.relocate(part, None);
            }
            Ok(())
        });
        Ok(())
    };
    folder.check(trash())
}

pub fn read<R: Runtime>(app: &AppHandle<R>, project: ProjectId, path: EntryPath) -> Result<DocumentContent> {
    let folder = &opened(app, &project)?.folder;
    let read = || {
        let (place, document_type) = document(folder, &path)?;
        let bytes = read_file(&place.path).map_err(|error| failure(error, &path))?;
        let (text, format) = Format::decode(&bytes).ok_or_else(|| Error::NotUtf8 { path: path.to_string() })?;
        Ok(DocumentContent {
            text,
            revision: Revision::new(&hash(&bytes), format),
            document_type,
        })
    };
    folder.check(read())
}

/// The file of a document that exists and that the application can edit.
fn document(folder: &Folder, path: &EntryPath) -> Result<(Place, DocumentType)> {
    let place = folder.root.resolve(path)?;
    match DocumentType::of(path) {
        Some(document_type) if place.path.is_file() => Ok((place, document_type)),
        _ => Err(Error::NotEditable { path: path.to_string() }),
    }
}

pub fn write<R: Runtime>(
    app: &AppHandle<R>,
    project: ProjectId,
    path: EntryPath,
    text: String,
    base: Revision,
) -> Result<Revision> {
    let folder = &opened(app, &project)?.folder;
    folder.check(write_document(folder, &path, &text, &base))
}

fn write_document(folder: &Folder, path: &EntryPath, text: &str, base: &Revision) -> Result<Revision> {
    let failed = |error| failure(error, path);
    let mut change = folder.change();
    let (place, _) = document(folder, path)?;
    let read = || {
        let bytes = read_file(&place.path).map_err(failed)?;
        match base.parse(&bytes)? {
            (format, true) => Ok((bytes, format)),
            (_, false) => Err(Error::Conflict { path: path.to_string() }),
        }
    };
    let (bytes, format) = read()?;
    // A revision only comes from a document that was read, but the page could make one up.
    let (current, _) = Format::decode(&bytes).ok_or_else(|| Error::NotUtf8 { path: path.to_string() })?;
    if current == text {
        // Even a file that mixes both ends of lines stays as it is.
        return Ok(base.clone());
    }
    let content = format.encode(text);
    let new_hash = hash(&content);
    if content != bytes {
        let draft = Draft::of(&place.path, &content).map_err(failed)?;
        // As late as possible: another application may have written it while the draft was.
        read()?;
        draft.replace(&place.path).map_err(failed)?;
        change.known.wrote(&place.key, new_hash);
    }
    Ok(Revision::new(&new_hash, format))
}

/// A new document may become the text of a folder, but not take it from another document.
fn refuse_folder_of_another(room: &Room, path: &EntryPath) -> Result<()> {
    let mut names = room.names().map_err(|error| failure(error, path))?;
    let Some((folder, _)) = DocumentType::split(path.name()).filter(|(folder, _)| names.has_folder(folder)) else {
        return Ok(());
    };
    let Some(other) = names.document_of(folder).map(String::from) else {
        return Ok(());
    };
    names.insert(path.name(), Kind::File);
    if names.document_of(folder) == Some(&other) {
        return Ok(());
    }
    let path = path
        .parent()
        .map_or(other.clone(), |parent| format!("{parent}/{other}"));
    Err(Error::AlreadyExists { path })
}

pub fn create<R: Runtime>(app: &AppHandle<R>, project: ProjectId, path: EntryPath, text: String) -> Result<Revision> {
    let folder = &opened(app, &project)?.folder;
    let create = || {
        if DocumentType::of(&path).is_none() {
            return Err(Error::NotEditable { path: path.to_string() });
        }
        let mut change = folder.change();
        let room = Room::free(folder, &path)?;
        refuse_folder_of_another(&room, &path)?;
        let content = Format::NEW.encode(&text);
        let hash = hash(&content);
        room.fill(folder, &mut change, |change| {
            let target = &room.place.path;
            let created = Draft::new(target, &content).and_then(|draft| draft.create(target));
            created.map_err(|error| failure(error, &path))?;
            change.known.wrote(&room.place.key, hash);
            Ok(())
        })?;
        Ok(Revision::new(&hash, Format::NEW))
    };
    folder.check(create())
}

#[cfg(test)]
mod tests;
