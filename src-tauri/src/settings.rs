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
use crate::llm::ProviderId;
use crate::machine::{self, Machine};
use crate::projects::{self, ProjectId};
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

/// The settings the page may change by itself.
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

const FILE: &str = "settings.json";

/// Where the settings are. They are read again each time: the application may run twice.
pub struct SettingsStore {
    folder: PathBuf,
    /// Held from the reading to the writing of a change.
    changing: Mutex<()>,
    /// Held while the user is asked for the custom command.
    asking: Mutex<()>,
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

fn store<R: Runtime>(app: &AppHandle<R>) -> Result<tauri::State<'_, SettingsStore>> {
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
    update(app, |file| file.preferences = preferences)
}

/// What the question about the custom command can show entirely on a small screen: this many lines of this many characters.
const QUESTION_LINES: usize = 20;
const QUESTION_LINE: usize = 60;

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

/// The command as the question shows it. None when it is too long to be read there entirely.
fn describe(program: &str, arguments: &[String]) -> Option<String> {
    let mut lines = vec![visible(program), String::new()];
    if arguments.is_empty() {
        lines.push("Sans argument.".into());
    } else {
        lines.push("Avec ces arguments :".into());
        lines.extend(arguments.iter().enumerate().map(|(index, argument)| {
            let shown = if argument.is_empty() {
                "(vide)".into()
            } else {
                visible(argument)
            };
            format!("{}. {shown}", index + 1)
        }));
    }
    let lines: Vec<_> = lines.iter().flat_map(|line| folded(line)).collect();
    (lines.len() <= QUESTION_LINES).then(|| lines.join("\n"))
}

/// A long line in pieces, each one that goes on with the line before starting with an arrow. A system may leave a long word whole, and
/// its end out of the screen.
fn folded(line: &str) -> Vec<String> {
    let mut pieces = vec![String::new()];
    let mut width = 0;
    for character in line.chars() {
        // A letter of another alphabet may be twice as wide.
        let size = if character.is_ascii() { 1 } else { 2 };
        if width + size > QUESTION_LINE {
            pieces.push("↳ ".into());
            width = 3;
        }
        pieces.last_mut().expect("a piece").push(character);
        width += size;
    }
    pieces
}

