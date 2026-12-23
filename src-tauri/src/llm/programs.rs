//! How each program is started: its options and its environment. `docs/llm.md` says what each one guarantees.
//!
//! The arguments are constants, on one line and without a quote or a `%`: npm installs the programs for Windows as command
//! files.

use std::ffi::{OsStr, OsString};
use std::fs;
use std::io;
use std::path::Path;

use super::events::Format;
use super::prompt::{self, Guard};
use super::ProviderId;

impl ProviderId {
    /// In the order of the contract.
    pub const ALL: [Self; 5] = [Self::Claude, Self::Codex, Self::Gemini, Self::Ollama, Self::Custom];

    /// The name of the program, but for the command of the user.
    pub fn program(self) -> Option<&'static str> {
        match self {
            Self::Claude => Some("claude"),
            Self::Codex => Some("codex"),
            Self::Gemini => Some("gemini"),
            Self::Ollama => Some("ollama"),
            Self::Custom => None,
        }
    }

    pub fn format(self) -> Format {
        match self {
            Self::Claude => Format::Claude,
            Self::Codex => Format::Codex,
            Self::Gemini => Format::Gemini,
            Self::Ollama | Self::Custom => Format::Text,
        }
    }

    pub fn guard(self) -> Guard {
        match self {
            Self::Codex => Guard::Skills,
            Self::Gemini => Guard::Paths,
            Self::Ollama => Guard::Media,
            // Claude Code has an option for its own.
            Self::Claude | Self::Custom => Guard::None,
        }
    }

    /// The arguments of a run, but for those that are found on the machine: the model of Ollama, the command of the user.
    pub fn arguments(self) -> &'static [&'static str] {
        match self {
            Self::Claude => &[
                "--print",
                "--output-format",
                "stream-json",
                "--verbose",
                "--include-partial-messages",
                "--tools",
                "",
                "--strict-mcp-config",
                "--safe-mode",
                "--disable-slash-commands",
                "--no-session-persistence",
                "--permission-mode",
                "dontAsk",
                "--system-prompt",
                prompt::SYSTEM,
            ],
            Self::Codex => &[
                "exec",
                "--json",
                "--ephemeral",
                "--ignore-user-config",
                "--ignore-rules",
                "--skip-git-repo-check",
                "--sandbox",
                "read-only",
                "--color",
                "never",
                // `--disable` would refuse the features that another version does not know.
                "-c",
                "features.shell_tool=false",
                "-c",
                "features.view_image=false",
                "-c",
                "features.multi_agent=false",
                "-c",
                "features.apps=false",
                "-c",
                "features.plugins=false",
                "-c",
                "features.hooks=false",
                "-c",
                "features.image_generation=false",
                "-c",
                "skills.include_instructions=false",
                "-c",
                "web_search=disabled",
                "-",
            ],
            Self::Gemini => &[
                "--output-format",
                "stream-json",
                "--skip-trust",
                "--approval-mode",
                "default",
                "--extensions",
                "none",
                "--allowed-mcp-server-names",
                "none",
            ],
            Self::Ollama => &["run", "--nowordwrap", "--hidethinking"],
            Self::Custom => &[],
        }
    }

    /// Writes what the program reads in its working folder, which is otherwise empty.
    pub fn prepare(self, folder: &Path) -> io::Result<()> {
        if self == Self::Gemini {
            fs::create_dir(folder.join(".gemini"))?;
            fs::write(folder.join(GEMINI_SETTINGS), GEMINI_SETTINGS_CONTENT)?;
            fs::write(folder.join(GEMINI_SYSTEM), prompt::SYSTEM)?;
        }
        Ok(())
    }

    fn constants(self, folder: &Path) -> Vec<(OsString, OsString)> {
        let constant = |(name, value): (&str, &str)| (name.into(), value.into());
        match self {
            Self::Claude => [
                // Otherwise `@path` in the text adds the file to the prompt.
                ("CLAUDE_CODE_DISABLE_ATTACHMENTS", "1"),
                ("CLAUDE_CODE_DISABLE_AUTO_MEMORY", "1"),
                // No update, no report.
                ("CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC", "1"),
            ]
            .map(constant)
            .into(),
            // No place to run a command nor to read a file, the instructions of a project included.
            Self::Codex => [("CODEX_EXEC_SERVER_URL", "none")].map(constant).into(),
            Self::Gemini => vec![
                constant(("GEMINI_CLI_TRUST_WORKSPACE", "true")),
                ("GEMINI_SYSTEM_MD".into(), folder.join(GEMINI_SYSTEM).into()),
            ],
            Self::Ollama => [("OLLAMA_NOHISTORY", "1")].map(constant).into(),
            Self::Custom => Vec::new(),
        }
    }

    /// The variables that a program gets from the environment of the application: names, and starts of names that end with `*`.
    fn variables(self) -> &'static [&'static str] {
        match self {
            Self::Claude => &[
                "ANTHROPIC_*",
                "CLAUDE_CONFIG_DIR",
                "CLAUDE_CODE_API_KEY_HELPER_TTL_MS",
                "CLAUDE_CODE_CLIENT_*",
                "CLAUDE_CODE_GIT_BASH_PATH",
                "CLAUDE_CODE_OAUTH_*",
                "CLAUDE_CODE_SKIP_*",
                "CLAUDE_CODE_USE_*",
                "CLOUD_ML_REGION",
                "VERTEX_REGION_*",
                "AWS_*",
                "AZURE_*",
                "GOOGLE_*",
                "GCLOUD_PROJECT",
            ],
            Self::Codex => &[
                "CODEX_HOME",
                "CODEX_API_KEY",
                "CODEX_ACCESS_TOKEN",
                "CODEX_CA_CERTIFICATE",
                "OPENAI_API_KEY",
                "OPENAI_BASE_URL",
            ],
            Self::Gemini => &[
                "GEMINI_API_KEY",
                "GEMINI_CLI_HOME",
                "GEMINI_MODEL",
                "GOOGLE_*",
                "CLOUDSDK_*",
                "CLOUD_SHELL",
                "GCLOUD_PROJECT",
            ],
            Self::Ollama => &["OLLAMA_*"],
            // The user chose this program and accepted to run it: it works as in a terminal.
            Self::Custom => &["*"],
        }
    }

    /// The whole environment of a program: what it needs of the one of the application, and its constants.
    pub fn environment(self, all: &[(OsString, OsString)], path: OsString, folder: &Path) -> Vec<(OsString, OsString)> {
        let names = SYSTEM_VARIABLES.iter().chain(self.variables());
        let needs = |name: &OsStr| {
            name.to_str()
                .is_some_and(|name| names.clone().any(|pattern| matches(pattern, name)))
        };

        let mut constants = self.constants(folder);
        constants.push(("PATH".into(), path));
        constants.push(("NO_COLOR".into(), "1".into()));
        let is_constant = |name: &OsStr| constants.iter().any(|(constant, _)| is_same(constant, name));
        let mut variables: Vec<_> = all
            .iter()
            .filter(|(name, _)| needs(name) && !is_constant(name))
            .cloned()
            .collect();
        variables.extend(constants);
        variables
    }
}

