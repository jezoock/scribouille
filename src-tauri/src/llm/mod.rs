//! The LLMs: the programs of the machine, and the online services (`online`). `docs/llm.md` describes how they are found and run.

mod answer;
mod choice;
mod events;
mod failure;
mod ollama;
mod online;
mod programs;
mod prompt;
mod run;
#[cfg(test)]
mod tests;

use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, Condvar, Mutex, MutexGuard, PoisonError};
use std::time::Duration;
use std::{env, thread};

use serde::{Deserialize, Serialize};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime};

use crate::documents::DocumentType;
use crate::error::{Error, Result};
use crate::machine::{self, Machine};
use crate::page;
use crate::process::Stop;
use online::Online;
use run::{Command, Engine, Options};

pub use choice::{choice, choose, choose_command, Choice, CustomCommand};
pub use online::request::ServiceRefusal;
pub use online::{choose_model, read_models, remove_key, save_key, ServiceModel, ServiceState};

/// An LLM. The page names it so, and never by a program, its arguments or an address.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum ProviderId {
    Claude,
    Codex,
    Antigravity,
    Ollama,
    /// The command of the user: see `llm_choose_command`.
    Custom,
    /// From here, the online services: see `online::services`.
    Anthropic,
    #[serde(rename = "openai")]
    OpenAi,
    Mistral,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Provider {
    pub id: ProviderId,
    /// The program is installed, the custom command is set, or the service has a key and a model.
    pub available: bool,
    /// Null for a program.
    pub service: Option<ServiceState>,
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

/// How long a program can stay without writing anything: some are silent until their answer is whole.
const IDLE: Duration = Duration::from_secs(10 * 60);
/// How long to wait for the processes of a run whose page is gone.
const FAREWELL: Duration = Duration::from_secs(4);

struct State {
    options: Options,
    machine: Box<dyn Fn() -> Machine + Send + Sync>,
    online: Online,
    count: AtomicU64,
    current: Mutex<Option<Current>>,
    /// Tells that `current` is free again.
    ended: Condvar,
}

/// The run in progress: its process may be alive.
struct Current {
    id: RunId,
    stop: Arc<Stop>,
    /// The page that started it is still there.
    has_page: bool,
}

impl State {
    fn current(&self) -> MutexGuard<'_, Option<Current>> {
        self.current.lock().unwrap_or_else(PoisonError::into_inner)
    }

    /// Waits for the end of a run that was asked to end.
    fn wait<'a>(&'a self, current: MutexGuard<'a, Option<Current>>) -> MutexGuard<'a, Option<Current>> {
        let waited = self
            .ended
            .wait_timeout_while(current, FAREWELL, |current| current.is_some());
        waited.unwrap_or_else(PoisonError::into_inner).0
    }

    /// The page is gone: ends its run, and sends nothing more to it.
    fn abandon(&self) {
        if let Some(current) = self.current().as_mut() {
            current.has_page = false;
            current.stop.request();
        }
    }
}

/// Starts what this domain needs: its state, and the end of the runs with their page.
pub fn setup<R: Runtime>(app: &AppHandle<R>) -> Result<()> {
    let folder = app
        .path()
        .app_cache_dir()
        .unwrap_or_else(|_| env::temp_dir())
        .join("llm");
    let options = Options { folder, idle: IDLE };
    install(app, options, Machine::current, Online::of_the_system())
}

fn install<R: Runtime>(
    app: &AppHandle<R>,
    options: Options,
    machine: impl Fn() -> Machine + Send + Sync + 'static,
    online: Online,
) -> Result<()> {
    app.manage(State {
        options,
        machine: Box::new(machine),
        online,
        count: AtomicU64::new(0),
        current: Mutex::new(None),
        ended: Condvar::new(),
    });
    let abandon = |app: &AppHandle<R>| app.state::<State>().abandon();
    let wait = |app: &AppHandle<R>| {
        let state = app.state::<State>();
        drop(state.wait(state.current()));
    };
    app.plugin(page::watcher("scribouille-llm", abandon, wait))
        .map_err(Error::internal)
}

