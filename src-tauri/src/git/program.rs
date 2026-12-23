//! The `git` of the machine: where it is, how it is run, and what its failures mean.

use std::env;
use std::ffi::{OsStr, OsString};
use std::io::ErrorKind;
use std::ops::ControlFlow;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;

use crate::error::{Error, Result};
use crate::machine::{self, Machine};
use crate::process::{self, End, Pipe, Program};
use crate::watch::lock;

/// The first version with `git merge-tree --write-tree`: October 2022.
const NEEDED: (u32, u32) = (2, 38);
/// Without a sign of life. For the network, the user may be in the window of a helper, looking for a password.
const NETWORK_TIME: Duration = Duration::from_secs(5 * 60);
/// Git says nothing while it reads the files of a big project.
const DISK_TIME: Duration = Duration::from_secs(10 * 60);

/// The variables of git that are about the user and the machine: names, and starts of names that end with `*`. The others could point
/// to another repository.
const VARIABLES: &[&str] = &[
    "GIT_ASKPASS",
    "GIT_AUTHOR_NAME",
    "GIT_AUTHOR_EMAIL",
    "GIT_COMMITTER_NAME",
    "GIT_COMMITTER_EMAIL",
    "GIT_CONFIG_GLOBAL",
    "GIT_CONFIG_NOSYSTEM",
    "GIT_CONFIG_SYSTEM",
    "GIT_EXEC_PATH",
    "GIT_HTTP_*",
    "GIT_PROXY_SSL_*",
    // `GIT_SSH`, `GIT_SSH_COMMAND` and `GIT_SSL_CAINFO` among them.
    "GIT_SS*",
];

/// What wins over every configuration, the one of the user included.
const OPTIONS: &[&str] = &[
    // Nothing of the folder runs.
    "core.fsmonitor=false",
    "core.hooksPath=/dev/null",
    "core.protectHFS=true",
    "core.protectNTFS=true",
    // The bytes of a document stay the same, unless the repository itself says otherwise in its `.gitattributes`.
    "core.attributesFile=/dev/null",
    "core.autocrlf=false",
    "core.eol=lf",
    "core.safecrlf=false",
    "i18n.commitEncoding=UTF-8",
    "merge.default=text",
    "merge.directoryRenames=false",
    "merge.renormalize=false",
    // What is committed is on the disk after a power cut.
    "core.fsync=committed,reference",
    "core.fsyncMethod=batch",
    // Nothing goes on in the background.
    "fetch.recurseSubmodules=false",
    "gc.auto=0",
    "maintenance.auto=false",
    "submodule.recurse=false",
    // A connection that stalls ends, without a limit for the window of a helper.
    "http.lowSpeedLimit=1",
    "http.lowSpeedTime=60",
    // Of no use for one user and one branch.
    "core.splitIndex=false",
    "core.untrackedCache=false",
    "fetch.writeCommitGraph=false",
    "index.sparse=false",
    "init.defaultBranch=main",
    "init.defaultObjectFormat=sha1",
    "log.showSignature=false",
    "push.followTags=false",
    "push.gpgSign=false",
    "push.recurseSubmodules=no",
    "status.showStash=false",
    "advice.detachedHead=false",
    "core.longpaths=true",
    "core.commitGraph=true",
];

/// Whether what git does is to end: the page or the project is gone.
pub type IsStopped = Arc<dyn Fn() -> bool + Send + Sync>;

#[derive(Clone)]
pub struct Git {
    path: PathBuf,
    variables: Vec<(OsString, OsString)>,
    is_stopped: IsStopped,
}

