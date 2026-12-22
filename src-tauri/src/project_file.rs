//! `.scribouille/project.json`: what the application knows of a project, versioned with it.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::BTreeMap;

use crate::error::{Error, Result};
use crate::tags::{TagColor, TagId};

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
    #[serde(flatten)]
    pub other: Map<String, Value>,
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
}
