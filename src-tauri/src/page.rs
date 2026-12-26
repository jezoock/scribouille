//! The page of the window: what a domain runs for it ends with it, and nothing takes its place.

use tauri::plugin::TauriPlugin;
use tauri::webview::PageLoadEvent;
use tauri::{AppHandle, Manager, RunEvent, Runtime, Url, WindowEvent};

/// Keeps the window on the page of the application. The content security policy says nothing of where a script or a link goes: an
/// address could take the texts away, and the page with what is not saved. Tauri opens no other window by itself.
pub fn guard<R: Runtime>() -> TauriPlugin<R> {
    tauri::plugin::Builder::new("scribouille-page")
        .on_navigation(|webview, url| {
            let server = webview.config().build.dev_url.as_ref().filter(|_| tauri::is_dev());
            is_ours(url, server)
        })
        .build()
}

/// Whether an address is one of the application. `server`: the one that gives the page in development.
fn is_ours(url: &Url, server: Option<&Url>) -> bool {
    match server {
        Some(server) => url.origin() == server.origin(),
        None if cfg!(windows) => {
            url.scheme() == "http" && url.host_str() == Some("tauri.localhost") && url.port().is_none()
        }
        None => url.scheme() == "tauri" && url.host_str() == Some("localhost"),
    }
}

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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_window_only_goes_to_the_page_of_the_application() {
        let url = |text: &str| Url::parse(text).expect(text);
        let page = if cfg!(windows) {
            "http://tauri.localhost/"
        } else {
            "tauri://localhost/"
        };
        assert!(is_ours(&url(page), None));
        assert!(is_ours(&url(&format!("{page}index.html#a")), None));
        for other in [
            "https://example.org/?text=secret",
            "http://tauri.localhost.example.org/",
            "http://tauri.localhost:8080/",
            "http://tauri.localhost@example.org/",
            "tauri://example.org/",
            "http://localhost:3333/",
            "file:///etc/hosts",
            "data:text/html,a",
            "about:blank",
            "mplay3r://localhost/a.mp3",
        ] {
            assert!(!is_ours(&url(other), None), "{other}");
        }
        let server = url("http://localhost:3333/");
        assert!(is_ours(&url("http://localhost:3333/index.html"), Some(&server)));
        assert!(!is_ours(&url("http://localhost:4444/"), Some(&server)));
    }
}
