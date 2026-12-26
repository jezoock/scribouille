//! One run: from the request to its last event.

use std::ffi::OsString;
use std::fs;
use std::io::{self, ErrorKind};
use std::ops::ControlFlow;
use std::panic::{catch_unwind, AssertUnwindSafe};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use tempfile::TempDir;

use super::answer::{self, Decoder};
use super::events::{Reader, INCOMPLETE};
use super::{failure, ollama, prompt, Action, ProviderId, RunEvent, RunRequest};
use crate::error::Error;
use crate::machine::Machine;
use crate::process::{self, End, Pipe, Program, Stop};

/// Gemini cuts a longer input without a word, and no model reads as much.
const INPUT_LIMIT: usize = 8_000_000;
/// For what Ollama says of its models. It may have to start its server.
const QUESTION_TIME: Duration = Duration::from_secs(60);
const QUESTION_LIMIT: usize = 1 << 20;
/// After a crash of the application, when to remove what a run left.
const LEFTOVER_AGE: Duration = Duration::from_secs(24 * 60 * 60);

const TEXT_TOO_LONG: &str = "le texte est trop long.";
const EMPTY: &str = "la réponse est vide.";
const NO_MODEL: &str = "aucun modèle qui écrit n’est installé. Pour en ajouter un, dans un terminal : ollama pull.";

#[derive(Clone)]
pub struct Options {
    /// Where the working folders are created: in the folder of the user, since Gemini looks for its files in the parents.
    pub folder: PathBuf,
    /// How long a program can stay without writing anything.
    pub idle: Duration,
}

pub struct Command {
    pub path: PathBuf,
    pub arguments: Vec<String>,
}

pub struct Job {
    pub request: RunRequest,
    pub command: Command,
    pub machine: Machine,
    pub stop: Arc<Stop>,
    pub options: Options,
}

/// Why there is no answer.
enum Failure {
    Stopped,
    TimedOut,
    /// The program is no longer there.
    Missing,
    /// The program has no account to use.
    SignedOut,
    Failed(String),
}

impl From<io::Error> for Failure {
    fn from(error: io::Error) -> Self {
        Self::Failed(error.to_string())
    }
}

impl Job {
    /// Gives the pieces of the answer to `send`, and returns the last event. The processes of the run are then dead.
    pub fn run(self, send: &mut dyn FnMut(&str)) -> RunEvent {
        let provider = self.request.provider;
        let answer = catch_unwind(AssertUnwindSafe(|| self.answer(send)));
        let error = match answer {
            Ok(Ok(text)) => return RunEvent::Done { text },
            Ok(Err(Failure::Stopped)) => return RunEvent::Cancelled,
            Ok(Err(Failure::TimedOut)) => Error::LlmTimedOut { provider },
            Ok(Err(Failure::Missing)) => Error::LlmUnavailable { provider },
            Ok(Err(Failure::SignedOut)) => Error::LlmSignedOut { provider },
            Ok(Err(Failure::Failed(message))) => Error::LlmFailed {
                provider,
                detail: failure::tidy(&message, &self.machine.variables),
            },
            Err(_) => Error::internal("the run stopped unexpectedly"),
        };
        RunEvent::Failed { error }
    }

    fn answer(&self, send: &mut dyn FnMut(&str)) -> Result<String, Failure> {
        let request = &self.request;
        let provider = request.provider;
        if request.text.trim().is_empty() && !matches!(request.action, Action::Modify { .. }) {
            // A model would invent something.
            return Ok(request.text.clone());
        }
        let prompt = prompt::write(request, provider.guard());
        if prompt.text.len() > INPUT_LIMIT {
            return Err(Failure::Failed(TEXT_TOO_LONG.into()));
        }

        let folder = working_folder(&self.options.folder)?;
        provider.prepare(folder.path())?;
        let mut arguments: Vec<OsString> = self.command.arguments.iter().map(OsString::from).collect();
        if provider == ProviderId::Ollama {
            arguments.push(self.model(folder.path())?.into());
        }

        let mut reader = Reader::new(provider.format());
        let mut send = |piece: &str| {
            let piece = piece.replace(prompt.mark, "");
            if !piece.is_empty() {
                send(&piece);
            }
        };
        let program = self.program(arguments, prompt.text.clone().into_bytes(), folder.path());
        let (end, errors) = self.start(program, self.options.idle, &mut |bytes| reader.read(bytes, &mut send))?;

        let is_success = matches!(end, Some(status) if status.success());
        let answer = reader.end(is_success, &mut send);
        let answer = answer.map_err(|message| {
            let message = message.or_else(|| failure::reason(&errors).map(str::to_owned));
            let status = end.and_then(|status| status.code());
            if failure::is_signed_out(provider, status, message.as_deref().unwrap_or_default()) {
                return Failure::SignedOut;
            }
            Failure::Failed(message.unwrap_or_else(|| match end {
                Some(status) if !status.success() => format!("le programme s’est arrêté ({status})."),
                _ => INCOMPLETE.into(),
            }))
        })?;
        match answer::clean(&answer, &prompt, request) {
            text if text.is_empty() => Err(Failure::Failed(EMPTY.into())),
            text => Ok(text),
        }
    }

