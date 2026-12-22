//! The settings of the application, in `settings.json` in its configuration folder.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::path::PathBuf;
use tauri::{AppHandle, Runtime};

use crate::error::{Error, Result};
use crate::llm::ProviderId;
use crate::projects::ProjectId;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum Theme {
    /// The mode of the system.
    #[default]
    System,
    Light,
    Dark,
}

/// The settings the page may change by itself.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Preferences {
    pub theme: Theme,
    /// The LLM to use. Null until the user chooses one.
    pub provider: Option<ProviderId>,
}

/// A program chosen by the user, that gets the text on its standard input. Run without a shell.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct CustomCommand {
    pub program: String,
    pub arguments: Vec<String>,
}

/// The settings, as the page reads them.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub preferences: Preferences,
    /// Changed by `settings_choose_command` only.
    pub custom_command: Option<CustomCommand>,
    /// The project that was open last, to open it again. Null when the user closed it.
    pub last_project: Option<ProjectId>,
}

/// `settings.json`. The fields it does not know, from another version of the application, are kept.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsFile {
    pub version: u32,
    #[serde(default)]
    pub preferences: Preferences,
    #[serde(default)]
    pub custom_command: Option<CustomCommand>,
    #[serde(default)]
    pub last_project: Option<ProjectId>,
    /// The last one first.
    #[serde(default)]
    pub recent_projects: Vec<RecentProject>,
    #[serde(flatten)]
    pub other: Map<String, Value>,
}

/// The folder of a project: only here, never sent to the page.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct RecentProject {
    pub id: ProjectId,
    pub folder: PathBuf,
}

impl SettingsFile {
    pub const VERSION: u32 = 1;

    /// None when the text is not valid, or from a newer version: keep a copy of the file, and start from the default.
    pub fn parse(text: &str) -> Option<Self> {
        serde_json::from_str(text)
            .ok()
            .filter(|file: &Self| file.version <= Self::VERSION)
    }

    pub fn settings(&self) -> Settings {
        Settings {
            preferences: self.preferences.clone(),
            custom_command: self.custom_command.clone(),
            last_project: self.last_project.clone(),
        }
    }
}

impl Default for SettingsFile {
    fn default() -> Self {
        Self {
            version: Self::VERSION,
            preferences: Preferences::default(),
            custom_command: None,
            last_project: None,
            recent_projects: Vec::new(),
            other: Map::new(),
        }
    }
}

pub fn read<R: Runtime>(_app: &AppHandle<R>) -> Result<Settings> {
    Err(Error::not_implemented("settings_read"))
}

pub fn write<R: Runtime>(_app: &AppHandle<R>, _preferences: Preferences) -> Result<()> {
    Err(Error::not_implemented("settings_write"))
}

pub fn choose_command<R: Runtime>(_app: &AppHandle<R>, _arguments: Vec<String>) -> Result<Option<CustomCommand>> {
    Err(Error::not_implemented("settings_choose_command"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn a_file_keeps_the_fields_it_does_not_know() {
        let value = json!({
            "version": 1,
            "preferences": { "theme": "dark", "provider": "claude" },
            "customCommand": { "program": "/usr/bin/llm", "arguments": ["--quiet"] },
            "lastProject": "p1",
            "recentProjects": [{ "id": "p1", "folder": "/home/moi/Roman" }],
            "volume": 80,
        });
        let file = SettingsFile::parse(&value.to_string()).expect("a valid file");

        assert_eq!(file.preferences.theme, Theme::Dark);
        assert_eq!(serde_json::to_value(file).expect("JSON"), value);
    }

    #[test]
    fn a_file_with_a_version_only_has_the_default_settings() {
        assert_eq!(
            SettingsFile::parse(r#"{ "version": 1 }"#),
            Some(SettingsFile::default())
        );
    }

    #[test]
    fn a_file_that_is_not_valid_or_from_a_newer_version_is_not_read() {
        for text in ["", "{}", r#"{ "version": 2 }"#, r#"{ "version": 1, "preferences": 3 }"#] {
            assert_eq!(SettingsFile::parse(text), None, "{text}");
        }
    }

    #[test]
    fn the_page_does_not_get_the_folders_of_the_projects() {
        let file = SettingsFile {
            recent_projects: vec![RecentProject {
                id: ProjectId("p1".into()),
                folder: "/home/moi/Roman".into(),
            }],
            ..SettingsFile::default()
        };
        let settings = serde_json::to_string(&file.settings()).expect("JSON");
        assert!(!settings.contains("Roman"), "{settings}");
    }
}
