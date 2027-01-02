//! How each program is started: its options and its environment. `docs/llm.md` says what each one guarantees.
//!
//! The arguments are constants, on one line and without a quote or a `%`: npm installs the programs for Windows as command
//! files.

use std::ffi::{OsStr, OsString};
use std::fs;
use std::io;
use std::path::Path;

use serde_json::{json, Value};

use super::events::Format;
use super::online::services::SERVICES;
use super::prompt::{self, Guard};
use super::ProviderId;

impl ProviderId {
    /// In the order of the contract: the programs, then the services.
    pub fn all() -> impl Iterator<Item = Self> {
        let programs = [Self::Claude, Self::Codex, Self::Antigravity, Self::Ollama, Self::Custom];
        programs.into_iter().chain(SERVICES.iter().map(|service| service.id))
    }

    /// The name of the program, but for the command of the user.
    pub fn program(self) -> Option<&'static str> {
        match self {
            Self::Claude => Some("claude"),
            Self::Codex => Some("codex"),
            Self::Antigravity => Some("agy"),
            Self::Ollama => Some("ollama"),
            _ => None,
        }
    }

    pub fn format(self) -> Format {
        match self {
            Self::Claude => Format::Claude,
            Self::Codex => Format::Codex,
            Self::Antigravity => Format::Antigravity,
            _ => Format::Text,
        }
    }

    pub fn guard(self) -> Guard {
        match self {
            Self::Codex => Guard::Skills,
            Self::Antigravity => Guard::Paths,
            Self::Ollama => Guard::Media,
            // Claude Code has an option for its own, and a service gives a meaning to no character.
            _ => Guard::None,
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
            Self::Antigravity => &[
                "--input-format",
                "stream-json",
                "--output-format",
                "stream-json",
                "--agent",
                ANTIGRAVITY_AGENT_NAME,
                "--settings",
                ANTIGRAVITY_SETTINGS,
                "--disable-slash-commands",
            ],
            Self::Ollama => &["run", "--nowordwrap", "--hidethinking"],
            _ => &[],
        }
    }

    /// Writes what the program reads in its working folder, which is otherwise empty.
    pub fn prepare(self, folder: &Path) -> io::Result<()> {
        if self == Self::Antigravity {
            fs::create_dir_all(folder.join(ANTIGRAVITY_AGENTS))?;
            let agent = folder
                .join(ANTIGRAVITY_AGENTS)
                .join(format!("{ANTIGRAVITY_AGENT_NAME}.md"));
            fs::write(agent, format!("{ANTIGRAVITY_AGENT}{}\n", prompt::SYSTEM))?;
            fs::write(
                folder.join(ANTIGRAVITY_SETTINGS),
                antigravity_settings(folder).to_string(),
            )?;
        }
        Ok(())
    }

    /// The longest prompt, in bytes.
    pub fn input_limit(self) -> usize {
        match self {
            // At 192,000, it cuts the message, its own first line included, and says nothing: the answer would lose the end.
            Self::Antigravity => 190_000,
            // No model reads as much.
            _ => 8_000_000,
        }
    }

    /// What goes on the standard input for a prompt.
    pub fn input(self, prompt: &str) -> Vec<u8> {
        match self {
            Self::Antigravity => format!("{}\n", json!({ "event": "user", "message": { "content": prompt } })).into(),
            _ => prompt.into(),
        }
    }

    fn constants(self) -> Vec<(OsString, OsString)> {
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
            Self::Antigravity => [("AGY_CLI_DISABLE_AUTO_UPDATE", "true")].map(constant).into(),
            Self::Ollama => [("OLLAMA_NOHISTORY", "1")].map(constant).into(),
            _ => Vec::new(),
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
            Self::Antigravity => &[
                "AGY_ADC_AUTH",
                "AGY_LLM_GATEWAY_*",
                "GEMINI_API_KEY",
                "GOOGLE_*",
                "CLOUDSDK_*",
            ],
            Self::Ollama => &["OLLAMA_*"],
            // The user chose this program and accepted to run it: it works as in a terminal.
            Self::Custom => &["*"],
            // Nothing runs for a service.
            _ => &[],
        }
    }

    /// The whole environment of a program: what it needs of the one of the application, and its constants.
    pub fn environment(self, all: &[(OsString, OsString)], path: OsString) -> Vec<(OsString, OsString)> {
        let names = SYSTEM_VARIABLES.iter().chain(self.variables());
        let needs = |name: &OsStr| {
            name.to_str()
                .is_some_and(|name| names.clone().any(|pattern| matches(pattern, name)))
        };

        let mut constants = self.constants();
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

const ANTIGRAVITY_SETTINGS: &str = "settings.json";
const ANTIGRAVITY_AGENTS: &str = ".agents/agents";
const ANTIGRAVITY_AGENT_NAME: &str = "scribouille";

/// An agent without a tool nor the instructions of the program. Ours follow.
const ANTIGRAVITY_AGENT: &str = "\
---
name: scribouille
description: Rewrites the text of a document
tools: []
excludeDefaultComponents: true
mainAgent: true
subagent: false
commandExecutionPolicy: off
---

";

/// All that a tool can do.
const ANTIGRAVITY_ACTIONS: [&str; 8] = [
    "read_file",
    "write_file",
    "read_url",
    "execute_url",
    "download_url",
    "command",
    "unsandboxed",
    "mcp",
];

/// The settings of the run, which win over those of the user, whose account and model stay.
fn antigravity_settings(folder: &Path) -> Value {
    json!({
        // The agent of the folder is only for a folder that is trusted.
        "trustedWorkspaces": [folder],
        "agentMode": "",
        "toolPermission": "strict",
        "allowNonWorkspaceAccess": false,
        "permissions": { "deny": ANTIGRAVITY_ACTIONS.map(|action| format!("{action}(*)")) },
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn names(provider: ProviderId, all: &[&str]) -> Vec<String> {
        let all: Vec<_> = all
            .iter()
            .map(|name| (OsString::from(name), OsString::from("value")))
            .collect();
        let environment = provider.environment(&all, "/bin".into());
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
            (ProviderId::Antigravity, "GEMINI_API_KEY"),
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
        for argument in ProviderId::all().flat_map(|provider| provider.arguments()) {
            assert!(
                !argument.contains(['"', '%', '\n', '\r', '!', '^', '&', '|', '<', '>']),
                "{argument}"
            );
        }
    }
}