/// What any program needs: the folders of the user and of the system, the language, the network, and what the managers of
/// versions of Node.js look at.
const SYSTEM_VARIABLES: [&str; 53] = [
    "HOME",
    "USER",
    "LOGNAME",
    "SHELL",
    "LANG",
    "LANGUAGE",
    "LC_*",
    "TZ",
    "TMPDIR",
    "TEMP",
    "TMP",
    "XDG_*",
    "DBUS_SESSION_BUS_ADDRESS",
    "__CF_USER_TEXT_ENCODING",
    // The network.
    "HTTP_PROXY",
    "HTTPS_PROXY",
    "ALL_PROXY",
    "NO_PROXY",
    "http_proxy",
    "https_proxy",
    "all_proxy",
    "no_proxy",
    "SSL_CERT_FILE",
    "SSL_CERT_DIR",
    "NODE_EXTRA_CA_CERTS",
    "NODE_USE_SYSTEM_CA",
    // The managers of versions.
    "ASDF_*",
    "MISE_*",
    "NODENV_*",
    "VOLTA_HOME",
    "FNM_DIR",
    "PNPM_HOME",
    // Windows.
    "ALLUSERSPROFILE",
    "APPDATA",
    "COMMONPROGRAMFILES",
    "COMMONPROGRAMFILES(X86)",
    "COMPUTERNAME",
    "COMSPEC",
    "HOMEDRIVE",
    "HOMEPATH",
    "LOCALAPPDATA",
    "NUMBER_OF_PROCESSORS",
    "OS",
    "PATHEXT",
    "PROCESSOR_ARCHITECTURE",
    "PROGRAMDATA",
    "PROGRAMFILES",
    "PROGRAMFILES(X86)",
    "SYSTEMDRIVE",
    "SYSTEMROOT",
    "USERNAME",
    "USERPROFILE",
    "WINDIR",
];

