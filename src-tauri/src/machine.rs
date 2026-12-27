//! Where the programs are: those of the LLMs, and git.
//!
//! An application started from the Finder, the Dock or a menu does not have the `PATH` of the terminal, where these programs are
//! installed. Asking the shell of the user for it would run their configuration: slow, and free to ask a question or to open
//! something. So the application only looks for files, in the folders of its own `PATH`, then in those where the installers of
//! these programs, of Node.js and of Git put them.

use std::env;
use std::ffi::OsString;
use std::fs;
use std::path::{Path, PathBuf};
#[cfg(not(windows))]
use std::{cmp::Reverse, ffi::OsStr};

/// The folders of the programs, in order, and the environment of the application.
pub struct Machine {
    pub folders: Vec<PathBuf>,
    pub variables: Vec<(OsString, OsString)>,
}

impl Machine {
    pub fn current() -> Self {
        let variables: Vec<_> = env::vars_os().collect();
        // A relative folder would depend on the working folder.
        let path = env::var_os("PATH").unwrap_or_default();
        let mut folders: Vec<PathBuf> = env::split_paths(&path).filter(|folder| folder.is_absolute()).collect();
        for folder in known_folders() {
            if folder.is_absolute() && !folders.contains(&folder) {
                folders.push(folder);
            }
        }
        Self { folders, variables }
    }

    /// The program of this name, as an absolute path.
    pub fn find(&self, name: &str) -> Option<PathBuf> {
        self.find_all(name).next()
    }

    /// Every program of this name, the one to use first.
    pub fn find_all<'a>(&'a self, name: &'a str) -> impl Iterator<Item = PathBuf> + 'a {
        self.folders.iter().filter_map(move |folder| {
            // npm installs a program for Windows as `name.cmd`, next to a `name` for the other shells.
            let names = if cfg!(windows) {
                vec![format!("{name}.exe"), format!("{name}.cmd")]
            } else {
                vec![name.into()]
            };
            names.iter().map(|name| folder.join(name)).find(|path| is_program(path))
        })
    }

    /// The path to keep for a program that the user chose. The panel of macOS gives the target of a link: for Homebrew, a path with
    /// the version, that the next update removes. The link of the same name to the same file outlives it.
    pub fn lasting_path(&self, program: PathBuf) -> PathBuf {
        let link = || {
            let (name, file) = (program.file_name()?, fs::canonicalize(&program).ok()?);
            let mut links = self.folders.iter().map(|folder| folder.join(name));
            links.find(|link| {
                *link != program && is_program(link) && fs::canonicalize(link).is_ok_and(|path| path == file)
            })
        };
        link().unwrap_or(program)
    }

    /// The `PATH` of a program: many are scripts that need `node`, which is next to them or in one of the folders.
    pub fn path_for(&self, program: &Path) -> OsString {
        let own = program.parent().map(Path::to_owned);
        let folders = own.into_iter().chain(self.folders.iter().cloned());
        // A folder whose name has the separator cannot be in a `PATH`.
        env::join_paths(folders.filter(|folder| env::join_paths([folder]).is_ok())).unwrap_or_default()
    }
}

/// Whether this is a file that the system can start by its absolute path.
#[cfg(unix)]
pub fn is_program(path: &Path) -> bool {
    use std::os::unix::fs::PermissionsExt;
    path.is_absolute() && fs::metadata(path).is_ok_and(|file| file.is_file() && file.permissions().mode() & 0o111 != 0)
}

/// Whether this is a file that the system can start by its absolute path. `.cmd` and `.bat` go through `cmd.exe`: the standard
/// library then escapes the arguments, and refuses to start when it cannot.
#[cfg(not(unix))]
pub fn is_program(path: &Path) -> bool {
    let extension = path.extension().unwrap_or_default().to_string_lossy().to_lowercase();
    path.is_absolute() && ["exe", "com", "cmd", "bat"].contains(&extension.as_str()) && path.is_file()
}