    fn program(&self, arguments: Vec<OsString>, input: Vec<u8>, folder: &Path) -> Program {
        let path = self.command.path.clone();
        let variables =
            self.request
                .provider
                .environment(&self.machine.variables, self.machine.path_for(&path), folder);
        Program {
            path,
            arguments,
            variables,
            folder: folder.into(),
            input,
            is_tool: false,
        }
    }

    /// Runs a program until its end: its status, when it has one, and its standard error.
    fn start(
        &self,
        program: Program,
        idle: Duration,
        read: &mut dyn FnMut(&[u8]) -> ControlFlow<()>,
    ) -> Result<(Option<std::process::ExitStatus>, String), Failure> {
        let read = &mut |pipe, bytes: &[u8]| match pipe {
            Pipe::Output => read(bytes),
            Pipe::Errors => ControlFlow::Continue(()),
        };
        match process::run(program, &|| self.stop.is_requested(), idle, read) {
            Ok((End::Exited(status), errors)) => Ok((status, errors)),
            Ok((End::Stopped, _)) => Err(Failure::Stopped),
            Ok((End::TimedOut, _)) => Err(Failure::TimedOut),
            Err(error) if error.kind() == ErrorKind::NotFound => Err(Failure::Missing),
            Err(error) => Err(error.into()),
        }
    }

    /// The model that Ollama runs.
    fn model(&self, folder: &Path) -> Result<String, Failure> {
        let list = self.ask(&["list"], folder)?;
        for model in ollama::models(&list) {
            if ollama::can_write(&self.ask(&["show", model], folder)?) {
                return Ok(model.into());
            }
        }
        Err(Failure::Failed(NO_MODEL.into()))
    }

    /// The output of a short command of the program.
    fn ask(&self, arguments: &[&str], folder: &Path) -> Result<String, Failure> {
        let mut output = Vec::new();
        let program = self.program(arguments.iter().map(OsString::from).collect(), Vec::new(), folder);
        let (status, errors) = self.start(program, self.options.idle.min(QUESTION_TIME), &mut |bytes| {
            output.extend_from_slice(bytes);
            if output.len() > QUESTION_LIMIT {
                ControlFlow::Break(())
            } else {
                ControlFlow::Continue(())
            }
        })?;
        if !status.is_some_and(|status| status.success()) {
            let reason = failure::reason(&errors).unwrap_or(INCOMPLETE);
            return Err(Failure::Failed(reason.into()));
        }
        Ok(Decoder::default().push(&output))
    }
}

/// An empty folder, removed when it is dropped.
fn working_folder(parent: &Path) -> io::Result<TempDir> {
    const PREFIX: &str = "run-";
    fs::create_dir_all(parent)?;
    for entry in fs::read_dir(parent)?.flatten() {
        let age = entry
            .metadata()
            .and_then(|entry| entry.modified())
            .ok()
            .and_then(|time| time.elapsed().ok());
        if entry.file_name().to_string_lossy().starts_with(PREFIX) && age.is_some_and(|age| age > LEFTOVER_AGE) {
            let _ = fs::remove_dir_all(entry.path());
        }
    }
    tempfile::Builder::new().prefix(PREFIX).tempdir_in(parent)
}
