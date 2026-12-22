//! The errors the page gets.

use serde::Serialize;

use crate::llm::ProviderId;

pub type Result<T> = std::result::Result<T, Error>;

/// Why a command failed: a stable code, and what a message needs. `src/i18n/fr.ts` has a text for each code. The `detail` of a
/// technical error is in the language of the program that failed.
#[derive(Clone, Debug, PartialEq, Serialize, thiserror::Error)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "CommandError"))]
#[serde(tag = "code", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Error {
    /// The task of the roadmap that does this is still to come.
    #[error("{command} is not implemented")]
    NotImplemented { command: String },
    #[error("the argument {name} is not valid")]
    InvalidArgument { name: String },
    /// Anything unexpected.
    #[error("{detail}")]
    Internal { detail: String },

    /// The path is not one the application may use: see `EntryPath`.
    #[error("{path} is not a path the application may use")]
    InvalidPath { path: String },
    /// The path goes through a link that leaves the project.
    #[error("{path} is outside the project")]
    OutsideProject { path: String },
    #[error("{path} does not exist")]
    NotFound { path: String },
    #[error("{path} already exists")]
    AlreadyExists { path: String },
    /// The document changed on the disk since the revision the write starts from.
    #[error("{path} changed on the disk")]
    Conflict { path: String },
    /// The application has no type for this document.
    #[error("{path} is not a document the application can edit")]
    NotEditable { path: String },
    #[error("{path} is not UTF-8")]
    NotUtf8 { path: String },
    /// The system refuses the access, or the file is read-only.
    #[error("access to {path} is denied")]
    AccessDenied { path: String },
    /// The system cannot put this in its trash. It was not deleted.
    #[error("{path} cannot go to the trash")]
    TrashUnavailable { path: String },
    /// Another failure of the disk: full, disconnected…
    #[error("{detail}")]
    DiskFailed { detail: String },

    /// Not the open project, or not a recent one.
    #[error("the project is not open")]
    ProjectNotOpen,
    /// The folder of the project is no longer there.
    #[error("the folder of the project does not exist")]
    ProjectMissing,
    /// `.scribouille/project.json` cannot be read. It is left as it is.
    #[error("project.json is not valid")]
    ProjectFileInvalid,
    /// `.scribouille/project.json` was written by a newer version of the application. It is left as it is.
    #[error("project.json is from a newer version")]
    ProjectFileTooRecent,
    #[error("the tag does not exist")]
    TagNotFound,
    #[error("a tag is already named {name}")]
    TagExists { name: String },

    /// The program is not installed, or no custom command is set.
    #[error("{provider:?} is not available")]
    LlmUnavailable { provider: ProviderId },
    #[error("another run is in progress")]
    LlmBusy,
    #[error("{provider:?} gave no answer in time")]
    LlmTimedOut { provider: ProviderId },
    #[error("{provider:?} failed: {detail}")]
    LlmFailed { provider: ProviderId, detail: String },

    #[error("git is not installed")]
    GitUnavailable,
    /// The project has no repository to synchronise with.
    #[error("the project is not linked to a repository")]
    GitNotLinked,
    #[error("GitHub refused the access")]
    GitAccessDenied,
    #[error("GitHub cannot be reached")]
    GitOffline,
    #[error("git failed: {detail}")]
    GitFailed { detail: String },
}

impl Error {
    pub fn internal(error: impl std::fmt::Display) -> Self {
        Self::Internal {
            detail: error.to_string(),
        }
    }

    /// The error of a function that a later task of the roadmap fills in.
    pub fn not_implemented(command: &str) -> Self {
        Self::NotImplemented {
            command: command.into(),
        }
    }
}
