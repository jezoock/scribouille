//! `plugin.json`: what a plugin is, what it adds and what it asks for. Every point of extension is data, that the page shows without
//! running the plugin.

use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};

use super::{Need, Refusal};
use crate::path::EntryPath;

/// The version of what a plugin gets from the page (`src/plugins/api.ts`).
pub const API: u32 = 1;

const LONGEST_NAME: usize = 32;
const LONGEST_LABEL: usize = 60;
const LONGEST_TEXT: usize = 300;
const LONGEST_PATH: usize = 100;
const MOST_FILES: usize = 100;
/// Of each point of extension.
const MOST_POINTS: usize = 20;

/// The manifest of a plugin, once its signature and its rules are checked. A field that is not known is ignored.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "PluginManifest"))]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    /// Small letters, digits and hyphens. The prefix of its elements too.
    pub id: String,
    /// Three numbers: `1.0.0`.
    pub version: String,
    /// The version of the API it was made for.
    pub api: u32,
    /// The oldest version of the application it works with.
    pub app: String,
    pub name: String,
    pub description: String,
    /// The module that exports `activate`.
    pub main: String,
    #[serde(default)]
    pub styles: Vec<String>,
    /// The native code that it wakes up.
    #[serde(default)]
    pub needs: Vec<Need>,
    #[serde(default)]
    pub text_types: Vec<TextTypePoint>,
    #[serde(default)]
    pub views: Vec<ViewPoint>,
    #[serde(default)]
    pub panels: Vec<PanelPoint>,
    /// What it shows in the bar of the window.
    #[serde(default)]
    pub bar: Vec<PluginPoint>,
    /// Its sections of the settings.
    #[serde(default)]
    pub settings: Vec<PluginPoint>,
    /// What it offers on the welcome screen, as a button: a way to get a project.
    #[serde(default)]
    pub welcome: Vec<PluginPoint>,
    #[serde(default)]
    pub shortcuts: Vec<ShortcutPoint>,
    #[serde(default)]
    pub editor_panels: Vec<EditorPanelPoint>,
    /// Every file that the page may load, with its SHA-256.
    pub files: BTreeMap<String, String>,
}

/// A type of document. Its editor is a text type of k-meleon that has the same name.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct TextTypePoint {
    pub name: String,
    /// In lower case, without a dot. A new document gets the first one.
    pub extensions: Vec<String>,
    /// `Scénario`
    pub label: String,
    /// What a menu says to create one: `Nouveau scénario`.
    pub new_label: String,
    /// The name of an icon of `ds-icon`.
    pub icon: String,
    /// Those that its editor has: the settings list them, and nothing else is done with them.
    #[serde(default)]
    pub shortcuts: Vec<ShortcutPoint>,
}

