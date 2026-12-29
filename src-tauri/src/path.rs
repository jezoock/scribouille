//! The paths the page may name.

use serde::{Deserialize, Serialize};

use crate::documents::DocumentType;

/// The path of a document or of a folder, relative to the project, with `/` between its segments: `Chapitres/01.md`.
///
/// A value of this type is safe to add to the folder of the project, as far as its text can tell. It has no `..`, no absolute
/// path, no drive, no `\`, no control character, no name that Windows reserves, and nothing hidden: no name that starts with a dot,
/// so nothing inside `.git`, `.github` or `.scribouille`. On Windows, it also has no character that Windows forbids. What only the
/// disk knows, such as a link that leaves the project, is checked where the disk is read: see `Error::OutsideProject`.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(try_from = "String", into = "String")]
#[cfg_attr(test, ts(as = "String"))]
pub struct EntryPath(String);

impl EntryPath {
    pub fn as_str(&self) -> &str {
        &self.0
    }

    pub fn segments(&self) -> impl DoubleEndedIterator<Item = &str> {
        self.0.split('/')
    }

    /// The last segment.
    pub fn name(&self) -> &str {
        self.segments().next_back().unwrap_or_default()
    }

    /// The folder that holds it. None: the project itself.
    pub fn parent(&self) -> Option<Self> {
        self.0.rsplit_once('/').map(|(parent, _)| Self(parent.into()))
    }

    /// The path of a document without its extension: the one of the folder that its children go in.
    pub fn without_extension(&self) -> Option<Self> {
        let (stem, _) = DocumentType::split(self.name())?;
        Self::try_from(self.0[..self.0.len() - self.name().len() + stem.len()].to_string()).ok()
    }

    /// The path below a folder: `01.md` in `Chapitres` for `Chapitres/01.md`.
    pub fn below(&self, folder: &Self) -> Option<&str> {
        self.0.strip_prefix(folder.as_str())?.strip_prefix('/')
    }
}

/// The text is not a path the application may use.
#[derive(Debug, PartialEq, thiserror::Error)]
#[error("not a path the application may use")]
pub struct InvalidPath;

impl TryFrom<String> for EntryPath {
    type Error = InvalidPath;

    fn try_from(text: String) -> Result<Self, InvalidPath> {
        if is_allowed(&text, cfg!(windows)) {
            Ok(Self(text))
        } else {
            Err(InvalidPath)
        }
    }
}

impl From<EntryPath> for String {
    fn from(path: EntryPath) -> Self {
        path.0
    }
}

impl std::fmt::Display for EntryPath {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        formatter.write_str(&self.0)
    }
}

fn is_allowed(path: &str, windows: bool) -> bool {
    // An empty segment is an empty path, `//`, or a `/` at one end: an absolute path, a UNC prefix.
    !has_drive(path) && path.split('/').all(|segment| is_allowed_segment(segment, windows))
}

/// Whether Windows can write a path of a repository, hidden or not.
pub fn is_allowed_on_windows(path: &str) -> bool {
    path.split('/').all(is_writable_on_windows)
}

fn has_drive(path: &str) -> bool {
    matches!(path.as_bytes(), [letter, b':', ..] if letter.is_ascii_alphabetic())
}

fn is_allowed_segment(segment: &str, windows: bool) -> bool {
    !segment.contains(|character: char| character == '\\' || character.is_control())
        && !is_reserved_by_windows(segment)
        && !is_hidden(segment)
        && (!windows || is_writable_on_windows(segment))
}

fn is_writable_on_windows(segment: &str) -> bool {
    let is_forbidden = |character: char| r#"<>:"|?*\"#.contains(character) || character.is_control();
    !segment.contains(is_forbidden) && !segment.ends_with(['.', ' ']) && !is_reserved_by_windows(segment)
}

/// The devices of Windows, with any extension: `nul.md` is one. Refused on every system, since a project travels with Git.
fn is_reserved_by_windows(segment: &str) -> bool {
    let stem = segment.split('.').next().unwrap_or_default().trim_end().to_uppercase();
    let numbered = |device: &str| {
        stem.strip_prefix(device).is_some_and(|rest| {
            matches!(
                rest,
                "0" | "1" | "2" | "3" | "4" | "5" | "6" | "7" | "8" | "9" | "¹" | "²" | "³"
            )
        })
    };
    matches!(stem.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$") || numbered("COM") || numbered("LPT")
}

/// An empty name, or one that starts with a dot: `.`, `..`, and what the tree does not show. A script of the page could otherwise
/// put there a file that the user would send to GitHub without seeing it, such as a workflow. Characters that do not show do not
/// count, and `.git` and `.scribouille` also have a short name on Windows (`GIT~1`).
fn is_hidden(segment: &str) -> bool {
    let ignored = |character: char| matches!(character, '\u{200c}'..='\u{200f}' | '\u{202a}'..='\u{202e}' | '\u{206a}'..='\u{206f}' | '\u{feff}');
    let name = segment.replace(ignored, "").to_lowercase();
    let name = name.trim_end_matches(['.', ' ']);
    let is_short = |prefix: &str| {
        name.strip_prefix(prefix)
            .is_some_and(|rest| !rest.is_empty() && rest.bytes().all(|byte| byte.is_ascii_digit()))
    };
    name.is_empty() || name.starts_with('.') || is_short("git~") || is_short("scribo~")
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The cases that the simulation of the interface follows too.
    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Cases {
        allowed: Vec<String>,
        refused: Vec<String>,
        refused_on_windows: Vec<String>,
    }

    fn cases() -> Cases {
        serde_json::from_str(include_str!("../../test/contract/paths.json")).expect("the cases are valid")
    }

    #[test]
    fn a_path_stays_inside_the_project_on_every_system() {
        for windows in [false, true] {
            for path in cases().allowed {
                assert!(is_allowed(&path, windows), "{path:?}, windows: {windows}");
            }
            for path in cases().refused {
                assert!(!is_allowed(&path, windows), "{path:?}, windows: {windows}");
            }
        }
    }

    #[test]
    fn windows_also_refuses_the_names_it_cannot_write() {
        for path in cases().refused_on_windows {
            assert!(is_allowed(&path, false), "{path:?}");
            assert!(!is_allowed(&path, true), "{path:?}");
        }
    }

    #[test]
    fn a_path_is_checked_when_it_is_read_from_json() {
        let path: EntryPath = serde_json::from_str(r#""Chapitres/01.md""#).expect("a valid path");
        assert_eq!(path.segments().collect::<Vec<_>>(), ["Chapitres", "01.md"]);
        assert_eq!(path.name(), "01.md");
        assert_eq!(serde_json::to_string(&path).expect("JSON"), r#""Chapitres/01.md""#);
        assert!(serde_json::from_str::<EntryPath>(r#""../01.md""#).is_err());
    }
}
