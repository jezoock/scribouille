//! Writes in the folder of the project what a merge changes in it.

use std::collections::BTreeSet;
use std::fs;
use std::io::{self, ErrorKind};
use std::path::Path;

use super::repository::{disk_failure, is_shown, Item, Repo};
use crate::disk::{failure, rename_no_replace, rename_same, retry, Draft, Root};
use crate::error::{Error, Result};

const LINK: &str = "120000";
const PROGRAM: &str = "100755";

/// The change of one path.
#[derive(Clone, Debug)]
pub struct Step {
    pub path: String,
    pub old: Option<Item>,
    pub new: Option<Item>,
}

pub struct Plan {
    pub steps: Vec<Step>,
    /// Every path that the merge changes, written or not.
    pub paths: BTreeSet<String>,
    /// Documents that are on the disk where the merge adds one, and that git ignores.
    pub in_the_way: Vec<String>,
}

/// Writes the new files in a folder of `.git`, as they will be in the project: git applies there what the repository says of the
/// ends of lines. `index` has them.
pub fn prepare(repo: &Repo, index: &Path, files: &Path, steps: &[Step]) -> Result<()> {
    let _ = fs::remove_dir_all(files);
    fs::create_dir(files).map_err(disk_failure)?;
    let paths = steps.iter().filter(|step| step.new.is_some());
    let paths: String = paths.map(|step| format!("{}\0", step.path)).collect();
    if !paths.is_empty() {
        let mut prefix = files.as_os_str().to_owned();
        prefix.push("/");
        let mut option = std::ffi::OsString::from("--prefix=");
        option.push(prefix);
        let arguments = ["checkout-index", "--force", "-z", "--stdin"].map(Into::into);
        let command = repo.run_with(index, arguments.into_iter().chain([option]));
        // It may be long: the big files of Git LFS come from the network.
        let output = command.input(paths).network(&mut |_| {})?;
        if output.code != Some(0) {
            return Err(output.failure());
        }
    }
    Ok(())
}

/// What to write, while nothing else writes in the project. `hidden`: the files that the application does not show and that are not as
/// in the last commit. They stay so, since the user would not see what they lose; the other version is in the repository.
pub fn plan(root: &Root, steps: Vec<Step>, hidden: &BTreeSet<String>, ignores_case: bool) -> Result<Plan> {
    let same_name = |path: &str| if ignores_case { path.to_lowercase() } else { path.into() };
    let gone = steps.iter().filter(|step| step.new.is_none());
    let gone: BTreeSet<_> = gone.map(|step| same_name(&step.path)).collect();
    let paths = steps.iter().map(|step| step.path.clone()).collect();
    let mut in_the_way = Vec::new();
    let mut written = Vec::new();
    for step in steps {
        let shown = is_shown(&step.path);
        if hidden.contains(&step.path) {
            continue;
        }
        if step.new.is_none() {
            written.push(step);
            continue;
        }
        let blocked = blocked(root, &step.path, |path| gone.contains(&same_name(path)));
        let on_disk = fs::symlink_metadata(root.join(&step.path));
        let is_file = on_disk.as_ref().is_ok_and(|metadata| metadata.is_file());
        let is_taken = match on_disk {
            _ if blocked.is_some() => true,
            Err(_) => false,
            Ok(_) if step.old.is_some() => false,
            Ok(metadata) if metadata.is_dir() => {
                !will_be_empty(root, &step.path, &|path| gone.contains(&same_name(path)))
            }
            Ok(_) => !gone.contains(&same_name(&step.path)),
        };
        match blocked {
            _ if !is_taken => written.push(step),
            _ if !shown => (),
            None if is_file => in_the_way.push(step.path),
            blocked => {
                let path = blocked.unwrap_or(step.path);
                return Err(Error::AlreadyExists { path });
            }
        }
    }
    Ok(Plan {
        steps: written,
        paths,
        in_the_way,
    })
}

/// The first parent of a path that is not a folder: a file that stays, or a link, which could lead outside the project.
fn blocked(root: &Root, path: &str, is_gone: impl Fn(&str) -> bool) -> Option<String> {
    for folder in folders_of(path) {
        match fs::symlink_metadata(root.join(folder)) {
            Ok(metadata) if metadata.is_dir() => (),
            Ok(_) if !is_gone(folder) => return Some(folder.into()),
            _ => return None,
        }
    }
    None
}

/// Whether a folder holds nothing more than files that go away.
fn will_be_empty(root: &Root, folder: &str, is_gone: &dyn Fn(&str) -> bool) -> bool {
    let Ok(entries) = fs::read_dir(root.join(folder)) else {
        return false;
    };
    entries.into_iter().all(|entry| {
        let Ok(entry) = entry else { return false };
        let path = format!("{folder}/{}", entry.file_name().to_string_lossy());
        let is_folder = entry.file_type().is_ok_and(|kind| kind.is_dir());
        if is_folder {
            will_be_empty(root, &path, is_gone)
        } else {
            is_gone(&path)
        }
    })
}

