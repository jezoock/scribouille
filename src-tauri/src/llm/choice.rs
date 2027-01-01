//! What the user chose for the reviews: the program, and a command of their own. They are in `settings.json`, but they are of this domain: when
//! it sleeps, the page can neither read nor change them.

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Runtime};

use super::ProviderId;
use crate::error::{Error, Result};
use crate::machine::{self, Machine};
use crate::projects;
use crate::settings::{self, visible};

/// A program chosen by the user, that gets the text on its standard input. Run without a shell.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct CustomCommand {
    pub program: String,
    pub arguments: Vec<String>,
}

#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[cfg_attr(test, ts(rename = "LlmChoice"))]
#[serde(rename_all = "camelCase")]
pub struct Choice {
    /// The LLM to use. Null until the user chooses one.
    pub provider: Option<ProviderId>,
    /// Changed by `llm_choose_command` only.
    pub custom_command: Option<CustomCommand>,
}

pub fn choice<R: Runtime>(app: &AppHandle<R>) -> Result<Choice> {
    let file = settings::load(app)?;
    Ok(Choice {
        provider: file.preferences.provider,
        custom_command: file.custom_command,
    })
}

pub fn choose<R: Runtime>(app: &AppHandle<R>, provider: ProviderId) -> Result<()> {
    settings::update(app, |file| file.preferences.provider = Some(provider))
}

/// What the question about the custom command can show entirely on a small screen: this many lines of this many characters.
const QUESTION_LINES: usize = 20;
const QUESTION_LINE: usize = 60;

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
    let store = settings::store(app)?;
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
    settings::update(app, |file| {
        file.custom_command = Some(command.clone());
        file.preferences.provider = Some(ProviderId::Custom);
    })?;
    Ok(Some(command))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::{Preferences, Theme};
    use crate::testing::Computer;
    use crate::watch::lock;
    use std::fs;
    use std::path::PathBuf;

    #[test]
    fn llm_7_a_choice_is_kept_beside_the_preferences_of_the_page() {
        let computer = Computer::new();
        let app = computer.app();
        assert_eq!(choice(app), Ok(Choice::default()));
        choose(app, ProviderId::Ollama).expect("written");
        let dark = Preferences {
            theme: Theme::Dark,
            ..Preferences::default()
        };
        settings::write(app, dark.clone()).expect("written");
        choose(app, ProviderId::Claude).expect("written");
        assert_eq!(choice(app).expect("the choice").provider, Some(ProviderId::Claude));
        assert_eq!(settings::read(app).expect("the settings").preferences, dark);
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
    fn llm_8_the_command_is_kept_once_the_user_has_chosen_the_program_and_accepted_the_whole() {
        let computer = Computer::new();
        let app = computer.app();
        let dark = Preferences {
            theme: Theme::Dark,
            ..Preferences::default()
        };
        settings::write(app, dark.clone()).expect("written");
        let path = program(&computer, "mon llm");
        let shown = path.to_str().expect("UTF-8");
        let arguments = strings(&["--quiet", "a \"b\" $c", "", " d  e "]);

        computer.choose_file(None);
        assert_eq!(choose_command(app, arguments.clone()), Ok(None));
        assert!(computer.questions().is_empty());
        computer.choose_file(Some(&path));
        computer.refuse();
        assert_eq!(choose_command(app, arguments.clone()), Ok(None));
        assert_eq!(choice(app), Ok(Choice::default()));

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
        assert_eq!(
            choice(app),
            Ok(Choice {
                provider: Some(ProviderId::Custom),
                custom_command: Some(command),
            })
        );
        assert_eq!(settings::read(app).expect("the settings").preferences, dark);

        // Another one takes its place, without any argument.
        computer.questions();
        computer.choose_file(Some(&path));
        choose_command(app, vec![]).expect("accepted");
        assert!(computer.questions().concat().contains("\n\nSans argument.\n\n"));
        let command = choice(app).expect("the choice").custom_command.expect("a command");
        assert!(command.arguments.is_empty());
    }

    #[test]
    fn llm_8_the_question_folds_the_long_lines() {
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
    fn llm_8_what_cannot_be_shown_entirely_is_refused_before_any_dialog() {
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
        assert_eq!(choice(computer.app()), Ok(Choice::default()));
    }

    #[test]
    fn llm_8_a_file_that_is_not_a_program_is_refused() {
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
    fn llm_8_a_second_call_opens_nothing_while_the_user_is_asked() {
        let computer = Computer::new();
        let store = settings::store(computer.app()).expect("the settings");
        let asking = lock(&store.asking);
        assert_eq!(choose_command(computer.app(), vec![]), Ok(None));
        drop(asking);
        computer.choose_file(None);
        assert_eq!(choose_command(computer.app(), vec![]), Ok(None));
    }

    #[test]
    fn llm_8_a_command_replaces_settings_that_cannot_be_read_and_keeps_a_copy() {
        let computer = Computer::new();
        fs::create_dir(computer.config()).expect("a folder");
        fs::write(computer.config().join("settings.json"), "{").expect("written");
        computer.choose_file(Some(&program(&computer, "llm")));
        assert!(choose_command(computer.app(), vec![]).expect("accepted").is_some());
        assert!(choice(computer.app()).expect("the choice").custom_command.is_some());
        assert_eq!(
            fs::read(computer.config().join("settings.backup-1.json")).expect("a copy"),
            b"{"
        );
    }
}
