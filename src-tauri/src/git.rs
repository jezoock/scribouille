//! The repository of a project, with the `git` of the machine.

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime};

use crate::error::{Error, Result};
use crate::path::EntryPath;
use crate::projects::{Project, ProjectId};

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
    /// git is not installed.
    Unavailable,
    /// The project has no repository.
    None,
    Repository {
        /// The address of the remote repository, to show only. Null: the project is not linked.
        remote: Option<String>,
        /// The documents changed since the last synchronisation.
        changes: u32,
        /// The commits to push.
        ahead: u32,
        /// The commits to pull, as of the last synchronisation.
        behind: u32,
        /// The documents changed on both sides. The disk has the version of the user, without conflict markers.
        conflicts: Vec<EntryPath>,
    },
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

pub fn status<R: Runtime>(_app: &AppHandle<R>, _project: ProjectId) -> Result<GitStatus> {
    Err(Error::not_implemented("git_status"))
}

pub fn link<R: Runtime>(_app: &AppHandle<R>, _project: ProjectId, _repository: Repository) -> Result<bool> {
    Err(Error::not_implemented("git_link"))
}

pub fn clone<R: Runtime>(
    _app: &AppHandle<R>,
    _repository: Repository,
    _events: Channel<SyncProgress>,
) -> Result<Option<Project>> {
    Err(Error::not_implemented("git_clone"))
}

pub fn sync<R: Runtime>(_app: &AppHandle<R>, _project: ProjectId, _events: Channel<SyncProgress>) -> Result<GitStatus> {
    Err(Error::not_implemented("git_sync"))
}

pub fn resolve<R: Runtime>(
    _app: &AppHandle<R>,
    _project: ProjectId,
    _path: EntryPath,
    _keep: ConflictSide,
) -> Result<GitStatus> {
    Err(Error::not_implemented("git_resolve"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_repository_is_an_owner_and_a_name() {
        let valid = |text: &str| Repository::try_from(text.to_string()).is_ok();

        assert!(valid("jezoock/scribouille"));
        assert!(valid("a-b/c.d_e-f"));
        for text in [
            "",
            "scribouille",
            "/name",
            "owner/",
            "owner/..",
            "owner/name/more",
            "owner/a b",
            "-owner/name",
            "--upload-pack=sh/name",
            "https://github.com/owner/name",
            "ext::sh -c id/name",
        ] {
            assert!(!valid(text), "{text}");
        }
    }
}
