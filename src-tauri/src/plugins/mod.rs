//! The plugins that are installed: which ones may start, the files that the page gets from them, and what they add to the application.
//!
//! The folder is one that any program of the user can write, so nothing of it is believed: the manifest has the signature of the owner,
//! and the SHA-256 of each file. See docs/plugins.md.

pub mod assets;
pub mod keys;
pub mod manifest;

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};
use std::fs;
use std::path::Path;
use std::sync::{PoisonError, RwLock};
use tauri::{AppHandle, Manager, Runtime};

use crate::disk::{read_file, Root};
use crate::documents::DocumentType;
use crate::error::{Error, Result};
use crate::path::EntryPath;
use crate::watch::hash;
use manifest::{is_name, Manifest, Version};

/// Native code that sleeps until a plugin that is on asks for it: the domain of the same name of `commands.rs`.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "PluginNeed"))]
#[serde(rename_all = "camelCase")]
pub enum Need {
    /// Runs the program of an LLM on the computer.
    Llm,
    /// Synchronises a project with GitHub.
    Git,
}

/// The domains whose functions are still in the application, which needs them without any plugin. T34 (reviews) and T35 (GitHub) take
/// theirs out of this list.
const ALWAYS_AWAKE: &[Need] = &[Need::Llm, Need::Git];

impl Need {
    fn of_domain(domain: &str) -> Option<Self> {
        match domain {
            "llm" => Some(Self::Llm),
            "git" => Some(Self::Git),
            _ => None,
        }
    }
}

/// A plugin of the folder.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Plugin {
    pub id: String,
    pub version: String,
    /// The one of its manifest. Null when the signature is not good: nothing of it is then known.
    pub name: Option<String>,
    pub state: PluginState,
}

#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum PluginState {
    /// It may start.
    Ready { manifest: Box<Manifest> },
    /// The user turned it off.
    Off { manifest: Box<Manifest> },
    /// It does not start, whether it is on or not.
    Refused { reason: Refusal },
}

/// Why a plugin does not start.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "PluginRefusal"))]
#[serde(tag = "code", rename_all = "camelCase")]
pub enum Refusal {
    /// Its folder or its manifest is not there.
    Missing,
    /// The manifest has no signature of a key of the application.
    Signature,
    /// The manifest breaks a rule of docs/plugins.md. `detail`: where, for the author of the plugin.
    Manifest { detail: String },
    /// It is made for another version of the API: the plugin or the application is too old.
    Api { api: u32 },
    /// It needs this version of the application, or a later one.
    Application { version: String },
    /// This file is missing, is not the one of the manifest, or is a link.
    File { path: String },
    /// The application (null) or this plugin already has this type of document, or this extension.
    Taken { name: String, by: Option<String> },
}

/// `plugins/installed.json`: the version in use of each plugin, by id, and whether it is on.
#[derive(Deserialize)]
struct InstalledFile {
    version: u32,
    plugins: BTreeMap<String, Value>,
}

#[derive(Deserialize)]
struct InstalledEntry {
    version: String,
    on: bool,
}

const INSTALLED: &str = "installed.json";
const MANIFEST: &str = "plugin.json";
/// As `tauri signer sign` writes it.
const SIGNATURE: &str = "plugin.json.sig";

const LARGEST_MANIFEST: u64 = 256 << 10;
const LARGEST_FILE: u64 = 8 << 20;
const MOST_PLUGINS: usize = 100;

/// A file that the page may get.
struct File {
    path: String,
    sha256: String,
}

/// What the folder has, once everything is checked.
#[derive(Default)]
pub struct Installed {
    root: Option<Root>,
    pub plugins: Vec<Plugin>,
    /// By address, for the plugins that are ready. An address that is not here does not exist, whatever it looks like.
    files: HashMap<String, File>,
}

/// The bytes of an ordinary file of the folder. None when a link is on the way, whatever it points to, or when it is too large.
fn read(root: &Root, path: &str, largest: u64) -> Option<Vec<u8>> {
    let path = EntryPath::try_from(path.to_string()).ok()?;
    let place = root.resolve(&path).ok().filter(|place| place.key == path.as_str())?;
    let is_small = fs::metadata(&place.path).is_ok_and(|metadata| metadata.len() <= largest);
    read_file(&place.path).ok().filter(|_| is_small)
}

