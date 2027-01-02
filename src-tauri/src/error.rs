//! The errors the page gets.

use serde::Serialize;

use crate::git::GitLimit;
use crate::llm::{ProviderId, ServiceRefusal};
use crate::plugins::{Need, Refusal};

pub type Result<T> = std::result::Result<T, Error>;

/// Why a command failed: a stable code, and what a message needs. `src/i18n/fr.ts` has a text for each code. The `detail` of a
/// technical error is in the language of the program that failed.
#[derive(Clone, Debug, PartialEq, Serialize, thiserror::Error)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "CommandError"))]
#[serde(tag = "code", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum Error {
    #[error("the argument {name} is not valid")]
    InvalidArgument { name: String },
    /// Anything unexpected.
    #[error("{detail}")]
    Internal { detail: String },

    /// No plugin that is on asks for the native code of this command: see `plugins::check_awake`.
    #[error("no plugin asks for {need:?}")]
    Asleep { need: Need },

    /// The catalogue has no signature of a key of the application, or is not one.
    #[error("the catalogue is not signed, or not whole")]
    CatalogueInvalid,
    /// The number of the catalogue is lower than the last one.
    #[error("the catalogue is older than the last one")]
    CatalogueOutdated,
    #[error("the catalogue is for a later version of the application")]
    CatalogueTooRecent,
    /// The plugin was not installed, and nothing changed.
    #[error("the plugin is refused: {reason:?}")]
    PluginRefused { reason: Refusal },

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
    /// More than `LARGEST_FILE`. It is left as it is.
    #[error("{path} is too large")]
    TooLarge { path: String },
    /// The system refuses the access, or the file is read-only.
    #[error("access to {path} is denied")]
    AccessDenied { path: String },
    /// The system cannot put this in its trash. It was not deleted.
    #[error("{path} cannot go to the trash")]
    TrashUnavailable { path: String },
    /// The folder of a document was moved to `folder`, and neither could the document follow, nor the folder come back.
    #[error("{path} is no longer beside its folder, which is {folder}")]
    MoveIncomplete { path: String, folder: String },
    /// The folder of a document is in the trash, and the document could not follow. It was not deleted.
    #[error("the folder of {path} is in the trash without it")]
    TrashIncomplete { path: String },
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

    /// The file that the user chose for the custom command is not a program that can be started, or its path is not UTF-8.
    #[error("the file is not a program")]
    NotAProgram,
    /// The program is not installed, no custom command is set, or the service has no key or no model.
    #[error("{provider:?} is not available")]
    LlmUnavailable { provider: ProviderId },
    /// The program waits for the user to sign in to an account, in a terminal.
    #[error("{provider:?} is not signed in")]
    LlmSignedOut { provider: ProviderId },
    #[error("another run is in progress")]
    LlmBusy,
    #[error("{provider:?} gave no answer in time")]
    LlmTimedOut { provider: ProviderId },
    #[error("{provider:?} failed: {detail}")]
    LlmFailed { provider: ProviderId, detail: String },
    /// An online service does not answer, for a reason that the user can do something about. The detail is what it says.
    #[error("{provider:?} refused: {reason:?}")]
    LlmRefused {
        provider: ProviderId,
        reason: ServiceRefusal,
        detail: String,
    },

    #[error("git is not installed")]
    GitUnavailable,
    /// The `git` of the machine is too old for the application.
    #[error("git {version} is too old")]
    GitTooOld { version: String },
    /// The project has no repository to synchronise with.
    #[error("the project is not linked to a repository")]
    GitNotLinked,
    /// Something is already in progress: a synchronisation, a clone.
    #[error("git is already at work")]
    GitBusy,
    /// The repository is one that the application does not synchronise. Nothing was done.
    #[error("the repository is not supported: {reason:?}")]
    GitUnsupported { reason: GitLimit },
    /// The configuration of the repository could run a program, or is not known. Git was not run in it.
    #[error("the setting {setting} of the repository is refused")]
    GitUnsafe { setting: String },
    /// GitHub would refuse this file. Nothing was committed.
    #[error("{path} is too large for GitHub")]
    GitFileTooLarge { path: String },
    /// Git has no account of GitHub on this machine, and no way to ask for one.
    #[error("git has no account of GitHub")]
    GitSignedOut,
    /// The account may not see this repository, or may not write in it, or it does not exist: GitHub does not say which.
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
}

impl From<GitLimit> for Error {
    fn from(reason: GitLimit) -> Self {
        Self::GitUnsupported { reason }
    }
}