impl Git {
    /// The first `git` of the machine that is recent enough. `protocols` are the only ones it may use, whatever an address or a
    /// configuration says: `https:ssh`.
    ///
    /// `known` is the one of the last time: its version is not asked again.
    pub fn find(
        machine: &Machine,
        protocols: &str,
        is_stopped: IsStopped,
        known: &Mutex<Option<PathBuf>>,
    ) -> Result<Self> {
        let last = lock(known).clone().filter(|path| machine::is_program(path));
        if let Some(path) = last {
            let variables = environment(machine, &path, protocols);
            return Ok(Self {
                path,
                variables,
                is_stopped,
            });
        }
        let mut outdated = None;
        for path in machine.find_all("git") {
            // A command file would need a shell.
            let is_command_file = path
                .extension()
                .is_some_and(|extension| extension.eq_ignore_ascii_case("cmd"));
            let Some(path) = behind_stub(path, Path::new("/")).filter(|_| !is_command_file) else {
                continue;
            };
            let variables = environment(machine, &path, protocols);
            let is_stopped = is_stopped.clone();
            let git = Self {
                path,
                variables,
                is_stopped,
            };
            let Some(version) = git.version() else { continue };
            if number(&version) >= NEEDED {
                *lock(known) = Some(git.path.clone());
                return Ok(git);
            }
            outdated = outdated.or(Some(version));
        }
        Err(match outdated {
            Some(version) => Error::GitTooOld { version },
            None => Error::GitUnavailable,
        })
    }

    /// `2.43.0`, `2.39.5` of Apple, `2.47.1.windows.1`…
    fn version(&self) -> Option<String> {
        let output = self.command(["version"], &env::temp_dir()).output().ok()?;
        let text = output.text();
        Some(text.strip_prefix("git version ")?.split_whitespace().next()?.into())
    }

    /// Ends with an error once the work is to end.
    pub fn check(&self) -> Result<()> {
        if (self.is_stopped)() {
            return Err(Error::ProjectNotOpen);
        }
        Ok(())
    }

    #[cfg(test)]
    pub fn path(&self) -> &Path {
        &self.path
    }

    /// The value of a variable that git gets.
    pub fn variable(&self, name: &str) -> Option<&OsStr> {
        let mut variables = self.variables.iter();
        variables
            .find(|(other, _)| other == name)
            .map(|(_, value)| value.as_os_str())
    }

    /// How git runs `ssh`: as the user set it, but never with a question in a terminal that nobody sees. An address of `https` may use it
    /// too, with `url.….insteadOf`.
    fn ssh_command(&self) -> Result<String> {
        let variable = |name| {
            self.variable(name)
                .map(|value| value.to_string_lossy().into_owned())
                .filter(|value| !value.is_empty())
        };
        let of_user = || -> Result<Option<String>> {
            // Without a repository: only the user is asked.
            let folder = env::temp_dir();
            let command = self.command(["config", "--get", "core.sshCommand"], &folder);
            let output = command
                .variable("GIT_DIR", folder.join("scribouille-none"))
                .any_output()?;
            Ok(Some(output.text()).filter(|command| !command.is_empty()))
        };
        let quoted = |program: String| format!("'{}'", program.replace('\'', r"'\''"));
        let command = match variable("GIT_SSH_COMMAND") {
            Some(command) => command,
            None => of_user()?
                .or_else(|| variable("GIT_SSH").map(quoted))
                .unwrap_or_else(|| "ssh".into()),
        };
        let options = if command.to_lowercase().contains("plink") {
            "-batch"
        } else {
            "-o BatchMode=yes -o ConnectTimeout=30 -o ServerAliveInterval=15 -o ServerAliveCountMax=4"
        };
        Ok(format!("{command} {options}"))
    }

    pub fn command<'a, A: Into<OsString>>(
        &'a self,
        arguments: impl IntoIterator<Item = A>,
        folder: &Path,
    ) -> Command<'a> {
        Command {
            git: self,
            arguments: arguments.into_iter().map(Into::into).collect(),
            variables: Vec::new(),
            folder: folder.into(),
            input: Vec::new(),
        }
    }
}

