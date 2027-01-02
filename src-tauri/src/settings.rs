//! The settings of the application, in `settings.json` in its configuration folder.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::fs;
use std::io::{self, ErrorKind};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager, Runtime};

use crate::disk::{failure, read_file, Draft};
use crate::error::{Error, Result};
use crate::llm::{CustomCommand, ProviderId};
use crate::projects::ProjectId;
use crate::watch::lock;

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

/// The size of the text of the documents.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum TextSize {
    Small,
    #[default]
    Normal,
    Large,
    ExtraLarge,
}

/// The font of the text of the documents, among those of the system.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum TextFont {
    #[default]
    Serif,
    SansSerif,
    Typewriter,
}

/// The settings the page may change by itself. The choices of the reviews are in the domain `llm`.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Preferences {
    pub theme: Theme,
    /// Not in the files of the first versions, as the font.
    #[serde(default)]
    pub text_size: TextSize,
    #[serde(default)]
    pub text_font: TextFont,
}

/// The settings, as the page reads them.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub preferences: Preferences,
    /// The project that was open last, to open it again. Null when the user closed it.
    pub last_project: Option<ProjectId>,
}

/// The preferences as the file has them.
#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct SavedPreferences {
    #[serde(flatten)]
    pub shown: Preferences,
    /// The LLM to use: see `llm::choice`. Null until the user chooses one.
    pub provider: Option<ProviderId>,
}

/// `settings.json`. The fields it does not know, from another version of the application, are kept.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SettingsFile {
    pub version: u32,
    #[serde(default)]
    pub preferences: SavedPreferences,
    #[serde(default)]
    pub custom_command: Option<CustomCommand>,
    #[serde(default)]
    pub last_project: Option<ProjectId>,
    /// The online services: see `llm::online`, which accepts any form of it. Never a key.
    #[serde(default, skip_serializing_if = "Value::is_null")]
    pub services: Value,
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
        let mut file: Value = serde_json::from_str(text).ok()?;
        // An LLM that this version does not run, such as Gemini CLI, which the first ones did: the user chooses again, and keeps
        // the rest.
        if let Some(provider) = file.pointer_mut("/preferences/provider") {
            if provider.is_string() && ProviderId::deserialize(&*provider).is_err() {
                *provider = Value::Null;
            }
        }
        serde_json::from_value(file)
            .ok()
            .filter(|file: &Self| file.version <= Self::VERSION)
    }

    pub fn settings(&self) -> Settings {
        Settings {
            preferences: self.preferences.shown.clone(),
            last_project: self.last_project.clone(),
        }
    }
}

impl Default for SettingsFile {
    fn default() -> Self {
        Self {
            version: Self::VERSION,
            preferences: SavedPreferences::default(),
            custom_command: None,
            last_project: None,
            services: Value::Null,
            recent_projects: Vec::new(),
            other: Map::new(),
        }
    }
}

const FILE: &str = "settings.json";

/// Where the settings are. They are read again each time: the application may run twice.
pub struct SettingsStore {
    folder: PathBuf,
    /// Held from the reading to the writing of a change.
    changing: Mutex<()>,
    /// Held while the user is asked for the custom command, or for the key of a service.
    pub asking: Mutex<()>,
}

/// What the disk has for the settings.
enum Stored {
    Nothing,
    Valid(SettingsFile),
    /// The file is not valid, or from a newer version.
    Unreadable,
}

impl SettingsStore {
    /// The folder does not have to exist.
    pub fn new(folder: PathBuf) -> Self {
        Self {
            folder,
            changing: Mutex::default(),
            asking: Mutex::default(),
        }
    }

    fn read(&self) -> io::Result<Stored> {
        match read_file(&self.folder.join(FILE)) {
            Ok(bytes) => {
                let file = std::str::from_utf8(&bytes).ok().and_then(SettingsFile::parse);
                Ok(file.map_or(Stored::Unreadable, Stored::Valid))
            }
            Err(error) if error.kind() == ErrorKind::NotFound => Ok(Stored::Nothing),
            Err(error) => Err(error),
        }
    }

    fn update(&self, change: impl FnOnce(&mut SettingsFile)) -> io::Result<()> {
        let _changing = lock(&self.changing);
        let path = self.folder.join(FILE);
        let stored = self.read()?;
        if matches!(stored, Stored::Unreadable) {
            self.keep_copy()?;
        }
        let (mut file, before) = match stored {
            Stored::Valid(file) => (file.clone(), Some(file)),
            Stored::Nothing | Stored::Unreadable => (SettingsFile::default(), None),
        };
        change(&mut file);
        if before.is_some_and(|before| before == file) {
            return Ok(());
        }
        let text = serde_json::to_string_pretty(&file)? + "\n";
        fs::create_dir_all(&self.folder)?;
        // An argument of the custom command can be a secret, and the others are the folders of the user. The files of the player
        // are there too.
        #[cfg(unix)]
        let _ = fs::set_permissions(&self.folder, std::os::unix::fs::PermissionsExt::from_mode(0o700));
        if path.exists() {
            Draft::of(&path, text.as_bytes())?.replace(&path)
        } else {
            Draft::new(&path, text.as_bytes())?.create(&path)
        }
    }