fn variable(name: &str) -> Option<PathBuf> {
    env::var_os(name).filter(|value| !value.is_empty()).map(PathBuf::from)
}

#[cfg(windows)]
fn known_folders() -> Vec<PathBuf> {
    let mut folders = Vec::new();
    let mut add = |base: &str, folder: &str| folders.extend(variable(base).map(|base| base.join(folder)));
    add("USERPROFILE", r".local\bin");
    add("APPDATA", "npm");
    add("LOCALAPPDATA", r"agy\bin");
    add("LOCALAPPDATA", r"Programs\Ollama");
    add("LOCALAPPDATA", r"Microsoft\WinGet\Links");
    add("LOCALAPPDATA", r"Volta\bin");
    add("LOCALAPPDATA", "pnpm");
    add("USERPROFILE", r"scoop\shims");
    add("USERPROFILE", r".bun\bin");
    add("NVM_SYMLINK", "");
    add("ProgramFiles", "nodejs");
    add("ProgramFiles", "Ollama");
    add("ProgramFiles", r"Git\cmd");
    add("LOCALAPPDATA", r"Programs\Git\cmd");
    folders
}

#[cfg(not(windows))]
fn known_folders() -> Vec<PathBuf> {
    let mut folders = Vec::new();
    if let Some(home) = variable("HOME") {
        folders.extend([".local/bin", ".claude/local", "bin"].map(|folder| home.join(folder)));
        folders.extend(npm_prefix(&home).map(|prefix| prefix.join("bin")));
        folders
            .extend([".npm-global/bin", ".npm-packages/bin", ".bun/bin", ".volta/bin"].map(|folder| home.join(folder)));
        folders.extend([".asdf/shims", ".local/share/mise/shims", ".nodenv/shims"].map(|folder| home.join(folder)));
        folders.extend(["Library/pnpm", ".local/share/pnpm"].map(|folder| home.join(folder)));

        // The versions of Node.js of nvm and of fnm, each with the programs that npm installed for it. The last one first.
        folders.extend(versions(&home.join(".nvm/versions/node"), "bin"));
        for fnm in [".local/share/fnm", "Library/Application Support/fnm", ".fnm"] {
            folders.extend(versions(&home.join(fnm).join("node-versions"), "installation/bin"));
        }
        folders.push(home.join(".cargo/bin"));
    }
    folders.extend(
        [
            "/opt/homebrew/bin",
            "/usr/local/bin",
            "/home/linuxbrew/.linuxbrew/bin",
            "/opt/local/bin",
            "/snap/bin",
            "/usr/bin",
            "/bin",
        ]
        .map(PathBuf::from),
    );
    if cfg!(target_os = "macos") {
        folders.push("/Applications/Ollama.app/Contents/Resources".into());
    }
    folders
}

/// The folder where npm installs the programs, when the user chose another one: `prefix` of `~/.npmrc`.
#[cfg(not(windows))]
fn npm_prefix(home: &Path) -> Option<PathBuf> {
    let settings = fs::read_to_string(home.join(".npmrc")).ok()?;
    settings.lines().find_map(|line| {
        let (key, value) = line.split_once('=')?;
        let value = value.trim().trim_matches(['"', '\'']);
        let in_home = ["~/", "${HOME}/", "$HOME/"]
            .iter()
            .find_map(|start| value.strip_prefix(start));
        (key.trim() == "prefix").then(|| in_home.map_or_else(|| value.into(), |folder| home.join(folder)))
    })
}

/// A folder inside each version of a folder of versions (`v22.1.0`), the last version first.
#[cfg(not(windows))]
fn versions(folder: &Path, inside: &str) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(folder) else {
        return Vec::new();
    };
    let mut versions: Vec<_> = entries.flatten().map(|entry| entry.path()).collect();
    versions.sort_by_cached_key(|path| Reverse(version(path.file_name().unwrap_or_default())));
    versions.into_iter().map(|path| path.join(inside)).collect()
}