/// On macOS, `/usr/bin/git` opens an installer when the developer tools are missing. The program it stands for is in one of three
/// places: used directly, nothing can open. `root` is `/`, but in the tests.
fn behind_stub(path: PathBuf, root: &Path) -> Option<PathBuf> {
    if !cfg!(target_os = "macos") || path != root.join("usr/bin/git") {
        return Some(path);
    }
    let tools = [
        // The one that the user chose with `xcode-select`.
        "var/db/xcode_select_link",
        "Library/Developer/CommandLineTools",
        "Applications/Xcode.app/Contents/Developer",
    ];
    let mut programs = tools.iter().map(|tools| root.join(tools).join("usr/bin/git"));
    programs.find(|program| machine::is_program(program))
}

fn number(version: &str) -> (u32, u32) {
    let mut parts = version.split('.').map(|part| part.parse().unwrap_or(0));
    (parts.next().unwrap_or(0), parts.next().unwrap_or(0))
}

/// The one of the application, as in a terminal: the helpers that ask for a password need the session of the user.
fn environment(machine: &Machine, program: &Path, protocols: &str) -> Vec<(OsString, OsString)> {
    let is_kept = |name: &OsStr| {
        let name = name.to_string_lossy().to_uppercase();
        let is_ours = VARIABLES.iter().any(|kept| match kept.strip_suffix('*') {
            Some(start) => name.starts_with(start),
            None => name == *kept,
        });
        !matches!(name.as_str(), "PATH" | "LANGUAGE" | "LC_ALL") && (is_ours || !name.starts_with("GIT_"))
    };
    let kept = machine.variables.iter().filter(|(name, _)| is_kept(name)).cloned();
    let constants = [
        // Its messages are read.
        ("LC_ALL", "C".into()),
        ("GIT_ALLOW_PROTOCOL", protocols.into()),
        ("GIT_ATTR_NOSYSTEM", "1".into()),
        // Nobody sees the terminal.
        ("GIT_TERMINAL_PROMPT", "0".into()),
        ("PATH", machine.path_for(program)),
    ];
    kept.chain(constants.map(|(name, value)| (name.into(), value)))
        .collect()
}

/// One run of git.
pub struct Command<'a> {
    git: &'a Git,
    arguments: Vec<OsString>,
    variables: Vec<(OsString, OsString)>,
    folder: PathBuf,
    input: Vec<u8>,
}

#[derive(Debug)]
pub struct Output {
    /// None: ended by the system.
    pub code: Option<i32>,
    pub bytes: Vec<u8>,
    pub errors: String,
}

impl Output {
    pub fn text(&self) -> String {
        String::from_utf8_lossy(&self.bytes).trim_end().into()
    }

    /// The texts of an output that ends each one with a zero.
    pub fn parts(&self) -> impl Iterator<Item = String> + '_ {
        let bytes = self.bytes.strip_suffix(&[0]).unwrap_or(&self.bytes);
        let parts = bytes.split(|byte| *byte == 0);
        parts
            .filter(|_| !self.bytes.is_empty())
            .map(|part| String::from_utf8_lossy(part).into_owned())
    }

    fn check(self) -> Result<Self> {
        match self.code {
            Some(0) => Ok(self),
            _ => Err(self.failure()),
        }
    }

    pub fn failure(&self) -> Error {
        Error::GitFailed {
            detail: reason(&self.errors),
        }
    }
}