/// What takes the place of the tree and of the text.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ViewPoint {
    pub id: String,
    pub label: String,
    pub icon: String,
    /// `Mod-Shift-l`: see `src/components/keys.ts`.
    pub shortcut: Option<String>,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct PanelPoint {
    pub id: String,
    pub label: String,
    pub icon: String,
    pub side: PanelSide,
    /// Under what this side has already, and not in a panel of its own.
    #[serde(default)]
    pub under: bool,
    /// Those that it has while the keyboard is in it: the settings list them, and nothing else is done with them.
    #[serde(default)]
    pub shortcuts: Vec<ShortcutPoint>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum PanelSide {
    Left,
    Right,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct PluginPoint {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ShortcutPoint {
    pub id: String,
    pub label: String,
    pub keys: String,
}

/// What opens in the text of a document.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct EditorPanelPoint {
    pub id: String,
    pub label: String,
    pub icon: String,
    pub shortcut: Option<String>,
}

/// Three numbers, in order.
#[derive(Clone, Copy, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct Version([u32; 3]);

impl Version {
    /// None when it is not written in the only way there is.
    pub fn parse(text: &str) -> Option<Self> {
        let numbers = text
            .split('.')
            .map(|number| number.parse().ok())
            .collect::<Option<Vec<_>>>()?;
        let version = Self(numbers.try_into().ok()?);
        (version.to_string() == text).then_some(version)
    }

    /// The one of the application.
    pub fn of_the_application() -> Self {
        Self::parse(env!("CARGO_PKG_VERSION")).expect("the version of the application is three numbers")
    }
}

impl std::fmt::Display for Version {
    fn fmt(&self, formatter: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        let [major, minor, patch] = self.0;
        write!(formatter, "{major}.{minor}.{patch}")
    }
}

fn invalid<T>(detail: impl Into<String>) -> Result<T, Refusal> {
    Err(Refusal::Manifest { detail: detail.into() })
}

impl Manifest {
    /// Reads a manifest whose signature is checked. What it needs of the application comes first: one that is made for another version
    /// may have fields of another form.
    pub fn read(manifest: Value) -> Result<Self, Refusal> {
        let api = manifest["api"].as_u64().and_then(|api| u32::try_from(api).ok());
        if let Some(api) = api.filter(|api| *api != API) {
            return Err(Refusal::Api { api });
        }
        match manifest["app"].as_str().and_then(Version::parse) {
            Some(app) if app > Version::of_the_application() => {
                return Err(Refusal::Application {
                    version: app.to_string(),
                })
            }
            Some(_) => {}
            None => return invalid("app"),
        }
        let manifest: Self = serde_json::from_value(manifest).or_else(|error| invalid(error.to_string()))?;
        manifest.check()?;
        Ok(manifest)
    }

    fn check(&self) -> Result<(), Refusal> {
        let check = |is_valid: bool, field: &str| if is_valid { Ok(()) } else { invalid(field) };
        check(is_name(&self.id), "id")?;
        check(Version::parse(&self.version).is_some(), "version")?;
        check(is_presentation(&self.name, &self.description), "name, description")?;

        check(self.files.len() <= MOST_FILES, "files")?;
        for (path, sha256) in &self.files {
            check(is_file(path) && is_sha256(sha256), &format!("files: {path}"))?;
        }
        let has = |path: &String, extension: &str| self.files.contains_key(path) && path.ends_with(extension);
        check(has(&self.main, ".js"), "main")?;
        check(self.styles.iter().all(|style| has(style, ".css")), "styles")?;

        check(self.text_types.len() <= MOST_POINTS, "textTypes")?;
        for point in &self.text_types {
            let is_valid = is_name(&point.name)
                && is_text(&point.label, LONGEST_LABEL)
                && is_text(&point.new_label, LONGEST_LABEL)
                && is_name(&point.icon)
                && (1..=MOST_POINTS).contains(&point.extensions.len())
                && point.extensions.iter().all(|extension| is_extension(extension));
            check(is_valid, &format!("textTypes: {}", point.name))?;
        }

        // The id, the label, the icon and the keys of each point.
        type Fields<'a> = (&'a str, &'a str, Option<&'a str>, Option<&'a str>);
        let points: [(&str, Vec<Fields>); 7] = [
            (
                "views",
                self.views
                    .iter()
                    .map(|at| (&*at.id, &*at.label, Some(&*at.icon), at.shortcut.as_deref()))
                    .collect(),
            ),
            (
                "panels",
                self.panels
                    .iter()
                    .map(|at| (&*at.id, &*at.label, Some(&*at.icon), None))
                    .collect(),
            ),
            (
                "bar",
                self.bar.iter().map(|at| (&*at.id, &*at.label, None, None)).collect(),
            ),
            (
                "settings",
                self.settings
                    .iter()
                    .map(|at| (&*at.id, &*at.label, None, None))
                    .collect(),
            ),
            (
                "welcome",
                self.welcome
                    .iter()
                    .map(|at| (&*at.id, &*at.label, None, None))
                    .collect(),
            ),
            (
                "shortcuts",
                self.shortcuts
                    .iter()
                    .map(|at| (&*at.id, &*at.label, None, Some(&*at.keys)))
                    .collect(),
            ),
            (
                "editorPanels",
                self.editor_panels
                    .iter()
                    .map(|at| (&*at.id, &*at.label, Some(&*at.icon), at.shortcut.as_deref()))
                    .collect(),
            ),
        ];
        for (kind, points) in points {
            check(points.len() <= MOST_POINTS, kind)?;
            let mut ids = HashSet::new();
            for (id, label, icon, keys) in points {
                let is_valid = is_name(id)
                    && ids.insert(id)
                    && is_text(label, LONGEST_LABEL)
                    && icon.is_none_or(is_name)
                    && keys.is_none_or(is_shortcut);
                check(is_valid, &format!("{kind}: {id}"))?;
            }
        }

        // Those that are only listed. Where they work, `Tab` or a letter alone is a shortcut.
        let of_types = self.text_types.iter().map(|point| &point.shortcuts);
        for shortcuts in of_types.chain(self.panels.iter().map(|point| &point.shortcuts)) {
            check(shortcuts.len() <= MOST_POINTS, "shortcuts")?;
            for ShortcutPoint { id, label, keys } in shortcuts {
                let is_valid = is_name(id) && is_text(label, LONGEST_LABEL) && is_chord(keys);
                check(is_valid, &format!("shortcuts: {id}"))?;
            }
        }
        Ok(())
    }
}

/// Words of small letters and digits, with a hyphen between two: `llm-api`. An id is also the name of a folder: `EntryPath` refuses the
/// names that Windows reserves.
pub fn is_name(text: &str) -> bool {
    let is_word = |word: &str| {
        !word.is_empty()
            && word
                .bytes()
                .all(|letter| letter.is_ascii_lowercase() || letter.is_ascii_digit())
    };
    text.len() <= LONGEST_NAME
        && text.starts_with(|letter: char| letter.is_ascii_lowercase())
        && text.split('-').all(is_word)
        && EntryPath::try_from(text.to_string()).is_ok()
}

fn is_text(text: &str, longest: usize) -> bool {
    !text.trim().is_empty() && text.chars().count() <= longest && !text.contains(char::is_control)
}

/// A name and a description that the page can show.
pub fn is_presentation(name: &str, description: &str) -> bool {
    is_text(name, LONGEST_LABEL) && is_text(description, LONGEST_TEXT)
}

/// A path that is the same on every system, of a script or of a stylesheet. Tauri guesses the type of the other files from their first
/// bytes: `photo.png` could be a page, without the policy of the application.
fn is_file(path: &str) -> bool {
    let is_allowed = |letter: char| letter.is_ascii_alphanumeric() || "/._-".contains(letter);
    path.len() <= LONGEST_PATH
        && path.chars().all(is_allowed)
        && EntryPath::try_from(path.to_string()).is_ok()
        && [".js", ".css"].iter().any(|extension| path.ends_with(extension))
}

fn is_sha256(text: &str) -> bool {
    text.len() == 64 && text.bytes().all(|letter| matches!(letter, b'0'..=b'9' | b'a'..=b'f'))
}

/// `Mod-Shift-l`, as `src/components/keys.ts` reads it.
fn is_chord(keys: &str) -> bool {
    let (modifiers, key) = keys
        .rsplit_once('-')
        .map_or((None, keys), |(all, key)| (Some(all), key));
    let is_modifier = |modifier: &str| ["Mod", "Ctrl", "Alt", "Shift"].contains(&modifier);
    (1..=10).contains(&key.len())
        && key.bytes().all(|letter| letter.is_ascii_graphic())
        && modifiers.is_none_or(|all| all.split('-').all(is_modifier))
}

/// In the whole window. With a letter alone, the user could no longer type it.
fn is_shortcut(keys: &str) -> bool {
    is_chord(keys) && ["Mod-", "Ctrl-", "Alt-"].iter().any(|modifier| keys.contains(modifier))
}

/// What a system runs or opens as a page: a document of this type, made in the application and sent to someone, would be a program.
const DANGEROUS: &[&str] = &[
    // Windows
    "application",
    "bat",
    "chm",
    "cmd",
    "com",
    "cpl",
    "dll",
    "exe",
    "gadget",
    "hta",
    "inf",
    "jar",
    "js",
    "jse",
    "lnk",
    "msc",
    "msi",
    "msix",
    "msp",
    "pif",
    "ps1",
    "psm1",
    "reg",
    "scf",
    "scr",
    "sys",
    "url",
    "vb",
    "vbe",
    "vbs",
    "ws",
    "wsf",
    "wsh",
    // macOS and Linux
    "app",
    "appimage",
    "bash",
    "command",
    "csh",
    "deb",
    "desktop",
    "dmg",
    "fish",
    "flatpakref",
    "ksh",
    "pkg",
    "rpm",
    "run",
    "scpt",
    "sh",
    "so",
    "terminal",
    "tool",
    "webloc",
    "workflow",
    "zsh",
    // Languages and pages
    "cjs",
    "css",
    "htm",
    "html",
    "mht",
    "mhtml",
    "mjs",
    "php",
    "pl",
    "py",
    "pyw",
    "rb",
    "shtml",
    "svg",
    "swf",
    "wasm",
    "xht",
    "xhtml",
    "xml",
    "xsl",
    "xslt",
];

pub fn is_extension(text: &str) -> bool {
    let is_allowed = |letter: u8| letter.is_ascii_lowercase() || letter.is_ascii_digit();
    (1..=16).contains(&text.len()) && text.bytes().all(is_allowed) && !DANGEROUS.contains(&text)
}