pub fn choose_command<R: Runtime>(app: &AppHandle<R>, arguments: Vec<String>) -> Result<Option<CustomCommand>> {
    let store = store(app)?;
    let Ok(_asking) = store.asking.try_lock() else {
        return Ok(None);
    };
    let too_long = || Error::InvalidArgument {
        name: "arguments".into(),
    };
    // No system can give the first one to a program, and the others would not be one line for the user.
    let is_line = |argument: &String| !argument.contains(['\0', '\r', '\n']);
    if !arguments.iter().all(is_line) || describe("", &arguments).is_none() {
        return Err(too_long());
    }
    let Some(path) = projects::choose_file(app, "Choisir le programme qui relira vos textes")? else {
        return Ok(None);
    };
    let path = if cfg!(target_os = "macos") {
        Machine::current().lasting_path(path)
    } else {
        path
    };
    let program = path
        .to_str()
        .filter(|_| machine::is_program(&path))
        .ok_or(Error::NotAProgram)?;
    let command = describe(program, &arguments).ok_or_else(too_long)?;
    let question = format!(
        "Confier vos textes à ce programme ?\n\n{command}\n\nIl recevra les textes à relire, et pourra faire sur cet ordinateur \
         tout ce que vous pouvez y faire."
    );
    if !projects::confirm(app, "Commande personnalisée", &question, "Utiliser")? {
        return Ok(None);
    }
    let command = CustomCommand {
        program: program.into(),
        arguments,
    };
    update(app, |file| {
        file.custom_command = Some(command.clone());
        file.preferences.provider = Some(ProviderId::Custom);
    })?;
    Ok(Some(command))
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

        assert_eq!(file.preferences.theme, Theme::Dark);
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
        assert_eq!((file.preferences.theme, file.preferences.provider), (Theme::Dark, None));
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
        provider: Some(ProviderId::Ollama),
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
            file.other.insert("volume".into(), 80.into());
        })
        .expect("written");
        let before = load(computer.app()).expect("the settings");
        write(computer.app(), DARK).expect("written");

        assert_eq!(
            load(computer.app()),
            Ok(SettingsFile {
                preferences: DARK,
                ..before
            })
        );
        let settings = read(computer.app()).expect("the settings");
        assert_eq!(
            (settings.preferences, settings.last_project),
            (DARK, Some(project.id()))
        );
        assert!(settings.custom_command.is_some());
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

    fn strings(arguments: &[&str]) -> Vec<String> {
        arguments.iter().map(|&argument| argument.into()).collect()
    }

    /// A file that can be started. It never is.
    fn program(computer: &Computer, name: &str) -> PathBuf {
        let name = if cfg!(windows) {
            format!("{name}.exe")
        } else {
            name.into()
        };
        let path = computer.folder("Programmes", &[(&name, b"")]).join(name);
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            fs::set_permissions(&path, fs::Permissions::from_mode(0o755)).expect("a program");
        }
        path
    }

    #[test]
    fn set_2_the_command_is_kept_once_the_user_has_chosen_the_program_and_accepted_the_whole() {
        let computer = Computer::new();
        let app = computer.app();
        update(app, |file| file.preferences.theme = Theme::Dark).expect("written");
        let path = program(&computer, "mon llm");
        let shown = path.to_str().expect("UTF-8");
        let arguments = strings(&["--quiet", "a \"b\" $c", "", " d  e "]);

        computer.choose_file(None);
        assert_eq!(choose_command(app, arguments.clone()), Ok(None));
        assert!(computer.questions().is_empty());
        computer.choose_file(Some(&path));
        computer.refuse();
        assert_eq!(choose_command(app, arguments.clone()), Ok(None));
        let settings = read(app).expect("the settings");
        assert_eq!((settings.custom_command, settings.preferences.provider), (None, None));

        let question = computer.questions().concat();
        let list = "\n\nAvec ces arguments :\n1. --quiet\n2. a \"b\" $c\n3. (vide)\n4. ␣d ␣e␣\n\n";
        let shown_folded = folded(shown).join("\n");
        assert!(question.contains(&format!("\n\n{shown_folded}{list}")), "{question}");

        computer.choose_file(Some(&path));
        let command = CustomCommand {
            program: shown.into(),
            arguments,
        };
        assert_eq!(
            choose_command(app, command.arguments.clone()),
            Ok(Some(command.clone()))
        );
        let settings = read(app).expect("the settings");
        assert_eq!(settings.custom_command, Some(command));
        assert_eq!(
            settings.preferences,
            Preferences {
                theme: Theme::Dark,
                provider: Some(ProviderId::Custom),
                ..Preferences::default()
            }
        );

        // Another one takes its place, without any argument.
        computer.questions();
        computer.choose_file(Some(&path));
        choose_command(app, vec![]).expect("accepted");
        assert!(computer.questions().concat().contains("\n\nSans argument.\n\n"));
        let command = read(app).expect("the settings").custom_command.expect("a command");
        assert!(command.arguments.is_empty());
    }

    #[test]
    fn set_2_the_question_shows_what_is_hidden_in_a_text() {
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

    #[test]
    fn set_2_the_question_folds_the_long_lines() {
        let long = format!("{}{}", "a".repeat(QUESTION_LINE), "b".repeat(QUESTION_LINE));
        let shown = describe("/p", &[long]).expect("not too long");
        let (a, b) = ("a".repeat(QUESTION_LINE - 3), "b".repeat(QUESTION_LINE - 6));
        assert_eq!(shown, format!("/p\n\nAvec ces arguments :\n1. {a}\n↳ aaa{b}\n↳ bbbbbb"));
        for line in describe(&"é".repeat(100), &strings(&["日本 W".repeat(20).as_str()]))
            .expect("shown")
            .lines()
        {
            assert!(line.chars().count() <= QUESTION_LINE, "{line}");
        }
    }

    #[test]
    fn set_2_what_cannot_be_shown_entirely_is_refused_before_any_dialog() {
        let computer = Computer::new();
        let refused = Err(Error::InvalidArgument {
            name: "arguments".into(),
        });
        let long = "a".repeat(QUESTION_LINES * QUESTION_LINE);
        for arguments in [
            vec![long],
            vec![String::new(); QUESTION_LINES],
            strings(&["a\nb"]),
            strings(&["a\0"]),
        ] {
            // The test would fail on a dialog.
            assert_eq!(choose_command(computer.app(), arguments), refused);
        }

        // The path counts too.
        let path = program(&computer, &"p".repeat(100));
        computer.choose_file(Some(&path));
        assert_eq!(
            choose_command(computer.app(), vec!["a".into(); QUESTION_LINES - 4]),
            refused
        );
        assert!(computer.questions().is_empty());
        assert_eq!(read(computer.app()), Ok(Settings::default()));
    }

    #[test]
    fn set_2_a_file_that_is_not_a_program_is_refused() {
        let computer = Computer::new();
        let folder = computer.folder("Notes", &[("a.txt", b"")]);
        #[allow(unused_mut)]
        let mut files = vec![
            folder.join("a.txt"),
            folder.join("missing"),
            folder.clone(),
            "relative".into(),
        ];
        #[cfg(target_os = "linux")]
        {
            use std::os::unix::ffi::OsStringExt;
            use std::os::unix::fs::PermissionsExt;
            let file = folder.join(std::ffi::OsString::from_vec(b"llm-\xff".into()));
            fs::write(&file, "").expect("a file");
            fs::set_permissions(&file, fs::Permissions::from_mode(0o755)).expect("a program");
            files.push(file);
        }
        for file in files {
            computer.choose_file(Some(&file));
            assert_eq!(
                choose_command(computer.app(), vec![]),
                Err(Error::NotAProgram),
                "{file:?}"
            );
        }
        assert!(computer.questions().is_empty());
    }

    #[test]
    fn set_2_a_second_call_opens_nothing_while_the_user_is_asked() {
        let computer = Computer::new();
        let store = store(computer.app()).expect("the settings");
        let asking = lock(&store.asking);
        assert_eq!(choose_command(computer.app(), vec![]), Ok(None));
        drop(asking);
        computer.choose_file(None);
        assert_eq!(choose_command(computer.app(), vec![]), Ok(None));
    }

    #[test]
    fn set_2_a_command_replaces_settings_that_cannot_be_read_and_keeps_a_copy() {
        let computer = Computer::new();
        fs::create_dir(computer.config()).expect("a folder");
        fs::write(computer.config().join(FILE), "{").expect("written");
        computer.choose_file(Some(&program(&computer, "llm")));
        assert!(choose_command(computer.app(), vec![]).expect("accepted").is_some());
        assert!(read(computer.app()).expect("the settings").custom_command.is_some());
        assert_eq!(
            fs::read(computer.config().join("settings.backup-1.json")).expect("a copy"),
            b"{"
        );
    }
}
