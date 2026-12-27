//! What the user reads when a program fails: the line that says why, without what is private.

use std::ffi::OsString;

use serde_json::Value;

use super::answer::Plain;
use super::ProviderId;

const LENGTH: usize = 300;

/// The words of a line that says why a program failed, among the warnings and the traces of the code.
const REASONS: [&str; 20] = [
    "api key",
    "authenticat",
    "connect",
    "credential",
    "denied",
    "error",
    "exceeded",
    "fail",
    "fatal",
    "invalid",
    "limit",
    "log in",
    "logged",
    "login",
    "network",
    "not found",
    "not support",
    "quota",
    "sign in",
    "unauthorized",
];

/// The names of the variables whose value is a secret.
const SECRETS: [&str; 8] = [
    "AUTH",
    "CREDENTIAL",
    "HEADERS",
    "KEY",
    "PASS",
    "PROXY",
    "SECRET",
    "TOKEN",
];

/// The useful line of a standard error.
pub fn reason(errors: &str) -> Option<&str> {
    let lines = || {
        errors.lines().map(str::trim).filter(|line| {
            let is_trace = line.starts_with("at ") || line.starts_with("Node.js v") || line.starts_with("file://");
            line.contains(char::is_alphabetic) && !is_trace
        })
    };
    let says_why = |line: &&str| {
        let line = line.to_lowercase();
        !line.starts_with("warn") && REASONS.iter().any(|reason| line.contains(reason))
    };
    lines().rfind(says_why).or_else(|| lines().next_back())
}

/// Whether a program failed because it has no account to use: the user never signed in, or has to do it again.
pub fn is_signed_out(provider: ProviderId, message: &str) -> bool {
    match provider {
        // "Not logged in · Please run /login", also after a key that is not valid.
        ProviderId::Claude => message.contains("run /login"),
        // "Not logged in. Run `codex login`…", "… Please log out and sign in again."
        ProviderId::Codex => ["codex login", "sign in again"]
            .iter()
            .any(|text| message.contains(text)),
        // "authentication failed or timed out", or "authentication required. Run 'agy' to log in, then retry."
        ProviderId::Antigravity => ["authentication failed", "authentication required"]
            .iter()
            .any(|text| message.contains(text)),
        ProviderId::Ollama | ProviderId::Custom => false,
    }
}

/// A message of a program, on one short line, without the secrets of the environment nor the name of the user.
pub fn tidy(message: &str, variables: &[(OsString, OsString)]) -> String {
    let message = Plain::default().push(message);
    let mut message = inside(&message)
        .unwrap_or(message)
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");

    for (name, value) in variables {
        let (Some(name), Some(value)) = (name.to_str(), value.to_str()) else {
            continue;
        };
        let name = name.to_ascii_uppercase();
        if matches!(name.as_str(), "HOME" | "USERPROFILE") && value.len() > 1 {
            message = message.replace(value, "~");
        } else if value.len() >= 6 && SECRETS.iter().any(|secret| name.contains(secret)) {
            message = message.replace(value, "…");
        }
    }
    let message = without_tokens(&message);
    match message.char_indices().nth(LENGTH) {
        Some((end, _)) => format!("{}…", message[..end].trim_end()),
        None => message,
    }
}

/// The message inside the answer of a server, when it is all there is.
fn inside(message: &str) -> Option<String> {
    let value: Value = serde_json::from_str(message.trim()).ok()?;
    ["/error/message", "/message", "/detail", "/error"]
        .iter()
        .find_map(|path| value.pointer(path)?.as_str())
        .map(str::to_owned)
}

/// Removes what looks like a key, that a program may have read in its own files.
fn without_tokens(message: &str) -> String {
    let is_part = |char: char| char.is_ascii_alphanumeric() || "-_+=*".contains(char);
    let is_token = |word: &str| {
        let is_known = ["sk-", "AIza", "eyJ", "gh", "ya29"]
            .iter()
            .any(|start| word.starts_with(start))
            && word.len() >= 16;
        is_known
            || (word.len() >= 32
                && word.contains(|c: char| c.is_ascii_digit())
                && word.contains(|c: char| c.is_ascii_alphabetic()))
    };
    let mut tidied = String::with_capacity(message.len());
    let mut rest = message;
    while let Some(start) = rest.find(is_part) {
        let end = rest[start..]
            .find(|char| !is_part(char))
            .map_or(rest.len(), |length| start + length);
        tidied.push_str(&rest[..start]);
        tidied.push_str(if is_token(&rest[start..end]) {
            "…"
        } else {
            &rest[start..end]
        });
        rest = &rest[end..];
    }
    tidied + rest
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn llm_5_finds_the_line_that_says_why() {
        for (errors, line) in [
            (
                "Not logged in. Run `codex login` or set CODEX_API_KEY.\n",
                "Not logged in. Run `codex login` or set CODEX_API_KEY.",
            ),
            (
                "Warning: beta\n\nError: quota exceeded\n    at run (file:///a.js:1:2)\n\nNode.js v22.1.0\n",
                "Error: quota exceeded",
            ),
            (
                "Error: could not connect to ollama server\nsee the documentation\n",
                "Error: could not connect to ollama server",
            ),
            ("one\ntwo\n  ^^^\n", "two"),
        ] {
            assert_eq!(reason(errors), Some(line));
        }
        assert_eq!(reason(" \n---\n"), None);
    }

    #[test]
    fn llm_5_a_detail_has_no_secret() {
        let variables = [
            ("HOME", "/home/marie"),
            ("ANTHROPIC_API_KEY", "a-secret"),
            ("https_proxy", "http://marie:word@proxy:80"),
            ("LANG", "fr_FR.UTF-8"),
        ]
        .map(|(name, value)| (name.into(), value.into()));
        let tidy = |message: &str| tidy(message, &variables);

        assert_eq!(
            tidy("\u{1b}[31mInvalid key a-secret\u{1b}[0m in\n /home/marie/.claude"),
            "Invalid key … in ~/.claude"
        );
        assert_eq!(tidy("no answer from http://marie:word@proxy:80"), "no answer from …");
        assert_eq!(tidy("Incorrect key: sk-proj-0123456789abcdef."), "Incorrect key: ….");
        assert_eq!(
            tidy(r#"{"error":{"code":429,"message":"Quota exceeded"}}"#),
            "Quota exceeded"
        );
        assert_eq!(
            tidy("L’accès a été refusé : le modèle n’existe pas."),
            "L’accès a été refusé : le modèle n’existe pas."
        );
        assert_eq!(tidy(&"é".repeat(1000)).chars().count(), LENGTH + 1);
    }
}
