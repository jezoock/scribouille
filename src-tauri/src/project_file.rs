//! `.scribouille/project.json`: what the application knows of a project, versioned with it.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;
use std::fs;
use std::io::ErrorKind;

use crate::disk::{failure, read_file, Draft};
use crate::error::{Error, Result};
use crate::path::EntryPath;
use crate::tags::{TagColor, TagId};
use crate::watch::{hash, Change, Folder};

/// Where the file is in the project, and its folder.
pub const PROJECT_FILE: &str = ".scribouille/project.json";
pub const PROJECT_FOLDER: &str = ".scribouille";

/// Written with sorted keys, two spaces and a final newline, so that Git merges it well. The fields it does not know, from another
/// version of the application or another program, are kept at every level.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct ProjectFile {
    pub version: u32,
    #[serde(default)]
    pub tags: BTreeMap<TagId, TagDefinition>,
    /// By path. A text rather than an `EntryPath`: one that is not valid is ignored, and kept.
    #[serde(default)]
    pub entries: BTreeMap<String, EntryData>,
    #[serde(flatten)]
    pub other: Map<String, Value>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct TagDefinition {
    pub name: String,
    pub color: TagColor,
    #[serde(flatten)]
    pub other: Map<String, Value>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct EntryData {
    #[serde(default)]
    pub tags: Vec<TagId>,
    /// With its `rank`, which may be anything in a file from elsewhere: see `order.rs`.
    #[serde(flatten)]
    pub other: Map<String, Value>,
}

impl EntryData {
    /// Whether nothing is known of the entry any more.
    pub fn is_empty(&self) -> bool {
        self.tags.is_empty() && self.other.is_empty()
    }
}

impl ProjectFile {
    pub const VERSION: u32 = 1;

    /// A file that is not valid, or from a newer version, is an error: it is never replaced.
    pub fn parse(text: &str) -> Result<Self> {
        let value: Value = serde_json::from_str(text).map_err(|_| Error::ProjectFileInvalid)?;
        if value["version"].as_u64() > Some(Self::VERSION.into()) {
            return Err(Error::ProjectFileTooRecent);
        }
        serde_json::from_value(value).map_err(|_| Error::ProjectFileInvalid)
    }

    pub fn to_text(&self) -> Result<String> {
        serde_json::to_string_pretty(self)
            .map(|text| text + "\n")
            .map_err(Error::internal)
    }

    /// Moves what is known of an entry, and of all it holds, to its new path. None: removes it.
    pub fn relocate(&mut self, from: &EntryPath, to: Option<&EntryPath>) {
        let is_moved = |path: &str| {
            let rest = path.strip_prefix(from.as_str());
            rest.is_some_and(|rest| rest.is_empty() || rest.starts_with('/'))
        };
        let moved: Vec<_> = self.entries.keys().filter(|path| is_moved(path)).cloned().collect();
        for path in moved {
            if let (Some(entry), Some(to)) = (self.entries.remove(&path), to) {
                self.entries
                    .insert(format!("{to}{}", &path[from.as_str().len()..]), entry);
            }
        }
    }
}

/// Reads the file of a project. One that does not exist yet is the one of a new project.
pub fn load(folder: &Folder) -> Result<ProjectFile> {
    Ok(read(folder)?.0)
}

/// Changes the file, and creates it when it does not exist yet. Nothing is written when the change changes nothing. It may be called
/// again, when another application writes the file at the same time.
pub fn update<T>(folder: &Folder, change: &mut Change, edit: impl Fn(&mut ProjectFile) -> Result<T>) -> Result<T> {
    let mut attempts = 3;
    loop {
        let (before, bytes) = read(folder)?;
        let mut file = before.clone();
        let result = edit(&mut file)?;
        if file == before {
            return Ok(result);
        }
        attempts -= 1;
        match save(folder, change, &file, bytes.as_deref()) {
            Err(Error::Conflict { .. } | Error::AlreadyExists { .. }) if attempts > 0 => (),
            saved => return saved.map(|()| result),
        }
    }
}

/// The file with its bytes, or none when it does not exist.
fn read(folder: &Folder) -> Result<(ProjectFile, Option<Vec<u8>>)> {
    // A project from elsewhere could have a link there, to a file that is not its own.
    for part in [PROJECT_FOLDER, PROJECT_FILE] {
        match fs::symlink_metadata(folder.root.join(part)) {
            Ok(metadata) if metadata.is_symlink() => return Err(Error::OutsideProject { path: part.into() }),
            Err(error) if error.kind() == ErrorKind::NotFound => return Ok((ProjectFile::default(), None)),
            Err(error) => return Err(failure(error, part)),
            Ok(_) => (),
        }
    }
    let bytes = read_file(&folder.root.join(PROJECT_FILE)).map_err(|error| failure(error, PROJECT_FILE))?;
    let text = std::str::from_utf8(&bytes).map_err(|_| Error::ProjectFileInvalid)?;
    Ok((ProjectFile::parse(text.trim_start_matches('\u{feff}'))?, Some(bytes)))
}

/// Writes the file, unless it is no longer the one with the bytes `base`.
fn save(folder: &Folder, change: &mut Change, file: &ProjectFile, base: Option<&[u8]>) -> Result<()> {
    let text = file.to_text()?;
    let path = folder.root.join(PROJECT_FILE);
    let failed = |error| failure(error, PROJECT_FILE);
    if base.is_some() {
        let draft = Draft::of(&path, text.as_bytes()).map_err(failed)?;
        if read(folder)?.1.as_deref() != base {
            return Err(Error::Conflict {
                path: PROJECT_FILE.into(),
            });
        }
        draft.replace(&path).map_err(failed)?;
    } else {
        let parent = folder.root.join(PROJECT_FOLDER);
        let is_new = fs::create_dir(&parent).is_ok();
        let created = Draft::new(&path, text.as_bytes()).and_then(|draft| draft.create(&path));
        if let Err(error) = created {
            if is_new {
                // Refused when another application has put something there.
                let _ = fs::remove_dir(&parent);
            }
            return Err(failed(error));
        }
    }
    change.known.wrote(PROJECT_FILE, hash(text.as_bytes()));
    Ok(())
}

/// What a project has before anything is written in its file.
impl Default for ProjectFile {
    fn default() -> Self {
        Self {
            version: Self::VERSION,
            tags: BTreeMap::new(),
            entries: BTreeMap::new(),
            other: Map::new(),
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::documents;
    use crate::testing::{code, link, path, Computer, Opened};

    const TEXT: &str = r#"{
  "version": 1,
  "tags": {
    "t1": {
      "name": "À relire",
      "color": "orange",
      "icon": "eye"
    }
  },
  "entries": {
    "../ailleurs.md": {
      "tags": []
    },
    "Chapitres/01.md": {
      "tags": [
        "t1"
      ],
      "goal": 2000
    }
  },
  "author": {
    "name": "Moi"
  }
}
"#;

    #[test]
    fn a_file_is_written_as_it_was_read_with_the_fields_it_does_not_know() {
        let file = ProjectFile::parse(TEXT).expect("a valid file");

        assert_eq!(file.tags[&TagId("t1".into())].color, TagColor::Orange);
        assert_eq!(file.entries["Chapitres/01.md"].tags, [TagId("t1".into())]);
        assert_eq!(file.to_text().expect("JSON"), TEXT);
    }

    #[test]
    fn a_file_with_a_version_only_is_the_one_of_a_new_project() {
        assert_eq!(ProjectFile::parse(r#"{ "version": 1 }"#), Ok(ProjectFile::default()));
    }

    #[test]
    fn a_file_the_application_does_not_understand_is_an_error() {
        for text in [
            "",
            "[]",
            "{}",
            r#"{ "version": "1" }"#,
            r#"{ "version": 1, "tags": 3 }"#,
        ] {
            assert_eq!(ProjectFile::parse(text), Err(Error::ProjectFileInvalid), "{text}");
        }
        let newer = r#"{ "version": 2, "tags": [] }"#;
        assert_eq!(ProjectFile::parse(newer), Err(Error::ProjectFileTooRecent));
    }

    /// A project with the tag `t1` on each of these paths, that all exist.
    fn tagged(computer: &Computer, paths: &[&str]) -> Opened {
        let files: Vec<_> = paths
            .iter()
            .filter(|path| path.contains('.'))
            .map(|path| (*path, &b"a"[..]))
            .collect();
        let project = computer.open("Roman", &files);
        let entry = |path: &&str| (path.to_string(), serde_json::json!({ "tags": ["t1"], "goal": 2000 }));
        let file = serde_json::json!({
            "version": 1,
            "tags": { "t1": { "name": "Fini", "color": "green" } },
            "entries": paths.iter().map(entry).collect::<Map<_, _>>(),
            "author": "Moi",
        });
        project.write_file(PROJECT_FILE, file.to_string().as_bytes());
        project
    }

    fn entries(project: &Opened) -> Vec<String> {
        let file = load(&project.shared()).expect("a valid file");
        assert_eq!(file.other["author"], "Moi");
        assert!(file
            .entries
            .values()
            .all(|entry| entry.tags.len() == 1 && entry.other["goal"] == 2000));
        file.entries.into_keys().collect()
    }

    #[test]
    fn tag_3_the_tags_follow_what_the_page_moves_and_go_away_with_the_trash() {
        let computer = Computer::new();
        let project = tagged(&computer, &["Notes", "Notes/a.md", "Notes 2/a.md", "Notes bis.md"]);

        documents::rename(project.app(), project.id(), path("Notes"), path("Archives"), None).expect("moved");
        assert_eq!(
            entries(&project),
            ["Archives", "Archives/a.md", "Notes 2/a.md", "Notes bis.md"]
        );
        documents::rename(
            project.app(),
            project.id(),
            path("Notes bis.md"),
            path("notes bis.md"),
            None,
        )
        .expect("moved");
        documents::trash(project.app(), project.id(), path("Archives")).expect("in the trash");
        assert_eq!(entries(&project), ["Notes 2/a.md", "notes bis.md"]);
    }

    #[test]
    fn tag_3_the_file_is_not_touched_when_no_tag_moves() {
        let computer = Computer::new();
        let project = computer.open("Roman", &[("a.md", b"")]);
        documents::rename(project.app(), project.id(), path("a.md"), path("b.md"), None).expect("moved");
        assert_eq!(project.all_files(), ["b.md"]);

        // Written in another way than the one of the application.
        project.write_file(PROJECT_FILE, br#"{"version":1}"#);
        documents::rename(project.app(), project.id(), path("b.md"), path("c.md"), None).expect("moved");
        assert_eq!(project.read_file(PROJECT_FILE), br#"{"version":1}"#);
    }

    #[test]
    fn tag_3_an_entry_stays_where_it_is_when_its_tags_cannot_follow() {
        let computer = Computer::new();
        let project = tagged(&computer, &["Notes/a.md"]);
        let file = project.folder.join(PROJECT_FILE);
        let writable = fs::metadata(&file).expect("the file").permissions();
        let mut read_only = writable.clone();
        read_only.set_readonly(true);
        fs::set_permissions(&file, read_only).expect("read-only");

        let result = documents::rename(project.app(), project.id(), path("Notes"), path("Archives"), None);
        assert_eq!(code(result), "accessDenied");
        assert_eq!(
            project.all_files(),
            [PROJECT_FOLDER, PROJECT_FILE, "Notes", "Notes/a.md"]
        );
        assert_eq!(entries(&project), ["Notes/a.md"]);
        fs::set_permissions(&file, writable).expect("writable");
    }

    #[test]
    fn tag_4_the_tags_stay_when_another_application_removes_the_entry() {
        let computer = Computer::new();
        let project = tagged(&computer, &["a.md"]);
        fs::remove_file(project.folder.join("a.md")).expect("removed");
        assert_eq!(entries(&project), ["a.md"]);
    }

    #[test]
    fn tag_6_a_file_that_is_not_understood_is_never_replaced() {
        let computer = Computer::new();
        let project = computer.open("Roman", &[("a.md", b"a")]);
        for (content, expected) in [
            (&b"{"[..], "projectFileInvalid"),
            (b"", "projectFileInvalid"),
            (b"\xff", "projectFileInvalid"),
            (br#"{ "version": 2 }"#, "projectFileTooRecent"),
        ] {
            project.write_file(PROJECT_FILE, content);
            let shared = project.shared();
            assert_eq!(code(load(&shared)), expected);
            let edit = |file: &mut ProjectFile| {
                file.tags.clear();
                Ok(())
            };
            assert_eq!(code(update(&shared, &mut shared.change(), edit)), expected);
            let moved = documents::rename(project.app(), project.id(), path("a.md"), path("b.md"), None);
            assert_eq!(code(moved), expected);
            assert_eq!(
                code(documents::trash(project.app(), project.id(), path("a.md"))),
                expected
            );
            assert_eq!(project.read_file(PROJECT_FILE), content);
            assert_eq!(
                documents::read(project.app(), project.id(), path("a.md"))
                    .expect("a document")
                    .text,
                "a"
            );
        }
    }

    #[test]
    fn a_link_to_another_file_is_not_followed() {
        let computer = Computer::new();
        let outside = computer.folder("Ailleurs", &[("project.json", br#"{ "version": 1 }"#)]);
        for name in [PROJECT_FOLDER, PROJECT_FILE] {
            let project = computer.open(name.rsplit('/').next().expect("a name"), &[("a.md", b"a")]);
            fs::create_dir_all(project.folder.join(name).parent().expect("a folder")).expect("its folder");
            let target = if name == PROJECT_FOLDER {
                outside.clone()
            } else {
                outside.join("project.json")
            };
            if link(&target, &project.folder.join(name)) {
                assert_eq!(code(load(&project.shared())), "outsideProject");
            }
        }
    }

    #[test]
    fn changes_made_at_the_same_time_are_all_kept() {
        let computer = Computer::new();
        let project = computer.open("Roman", &[]);
        let shared = &project.shared();
        std::thread::scope(|scope| {
            for number in 0..16 {
                scope.spawn(move || {
                    let edit = |file: &mut ProjectFile| {
                        file.entries.insert(number.to_string(), EntryData::default());
                        Ok(())
                    };
                    update(shared, &mut shared.change(), edit).expect("written");
                });
            }
        });
        assert_eq!(load(shared).expect("a valid file").entries.len(), 16);
        assert_eq!(project.all_files(), [PROJECT_FOLDER, PROJECT_FILE]);
    }

    #[test]
    fn a_change_of_another_application_in_the_meantime_is_kept() {
        let computer = Computer::new();
        let project = computer.open("Roman", &[]);
        for before in [None, Some(&br#"{ "version": 1, "entries": {} }"#[..])] {
            let _ = fs::remove_dir_all(project.folder.join(PROJECT_FOLDER));
            if let Some(before) = before {
                project.write_file(PROJECT_FILE, before);
            }
            let first = std::cell::Cell::new(true);
            let shared = project.shared();
            let edit = |file: &mut ProjectFile| {
                if first.replace(false) {
                    project.write_file(PROJECT_FILE, br#"{ "version": 1, "author": "Moi" }"#);
                }
                file.entries.insert("a.md".into(), EntryData::default());
                Ok(())
            };
            update(&shared, &mut shared.change(), edit).expect("written");
            let file = load(&shared).expect("a valid file");
            assert_eq!((file.entries.len(), file.other["author"].as_str()), (1, Some("Moi")));
        }
    }
}
