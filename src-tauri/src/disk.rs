//! The disk, for the files of a project: which real place a path of the page names, and changes that never leave half a file.

use std::fs::{self, File, OpenOptions};
use std::io::{self, ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::thread;
use std::time::Duration;

use crate::error::{Error, Result};
use crate::path::EntryPath;

/// The real folder of a project, without links nor short names. On Windows, in the form that allows long paths (`\\?\C:\…`).
#[derive(Clone, Debug, PartialEq)]
pub struct Root(PathBuf);

/// Where an entry really is.
#[derive(Clone, Debug)]
pub struct Place {
    pub path: PathBuf,
    /// The same, from the root and with `/`. It differs from the `EntryPath` of the page when that one goes through a link.
    pub key: String,
}

impl Place {
    /// The place of another name in the same folder.
    pub fn beside(&self, name: &str) -> Self {
        let folder = self.key.rfind('/').map_or("", |slash| &self.key[..=slash]);
        Self {
            path: self.path.with_file_name(name),
            key: format!("{folder}{name}"),
        }
    }
}

impl Root {
    pub fn new(folder: &Path) -> io::Result<Self> {
        let folder = fs::canonicalize(folder)?;
        fs::read_dir(&folder)?;
        Ok(Self(folder))
    }

    pub fn path(&self) -> &Path {
        &self.0
    }

    /// The name of the folder, to tell it to the user.
    pub fn name(&self) -> String {
        self.0
            .file_name()
            .unwrap_or(self.0.as_os_str())
            .to_string_lossy()
            .into()
    }

    /// Joined by segment: Windows takes `/` for a character of a name in the form of the root.
    pub fn join(&self, key: &str) -> PathBuf {
        let mut path = self.0.clone();
        path.extend(key.split('/').filter(|segment| !segment.is_empty()));
        path
    }

    /// The key of a real path: empty for the root itself, none outside of it or when a name is not Unicode.
    pub fn key(&self, path: &Path) -> Option<String> {
        let segments = path.strip_prefix(&self.0).ok()?.iter().map(|segment| segment.to_str());
        Some(segments.collect::<Option<Vec<_>>>()?.join("/"))
    }

    /// A real path that the page may reach: inside the project, and not in a hidden folder.
    fn visible(&self, path: PathBuf) -> Option<Place> {
        let key = self.key(&path)?;
        (key.is_empty() || EntryPath::try_from(key.clone()).is_ok()).then_some(Place { path, key })
    }

    /// The real place of an entry that exists, through the links.
    pub fn resolve(&self, path: &EntryPath) -> Result<Place> {
        self.follow(&self.join(path.as_str()), path)
    }

    fn follow(&self, from: &Path, path: &EntryPath) -> Result<Place> {
        let real = retry(|| fs::canonicalize(from)).map_err(|error| failure(error, path))?;
        self.visible(real)
            .ok_or_else(|| Error::OutsideProject { path: path.to_string() })
    }

    /// The place of an entry in its real folder, which exists. Neither the entry nor what a link points to is looked at.
    pub fn place(&self, path: &EntryPath) -> Result<Place> {
        let folder = match path.parent() {
            None => Place {
                path: self.0.clone(),
                key: String::new(),
            },
            Some(parent) => {
                let folder = self.resolve(&parent)?;
                if !folder.path.is_dir() {
                    return Err(Error::NotFound {
                        path: parent.to_string(),
                    });
                }
                folder
            }
        };
        let name = path.name();
        Ok(Place {
            path: folder.path.join(name),
            key: if folder.key.is_empty() {
                name.into()
            } else {
                format!("{}/{name}", folder.key)
            },
        })
    }

    /// The place of an entry that exists. A link is the entry itself, not what it points to.
    pub fn entry(&self, path: &EntryPath) -> Result<Place> {
        let place = self.place(path)?;
        let metadata = fs::symlink_metadata(&place.path).map_err(|error| failure(error, path))?;
        if !metadata.is_symlink() {
            // The short name of a hidden folder, on Windows.
            self.follow(&place.path, path)?;
        } else if !has_name(&place.path) {
            return Err(Error::NotFound { path: path.to_string() });
        }
        Ok(place)
    }
}

/// Whether the folder has an entry of exactly this name: neither another case, nor a short name.
fn has_name(path: &Path) -> bool {
    let (Some(folder), Some(name)) = (path.parent(), path.file_name()) else {
        return false;
    };
    fs::read_dir(folder).is_ok_and(|entries| entries.flatten().any(|entry| entry.file_name() == name))
}

/// Whether both paths name the same entry, in a folder that ignores the case or the composition of the accents.
pub fn is_same_entry(path: &Path, other: &Path) -> bool {
    let is_link = |path: &Path| fs::symlink_metadata(path).is_ok_and(|metadata| metadata.is_symlink());
    // Two hard links are the same file too, but each has its name.
    !is_link(path) && !is_link(other) && same_file::is_same_file(path, other).unwrap_or(false) && !has_name(other)
}

/// The error of the page for one of the system, about this path.
pub fn failure(error: io::Error, path: impl ToString) -> Error {
    let path = path.to_string();
    match error.kind() {
        ErrorKind::NotFound | ErrorKind::NotADirectory => Error::NotFound { path },
        ErrorKind::PermissionDenied | ErrorKind::ReadOnlyFilesystem => Error::AccessDenied { path },
        ErrorKind::AlreadyExists | ErrorKind::DirectoryNotEmpty => Error::AlreadyExists { path },
        ErrorKind::FileTooLarge => Error::TooLarge { path },
        // Too long, for most of them.
        ErrorKind::InvalidFilename => Error::InvalidPath { path },
        _ if is_busy(&error) => Error::AccessDenied { path },
        _ => Error::DiskFailed {
            detail: error.to_string(),
        },
    }
}

/// On Windows, a file that another program has open cannot always be read, replaced or moved: an access denied, a sharing or a lock
/// violation. An antivirus or an indexer only keeps it for an instant.
fn is_busy(error: &io::Error) -> bool {
    cfg!(windows) && matches!(error.raw_os_error(), Some(5 | 32 | 33))
}

/// Tries again for about half a second while another program has the file.
pub fn retry<T>(mut attempt: impl FnMut() -> io::Result<T>) -> io::Result<T> {
    for pause in [10, 20, 40, 80, 160, 320] {
        match attempt() {
            Err(error) if is_busy(&error) => thread::sleep(Duration::from_millis(pause)),
            result => return result,
        }
    }
    attempt()
}

/// More than any text of a person, in bytes, and what GitHub refuses. A project from elsewhere could otherwise take all the memory,
/// and the application would end with what is not saved.
pub const LARGEST_FILE: u64 = 100 << 20;

/// The content of an ordinary file. Another kind, such as a pipe, could make the application wait forever.
pub fn read_file(path: &Path) -> io::Result<Vec<u8>> {
    read_file_up_to(path, LARGEST_FILE)
}

/// The same, with another limit. It holds for a file that grows once it is measured.
pub fn read_file_up_to(path: &Path, largest: u64) -> io::Result<Vec<u8>> {
    let metadata = fs::metadata(path)?;
    if !metadata.is_file() {
        return Err(ErrorKind::InvalidInput.into());
    }
    if metadata.len() > largest {
        return Err(ErrorKind::FileTooLarge.into());
    }
    let content = retry(|| {
        let mut content = Vec::with_capacity(metadata.len() as usize);
        File::open(path)?.take(largest + 1).read_to_end(&mut content)?;
        Ok(content)
    })?;
    if content.len() as u64 > largest {
        return Err(ErrorKind::FileTooLarge.into());
    }
    Ok(content)
}

/// The whole content of a file, written and flushed next to its place, under a hidden name. It is removed when it does not take this
/// place, so the old file is whole until the new one is.
pub struct Draft(PathBuf);

impl Draft {
    /// The next content of a file that exists, with its permissions and what else the system keeps with it. Refused when the file
    /// itself cannot be written, though its folder would allow to replace it.
    pub fn of(target: &Path, content: &[u8]) -> io::Result<Self> {
        let metadata = fs::metadata(target)?;
        if metadata.permissions().readonly() {
            return Err(ErrorKind::PermissionDenied.into());
        }
        let original = retry(|| OpenOptions::new().read(true).write(true).open(target))?;

        let draft = Self::beside(target);
        // The copy of the system has the tags of the Finder, the access control lists of macOS, the streams of Windows.
        retry(|| fs::copy(target, &draft.0))?;
        let file = OpenOptions::new().write(true).truncate(true).open(&draft.0)?;
        keep_metadata(&original, &metadata, &file);
        draft.fill(file, content)
    }

    /// The content of a new file.
    pub fn new(target: &Path, content: &[u8]) -> io::Result<Self> {
        let draft = Self::beside(target);
        let file = OpenOptions::new().write(true).create_new(true).open(&draft.0)?;
        draft.fill(file, content)
    }

    /// A short name, whatever the length of the one of the file.
    fn beside(target: &Path) -> Self {
        Self(target.with_file_name(format!(".scribouille-{}.tmp", uuid::Uuid::new_v4().simple())))
    }

    fn fill(self, mut file: File, content: &[u8]) -> io::Result<Self> {
        file.write_all(content)?;
        file.sync_all()?;
        Ok(self)
    }

    /// Takes the place of the file.
    pub fn replace(self, target: &Path) -> io::Result<()> {
        retry(|| fs::rename(&self.0, target))?;
        sync_folder(target);
        Ok(())
    }

    /// Becomes a new file. Fails when there is already an entry of this name.
    pub fn create(self, target: &Path) -> io::Result<()> {
        rename_new(&self.0, target)
    }
}

impl Drop for Draft {
    fn drop(&mut self) {
        // Nothing is left there once it has taken its place.
        let _ = retry(|| fs::remove_file(&self.0));
    }
}

/// What the copy of a file does not have. Best effort: a disk may refuse some of it.
#[cfg(unix)]
fn keep_metadata(original: &File, metadata: &fs::Metadata, copy: &File) {
    use std::os::unix::fs::{fchown, MetadataExt};

    #[cfg(target_os = "linux")]
    copy_attributes(original, copy);
    #[cfg(not(target_os = "linux"))]
    let _ = original;

    let is_kept = |copied: fs::Metadata| copied.uid() == metadata.uid() && copied.gid() == metadata.gid();
    if !copy.metadata().is_ok_and(is_kept) {
        // Only an administrator can give a file away, but its group can be kept.
        let _ = fchown(copy, Some(metadata.uid()), Some(metadata.gid()))
            .or_else(|_| fchown(copy, None, Some(metadata.gid())));
        let _ = copy.set_permissions(metadata.permissions());
    }
}

#[cfg(windows)]
fn keep_metadata(_original: &File, metadata: &fs::Metadata, copy: &File) {
    use std::os::windows::fs::FileTimesExt;

    if let Ok(created) = metadata.created() {
        let _ = copy.set_times(fs::FileTimes::new().set_created(created));
    }
}

/// The extended attributes, which hold the access control lists too.
#[cfg(target_os = "linux")]
fn copy_attributes(original: &File, copy: &File) {
    use rustix::fs::{fgetxattr, fgetxattr_query, flistxattr, flistxattr_query, fsetxattr, XattrFlags};
    use rustix::io::Result;

    let names = || -> Result<Vec<u8>> {
        let mut names = vec![0; flistxattr_query(original)?];
        let size = flistxattr(original, &mut names)?;
        names.truncate(size);
        Ok(names)
    };
    let copy_one = |name: &[u8]| -> Result<()> {
        let mut value = vec![0; fgetxattr_query(original, name)?];
        let size = fgetxattr(original, name, &mut value)?;
        fsetxattr(copy, name, &value[..size], XattrFlags::empty())
    };
    let names = names().unwrap_or_default();
    for name in names.split(|byte| *byte == 0).filter(|name| !name.is_empty()) {
        let _ = copy_one(name);
    }
}

/// Renames or moves an entry, and fails when there is already one of the new name.
pub fn rename_new(from: &Path, to: &Path) -> io::Result<()> {
    retry(|| rename_no_replace(from, to))?;
    sync_folder(from);
    sync_folder(to);
    Ok(())
}

/// Changes how the name of an entry is written, for a disk where the new name is already the one of the entry.
pub fn rename_same(from: &Path, to: &Path) -> io::Result<()> {
    retry(|| fs::rename(from, to))?;
    sync_folder(to);
    Ok(())
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
pub fn rename_no_replace(from: &Path, to: &Path) -> io::Result<()> {
    use rustix::fs::{renameat_with, RenameFlags, CWD};
    use rustix::io::Errno;

    match renameat_with(CWD, from, CWD, to, RenameFlags::NOREPLACE) {
        // This kind of disk (network, FAT…) cannot do both at once.
        Err(Errno::INVAL | Errno::NOSYS | Errno::NOTSUP) => match fs::symlink_metadata(to) {
            Ok(_) => Err(ErrorKind::AlreadyExists.into()),
            Err(_) => fs::rename(from, to),
        },
        result => Ok(result?),
    }
}

// The standard library always replaces the file.
#[cfg(windows)]
pub fn rename_no_replace(from: &Path, to: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::{MoveFileExW, MOVEFILE_WRITE_THROUGH};

    let wide = |path: &Path| path.as_os_str().encode_wide().chain([0]).collect::<Vec<_>>();
    let (from, to) = (wide(from), wide(to));
    // SAFETY: both are texts that end with a zero, and live until the end of the call.
    match unsafe { MoveFileExW(from.as_ptr(), to.as_ptr(), MOVEFILE_WRITE_THROUGH) } {
        0 => Err(io::Error::last_os_error()),
        _ => Ok(()),
    }
}

/// Makes a rename in the folder of this path last after a power cut. It is already done: a failure changes nothing.
fn sync_folder(path: &Path) {
    #[cfg(unix)]
    if let Some(folder) = path.parent() {
        let _ = File::open(folder).and_then(|folder| folder.sync_all());
    }
    #[cfg(not(unix))]
    let _ = path;
}

#[cfg(test)]
mod tests;