#[cfg(not(windows))]
fn version(name: &OsStr) -> Vec<u32> {
    let name = name.to_string_lossy();
    name.trim_start_matches('v')
        .split('.')
        .map(|part| part.parse().unwrap_or(0))
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    #[cfg(not(windows))]
    fn llm_1_finds_the_programs_of_the_versions_of_node_the_last_one_first() {
        let home = tempfile::tempdir().expect("a folder");
        for name in ["v9.11.2", "v22.1.0", "v22.10.0"] {
            fs::create_dir_all(home.path().join(name).join("bin")).expect("a version");
        }
        let names: Vec<_> = versions(home.path(), "bin")
            .iter()
            .map(|path| path.strip_prefix(home.path()).expect("inside").to_owned())
            .collect();
        assert_eq!(names, ["v22.10.0/bin", "v22.1.0/bin", "v9.11.2/bin"].map(PathBuf::from));
        assert!(versions(&home.path().join("missing"), "bin").is_empty());
    }

    #[test]
    #[cfg(not(windows))]
    fn llm_1_follows_the_folder_that_the_user_gave_to_npm() {
        let home = tempfile::tempdir().expect("a folder");
        assert_eq!(npm_prefix(home.path()), None);
        for (line, prefix) in [
            ("prefix=/opt/npm", PathBuf::from("/opt/npm")),
            ("prefix = ~/.npm", home.path().join(".npm")),
            ("prefix=\"${HOME}/tools\"", home.path().join("tools")),
        ] {
            fs::write(home.path().join(".npmrc"), format!("save-exact=true\n{line}\n")).expect("a file");
            assert_eq!(npm_prefix(home.path()), Some(prefix));
        }
    }

    #[test]
    fn llm_1_ignores_a_file_that_is_not_a_program() {
        let folder = tempfile::tempdir().expect("a folder");
        let machine = Machine {
            folders: vec![folder.path().into()],
            variables: Vec::new(),
        };
        fs::write(folder.path().join("claude"), "").expect("a file");
        fs::create_dir(folder.path().join("codex")).expect("a folder");
        assert_eq!(machine.find("claude"), None);
        assert_eq!(machine.find("codex"), None);
    }

    #[test]
    #[cfg(unix)]
    fn set_2_a_program_of_homebrew_keeps_the_path_that_its_updates_do_not_change() {
        use std::os::unix::fs::{symlink, PermissionsExt};
        let folder = crate::testing::TemporaryFolder::new();
        let at = |path: &str| folder.path().join(path);
        for path in ["Cellar/llm/0.27/bin", "bin", "other"] {
            fs::create_dir_all(at(path)).expect("a folder");
        }
        for path in ["Cellar/llm/0.27/bin/llm", "other/llm"] {
            fs::write(at(path), "").expect("a file");
            fs::set_permissions(at(path), fs::Permissions::from_mode(0o755)).expect("a program");
        }
        symlink("../Cellar/llm/0.27/bin/llm", at("bin/llm")).expect("a link");
        let machine = Machine {
            folders: vec![at("missing"), at("other"), at("bin")],
            variables: Vec::new(),
        };
        assert_eq!(machine.lasting_path(at("Cellar/llm/0.27/bin/llm")), at("bin/llm"));
        // Another program of the same name, one that has no link, one that is not there.
        for path in ["other/llm", "bin/llm-2", "Cellar/llm/0.28/bin/llm"] {
            assert_eq!(machine.lasting_path(at(path)), at(path));
        }
    }

    #[test]
    #[cfg(windows)]
    fn set_2_a_program_of_windows_is_known_by_its_extension() {
        let folder = tempfile::tempdir().expect("a folder");
        for (name, expected) in [
            ("a.exe", true),
            ("a.CMD", true),
            ("a.bat", true),
            ("a.txt", false),
            ("a.ps1", false),
            ("a", false),
        ] {
            let path = folder.path().join(name);
            fs::write(&path, "").expect("a file");
            assert_eq!(is_program(&path), expected, "{name}");
        }
    }
}
