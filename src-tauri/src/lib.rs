//! The desktop shell of Scribouille: what the page can call is in `commands.rs`, and `docs/contracts.md` describes it.

pub mod closing;
pub mod disk;
pub mod documents;
pub mod error;
pub mod git;
pub mod ipc;
pub mod llm;
pub mod machine;
pub mod page;
pub mod path;
pub mod plugins;
pub mod process;
pub mod project_file;
pub mod projects;
pub mod settings;
pub mod tags;
#[cfg(test)]
mod testing;
#[cfg(test)]
mod typescript;
pub mod watch;

/// The configuration (`tauri.conf.json`), the capabilities and the page (`www/`), embedded at build time.
fn context<R: tauri::Runtime>() -> tauri::Context<R> {
    tauri::generate_context!()
}

/// Runs the application until its window closes.
pub fn run() {
    // Before any thread starts: on Linux, it changes the environment. On the builder: its protocol comes before the window.
    let plugins = plugins::Plugins::default();
    let builder = tauri::Builder::default()
        .plugin(plugins::Gated {
            plugin: tauri_plugin_mplay3r::init(),
            plugins: plugins.clone(),
        })
        .plugin(page::guard());
    #[cfg(target_os = "macos")]
    let builder = builder
        .menu(closing::menu::build)
        .on_menu_event(closing::menu::on_event);
    builder
        .invoke_handler(plugins::gate(&plugins, ipc::handler()))
        .on_window_event(closing::on_window_event)
        .setup(|app| {
            projects::setup(app.handle())?;
            llm::setup(app.handle())?;
            git::setup(app.handle())?;
            closing::setup(app.handle())?;
            Ok(())
        })
        .run(plugins::serve_with(context(), &plugins))
        .expect("error while running Scribouille");
}

// Only with the page embedded, as in a release: `cargo test --features tauri/custom-protocol`, after `npm run build`.
#[cfg(all(test, not(dev)))]
mod tests {
    use super::context;

    /// The page as the window gets it, with its content security policy.
    fn page() -> (String, String) {
        let app = tauri::test::mock_builder()
            .build(context())
            .expect("the application builds");
        let asset = app
            .asset_resolver()
            .get("index.html".into())
            .expect("the page is embedded");
        let csp = asset.csp_header().expect("the page has a policy").into();
        (String::from_utf8(asset.bytes).expect("UTF-8"), csp)
    }

    /// The sources of a directive of the policy.
    fn sources<'a>(csp: &'a str, directive: &str) -> Vec<&'a str> {
        csp.split(';')
            .map(|part| part.split_whitespace().collect::<Vec<_>>())
            .find(|part| part.first() == Some(&directive))
            .map(|part| part[1..].to_vec())
            .unwrap_or_default()
    }

    // `index.html` has the token of Tauri for the nonce of the styles in the element Stencil reads: a version of Tauri that
    // no longer replaced it would leave the components without their styles.
    #[test]
    fn the_page_gives_the_nonce_of_the_policy_to_the_styles_of_the_components() {
        let (html, csp) = page();
        let nonce = html
            .split_once(r#"name="csp-nonce" content=""#)
            .and_then(|(_, rest)| rest.split_once('"'))
            .map(|(nonce, _)| nonce)
            .expect("the page has a nonce");

        assert!(!nonce.is_empty() && !nonce.contains("TAURI"), "{nonce}");
        assert!(
            sources(&csp, "style-src").contains(&format!("'nonce-{nonce}'").as_str()),
            "{csp}"
        );
    }

    #[test]
    fn the_policy_allows_no_inline_code_and_no_remote_origin() {
        let (_, csp) = page();
        // This computer: the IPC of Tauri, and the audio files of the player on Windows and on Linux.
        let local = ["http://ipc.localhost", "http://mplay3r.localhost", "http://127.0.0.1:*"];

        assert!(!csp.contains("unsafe"), "{csp}");
        assert!(sources(&csp, "script-src").contains(&"'self'"), "{csp}");
        let remote = csp
            .split([' ', ';'])
            .filter(|source| source.contains("://") && !local.contains(source))
            .count();
        assert_eq!(remote, 0, "{csp}");
        assert_eq!(sources(&csp, "connect-src"), ["'self'", "ipc:", "http://ipc.localhost"]);
        assert_eq!(
            sources(&csp, "media-src"),
            ["'self'", "mplay3r:", "http://mplay3r.localhost", "http://127.0.0.1:*"]
        );
    }
}