/// Writes the files. `check` can end it between two of them: the next synchronisation goes on.
pub fn write(root: &Root, files: &Path, steps: &[Step], check: &dyn Fn() -> Result<()>) -> Result<()> {
    // What goes away does it last, so that a document that was moved is always somewhere, unless it is in the way: a file in the
    // place of a folder or the other way round, or the same name in another case.
    let new = || {
        steps
            .iter()
            .filter(|step| step.new.is_some())
            .map(|step| step.path.to_lowercase())
    };
    let files_to_come: BTreeSet<_> = new().collect();
    let folders_to_come: BTreeSet<_> = new()
        .flat_map(|path| folders_of(&path).map(String::from).collect::<Vec<_>>())
        .collect();
    let is_in_the_way = |step: &&Step| {
        let path = step.path.to_lowercase();
        files_to_come.contains(&path)
            || folders_to_come.contains(&path)
            || folders_of(&path).any(|folder| files_to_come.contains(folder))
    };
    let gone = steps.iter().filter(|step| step.new.is_none());
    let (first, last): (Vec<_>, Vec<_>) = gone.partition(is_in_the_way);

    for step in first {
        check()?;
        remove_file(root, &step.path)?;
    }
    for step in steps {
        if let Some(item) = &step.new {
            check()?;
            write_file(root, files, step, item).map_err(|error| failure(error, &step.path))?;
        }
    }
    for step in last {
        check()?;
        remove_file(root, &step.path)?;
    }
    let written = steps.iter().filter(|step| step.new.is_some());
    let folders: BTreeSet<_> = written.flat_map(|step| folders_of(&step.path)).collect();
    for folder in folders {
        set_case(&root.join(folder)).map_err(|error| failure(error, folder))?;
    }
    Ok(())
}

/// Gives a folder the case of its path. On a disk that ignores the case, one that was not empty, with a hidden file for example, is
/// still there with the former one, which the next synchronisation would send back.
fn set_case(folder: &Path) -> io::Result<()> {
    let (Some(parent), Some(name)) = (folder.parent(), folder.file_name()) else {
        return Ok(());
    };
    let names: Vec<_> = fs::read_dir(parent)?
        .map(|entry| Ok(entry?.file_name()))
        .collect::<io::Result<_>>()?;
    let wanted = name.to_string_lossy().to_lowercase();
    let is_same = |other: &&std::ffi::OsString| other.to_string_lossy().to_lowercase() == wanted;
    match names.iter().find(is_same) {
        Some(other) if !names.iter().any(|other| other == name) => rename_same(&parent.join(other), folder),
        _ => Ok(()),
    }
}

/// The folders that hold a path.
fn folders_of(path: &str) -> impl Iterator<Item = &str> {
    path.match_indices('/').map(|(slash, _)| &path[..slash])
}

fn remove_file(root: &Root, key: &str) -> Result<()> {
    let path = root.join(key);
    match retry(|| fs::remove_file(&path)) {
        Err(error) if !matches!(error.kind(), ErrorKind::NotFound | ErrorKind::NotADirectory) => {
            return Err(failure(error, key));
        }
        _ => (),
    }
    // As git does, which does not know of the folders. One that holds something else stays.
    for folder in path.ancestors().skip(1).take_while(|folder| *folder != root.path()) {
        if fs::remove_dir(folder).is_err() {
            break;
        }
    }
    Ok(())
}

fn write_file(root: &Root, files: &Path, step: &Step, item: &Item) -> io::Result<()> {
    let mut new = files.to_path_buf();
    new.extend(step.path.split('/'));
    let path = root.join(&step.path);
    let old_mode = step.old.as_ref().map(|old| old.mode.as_str());
    if old_mode.is_some_and(|mode| mode != LINK) && item.mode != LINK && path.is_file() {
        // The file keeps its rights and what else the system has for it.
        Draft::of(&path, &fs::read(&new)?)?.replace(&path)?;
        if old_mode != Some(&item.mode) {
            set_program(&path, item.mode == PROGRAM)?;
        }
        return Ok(());
    }
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    if fs::symlink_metadata(&path).is_ok_and(|metadata| metadata.is_dir()) {
        remove_empty_folders(&path)?;
    }
    if item.mode != LINK {
        retry(|| fs::OpenOptions::new().write(true).open(&new))?.sync_all()?;
    }
    if step.old.is_some() {
        retry(|| fs::rename(&new, &path))
    } else {
        // Another program may have put something there.
        retry(|| rename_no_replace(&new, &path))
    }
}

fn remove_empty_folders(folder: &Path) -> io::Result<()> {
    for entry in fs::read_dir(folder)? {
        remove_empty_folders(&entry?.path())?;
    }
    fs::remove_dir(folder)
}

#[cfg(unix)]
fn set_program(path: &Path, is_program: bool) -> io::Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let mut permissions = fs::metadata(path)?.permissions();
    let mode = permissions.mode();
    // The right to run it goes to those who may read it.
    permissions.set_mode(if is_program {
        mode | ((mode & 0o444) >> 2)
    } else {
        mode & !0o111
    });
    fs::set_permissions(path, permissions)
}

#[cfg(not(unix))]
fn set_program(_path: &Path, _is_program: bool) -> io::Result<()> {
    Ok(())
}
