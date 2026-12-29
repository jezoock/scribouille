//! TRIAL (T26), not for a release: the plugins of the folder `plugins/` of the settings are started without a signature.
//! See docs/plugins.md.

use std::borrow::Cow;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, OnceLock, RwLock};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tauri::ipc::Invoke;
use tauri::plugin::{Plugin, TauriPlugin};
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::webview::PageLoadPayload;
use tauri::{App, AppHandle, Assets, Context, Manager, RunEvent, Runtime, Url, Webview, Window};

use crate::disk::{read_file, Root};
use crate::path::EntryPath;

/// Where the page finds the manifests, and the files as `/plugins/<id>/<version>/<file>`.
const LIST: &str = "/plugins/index.json";
/// What may be served. Tauri takes the type of the others from their first bytes, or says it is a page.
/// `svg` is only here to show what it lets a plugin do: Tauri gives the policy with the pages (`.html`) and nothing else.
const EXTENSIONS: &[&str] = &["js", "css", "svg"];

/// What the application reads of a manifest. The page gets it whole.
#[derive(Clone, Debug, Deserialize, Serialize)]
struct Manifest {
    id: String,
    version: String,
    /// The native commands that wake up with it, by their first word: `llm`.
    #[serde(default)]
    needs: Vec<String>,
    /// Every file that may be served, with its SHA-256.
    files: BTreeMap<EntryPath, String>,
    #[serde(flatten)]
    other: serde_json::Map<String, Value>,
}

struct File {
    path: PathBuf,
    sha256: String,
}

#[derive(Default)]
pub struct Installed {
    manifests: Vec<Manifest>,
    /// By their address. An address that is not here does not exist, whatever it looks like.
    files: HashMap<String, File>,
}

impl Installed {
    fn read(folder: &Path) -> Self {
        let mut installed = Self::default();
        for entry in fs::read_dir(folder).into_iter().flatten().flatten() {
            if entry.file_type().is_ok_and(|kind| kind.is_dir()) {
                let _ = installed.add(&entry.path());
            }
        }
        installed
    }

    fn add(&mut self, folder: &Path) -> Option<()> {
        let root = Root::new(folder).ok()?;
        let manifest: Manifest = serde_json::from_slice(&read_file(&folder.join("plugin.json")).ok()?).ok()?;
        let is_name = |text: &str| EntryPath::try_from(text.to_string()).is_ok() && !text.contains('/');
        if manifest.id != root.name() || !is_name(&manifest.id) || !is_name(&manifest.version) {
            return None;
        }
        for (path, sha256) in &manifest.files {
            let extension = path.as_str().rsplit('.').next().unwrap_or_default();
            let place = root.entry(path).ok()?;
            // Its real place is where the manifest says: neither the file nor its folder is a link.
            if !EXTENSIONS.contains(&extension) || root.resolve(path).ok()?.key != place.key {
                continue;
            }
            let address = format!("/plugins/{}/{}/{}", manifest.id, manifest.version, path.as_str());
            self.files.insert(
                address,
                File {
                    path: place.path,
                    sha256: sha256.clone(),
                },
            );
        }
        self.manifests.push(manifest);
        Some(())
    }

    /// The bytes that were checked are those that are served: a file that changes in between changes nothing.
    fn serve(&self, address: &str) -> Option<Vec<u8>> {
        if address == LIST {
            return serde_json::to_vec(&self.manifests).ok();
        }
        let file = self.files.get(address)?;
        let content = read_file(&file.path).ok()?;
        let sha256: String = Sha256::digest(&content)
            .iter()
            .map(|byte| format!("{byte:02x}"))
            .collect();
        (sha256 == file.sha256).then_some(content)
    }

    /// Whether a command of the shell is for a plugin that is not installed. Without any plugin, everything is awake: the trial
    /// leaves the application as it is.
    fn sleeps(&self, command: &str) -> bool {
        let word = command.split('_').next().unwrap_or_default();
        !self.manifests.is_empty()
            && ["llm", "mplay3r"].contains(&word)
            && !self
                .manifests
                .iter()
                .any(|manifest| manifest.needs.iter().any(|need| need == word))
    }
}

#[derive(Default)]
pub struct Shared {
    folder: OnceLock<PathBuf>,
    installed: RwLock<Installed>,
}

pub type Plugins = Arc<Shared>;

impl Shared {
    fn read_again(&self) {
        if let Some(folder) = self.folder.get() {
            *self.installed.write().expect("not poisoned") = Installed::read(folder);
        }
    }

    fn sleeps(&self, command: &str) -> bool {
        self.installed.read().expect("not poisoned").sleeps(command)
    }
}

/// The page embedded in the application, and the files of the plugins under `/plugins/`: the same origin for both.
struct AssetsWithPlugins<R: Runtime> {
    embedded: Box<dyn Assets<R>>,
    plugins: Plugins,
}

impl<R: Runtime> Assets<R> for AssetsWithPlugins<R> {
    /// Before the window exists.
    fn setup(&self, app: &App<R>) {
        self.embedded.setup(app);
        if let Ok(folder) = app.path().app_config_dir() {
            let _ = self.plugins.folder.set(folder.join("plugins"));
            self.plugins.read_again();
        }
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        if key.as_ref().starts_with("/plugins/") {
            // The page starts, or starts again after an update.
            if key.as_ref() == LIST {
                self.plugins.read_again();
            }
            return self.plugins.installed.read().ok()?.serve(key.as_ref()).map(Cow::Owned);
        }
        self.embedded.get(key)
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        self.embedded.iter()
    }

    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.embedded.csp_hashes(html_path)
    }
}

/// In the place of the assets while they are moved.
struct Nothing;

impl<R: Runtime> Assets<R> for Nothing {
    fn get(&self, _: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }
    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }
    fn csp_hashes(&self, _: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}

pub fn serve_with<R: Runtime>(mut context: Context<R>, plugins: &Plugins) -> Context<R> {
    let embedded = context.set_assets(Box::new(Nothing));
    context.set_assets(Box::new(AssetsWithPlugins {
        embedded,
        plugins: plugins.clone(),
    }));
    context
}

/// The commands of the application, without those that no plugin has asked for.
pub fn gate<R: Runtime>(
    plugins: &Plugins,
    handler: impl Fn(Invoke<R>) -> bool + Send + Sync + 'static,
) -> impl Fn(Invoke<R>) -> bool + Send + Sync + 'static {
    let plugins = plugins.clone();
    move |invoke| {
        if plugins.sleeps(invoke.message.command()) {
            invoke.resolver.reject("sleeps: no plugin asked for it");
            return true;
        }
        handler(invoke)
    }
}

/// A plugin of Tauri whose commands sleep in the same way: they do not go through the handler of the application.
pub struct Gated<R: Runtime> {
    pub plugin: TauriPlugin<R>,
    pub plugins: Plugins,
}

impl<R: Runtime> Plugin<R> for Gated<R> {
    fn name(&self) -> &'static str {
        self.plugin.name()
    }
    fn initialize(&mut self, app: &AppHandle<R>, config: Value) -> Result<(), Box<dyn std::error::Error>> {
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
    fn extend_api(&mut self, invoke: Invoke<R>) -> bool {
        if self.plugins.sleeps(self.plugin.name()) {
            invoke.resolver.reject("sleeps: no plugin asked for it");
            return true;
        }
        self.plugin.extend_api(invoke)
    }
}
