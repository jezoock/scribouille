//! What changes the plugins that are installed: the catalogue, an installation, an update, on and off, a removal.
//!
//! `installed.json` is what counts, and it is written last: an installation that is cut short, by a failure or by the end of the
//! application, leaves only files that nothing names, which the next start removes.

use std::collections::HashSet;
use std::fs;
use std::io::{ErrorKind, Write};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Runtime};

use super::catalogue::{AvailablePlugin, Catalogue, CATALOGUE, LARGEST_CATALOGUE};
use super::download::{Connection, Failure};
use super::manifest::{is_name, Version};
use super::{
    check_manifest, path_in, sha256, state, Installed, InstalledFile, Plugin, PluginState, Plugins, Refusal,
    LARGEST_FILE, LARGEST_MANIFEST, MANIFEST, SIGNATURE,
};
use crate::disk::{failure, rename_new, retry};
use crate::error::{Error, Result};
use crate::watch::lock;
use crate::{git, llm};

/// How the names of what the application is making start, as those of `Draft`.
const HIDDEN: &str = ".scribouille-";

pub fn catalogue<R: Runtime>(app: &AppHandle<R>) -> Result<Vec<AvailablePlugin>> {
    let plugins = state(app)?;
    if plugins.keys.is_empty() {
        return Ok(Vec::new());
    }
    let content = match plugins.source.connect().get(CATALOGUE, LARGEST_CATALOGUE) {
        Err(Failure::Missing) => return Ok(Vec::new()),
        Err(Failure::TooLarge) => return Err(Error::CatalogueInvalid),
        Err(Failure::Unreachable) => return Err(Error::GitOffline),
        Ok(content) => content,
    };
    let catalogue = Catalogue::read(&content, &plugins.keys)?;
    let _changing = lock(&plugins.changing);
    let in_folder = |error| failure(error, plugins.folder.display());
    // A list that is not valid is left as it is: the user changes nothing here.
    if let Some(mut file) = InstalledFile::load(&plugins.folder).map_err(in_folder)? {
        if catalogue.number < file.catalogue {
            return Err(Error::CatalogueOutdated);
        }
        if catalogue.number > file.catalogue {
            file.catalogue = catalogue.number;
            fs::create_dir_all(&plugins.folder)
                .and_then(|()| file.save(&plugins.folder))
                .map_err(in_folder)?;
        }
    }
    let available = catalogue.plugins.clone();
    *lock(&plugins.catalogue) = Some(catalogue);
    Ok(available)
}

pub fn install<R: Runtime>(app: &AppHandle<R>, id: String, version: String) -> Result<Vec<Plugin>> {
    change(app, |plugins, file| {
        let is_asked = |plugin: &&AvailablePlugin| plugin.id == id && plugin.version == version;
        let asked = lock(&plugins.catalogue)
            .as_ref()
            .and_then(|catalogue| catalogue.plugins.iter().find(is_asked).cloned())
            .ok_or_else(|| Error::InvalidArgument { name: "id".into() })?;
        if let Some(reason) = asked.refusal {
            return Err(Error::PluginRefused { reason });
        }
        let before = file.entry(&id);
        let is_older = |before: &str| Version::parse(before) > Version::parse(&version);
        if before.as_ref().is_some_and(|before| is_older(&before.version)) {
            return Err(Error::InvalidArgument { name: "version".into() });
        }

        let is_there = before.as_ref().is_some_and(|before| before.version == version);
        if is_there && !plugins.installed().is_refused(&id) {
            return Ok(());
        }

        let draft = Hidden::new(&plugins.folder)?;
        download(&plugins.source.connect(), &draft.0, &asked, &plugins.keys)?;
        let folder = plugins.folder.join(&id);
        let on_disk = |error| failure(error, folder.display());
        fs::create_dir_all(&folder).map_err(on_disk)?;
        let target = folder.join(&version);
        // It does not work, or nothing names it.
        match remove_folder(&target) {
            Err(error) if error.kind() != ErrorKind::NotFound => return Err(on_disk(error)),
            _ => {}
        }
        rename_new(&draft.0.join(&id).join(&version), &target).map_err(on_disk)?;

        file.set(&id, &version, before.is_none_or(|before| before.on));
        // The checks of the start, on what is now on the disk.
        let next = Installed::read(&plugins.folder, file, &plugins.keys);
        match next.plugins.into_iter().find(|plugin| plugin.id == id) {
            Some(Plugin {
                state: PluginState::Refused { reason },
                ..
            }) => Err(Error::PluginRefused { reason }),
            _ => Ok(()),
        }
    })
}

pub fn switch<R: Runtime>(app: &AppHandle<R>, id: String, on: bool) -> Result<Vec<Plugin>> {
    change(app, |_, file| {
        let entry = file.entry(&id).ok_or(Error::InvalidArgument { name: "id".into() })?;
        file.set(&id, &entry.version, on);
        Ok(())
    })
}

pub fn remove<R: Runtime>(app: &AppHandle<R>, id: String) -> Result<Vec<Plugin>> {
    let list = change(app, |_, file| {
        file.entry(&id).ok_or(Error::InvalidArgument { name: "id".into() })?;
        file.plugins.remove(&id);
        Ok(())
    })?;
    // What stays goes away at the next start.
    let _ = remove_folder(&state(app)?.folder.join(&id));
    Ok(list)
}