/// The names have no case on Windows.
fn is_same(a: &OsStr, b: &OsStr) -> bool {
    if cfg!(windows) {
        a.eq_ignore_ascii_case(b)
    } else {
        a == b
    }
}

fn matches(pattern: &str, name: &str) -> bool {
    match pattern.strip_suffix('*') {
        Some(start) => name
            .get(..start.len())
            .is_some_and(|name| is_same(name.as_ref(), start.as_ref())),
        None => is_same(pattern.as_ref(), name.as_ref()),
    }
}

const GEMINI_SETTINGS: &str = ".gemini/settings.json";
const GEMINI_SYSTEM: &str = ".gemini/system.md";

/// The settings of the working folder win over those of the user, whose account and model stay.
const GEMINI_SETTINGS_CONTENT: &str = r#"{
  "tools": { "core": [], "discoveryCommand": "", "callCommand": "", "sandbox": false },
  "mcp": { "serverCommand": "", "allowed": [] },
  "skills": { "enabled": false },
  "hooksConfig": { "enabled": false },
  "context": {
    "fileName": "no-instructions-for-scribouille",
    "includeDirectoryTree": false,
    "loadMemoryFromIncludeDirectories": false
  },
  "experimental": { "enableAgents": false, "autoMemory": false },
  "general": {
    "enableAutoUpdate": false,
    "enableAutoUpdateNotification": false,
    "checkpointing": { "enabled": false },
    "maxAttempts": 1
  },
  "model": { "skipNextSpeakerCheck": true },
  "ide": { "enabled": false },
  "privacy": { "usageStatisticsEnabled": false },
  "telemetry": { "enabled": false }
}
"#;

#[cfg(test)]
mod tests {
    use super::*;

    fn names(provider: ProviderId, all: &[&str]) -> Vec<String> {
        let all: Vec<_> = all
            .iter()
            .map(|name| (OsString::from(name), OsString::from("value")))
            .collect();
        let environment = provider.environment(&all, "/bin".into(), Path::new("/work"));
        environment
            .iter()
            .map(|(name, _)| name.to_string_lossy().into_owned())
            .collect()
    }

    #[test]
    fn llm_a_program_gets_only_its_own_variables() {
        let all = [
            "HOME",
            "LC_ALL",
            "PATH",
            "ANTHROPIC_API_KEY",
            "OPENAI_API_KEY",
            "GEMINI_API_KEY",
            "GITHUB_TOKEN",
            "OLLAMA_HOST",
        ];
        for (provider, own) in [
            (ProviderId::Claude, "ANTHROPIC_API_KEY"),
            (ProviderId::Codex, "OPENAI_API_KEY"),
            (ProviderId::Gemini, "GEMINI_API_KEY"),
            (ProviderId::Ollama, "OLLAMA_HOST"),
        ] {
            let names = names(provider, &all);
            assert_eq!(names[..3], ["HOME", "LC_ALL", own], "{provider:?}");
            assert_eq!(names.iter().filter(|name| *name == "PATH").count(), 1, "{provider:?}");
            assert!(!names.iter().any(|name| name == "GITHUB_TOKEN"), "{provider:?}");
        }
        assert!(names(ProviderId::Custom, &all)
            .iter()
            .any(|name| name == "GITHUB_TOKEN"));
    }

    #[test]
    fn llm_a_constant_wins_over_the_environment() {
        let names = names(ProviderId::Ollama, &["OLLAMA_NOHISTORY", "NO_COLOR", "PATH"]);
        assert_eq!(names, ["OLLAMA_NOHISTORY", "PATH", "NO_COLOR"]);
    }

    #[test]
    fn llm_the_arguments_can_go_through_a_command_file() {
        for argument in ProviderId::ALL.iter().flat_map(|provider| provider.arguments()) {
            assert!(
                !argument.contains(['"', '%', '\n', '\r', '!', '^', '&', '|', '<', '>']),
                "{argument}"
            );
        }
    }

    #[test]
    fn llm_the_settings_of_gemini_are_json() {
        let settings: serde_json::Value = serde_json::from_str(GEMINI_SETTINGS_CONTENT).expect("JSON");
        assert_eq!(settings["tools"]["core"], serde_json::json!([]));
    }
}