    /// Copies the file under a name that no other copy has.
    fn keep_copy(&self) -> io::Result<()> {
        let content = read_file(&self.folder.join(FILE))?;
        let mut number = 1;
        loop {
            let copy = self.folder.join(format!("settings.backup-{number}.json"));
            match Draft::new(&copy, &content)?.create(&copy) {
                Err(error) if error.kind() == ErrorKind::AlreadyExists => number += 1,
                result => return result,
            }
        }
    }
}

pub fn store<R: Runtime>(app: &AppHandle<R>) -> Result<tauri::State<'_, SettingsStore>> {
    app.try_state()
        .ok_or_else(|| Error::internal("the settings are not set up"))
}

/// The settings with what the page never gets. The default ones when the file cannot be read, so that the application starts.
pub fn load<R: Runtime>(app: &AppHandle<R>) -> Result<SettingsFile> {
    match store(app)?.read() {
        Ok(Stored::Valid(file)) => Ok(file),
        _ => Ok(SettingsFile::default()),
    }
}

/// Changes the settings. A file that is not valid is copied before it is replaced; one that cannot be read at all is left, and the
/// change fails.
pub fn update<R: Runtime>(app: &AppHandle<R>, change: impl FnOnce(&mut SettingsFile)) -> Result<()> {
    store(app)?.update(change).map_err(|error| failure(error, FILE))
}

pub fn read<R: Runtime>(app: &AppHandle<R>) -> Result<Settings> {
    Ok(load(app)?.settings())
}

pub fn write<R: Runtime>(app: &AppHandle<R>, preferences: Preferences) -> Result<()> {
    update(app, |file| file.preferences.shown = preferences)
}

