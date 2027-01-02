//! The commands of `commands.rs`, between the page and the domains.
//!
//! A command checks and converts its arguments, runs the function of its domain on a thread where it may block, and gives its
//! result or its [`Error`] back. The domains hold plain functions: `fn read(app: &AppHandle<R>, project: ProjectId, …)`.

use serde::de::DeserializeOwned;
use serde_json::Value;
use std::any::TypeId;
use tauri::ipc::{Channel, CommandArg, CommandItem, Invoke, InvokeError};
use tauri::{AppHandle, Emitter, Runtime};

use crate::documents::{Beside, DocumentContent, Entry, Revision};
use crate::error::{Error, Result};
use crate::git::{ConflictSide, GitStatus, OtherVersion, Repository, SyncProgress};
use crate::llm::{Choice, CustomCommand, Provider, ProviderId, RunEvent, RunId, RunRequest};
use crate::path::EntryPath;
use crate::plugins::{AvailablePlugin, Plugin};
use crate::projects::{Project, ProjectChange, ProjectId};
use crate::settings::{Preferences, Settings};
use crate::tags::{ProjectTags, Tag, TagColor, TagId};
use crate::{closing, documents, git, llm, plugins, projects, settings, tags};

/// The name of the event of [`project_changed`].
pub const PROJECT_CHANGED: &str = "project-changed";

/// Tells the page that something changed in the open project, by another hand than the page's.
pub fn project_changed<R: Runtime>(app: &AppHandle<R>, change: &ProjectChange) -> Result<()> {
    app.emit(PROJECT_CHANGED, change).map_err(Error::internal)
}

/// The name of the event of [`close_requested`].
pub const CLOSE_REQUESTED: &str = "close-requested";

/// Asks the page to save everything and to answer with `window_close`.
pub fn close_requested<R: Runtime>(app: &AppHandle<R>) -> Result<()> {
    app.emit(CLOSE_REQUESTED, ()).map_err(Error::internal)
}

/// An argument sent by the page. One that is not valid is refused with an [`Error`], where Tauri gives a text.
struct Arg<T>(T);

impl<'de, R: Runtime, T: DeserializeOwned + 'static> CommandArg<'de, R> for Arg<T> {
    fn from_command(command: CommandItem<'de, R>) -> std::result::Result<Self, InvokeError> {
        let name = command.key;
        let value = <Value as serde::Deserialize>::deserialize(command).unwrap_or_default();
        argument(name, value).map(Arg).map_err(InvokeError::from)
    }
}

fn argument<T: DeserializeOwned + 'static>(name: &str, value: Value) -> Result<T> {
    let path = value.as_str().map(String::from);
    serde_json::from_value(value).map_err(|_| match path {
        Some(path) if TypeId::of::<T>() == TypeId::of::<EntryPath>() => Error::InvalidPath { path },
        _ => Error::InvalidArgument { name: name.into() },
    })
}

/// Runs the function of a domain on a thread where it may block.
async fn run<T: Send + 'static>(function: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tauri::async_runtime::spawn_blocking(function)
        .await
        .map_err(Error::internal)?
}

macro_rules! commands {
    ($(
        $(#[doc = $doc:literal])*
        $module:ident::$function:ident as $name:ident($($argument:ident: $type:ty),* $(; $events:ident: $event:ty)?) -> $result:ty;
    )*) => {
        $(
            #[tauri::command]
            async fn $name<R: Runtime>(
                app: AppHandle<R>,
                $($argument: Arg<$type>,)*
                $($events: Channel<$event>)?
            ) -> Result<$result> {
                plugins::check_awake(&app, stringify!($module))?;
                run(move || $module::$function(&app, $($argument.0,)* $($events)?)).await
            }
        )*

        /// What Tauri calls for every command of the page.
        pub fn handler<R: Runtime>() -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
            tauri::generate_handler![$($name),*]
        }

        /// The names of the commands.
        #[cfg(test)]
        pub const COMMANDS: &[&str] = &[$(stringify!($name)),*];

        /// The type of the result of each command.
        #[cfg(test)]
        #[allow(non_camel_case_types)]
        pub mod results {
            use super::*;
            $(pub type $name = $result;)*
        }

        /// Whether a command takes these arguments.
        #[cfg(test)]
        pub fn check(command: &str, arguments: &Value) -> Result<()> {
            $(
                if command == stringify!($name) {
                    $(argument::<$type>(stringify!($argument), arguments[stringify!($argument)].clone())?;)*
                    return Ok(());
                }
            )*
            panic!("no command is named {command}");
        }

        /// Adds the commands to the types of the page.
        #[cfg(test)]
        pub fn describe(types: &mut crate::typescript::Types) {
            $(
                let arguments = [$((stringify!($argument), types.add::<$type>())),*];
                let events: Option<String> = [$(types.add::<$event>())?].into_iter().next();
                let result = types.add::<$result>();
                types.command(stringify!($name), &[$($doc),*], &arguments, events, result);
            )*
        }
    };
}

