//! What a domain runs for the page ends with it.

use tauri::plugin::TauriPlugin;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, RunEvent, Runtime, WindowEvent};

/// Asks the work of a domain to end when the page loads again, and when the window or the application closes. `wait` is then called
/// before the process ends. It has no command.
pub fn watcher<R: Runtime>(name: &'static str, abandon: fn(&AppHandle<R>), wait: fn(&AppHandle<R>)) -> TauriPlugin<R> {
    tauri::plugin::Builder::new(name)
        .on_page_load(move |webview, load| {
            if load.event() == PageLoadEvent::Started {
                abandon(webview.app_handle());
            }
        })
        .on_event(move |app, event| match event {
            RunEvent::WindowEvent {
                event: WindowEvent::Destroyed,
                ..
            } => abandon(app),
            // The process ends right after.
            RunEvent::Exit => {
                abandon(app);
                wait(app);
            }
            _ => {}
        })
        .build()
}