/// How a question shows a text that comes from the page or from the disk: what cannot be seen, or changes the order of the rest,
/// becomes its code.
pub fn visible(text: &str) -> String {
    let mut shown = String::new();
    let mut last = ' ';
    for character in text.chars() {
        // Letters for Unicode, that are drawn as nothing.
        let is_blank = matches!(
            character,
            '\u{115f}' | '\u{1160}' | '\u{2800}' | '\u{3164}' | '\u{ffa0}'
        );
        // An accent apart from its letter, as macOS writes some names.
        let is_accent = matches!(character, '\u{300}'..='\u{34e}' | '\u{350}'..='\u{36f}');
        // The standard library knows what has no drawing of its own.
        let is_hidden = character.is_control() || character.escape_debug().to_string().starts_with("\\u");
        if is_blank || (is_hidden && !is_accent) {
            shown += &format!("[U+{:04X}]", u32::from(character));
        } else if character == ' ' && last == ' ' {
            // A row of spaces could look like a new line.
            shown.push('␣');
        } else {
            shown.push(character);
        }
        last = character;
    }
    if shown.ends_with(' ') {
        shown.pop();
        shown.push('␣');
    }
    shown
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::Computer;
    use serde_json::json;

    #[test]
    fn a_file_keeps_the_fields_it_does_not_know() {
        let value = json!({
            "version": 1,
            "preferences": { "theme": "dark", "textSize": "large", "textFont": "sansSerif", "provider": "claude" },
            "customCommand": { "program": "/usr/bin/llm", "arguments": ["--quiet"] },
            "lastProject": "p1",
            "recentProjects": [{ "id": "p1", "folder": "/home/moi/Roman" }],
            "volume": 80,
        });
        let file = SettingsFile::parse(&value.to_string()).expect("a valid file");

        assert_eq!(file.preferences.shown.theme, Theme::Dark);
        assert_eq!(serde_json::to_value(file).expect("JSON"), value);
    }

    #[test]
    fn a_file_without_the_size_and_the_font_of_the_text_keeps_its_theme_and_its_program() {
        let computer = Computer::new();
        fs::create_dir(computer.config()).expect("a folder");
        let text = r#"{ "version": 1, "preferences": { "theme": "dark", "provider": "ollama" } }"#;
        fs::write(computer.config().join(FILE), text).expect("written");
        assert_eq!(read(computer.app()).expect("the settings").preferences, DARK);

        let larger = Preferences {
            text_size: TextSize::ExtraLarge,
            text_font: TextFont::Typewriter,
            ..DARK
        };
        write(computer.app(), larger.clone()).expect("written");
        assert_eq!(read(computer.app()).expect("the settings").preferences, larger);
        let provider = load(computer.app()).expect("the settings").preferences.provider;
        assert_eq!(provider, Some(ProviderId::Ollama));
        assert_eq!(
            fs::read_dir(computer.config()).expect("a folder").count(),
            1,
            "no copy of a file that is valid"
        );
    }

    #[test]
    fn a_file_with_an_llm_that_is_no_longer_there_keeps_the_rest() {
        let text = r#"{ "version": 1, "preferences": { "theme": "dark", "provider": "gemini" }, "lastProject": "p1" }"#;
        let file = SettingsFile::parse(text).expect("a valid file");
        assert_eq!(
            (file.preferences.shown.theme, file.preferences.provider),
            (Theme::Dark, None)
        );
        assert_eq!(file.last_project, Some(ProjectId("p1".into())));
        assert_eq!(
            SettingsFile::parse(r#"{ "version": 1, "preferences": { "theme": "dark", "provider": 3 } }"#),
            None
        );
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

    const DARK: Preferences = Preferences {
        theme: Theme::Dark,
        text_size: TextSize::Normal,
        text_font: TextFont::Serif,
    };

    #[test]
    fn set_1_a_write_changes_the_preferences_only() {
        let computer = Computer::new();
        assert_eq!(read(computer.app()), Ok(Settings::default()));
        assert!(!computer.config().exists(), "reading writes nothing");

        let project = computer.open("Roman", &[]);
        update(computer.app(), |file| {
            file.custom_command = Some(CustomCommand {
                program: "/usr/bin/llm".into(),
                arguments: vec![],
            });
            file.preferences.provider = Some(ProviderId::Custom);
            file.other.insert("volume".into(), 80.into());
        })
        .expect("written");
        let before = load(computer.app()).expect("the settings");
        write(computer.app(), DARK).expect("written");

        assert_eq!(
            load(computer.app()),
            Ok(SettingsFile {
                preferences: SavedPreferences {
                    shown: DARK,
                    provider: Some(ProviderId::Custom),
                },
                ..before
            })
        );
        let settings = read(computer.app()).expect("the settings");
        assert_eq!(
            (settings.preferences, settings.last_project),
            (DARK, Some(project.id()))
        );
    }

    #[cfg(unix)]
    #[test]
    fn nobody_else_reads_the_settings() {
        use std::os::unix::fs::PermissionsExt;
        let computer = Computer::new();
        // As the player makes it, before the first setting.
        fs::create_dir(computer.config()).expect("a folder");
        fs::set_permissions(computer.config(), fs::Permissions::from_mode(0o755)).expect("for all");
        write(computer.app(), DARK).expect("written");
        let mode = fs::metadata(computer.config()).expect("a folder").permissions().mode();
        assert_eq!(mode & 0o777, 0o700);
    }

    #[test]
    fn a_file_that_cannot_be_read_is_copied_before_it_is_replaced() {
        let computer = Computer::new();
        let file = computer.config().join(FILE);
        fs::create_dir(computer.config()).expect("a folder");
        let unreadable = [&b"{ \"version\": 2, \"theme\": 1 }"[..], b"{", b"\xff", b""];
        for content in unreadable {
            fs::write(&file, content).expect("written");
            assert_eq!(read(computer.app()), Ok(Settings::default()));
            assert_eq!(fs::read(&file).expect("still there"), content);
            write(computer.app(), DARK).expect("written");
            assert_eq!(read(computer.app()).expect("the settings").preferences, DARK);
        }
        for (index, content) in unreadable.iter().enumerate() {
            let copy = computer.config().join(format!("settings.backup-{}.json", index + 1));
            assert_eq!(&fs::read(copy).expect("a copy"), content);
        }
        assert_eq!(fs::read_dir(computer.config()).expect("a folder").count(), 5);
    }

    #[test]
    fn changes_made_at_the_same_time_are_all_kept() {
        let computer = Computer::new();
        let app = computer.app();
        std::thread::scope(|scope| {
            for number in 0..16 {
                scope.spawn(move || update(app, |file| _ = file.other.insert(number.to_string(), number.into())));
            }
        });
        assert_eq!(load(app).expect("the settings").other.len(), 16);
    }

    #[test]
    fn a_failure_leaves_the_settings_as_they_are() {
        let computer = Computer::new();
        fs::write(computer.config(), b"not a folder").expect("written");
        assert_eq!(read(computer.app()), Ok(Settings::default()));
        assert!(write(computer.app(), DARK).is_err());
        assert_eq!(fs::read(computer.config()).expect("still there"), b"not a folder");
    }

    #[test]
    fn a_question_shows_what_is_hidden_in_a_text() {
        for (text, shown) in [
            ("été à “Œuvres” 日本 -x=\\'\"", "été à “Œuvres” 日本 -x=\\'\""),
            ("e\u{301}te\u{301}", "e\u{301}te\u{301}"),
            ("a\tb\u{1b}[0m", "a[U+0009]b[U+001B][0m"),
            ("a\u{202e}b\u{2066}c\u{200f}", "a[U+202E]b[U+2066]c[U+200F]"),
            (
                "a\u{200b}b\u{200d}c\u{feff}d\u{ad}",
                "a[U+200B]b[U+200D]c[U+FEFF]d[U+00AD]",
            ),
            ("a\u{2028}b\u{2029}c\u{85}", "a[U+2028]b[U+2029]c[U+0085]"),
            ("a\u{a0}b\u{3164}c\u{2800}", "a[U+00A0]b[U+3164]c[U+2800]"),
            ("a\u{e0061}\u{fe0f}\u{34f}", "a[U+E0061][U+FE0F][U+034F]"),
            ("a          2. b", "a ␣␣␣␣␣␣␣␣␣2. b"),
        ] {
            assert_eq!(visible(text), shown);
        }
    }
}