impl Command<'_> {
    pub fn variable(mut self, name: &str, value: impl Into<OsString>) -> Self {
        self.variables.push((name.into(), value.into()));
        self
    }

    pub fn input(mut self, input: impl Into<Vec<u8>>) -> Self {
        self.input = input.into();
        self
    }

    /// Runs it to its end, and fails when it does.
    pub fn output(self) -> Result<Output> {
        self.any_output()?.check()
    }

    /// Runs it to its end, whatever its status. It is short, and changes the repository: it is not stopped in the middle.
    pub fn any_output(self) -> Result<Output> {
        self.git.check()?;
        self.run(&|| false, DISK_TIME, &mut |_| {})
    }

    /// Runs it with the network, whatever its status. `progress` gets a percentage. It ends when the page or the project is gone.
    pub fn network(self, progress: &mut dyn FnMut(u8)) -> Result<Output> {
        let is_stopped = self.git.is_stopped.clone();
        self.git.check()?;
        let ssh = self.git.ssh_command()?;
        let mut line = Vec::new();
        let mut last = None;
        let command = self.variable("GIT_SSH_COMMAND", ssh);
        command.run(&*is_stopped, NETWORK_TIME, &mut |bytes| {
            for byte in bytes {
                if !matches!(byte, b'\r' | b'\n') {
                    line.push(*byte);
                    continue;
                }
                let percent = percentage(&String::from_utf8_lossy(&line));
                line.clear();
                if percent > last {
                    last = percent;
                    percent.into_iter().for_each(&mut *progress);
                }
            }
        })
    }

    fn run(self, is_stopped: &dyn Fn() -> bool, idle: Duration, errors: &mut dyn FnMut(&[u8])) -> Result<Output> {
        let options = OPTIONS.iter().flat_map(|option| ["-c", option]).map(OsString::from);
        let mut variables = self.git.variables.clone();
        variables.retain(|(name, _)| !self.variables.iter().any(|(other, _)| other == name));
        variables.extend(self.variables);
        let program = Program {
            path: self.git.path.clone(),
            arguments: options.chain(self.arguments).collect(),
            variables,
            folder: self.folder,
            input: self.input,
            is_tool: true,
        };
        let mut bytes = Vec::new();
        let run = process::run(program, is_stopped, idle, &mut |pipe, piece| {
            match pipe {
                Pipe::Output => bytes.extend_from_slice(piece),
                Pipe::Errors => errors(piece),
            }
            ControlFlow::Continue(())
        });
        match run {
            Ok((End::Exited(status), errors)) => Ok(Output {
                code: status.and_then(|status| status.code()),
                bytes,
                errors,
            }),
            Ok((End::Stopped, _)) => Err(Error::ProjectNotOpen),
            Ok((End::TimedOut, _)) => Err(Error::GitOffline),
            Err(error) if error.kind() == ErrorKind::NotFound => Err(Error::GitUnavailable),
            Err(error) => Err(Error::GitFailed {
                detail: error.to_string(),
            }),
        }
    }
}

/// How far a transfer is, from a line such as `Receiving objects:  45% (9/20)`. The end of a reception is the work of this machine.
fn percentage(line: &str) -> Option<u8> {
    let (step, rest) = line.rsplit_once(": ")?;
    let percent: u8 = rest.trim_start().split_once('%')?.0.parse().ok()?;
    match step {
        "Receiving objects" => Some(percent / 10 * 9),
        "Resolving deltas" => Some(90 + percent / 10),
        "Writing objects" => Some(percent),
        _ => None,
    }
}

/// The line that says why git failed, without an account that an address may have.
pub fn reason(errors: &str) -> String {
    let lines = || errors.lines().map(str::trim).filter(|line| !line.is_empty());
    let starts = ["remote: error: ", "remote: fatal: ", "fatal: ", "error: "];
    let said = starts
        .iter()
        .find_map(|start| lines().find_map(|line| line.strip_prefix(start)));
    let line = said.or_else(|| lines().next_back()).unwrap_or("git");
    let words = line.split(' ').map(|word| match word.split_once("://") {
        Some((scheme, rest)) => {
            let host = rest.find('/').unwrap_or(rest.len());
            let account = rest[..host].rfind('@').map_or(0, |at| at + 1);
            format!("{scheme}://{}", &rest[account..])
        }
        None => word.into(),
    });
    let line = words.collect::<Vec<_>>().join(" ");
    line.chars()
        .filter(|character| !character.is_control())
        .take(300)
        .collect()
}

