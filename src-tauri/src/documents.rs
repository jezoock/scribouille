//! The folders and the documents of a project.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime};

use crate::error::{Error, Result};
use crate::path::EntryPath;
use crate::projects::ProjectId;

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
        let (stem, extension) = path.name().rsplit_once('.')?;
        Self::EXTENSIONS
            .iter()
            .find(|(known, _)| !stem.is_empty() && known.eq_ignore_ascii_case(extension))
            .map(|(_, document_type)| *document_type)
    }
}

/// A folder or a file of the project. The hidden ones, whose name starts with a dot, the links and the names that are not an
/// `EntryPath` are left out.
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
    },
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

pub fn tree<R: Runtime>(_app: &AppHandle<R>, _project: ProjectId) -> Result<Vec<Entry>> {
    Err(Error::not_implemented("tree_read"))
}

pub fn create_folder<R: Runtime>(_app: &AppHandle<R>, _project: ProjectId, _path: EntryPath) -> Result<()> {
    Err(Error::not_implemented("folder_create"))
}

pub fn rename<R: Runtime>(_app: &AppHandle<R>, _project: ProjectId, _from: EntryPath, _to: EntryPath) -> Result<()> {
    Err(Error::not_implemented("entry_move"))
}

pub fn trash<R: Runtime>(_app: &AppHandle<R>, _project: ProjectId, _path: EntryPath) -> Result<()> {
    Err(Error::not_implemented("entry_trash"))
}

pub fn read<R: Runtime>(_app: &AppHandle<R>, _project: ProjectId, _path: EntryPath) -> Result<DocumentContent> {
    Err(Error::not_implemented("document_read"))
}

pub fn write<R: Runtime>(
    _app: &AppHandle<R>,
    _project: ProjectId,
    _path: EntryPath,
    _text: String,
    _base: Revision,
) -> Result<Revision> {
    Err(Error::not_implemented("document_write"))
}

pub fn create<R: Runtime>(
    _app: &AppHandle<R>,
    _project: ProjectId,
    _path: EntryPath,
    _text: String,
) -> Result<Revision> {
    Err(Error::not_implemented("document_create"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_extension_gives_the_type_of_a_document() {
        let document_type =
            |path: &str| DocumentType::of(&EntryPath::try_from(path.to_string()).expect("a valid path"));

        assert_eq!(document_type("Chapitres/01.md"), Some(DocumentType::Markdown));
        assert_eq!(document_type("notes.TXT"), Some(DocumentType::Plain));
        assert_eq!(document_type("film.v2.fountain"), Some(DocumentType::Screenplay));
        for path in ["image.png", "page.html", "sans-extension", "dossier.md/fichier", ".md"] {
            assert_eq!(document_type(path), None, "{path}");
        }
    }
}