include!("commands.rs");

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    use tauri::test::{get_ipc_response, mock_builder, MockRuntime, INVOKE_KEY};
    use tauri::webview::InvokeRequest;
    use tauri::{Manager, WebviewWindow, WebviewWindowBuilder};

    use crate::plugins::sleeping::Sleeping;
    use crate::plugins::tests::plugins_that_need;

    /// The application with its real capabilities, and a page in the window of this name.
    fn page(window: &str, handler: impl Fn(Invoke<MockRuntime>) -> bool + Send + Sync + 'static) -> Page {
        let mut context = crate::context();
        context.config_mut().app.windows.clear();
        let app = mock_builder()
            .invoke_handler(handler)
            // In the place of the player, which only runs in the real window.
            .plugin(Sleeping {
                plugin: tauri::plugin::Builder::new("mplay3r").invoke_handler(reached).build(),
                domain: "music",
            })
            .build(context)
            .expect("the application builds");
        let window = WebviewWindowBuilder::new(&app, window, Default::default())
            .build()
            .expect("the window opens");
        Page { app, window }
    }

    struct Page {
        app: tauri::App<MockRuntime>,
        window: WebviewWindow<MockRuntime>,
    }

    impl Page {
        fn invoke(&self, command: &str, arguments: Value) -> std::result::Result<Value, Value> {
            let url = if cfg!(windows) {
                "http://tauri.localhost"
            } else {
                "tauri://localhost"
            };
            let request = InvokeRequest {
                cmd: command.into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: url.parse().expect("a valid address"),
                body: arguments.into(),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.into(),
            };
            get_ipc_response(&self.window, request).map(|body| body.deserialize().expect("JSON"))
        }
    }

    /// Answers any command that the permissions let through, without running it.
    fn reached(invoke: Invoke<MockRuntime>) -> bool {
        invoke.resolver.resolve("reached");
        true
    }

    #[test]
    fn the_page_may_call_the_commands_of_the_contract_and_no_other() {
        let page = page("main", reached);

        for command in COMMANDS {
            assert_eq!(page.invoke(command, json!({})), Ok(json!("reached")), "{command}");
        }
        // The player: allowed, once a plugin asks for it.
        let player = [
            "get_app_info",
            "pick_audio_files",
            "pick_audio_folder",
            "resolve_audio_paths",
            "pick_playlist_file",
            "save_playlist_file",
            "load_persisted_state",
            "save_persisted_state",
        ]
        .map(|command| format!("plugin:mplay3r|{command}"));
        for command in &player {
            let refusal = json!({ "code": "asleep", "need": "music" });
            assert_eq!(page.invoke(command, json!({})), Err(refusal), "{command}");
        }
        page.app.manage(plugins_that_need("music"));
        for command in &player {
            assert_eq!(page.invoke(command, json!({})), Ok(json!("reached")), "{command}");
        }
        for command in [
            "a_command_without_permission",
            "plugin:event|emit",
            "plugin:event|emit_to",
            "plugin:window|close",
            "plugin:webview|create_webview_window",
            "plugin:path|resolve_directory",
            "plugin:app|version",
            "plugin:dialog|open",
            "plugin:dialog|message",
            "plugin:fs|read_text_file",
            "plugin:mplay3r|start_lan_share_server",
            "plugin:mplay3r|stop_lan_share_server",
            "plugin:mplay3r|get_lan_share_status",
            "plugin:mplay3r|write_audio_tags",
        ] {
            let refusal = page.invoke(command, json!({})).expect_err(command);
            assert!(
                refusal.as_str().is_some_and(|text| text.contains("not allowed")),
                "{command}: {refusal}"
            );
        }
    }

    #[test]
    fn another_window_may_call_nothing() {
        let page = page("other", reached);
        for command in COMMANDS {
            assert!(page.invoke(command, json!({})).is_err(), "{command}");
        }
    }

    #[test]
    fn an_argument_that_is_not_valid_is_refused_with_a_typed_error() {
        let page = page("main", handler());

        assert_eq!(
            page.invoke("document_read", json!({ "project": "p1", "path": "../notes.md" })),
            Err(json!({ "code": "invalidPath", "path": "../notes.md" }))
        );
        assert_eq!(
            page.invoke("document_read", json!({ "project": "p1" })),
            Err(json!({ "code": "invalidArgument", "name": "path" }))
        );
        let request = json!({ "provider": "/bin/sh", "action": { "kind": "clean" }, "text": "", "type": "plain" });
        assert_eq!(
            page.invoke("llm_run", json!({ "request": request, "events": "__CHANNEL__:1" })),
            Err(json!({ "code": "invalidArgument", "name": "request" }))
        );
    }

    #[test]
    fn a_command_whose_domain_sleeps_is_refused_with_a_typed_error() {
        let page = page("main", handler());
        for (command, need) in [
            ("llm_providers", "llm"),
            ("llm_cancel", "llm"),
            ("llm_choice", "llm"),
            ("llm_choose", "llm"),
            ("llm_choose_command", "llm"),
            ("llm_save_key", "llm"),
            ("llm_remove_key", "llm"),
            ("llm_read_models", "llm"),
            ("llm_choose_model", "llm"),
            ("git_status", "git"),
        ] {
            let answer = page.invoke(
                command,
                json!({ "run": "1", "project": "p1", "provider": "claude", "arguments": [], "key": "k", "model": "m" }),
            );
            assert_eq!(answer, Err(json!({ "code": "asleep", "need": need })), "{command}");
        }
        let answer = page.invoke("tag_list", json!({ "project": "p1" }));
        assert_ne!(answer.expect_err("nothing is set up")["code"], "asleep");
    }

    /// `calls.json` is written by the tests of the interface: what its client really sends for each command.
    #[test]
    fn the_commands_take_the_arguments_the_page_sends() {
        let calls: serde_json::Map<String, Value> =
            serde_json::from_str(include_str!("../../test/contract/calls.json")).expect("the calls are valid");

        for command in COMMANDS {
            let calls = calls.get(*command).and_then(Value::as_array).expect(command);
            assert!(!calls.is_empty(), "{command}");
            for arguments in calls {
                assert_eq!(check(command, arguments), Ok(()), "{command} {arguments}");
            }
        }
        assert_eq!(calls.len(), COMMANDS.len());
    }
}
