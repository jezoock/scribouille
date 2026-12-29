//! The folders and the documents of a project.

use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{self, ErrorKind};
use std::path::Path;
use tauri::{AppHandle, Runtime};

use crate::disk::{failure, is_same_entry, read_file, rename_new, rename_same, Draft, Place};
use crate::error::{Error, Result};
use crate::path::EntryPath;
use crate::project_file;
use crate::projects::{opened, send_to_trash, ProjectId};
use crate::watch::{hash, Folder, Hash};

/// What a document is written in: the types of k-meleon.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum DocumentType {
    Markdown,
    Plain,
    Screenplay,
}

impl DocumentType {
    /// The only list of the extensions the application edits. The interface reads it in `src/backend/generated.ts`.
    pub const EXTENSIONS: &[(&str, Self)] = &[
        ("md", Self::Markdown),
        ("txt", Self::Plain),
        ("fountain", Self::Screenplay),
    ];

    /// The type of a document, from its extension in any case. None: the application cannot edit it.
    pub fn of(path: &EntryPath) -> Option<Self> {
        let (_, extension) = path.name().rsplit_once('.')?;
        Self::EXTENSIONS
            .iter()
            .find(|(known, _)| known.eq_ignore_ascii_case(extension))
            .map(|(_, document_type)| *document_type)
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
    folder.check(children(folder.root.path(), None, 0).map_err(|error| failure(error, folder.root.name())))
}

fn children(folder: &Path, parent: Option<&EntryPath>, depth: usize) -> io::Result<Vec<Entry>> {
    let mut entries = Vec::new();
    // An entry that goes away in the meantime is left out.
    for entry in fs::read_dir(folder)?.flatten() {
        let (Ok(file_type), Some(name)) = (entry.file_type(), entry.file_name().to_str().map(String::from)) else {
            continue;
        };
        let path = parent.map_or(name.clone(), |parent| format!("{parent}/{name}"));
        let Ok(path) = EntryPath::try_from(path) else {
            continue;
        };
        if file_type.is_file() {
            entries.push(Entry::File {
                document_type: DocumentType::of(&path),
                path,
                folder: None,
                children: None,
            });
        } else if file_type.is_dir() && depth < DEEPEST_FOLDER {
            // A folder that cannot be read does not hide the others.
            let children = children(&entry.path(), Some(&path), depth + 1).unwrap_or_default();
            entries.push(Entry::Folder { path, children });
        }
    }
    Ok(entries)
}

pub fn create_folder<R: Runtime>(app: &AppHandle<R>, project: ProjectId, path: EntryPath) -> Result<()> {
    let folder = &opened(app, &project)?.folder;
    let create = || {
        let mut change = folder.change();
        let place = free_place(folder, &path)?;
        fs::create_dir(&place.path).map_err(|error| failure(error, &path))?;
        change.known.created_folder(&folder.root, &place.key);
        Ok(())
    };
    folder.check(create())
}

/// The place of an entry to create, whose folder exists.
fn free_place(folder: &Folder, path: &EntryPath) -> Result<Place> {
    let place = folder.root.place(path);
    // The simplest reason first: something has this name.
    match place {
        Ok(place) if fs::symlink_metadata(&place.path).is_ok() => Err(Error::AlreadyExists { path: path.to_string() }),
        place => place,
    }
}

pub fn rename<R: Runtime>(
    app: &AppHandle<R>,
    project: ProjectId,
    from: EntryPath,
    to: EntryPath,
    _beside: Option<Beside>,
) -> Result<()> {
    let folder = &opened(app, &project)?.folder;
    folder.check(move_entry(folder, &from, &to))
}

fn move_entry(folder: &Folder, from: &EntryPath, to: &EntryPath) -> Result<()> {
    let mut change = folder.change();
    let source = folder.root.entry(from)?;
    if from == to {
        return Ok(());
    }
    let into_itself = || Error::InvalidPath { path: to.to_string() };
    if to.below(from).is_some() {
        return Err(into_itself());
    }
    let target = folder.root.place(to)?;
    if target.path.starts_with(&source.path) && target.path != source.path {
        return Err(into_itself());
    }
    let is_same = is_same_entry(&source.path, &target.path);
    if !is_same && fs::symlink_metadata(&target.path).is_ok() {
        return Err(Error::AlreadyExists { path: to.to_string() });
    }
    // Before the move: with a file that cannot be read, the tags could not follow.
    project_file::load(folder)?;

    let rename = if is_same { rename_same } else { rename_new };
    rename(&source.path, &target.path).map_err(|error| failure_of_move(error, from, to))?;
    let tags = project_file::update(folder, &mut change, |file| {
        file.relocate(from, Some(to));
        Ok(())
    });
    if let Err(error) = tags {
        if rename(&target.path, &source.path).is_ok() {
            return Err(error);
        }
        // The entry is at its new path, and its tags at the old one, as after a move by another application.
    }
    change.known.moved(&folder.root, &source.key, &target.key);
    Ok(())
}

fn failure_of_move(error: io::Error, from: &EntryPath, to: &EntryPath) -> Error {
    let is_about_target = matches!(error.kind(), ErrorKind::AlreadyExists | ErrorKind::InvalidFilename);
    failure(error, if is_about_target { to } else { from })
}

pub fn trash<R: Runtime>(app: &AppHandle<R>, project: ProjectId, path: EntryPath) -> Result<()> {
    let folder = &opened(app, &project)?.folder;
    let trash = || {
        let mut change = folder.change();
        let place = folder.root.entry(&path)?;
        project_file::load(folder)?;
        if !send_to_trash(app, &place.path)? {
            return Err(Error::TrashUnavailable { path: path.to_string() });
        }
        change.known.trashed(&place.key);
        // The entry is in the trash, whatever happens to its tags: at worst they stay, as when another application removes it.
        let _ = project_file::update(folder, &mut change, |file| {
            file.relocate(&path, None);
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

pub fn create<R: Runtime>(app: &AppHandle<R>, project: ProjectId, path: EntryPath, text: String) -> Result<Revision> {
    let folder = &opened(app, &project)?.folder;
    let create = || {
        if DocumentType::of(&path).is_none() {
            return Err(Error::NotEditable { path: path.to_string() });
        }
        let mut change = folder.change();
        let place = free_place(folder, &path)?;
        let content = Format::NEW.encode(&text);
        let created = Draft::new(&place.path, &content).and_then(|draft| draft.create(&place.path));
        created.map_err(|error| failure(error, &path))?;
        let hash = hash(&content);
        change.known.wrote(&place.key, hash);
        Ok(Revision::new(&hash, Format::NEW))
    };
    folder.check(create())
}

#[cfg(test)]
mod tests;