fn state<R: Runtime>(app: &AppHandle<R>) -> Result<tauri::State<'_, State>> {
    app.try_state()
        .ok_or_else(|| Error::internal("the LLMs are not set up"))
}

/// What answers for a provider, when it is ready.
fn find<R: Runtime>(app: &AppHandle<R>, provider: ProviderId, machine: &Machine) -> Option<Engine> {
    match online::service(provider) {
        Some(service) => online::access(app, service).map(Engine::Service),
        None => command(app, provider, machine).map(Engine::Program),
    }
}

/// The command of a program, when it is on this machine.
fn command<R: Runtime>(app: &AppHandle<R>, provider: ProviderId, machine: &Machine) -> Option<Command> {
    let Some(name) = provider.program() else {
        let command = choice(app).ok()?.custom_command?;
        let path = PathBuf::from(command.program);
        return machine::is_program(&path).then_some(Command {
            path,
            arguments: command.arguments,
        });
    };
    let path = machine.find(name)?;
    let arguments = provider.arguments().iter().map(|&argument| argument.into()).collect();
    Some(Command { path, arguments })
}

/// Looks for the programs again at each call: the user may have just installed one.
pub fn providers<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<Provider>> {
    let machine = (state(app)?.machine)();
    let provider = |id| {
        Ok(match online::service(id) {
            Some(service) => {
                let service = online::read(app, service)?;
                Provider {
                    id,
                    available: service.model.is_some(),
                    service: Some(service),
                }
            }
            None => Provider {
                id,
                available: command(app, id, &machine).is_some(),
                service: None,
            },
        })
    };
    ProviderId::all().map(provider).collect()
}

pub fn run<R: Runtime>(app: &AppHandle<R>, request: RunRequest, events: Channel<RunEvent>) -> Result<RunId> {
    let provider = request.provider;
    let state = state(app)?;
    let machine = (state.machine)();
    let engine = find(app, provider, &machine).ok_or(Error::LlmUnavailable { provider })?;

    let mut current = state.current();
    if current.as_ref().is_some_and(|current| !current.has_page) {
        current = state.wait(current);
    }
    if current.is_some() {
        return Err(Error::LlmBusy);
    }
    let id = RunId(format!("run-{}", state.count.fetch_add(1, Ordering::Relaxed) + 1));
    let stop = Arc::new(Stop::default());
    let job = run::Job {
        request,
        engine,
        machine,
        stop: stop.clone(),
        options: state.options.clone(),
    };
    let app = app.clone();
    thread::Builder::new()
        .name("llm".into())
        .spawn(move || {
            let event = job.run(&mut |text| {
                // It fails when the page is gone, which ends the run in another way.
                let _ = events.send(RunEvent::Output { text: text.into() });
            });
            let state = app.state::<State>();
            let ended = state.current().take();
            state.ended.notify_all();
            // The next run can start as soon as the page knows that this one has ended.
            if let Some(Current {
                stop, has_page: true, ..
            }) = ended
            {
                let _ = events.send(if stop.is_requested() {
                    RunEvent::Cancelled
                } else {
                    event
                });
            }
        })
        .map_err(Error::internal)?;
    *current = Some(Current {
        id: id.clone(),
        stop,
        has_page: true,
    });
    Ok(id)
}

/// Whether a run is in progress for the page.
pub fn is_busy<R: Runtime>(app: &AppHandle<R>) -> bool {
    let state = app.try_state::<State>();
    state.is_some_and(|state| state.current().as_ref().is_some_and(|current| current.has_page))
}

/// Asks the run to end: it does not wait for it, and the event comes once its process is dead.
pub fn cancel<R: Runtime>(app: &AppHandle<R>, run: RunId) -> Result<()> {
    if let Some(current) = state(app)?.current().as_ref().filter(|current| current.id == run) {
        current.stop.request();
    }
    Ok(())
}