/// Changes `installed.json`, reads the folder again, and gives the new list. The page loads again after it, which would end what works
/// for it: the user first waits for its end.
fn change<R: Runtime>(
    app: &AppHandle<R>,
    act: impl FnOnce(&Plugins, &mut InstalledFile) -> Result<()>,
) -> Result<Vec<Plugin>> {
    if llm::is_busy(app) {
        return Err(Error::LlmBusy);
    }
    if git::is_busy(app) {
        return Err(Error::GitBusy);
    }
    let plugins = state(app)?;
    let _changing = lock(&plugins.changing);
    let folder = &plugins.folder;
    let in_folder = |error| failure(error, folder.display());
    fs::create_dir_all(folder).map_err(in_folder)?;
    let mut file = InstalledFile::load(folder).map_err(in_folder)?.unwrap_or_default();
    act(&plugins, &mut file)?;
    file.save(folder).map_err(in_folder)?;
    plugins.replace(Installed::read(folder, &file, &plugins.keys));
    Ok(plugins.installed().plugins.clone())
}

/// Downloads a plugin in this folder, at the place it has in the one of the plugins. Each content is checked before it is written.
fn download(from: &Connection, folder: &Path, asked: &AvailablePlugin, keys: &[&str]) -> Result<()> {
    let AvailablePlugin { id, version, size, .. } = asked;
    let mut left = u64::from(*size);
    let refused = |reason| Error::PluginRefused { reason };
    let get = |path: &str, largest: u64, refusal: Refusal| {
        let content = from.get(&path_in(id, version, path), largest);
        content.map_err(|failure| match failure {
            Failure::Unreachable => Error::GitOffline,
            Failure::Missing | Failure::TooLarge => refused(refusal),
        })
    };

    let manifest = get(MANIFEST, left.min(LARGEST_MANIFEST), Refusal::Missing)?;
    let signature = get(SIGNATURE, LARGEST_MANIFEST, Refusal::Signature)?;
    let checked = check_manifest(id, version, &manifest, &signature, keys, &mut None).map_err(refused)?;
    // The user agreed to what the catalogue says.
    let needs: HashSet<_> = checked.needs.iter().collect();
    if needs != asked.needs.iter().collect() {
        let detail = "needs: not those of the catalogue".into();
        return Err(refused(Refusal::Manifest { detail }));
    }
    let place = |path: &str| {
        let folder = folder.join(id).join(version);
        path.split('/').fold(folder, |folder, name| folder.join(name))
    };
    write(&place(MANIFEST), &manifest)?;
    write(&place(SIGNATURE), &signature)?;
    left -= manifest.len() as u64;
    for (path, expected) in &checked.files {
        let refusal = || Refusal::File { path: path.clone() };
        let content = get(path, left.min(LARGEST_FILE), refusal())?;
        if sha256(&content) != *expected {
            return Err(refused(refusal()));
        }
        write(&place(path), &content)?;
        left -= content.len() as u64;
    }
    if left > 0 {
        let detail = "size: not the one of the catalogue".into();
        return Err(refused(Refusal::Manifest { detail }));
    }
    Ok(())
}

/// Writes a new file, and creates its folders.
fn write(path: &Path, content: &[u8]) -> Result<()> {
    let written = path.parent().map_or(Ok(()), fs::create_dir_all).and_then(|()| {
        let mut file = fs::OpenOptions::new().write(true).create_new(true).open(path)?;
        file.write_all(content)?;
        file.sync_all()
    });
    written.map_err(|error| failure(error, path.display()))
}

/// A folder of the plugins that does not count yet. It goes away with this value.
struct Hidden(PathBuf);

impl Hidden {
    fn new(folder: &Path) -> Result<Self> {
        let path = folder.join(format!("{HIDDEN}{}", uuid::Uuid::new_v4().simple()));
        fs::create_dir(&path).map_err(|error| failure(error, path.display()))?;
        Ok(Self(path))
    }
}

impl Drop for Hidden {
    fn drop(&mut self) {
        let _ = remove_folder(&self.0);
    }
}

fn remove_folder(path: &Path) -> std::io::Result<()> {
    retry(|| fs::remove_dir_all(path))
}

/// Removes what the application has put in the folder and that nothing names: what was cut short, the versions that were replaced, the
/// plugins that were removed. What it cannot have made stays.
pub fn clean(folder: &Path, file: &InstalledFile) {
    for (name, path) in entries(folder) {
        if name.starts_with(HIDDEN) {
            let _ = if is_folder(&path) {
                remove_folder(&path)
            } else {
                retry(|| fs::remove_file(&path))
            };
        } else if is_name(&name) && is_folder(&path) {
            let current = file.entry(&name).map(|entry| entry.version);
            for (version, path) in entries(&path) {
                if Version::parse(&version).is_some() && current.as_ref() != Some(&version) {
                    let _ = remove_folder(&path);
                }
            }
            // It fails when something is still there.
            let _ = fs::remove_dir(&path);
        }
    }
}

/// And not a link.
fn is_folder(path: &Path) -> bool {
    fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_dir())
}

fn entries(folder: &Path) -> Vec<(String, PathBuf)> {
    let entries = fs::read_dir(folder).into_iter().flatten().flatten();
    let named = entries.filter_map(|entry| Some((entry.file_name().into_string().ok()?, entry.path())));
    named.collect()
}

#[cfg(test)]
mod tests;
