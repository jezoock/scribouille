//! The tags of a project, kept in its `project.json`.

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use tauri::{AppHandle, Runtime};

use crate::error::{Error, Result};
use crate::path::EntryPath;
use crate::projects::ProjectId;

/// Names a tag, which keeps it when its name changes. Made by the backend.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct TagId(pub String);

/// A role of the palette (`scss/_palette.scss`), which gives its value in the light and the dark mode.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum TagColor {
    Gray,
    Red,
    Orange,
    Green,
    Blue,
    Purple,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Tag {
    pub id: TagId,
    /// Not empty, without spaces around, and different from the other names in any case.
    pub name: String,
    pub color: TagColor,
}

/// The tags of a project.
///
/// They belong to a path. `entry_move` moves those of a document, or of a folder and all it holds, to the new path; `entry_trash`
/// removes them. What another application moves or removes keeps its tags at the old path: they are not lost, and come back with
/// the entry. Read them again after both commands.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProjectTags {
    /// In the order of their names.
    pub tags: Vec<Tag>,
    /// The tags of each path that has some. The path may have no entry.
    pub assigned: BTreeMap<EntryPath, Vec<TagId>>,
}

pub fn list<R: Runtime>(_app: &AppHandle<R>, _project: ProjectId) -> Result<ProjectTags> {
    Err(Error::not_implemented("tag_list"))
}

pub fn create<R: Runtime>(_app: &AppHandle<R>, _project: ProjectId, _name: String, _color: TagColor) -> Result<Tag> {
    Err(Error::not_implemented("tag_create"))
}

pub fn update<R: Runtime>(_app: &AppHandle<R>, _project: ProjectId, _tag: Tag) -> Result<()> {
    Err(Error::not_implemented("tag_update"))
}

pub fn delete<R: Runtime>(_app: &AppHandle<R>, _project: ProjectId, _tag: TagId) -> Result<()> {
    Err(Error::not_implemented("tag_delete"))
}

pub fn assign<R: Runtime>(_app: &AppHandle<R>, _project: ProjectId, _path: EntryPath, _tags: Vec<TagId>) -> Result<()> {
    Err(Error::not_implemented("tag_assign"))
}
