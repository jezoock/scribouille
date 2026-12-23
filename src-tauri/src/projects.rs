//! The projects: a folder chosen by the user, the recent ones, and what changes in the open one.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime};

use crate::error::{Error, Result};
use crate::path::EntryPath;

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

/// Starts what this domain needs: its state, its plugins.
pub fn setup<R: Runtime>(_app: &AppHandle<R>) -> Result<()> {
    Ok(())
}

pub fn open<R: Runtime>(_app: &AppHandle<R>) -> Result<Option<Project>> {
    Err(Error::not_implemented("project_open"))
}

pub fn create<R: Runtime>(_app: &AppHandle<R>, _name: EntryPath) -> Result<Option<Project>> {
    Err(Error::not_implemented("project_create"))
}

pub fn recent<R: Runtime>(_app: &AppHandle<R>) -> Result<Vec<Project>> {
    Err(Error::not_implemented("project_recent"))
}

pub fn reopen<R: Runtime>(_app: &AppHandle<R>, _project: ProjectId) -> Result<Project> {
    Err(Error::not_implemented("project_reopen"))
}

pub fn close<R: Runtime>(_app: &AppHandle<R>, _project: ProjectId) -> Result<()> {
    Err(Error::not_implemented("project_close"))
}