/// The bytes that were checked are those that are given: a file that changes in between changes nothing.
fn read_checked(root: &Root, file: &File) -> Option<Vec<u8>> {
    let content = read(root, &file.path, LARGEST_FILE)?;
    let sha256: String = hash(&content).iter().map(|byte| format!("{byte:02x}")).collect();
    (sha256 == file.sha256).then_some(content)
}

impl Installed {
    /// Reads the folder. A plugin that is refused changes nothing for the others.
    pub fn read(folder: &Path, keys: &[&str]) -> Self {
        let Ok(root) = Root::new(folder) else {
            return Self::default();
        };
        let file = read(&root, INSTALLED, LARGEST_MANIFEST).and_then(|text| serde_json::from_slice(&text).ok());
        let Some(InstalledFile { version: 1, plugins }) = file else {
            return Self::default();
        };
        let mut installed = Self::default();
        let mut taken = HashMap::new();
        for (id, entry) in plugins.into_iter().take(MOST_PLUGINS) {
            // Only the application writes this file: what it cannot have written has no name to tell.
            if let (true, Ok(entry)) = (is_name(&id), serde_json::from_value(entry)) {
                installed.add(&root, id, entry, keys, &mut taken);
            }
        }
        installed.root = Some(root);
        installed
    }

    fn add(&mut self, root: &Root, id: String, entry: InstalledEntry, keys: &[&str], taken: &mut Claims) {
        let mut name = None;
        let checked = check(root, &id, &entry.version, keys, &mut name).and_then(|(manifest, files)| {
            if entry.on {
                claim(&manifest, taken)?;
            }
            Ok((manifest, files))
        });
        let state = match checked {
            Err(reason) => PluginState::Refused { reason },
            Ok((manifest, _)) if !entry.on => PluginState::Off {
                manifest: Box::new(manifest),
            },
            Ok((manifest, files)) => {
                let address = |file: File| (format!("{}{}", assets::FOLDER, file.path), file);
                self.files.extend(files.into_iter().map(address));
                PluginState::Ready {
                    manifest: Box::new(manifest),
                }
            }
        };
        let version = entry.version;
        self.plugins.push(Plugin {
            id,
            version,
            name,
            state,
        });
    }

    /// Those that may start.
    fn ready(&self) -> impl Iterator<Item = &Manifest> {
        self.plugins.iter().filter_map(|plugin| match &plugin.state {
            PluginState::Ready { manifest } => Some(&**manifest),
            _ => None,
        })
    }

    /// The content of a file of a plugin that is ready, by its address.
    pub fn serve(&self, address: &str) -> Option<Vec<u8>> {
        read_checked(self.root.as_ref()?, self.files.get(address)?)
    }

    /// The types of documents that they add, by extension.
    pub fn document_types(&self) -> Vec<(String, String)> {
        let types = self.ready().flat_map(|manifest| &manifest.text_types);
        let extensions = types.flat_map(|point| {
            point
                .extensions
                .iter()
                .map(|extension| (extension.clone(), point.name.clone()))
        });
        extensions.collect()
    }

    fn needs(&self, need: Need) -> bool {
        self.ready().any(|manifest| manifest.needs.contains(&need))
    }
}

