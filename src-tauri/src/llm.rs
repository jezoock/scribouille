//! The LLM programs of the machine.

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Runtime};

use crate::documents::DocumentType;
use crate::error::{Error, Result};

/// An LLM program. The page names it so, and never by a program or its arguments.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum ProviderId {
    Claude,
    Codex,
    Gemini,
    Ollama,
    /// The command of the settings: see `settings_choose_command`.
    Custom,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Provider {
    pub id: ProviderId,
    /// The program is installed, or the custom command is set.
    pub available: bool,
}

/// What a run does with the text. The backend writes the instructions of each action.
#[derive(Clone, Debug, PartialEq, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Action {
    /// Corrects the spelling, the grammar and the typography, and nothing else.
    Clean,
    /// Makes the text read better, without changing what it says.
    Improve,
    /// Follows an instruction of the user.
    Modify { instruction: String },
}

#[derive(Clone, Debug, PartialEq, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct RunRequest {
    pub provider: ProviderId,
    pub action: Action,
    pub text: String,
    /// The syntax of the text, that the answer keeps.
    #[serde(rename = "type")]
    pub document_type: DocumentType,
}

#[derive(Clone, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct RunId(pub String);

/// What a run sends: any number of `output`, then one of the others, once.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum RunEvent {
    /// The next piece of the answer, to show the progress.
    Output {
        text: String,
    },
    /// The whole answer: the one to use, which may be cleaner than the pieces.
    Done {
        text: String,
    },
    Cancelled,
    Failed {
        error: Error,
    },
}

/// Starts what this domain needs: its state.
pub fn setup<R: Runtime>(_app: &AppHandle<R>) -> Result<()> {
    Ok(())
}

pub fn providers<R: Runtime>(_app: &AppHandle<R>) -> Result<Vec<Provider>> {
    Err(Error::not_implemented("llm_providers"))
}

pub fn run<R: Runtime>(_app: &AppHandle<R>, _request: RunRequest, _events: Channel<RunEvent>) -> Result<RunId> {
    Err(Error::not_implemented("llm_run"))
}

pub fn cancel<R: Runtime>(_app: &AppHandle<R>, _run: RunId) -> Result<()> {
    Err(Error::not_implemented("llm_cancel"))
}
