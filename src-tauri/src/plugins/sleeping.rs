//! A plugin of Tauri whose commands sleep as those of a domain do: they do not go through `ipc.rs`.

use serde_json::Value;
use std::error::Error;
use tauri::ipc::Invoke;
use tauri::plugin::{Plugin, TauriPlugin};
use tauri::webview::PageLoadPayload;
use tauri::{AppHandle, Manager, RunEvent, Runtime, Url, Webview, Window};

use super::check_awake;

/// Everything goes on to the plugin, but a command that no plugin of the application asks for.
pub struct Sleeping<R: Runtime> {
    pub plugin: TauriPlugin<R>,
    pub domain: &'static str,
}

impl<R: Runtime> Plugin<R> for Sleeping<R> {
    fn extend_api(&mut self, invoke: Invoke<R>) -> bool {
        match check_awake(invoke.message.webview_ref().app_handle(), self.domain) {
            Ok(()) => self.plugin.extend_api(invoke),
            Err(error) => {
                invoke.resolver.reject(error);
                true
            }
        }
    }

    fn name(&self) -> &'static str {
        self.plugin.name()
    }

    fn initialize(&mut self, app: &AppHandle<R>, config: Value) -> Result<(), Box<dyn Error>> {
        self.plugin.initialize(app, config)
    }

    fn initialization_script(&self) -> Option<String> {
        self.plugin.initialization_script()
    }

    fn window_created(&mut self, window: Window<R>) {
        self.plugin.window_created(window)
    }

    fn webview_created(&mut self, webview: Webview<R>) {
        self.plugin.webview_created(webview)
    }

    fn on_navigation(&mut self, webview: &Webview<R>, url: &Url) -> bool {
        self.plugin.on_navigation(webview, url)
    }

    fn on_page_load(&mut self, webview: &Webview<R>, payload: &PageLoadPayload<'_>) {
        self.plugin.on_page_load(webview, payload)
    }

    fn on_event(&mut self, app: &AppHandle<R>, event: &RunEvent) {
        self.plugin.on_event(app, event)
    }
}