/// Checks a plugin: the signature first, so that nothing is read of a manifest that someone else wrote. Gives its name on the way, which
/// the user knows it by when it is refused.
fn check(
    root: &Root,
    id: &str,
    version: &str,
    keys: &[&str],
    name: &mut Option<String>,
) -> std::result::Result<(Manifest, Vec<File>), Refusal> {
    let of_folder = |file: &str| format!("{id}/{version}/{file}");
    // It is the name of a folder.
    Version::parse(version).ok_or(Refusal::Missing)?;
    let content = read(root, &of_folder(MANIFEST), LARGEST_MANIFEST).ok_or(Refusal::Missing)?;
    let signature = read(root, &of_folder(SIGNATURE), LARGEST_MANIFEST).ok_or(Refusal::Signature)?;
    if !keys::is_signed(&content, &signature, keys) {
        return Err(Refusal::Signature);
    }
    let manifest: Value = serde_json::from_slice(&content).map_err(|error| Refusal::Manifest {
        detail: error.to_string(),
    })?;
    *name = manifest["name"].as_str().map(String::from);
    let manifest = Manifest::read(manifest)?;
    // Else, an old version could be put in the place of a new one, or a plugin in the place of another.
    if manifest.id != id || manifest.version != version {
        return Err(Refusal::Manifest {
            detail: "the folder is not the one of this id and version".into(),
        });
    }
    let mut files = Vec::new();
    for (path, sha256) in &manifest.files {
        let file = File {
            path: of_folder(path),
            sha256: sha256.clone(),
        };
        read_checked(root, &file).ok_or_else(|| Refusal::File { path: path.clone() })?;
        files.push(file);
    }
    Ok((manifest, files))
}

/// Which plugin has each type of document, and each extension (with its dot), among those that are ready.
type Claims = HashMap<String, String>;

/// Keeps the types of a plugin for it, all or none.
fn claim(manifest: &Manifest, taken: &mut Claims) -> std::result::Result<(), Refusal> {
    let mut claims = Claims::new();
    for point in &manifest.text_types {
        let is_ours = |extension: &str| DocumentType::EXTENSIONS.iter().any(|(known, _)| *known == extension);
        let extensions = point
            .extensions
            .iter()
            .map(|extension| (format!(".{extension}"), is_ours(extension)));
        let is_our_type = DocumentType::of_the_application(&point.name).is_some();
        for (name, is_ours) in extensions.chain([(point.name.clone(), is_our_type)]) {
            let by = taken.get(&name).or(claims.get(&name)).cloned();
            if is_ours || by.is_some() {
                return Err(Refusal::Taken { name, by });
            }
            claims.insert(name, manifest.id.clone());
        }
    }
    taken.extend(claims);
    Ok(())
}

/// The plugins of the application that runs.
pub struct Plugins {
    installed: RwLock<Installed>,
    always_awake: &'static [Need],
}

impl Plugins {
    pub fn new(installed: Installed, always_awake: &'static [Need]) -> Self {
        Self {
            installed: RwLock::new(installed),
            always_awake,
        }
    }

    /// Runs something with what is installed. Nothing panics while it changes, so a poisoned lock is still right.
    fn with<T>(&self, action: impl FnOnce(&Installed) -> T) -> T {
        action(&self.installed.read().unwrap_or_else(PoisonError::into_inner))
    }
}

/// Reads the plugins, before the page asks for them.
pub fn setup<R: Runtime>(app: &AppHandle<R>) -> Result<()> {
    let folder = app
        .path()
        .app_local_data_dir()
        .map_err(Error::internal)?
        .join("plugins");
    let installed = Installed::read(&folder, &keys::accepted());
    DocumentType::add(installed.document_types());
    app.manage(Plugins::new(installed, ALWAYS_AWAKE));
    Ok(())
}

pub fn list<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<Plugin>> {
    let plugins = app
        .try_state::<Plugins>()
        .ok_or_else(|| Error::internal("the plugins are not set up"))?;
    Ok(plugins.with(|installed| installed.plugins.clone()))
}

/// Refuses a command of a domain that no plugin asks for: less code to attack in an application without plugins. Any script of the page can
/// call a domain that is awake.
pub fn check_awake<R: Runtime>(app: &AppHandle<R>, domain: &str) -> Result<()> {
    let Some(need) = Need::of_domain(domain) else {
        return Ok(());
    };
    let is_awake = app
        .try_state::<Plugins>()
        .is_some_and(|plugins| plugins.always_awake.contains(&need) || plugins.with(|installed| installed.needs(need)));
    if is_awake {
        Ok(())
    } else {
        Err(Error::Asleep { need })
    }
}

#[cfg(test)]
mod tests;