/// Why git could not talk to the repository.
pub fn network_failure(errors: &str) -> Error {
    let lower = errors.to_lowercase();
    let says = |texts: &[&str]| texts.iter().any(|text| lower.contains(text));
    if says(&[
        "terminal prompts disabled",
        "could not read username",
        "could not read password",
    ]) {
        Error::GitSignedOut
    } else if says(&[
        "authentication failed",
        "returned error: 401",
        "returned error: 403",
        "returned error: 404",
        "not found",
        "permission denied",
        "permission to",
        "access denied",
        "access rights",
        "host key verification failed",
    ]) {
        // GitHub says of a repository that it does not exist when this account may not see it.
        Error::GitAccessDenied
    } else if says(&[
        "could not resolve",
        "failed to connect",
        "couldn't connect",
        "could not connect",
        "connection",
        "unreachable",
        "no route to host",
        "timed out",
        "too slow",
        "hung up",
        "early eof",
        "unexpected disconnect",
        "unable to access",
    ]) {
        Error::GitOffline
    } else {
        Error::GitFailed { detail: reason(errors) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_version_is_compared_by_its_numbers() {
        assert!(number("2.43.0") >= NEEDED);
        assert!(number("2.47.1.windows.1") >= NEEDED);
        assert!(number("3.0.0-rc1") >= NEEDED);
        assert!(number("2.34.1") < NEEDED);
        assert!(number("2.9.5") < NEEDED);
        assert!(number("") < NEEDED);
    }

    #[test]
    fn a_failure_of_the_network_has_a_kind() {
        for (errors, expected) in [
            (
                "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
                Error::GitSignedOut,
            ),
            (
                "remote: Permission to a/b.git denied to moi.\nfatal: unable to access 'https://github.com/a/b.git/': The requested URL returned error: 403",
                Error::GitAccessDenied,
            ),
            (
                "remote: Repository not found.\nfatal: repository 'https://github.com/a/b.git/' not found",
                Error::GitAccessDenied,
            ),
            (
                "git@github.com: Permission denied (publickey).\nfatal: Could not read from remote repository.",
                Error::GitAccessDenied,
            ),
            (
                "fatal: unable to access 'https://github.com/a/b.git/': Could not resolve host: github.com",
                Error::GitOffline,
            ),
            (
                "ssh: connect to host github.com port 22: Connection timed out\nfatal: Could not read from remote repository.",
                Error::GitOffline,
            ),
            ("fatal: bad object", Error::GitFailed { detail: "bad object".into() }),
        ] {
            assert_eq!(network_failure(errors), expected, "{errors}");
        }
    }

    #[test]
    fn a_reason_is_one_line_without_an_account() {
        assert_eq!(
            reason("warning: slow\nfatal: unable to access 'https://moi:jeton@github.com/a/b.git/': no\n"),
            "unable to access 'https://github.com/a/b.git/': no"
        );
        assert_eq!(
            reason("To https://github.com/a/b\nremote: error: GH006: Protected branch update failed for refs/heads/main.\nerror: failed to push some refs"),
            "GH006: Protected branch update failed for refs/heads/main."
        );
        assert_eq!(reason(""), "git");
    }

    #[test]
    fn the_progress_is_the_one_of_the_transfer() {
        assert_eq!(percentage("Receiving objects:  50% (10/20), 1.2 MiB"), Some(45));
        assert_eq!(percentage("Resolving deltas: 100% (3/3), done."), Some(100));
        assert_eq!(percentage("Writing objects:   7% (1/14)"), Some(7));
        assert_eq!(percentage("remote: Counting objects: 100% (5/5), done."), None);
        assert_eq!(percentage("fatal: no"), None);
    }

    #[cfg(target_os = "macos")]
    #[test]
    fn the_stub_of_macos_is_never_run() {
        let root = tempfile::tempdir().expect("a folder");
        let stub = root.path().join("usr/bin/git");
        assert_eq!(behind_stub(stub.clone(), root.path()), None);
        let tools = root.path().join("Library/Developer/CommandLineTools/usr/bin");
        std::fs::create_dir_all(&tools).expect("the tools");
        std::fs::copy("/usr/bin/true", tools.join("git")).expect("a program");
        assert_eq!(behind_stub(stub, root.path()), Some(tools.join("git")));
        let other = root.path().join("opt/homebrew/bin/git");
        assert_eq!(behind_stub(other.clone(), root.path()), Some(other));
    }
}
