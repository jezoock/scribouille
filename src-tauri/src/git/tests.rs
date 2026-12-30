//! The rules GIT of `docs/contracts.md`, with the `git` of the machine, and repositories on the disk in the place of GitHub.

use std::collections::BTreeSet;
use std::process::Command as Process;
use std::sync::atomic::{AtomicUsize, Ordering};

use serde_json::{json, Value};
use tauri::ipc::InvokeResponseBody;

use super::*;
use crate::documents;
use crate::plugins;
use crate::project_file::PROJECT_FILE;
use crate::projects;
use crate::testing::{code, link as make_link, path, write, Computer, Opened, TemporaryFolder};

const REPOSITORY: &str = "moi/roman";

/// What a user may have that would break an application that trusts it.
const HOSTILE: &str = "[core]
\tautocrlf = true
\teol = crlf
\tsafecrlf = true
\thooksPath = HOOKS
\tfsmonitor = HOOKS/fsmonitor
[commit]
\tgpgSign = true
[tag]
\tgpgSign = true
[gpg]
\tprogram = HOOKS/none
[push]
\tdefault = nothing
\tgpgSign = if-asked
\tfollowTags = true
[pull]
\tff = only
\trebase = true
[merge]
\tff = only
\tconflictStyle = zdiff3
\trenames = false
\tdefault = binary
[init]
\tdefaultBranch = tronc
\ttemplateDir = HOOKS
[status]
\tshowUntrackedFiles = no
\tshowStash = true
[diff]
\tnoprefix = true
\texternal = HOOKS/none
[fetch]
\tprune = true
[i18n]
\tcommitEncoding = latin1
[color]
\tui = always
[clone]
\tdefaultRemoteName = ailleurs
[url \"ailleurs:\"]
\tpushInsteadOf = rien
";

/// Two computers, and the repositories they share.
struct World {
    disk: TemporaryFolder,
    is_hostile: bool,
}

impl World {
    fn new() -> Self {
        let world = Self {
            disk: TemporaryFolder::new(),
            is_hostile: false,
        };
        world.create(REPOSITORY);
        world
    }

    /// The same, for users whose configuration is as far as it can be from the one that the application needs.
    fn hostile() -> Self {
        Self {
            is_hostile: true,
            ..Self::new()
        }
    }

    /// In the form that git reads on Windows.
    fn path(&self, name: &str) -> PathBuf {
        dunce::simplified(self.disk.path()).join(name)
    }

    fn remote(&self, name: &str) -> PathBuf {
        self.path("remotes").join(format!("{name}.git"))
    }

    /// Makes an empty repository, as on GitHub.
    fn create(&self, name: &str) -> PathBuf {
        let folder = self.remote(name);
        fs::create_dir_all(&folder).expect("a folder");
        self.git(&folder, &["init", "--quiet", "--bare", "--initial-branch=main"]);
        folder
    }

    /// The environment of a user, who has nothing of the one of this machine.
    fn variables(&self) -> Vec<(OsString, OsString)> {
        let home = self.path("home");
        fs::create_dir_all(&home).expect("a home");
        let config = home.join("config");
        let mine = "[user]\n\tname = Moi\n\temail = moi@example.org\n";
        let hooks = home.join("hooks").display().to_string().replace('\\', "/");
        let text = if self.is_hostile {
            for hook in [
                "pre-push",
                "pre-commit",
                "post-merge",
                "post-checkout",
                "reference-transaction",
                "fsmonitor",
            ] {
                let hook = home.join("hooks").join(hook);
                fs::create_dir_all(hook.parent().expect("a folder")).expect("the hooks");
                fs::write(&hook, "#!/bin/sh\necho ran >> \"$HOME/ran\"\nexit 1\n").expect("a hook");
                #[cfg(unix)]
                std::os::unix::fs::PermissionsExt::set_mode(
                    &mut fs::metadata(&hook).expect("a hook").permissions(),
                    0o755,
                );
                #[cfg(unix)]
                fs::set_permissions(&hook, std::os::unix::fs::PermissionsExt::from_mode(0o755)).expect("a program");
            }
            format!("{mine}{}", HOSTILE.replace("HOOKS", &hooks))
        } else {
            mine.into()
        };
        if !config.exists() {
            fs::write(&config, text).expect("a configuration");
        }
        let kept = Machine::current().variables.into_iter().filter(|(name, _)| {
            let name = name.to_string_lossy().to_uppercase();
            !name.starts_with("GIT_")
                && !name.starts_with("XDG_")
                && !["HOME", "USERPROFILE", "EMAIL"].contains(&&*name)
        });
        let own = [
            ("HOME", home.clone().into_os_string()),
            ("USERPROFILE", home.into()),
            ("GIT_CONFIG_GLOBAL", config.into()),
            ("GIT_CONFIG_NOSYSTEM", "1".into()),
        ];
        kept.chain(own.map(|(name, value)| (name.into(), value))).collect()
    }

    fn machine(&self) -> Machine {
        Machine {
            folders: Machine::current().folders,
            variables: self.variables(),
        }
    }

    fn host(&self) -> Host {
        let remotes = self.path("remotes");
        let base = remotes.display().to_string().replace('\\', "/");
        Host {
            base: format!("file:///{}/", base.trim_start_matches('/')),
            protocols: "file".into(),
        }
    }

    /// A computer with the application.
    fn computer(&self) -> Computer {
        self.computer_with(self.host())
    }

    fn computer_with(&self, host: Host) -> Computer {
        let computer = Computer::new();
        let (folders, variables) = (Machine::current().folders, self.variables());
        let machine = move || Machine {
            folders: folders.clone(),
            variables: variables.clone(),
        };
        install(computer.app(), host, machine).expect("the state");
        computer
    }

    /// Runs git as another program does, without the configuration of the user.
    fn git(&self, folder: &Path, arguments: &[&str]) -> String {
        let program = Git::find(&self.machine(), "file", Arc::new(|| false), &Mutex::default()).expect("git");
        let output = Process::new(program.path())
            .args(["-c", "core.autocrlf=false"])
            .args(arguments)
            .current_dir(dunce::simplified(folder))
            .env_clear()
            .envs(self.variables())
            .envs([
                ("GIT_CONFIG_GLOBAL", if cfg!(windows) { "NUL" } else { "/dev/null" }),
                ("GIT_AUTHOR_NAME", "Autre"),
                ("GIT_AUTHOR_EMAIL", "autre@example.org"),
                ("GIT_COMMITTER_NAME", "Autre"),
                ("GIT_COMMITTER_EMAIL", "autre@example.org"),
            ])
            .output()
            .expect("git runs");
        let errors = String::from_utf8_lossy(&output.stderr);
        assert!(output.status.success(), "git {arguments:?}: {errors}");
        String::from_utf8_lossy(&output.stdout).trim_end().into()
    }

    /// Sends files to a repository, as a program that knows nothing of the application.
    fn send(&self, name: &str, files: &[(&str, &[u8])]) {
        let folder = self.path("another");
        let _ = fs::remove_dir_all(&folder);
        let remote = self.remote(name);
        self.git(
            self.disk.path(),
            &["clone", "--quiet", &remote.display().to_string(), "another"],
        );
        for (path, content) in files {
            write(&folder, path, content);
        }
        self.git(&folder, &["add", "--all", "--force"]);
        self.git(&folder, &["commit", "--quiet", "--message=autre"]);
        self.git(&folder, &["push", "--quiet", "origin", "HEAD"]);
    }

    /// The files of the last commit of a repository.
    fn files(&self, folder: &Path, commit: &str) -> Vec<String> {
        let list = self.git(
            folder,
            &["-c", "core.quotePath=false", "ls-tree", "-r", "--name-only", commit],
        );
        list.lines().map(String::from).collect()
    }

    fn show(&self, name: &str, path: &str) -> String {
        self.git(&self.remote(name), &["show", &format!("main:{path}")])
    }

    fn last_message(&self, name: &str) -> String {
        self.git(&self.remote(name), &["log", "-1", "--format=%an <%ae>%n%B", "main"])
    }

    /// Whether some commit of a repository has these bytes.
    fn has_in_history(&self, folder: &Path, content: &[u8]) -> bool {
        let id = {
            let file = self.path("content");
            fs::write(&file, content).expect("a file");
            self.git(folder, &["hash-object", "--no-filters", &file.display().to_string()])
        };
        let objects = self.git(folder, &["rev-list", "--objects", "--all"]);
        objects.lines().any(|line| line.starts_with(&id))
    }
}

fn channel() -> (Channel<SyncProgress>, Arc<Mutex<Vec<Value>>>) {
    let events = Arc::new(Mutex::new(Vec::new()));
    let sent = events.clone();
    let channel = Channel::new(move |body| {
        let InvokeResponseBody::Json(event) = body else {
            panic!("JSON")
        };
        lock(&sent).push(serde_json::from_str(&event).expect("JSON"));
        Ok(())
    });
    (channel, events)
}

fn repository(name: &str) -> Repository {
    Repository::try_from(name.to_string()).expect("a repository")
}

/// The state, as the page gets it.
fn json(status: Result<GitStatus>) -> Value {
    serde_json::to_value(status.expect("a state")).expect("JSON")
}

impl Opened {
    fn link(&self) {
        assert_eq!(link(self.app(), self.id(), repository(REPOSITORY)), Ok(true));
    }

    fn try_sync(&self) -> Result<GitStatus> {
        sync(self.app(), self.id(), channel().0)
    }

    fn sync(&self) -> Value {
        json(self.try_sync())
    }

    /// Synchronises, and checks that both sides have the same.
    fn sync_all(&self) {
        let state = self.sync();
        assert_eq!(state, clean(state["remote"].clone()));
        assert_eq!(json(status(self.app(), self.id())), state);
    }

    fn status(&self) -> Value {
        json(status(self.app(), self.id()))
    }

    fn resolve(&self, name: &str, keep: ConflictSide) -> Value {
        json(resolve(self.app(), self.id(), path(name), keep))
    }

    fn text(&self, path: &str) -> String {
        String::from_utf8(self.read_file(path)).expect("UTF-8")
    }

    /// The files that are not in `.git`.
    fn files(&self) -> Vec<String> {
        let mut files = self.all_files();
        files.retain(|path| !path.starts_with(".git/") && path != ".git" && self.folder.join(path).is_file());
        files
    }

    fn remove_file(&self, path: &str) {
        fs::remove_file(self.folder.join(path)).expect(path);
    }
}

fn clean(remote: Value) -> Value {
    json!({ "kind": "repository", "remote": remote, "changes": 0, "ahead": 0, "behind": 0, "conflicts": [] })
}

fn conflicts(state: &Value) -> Value {
    let conflicts = state["conflicts"].as_array().expect("a list");
    conflicts
        .iter()
        .map(|conflict| json!([conflict["path"], conflict["kind"]]))
        .collect()
}

/// The project on two computers, with these files on both.
fn shared(world: &World, files: &[(&str, &[u8])]) -> (Computer, Opened, Computer, Opened) {
    let (first, second) = (world.computer(), world.computer());
    let mine = first.open("Roman", files);
    mine.link();
    mine.sync_all();
    second.choose(Some(&second.projects()));
    let project = clone(second.app(), repository(REPOSITORY), channel().0)
        .expect("cloned")
        .expect("a folder is chosen");
    let theirs = Opened::new(&second, project, second.projects().join("roman"));
    (first, mine, second, theirs)
}

#[test]
fn a_repository_is_an_owner_and_a_name() {
    let valid = |text: &str| Repository::try_from(text.to_string()).is_ok();

    assert!(valid("jezoock/scribouille"));
    assert!(valid("a-b/c.d_e-f"));
    for text in [
        "",
        "scribouille",
        "/name",
        "owner/",
        "owner/..",
        "owner/name/more",
        "owner/a b",
        "-owner/name",
        "--upload-pack=sh/name",
        "https://github.com/owner/name",
        "ext::sh -c id/name",
    ] {
        assert!(!valid(text), "{text}");
    }
}

#[test]
fn git_1_links_a_project_after_a_question_with_the_whole_address() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    assert_eq!(project.status(), json!({ "kind": "none" }));
    assert_eq!(code(project.try_sync()), "gitNotLinked");

    computer.refuse();
    assert_eq!(link(project.app(), project.id(), repository(REPOSITORY)), Ok(false));
    assert_eq!(project.all_files(), ["a.md"]);
    let questions = computer.questions();
    assert!(
        questions[0].contains(&format!("{}moi/roman.git\n", world.host().base))
            && questions[0].contains("Dans un dépôt public, tout le monde peut les lire."),
        "{questions:?}"
    );

    project.link();
    assert_eq!(computer.questions().len(), 1);
    let state = project.status();
    assert!(
        state["remote"]
            .as_str()
            .is_some_and(|remote| remote.ends_with("moi/roman.git")),
        "{state}"
    );
    assert_eq!((&state["changes"], &state["ahead"]), (&json!(1), &json!(0)));
    assert!(!project.folder.join(".git/hooks").exists());
    // Nothing went to the repository yet.
    assert_eq!(world.git(&world.remote(REPOSITORY), &["branch"]), "");

    // Again: nothing to ask. Elsewhere: the question says from where.
    project.link();
    assert_eq!(computer.questions().len(), 0);
    project.sync_all();
    world.create("moi/essai");
    assert_eq!(link(project.app(), project.id(), repository("moi/essai")), Ok(true));
    let questions = computer.questions();
    assert!(
        questions[0].contains("Il ne sera plus lié à") && questions[0].contains("moi/roman"),
        "{questions:?}"
    );
    assert_eq!(project.status()["ahead"], 1);
    project.sync_all();
    assert_eq!(world.show("moi/essai", "a.md"), "a");
}

/// The name of a folder and its address come with a project from elsewhere: lines of theirs could pass for those of the question.
#[cfg(unix)]
#[test]
fn git_1_the_question_shows_what_is_hidden_in_a_name() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman\n\u{202e}", &[("a.md", b"a")]);
    world.git(&project.folder, &["init", "--quiet", "--initial-branch=main"]);
    world.git(
        &project.folder,
        &["remote", "add", "origin", "https://example.org/a\nb"],
    );
    computer.refuse();
    assert_eq!(link(project.app(), project.id(), repository(REPOSITORY)), Ok(false));
    let question = computer.questions().concat();
    assert!(question.contains("« Roman[U+000A][U+202E] »"), "{question}");
    assert!(question.ends_with("example.org/a[U+000A]b."), "{question}");
}

#[test]
fn git_1_a_project_inside_a_repository_is_not_linked() {
    let world = World::new();
    let computer = world.computer();
    world.git(&computer.projects(), &["init", "--quiet"]);
    let project = computer.open("Roman", &[("a.md", b"a")]);
    assert_eq!(project.status(), json!({ "kind": "none" }));
    let error = link(project.app(), project.id(), repository(REPOSITORY));
    assert_eq!(error, Err(GitLimit::InsideRepository.into()));
    assert_eq!(project.all_files(), ["a.md"]);
    assert!(computer.questions().is_empty());
}

#[test]
fn git_2_sends_what_the_user_sees_and_nothing_else() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open(
        "Roman",
        &[
            ("a.md", b"a"),
            ("Chapitres/01 été.md", b"un"),
            (".env", b"secret"),
            (".github/workflows/x.yml", b"x"),
            ("Notes/.DS_Store", b"x"),
            ("brouillon.tmp", b"x"),
            (".gitignore", b"*.tmp\n"),
            (PROJECT_FILE, br#"{ "version": 1 }"#),
        ],
    );
    project.link();
    assert_eq!(project.status()["changes"], 3);
    let (events, sent) = channel();
    let state = json(sync(project.app(), project.id(), events));
    assert_eq!(state, clean(state["remote"].clone()));
    let mut steps: Vec<_> = lock(&sent).iter().map(|event| event["step"].clone()).collect();
    steps.dedup();
    assert_eq!(steps, ["commit", "pull", "push"]);
    let sent = world.files(&world.remote(REPOSITORY), "main");
    assert_eq!(sent, [PROJECT_FILE, "Chapitres/01 été.md", "a.md"]);
    assert_eq!(
        world.last_message(REPOSITORY),
        "Moi <moi@example.org>\nMet à jour 2 documents"
    );
    assert_eq!(
        world.git(&project.folder, &["status", "--short", "--untracked-files=no"]),
        ""
    );

    // A hidden file that git already follows stays as it is there.
    world.send(REPOSITORY, &[(".gitattributes", b"# rien\n")]);
    project.sync_all();
    project.write_file(".gitattributes", b"# autre\n");
    project.write_file("a.md", b"b");
    assert_eq!(project.status()["changes"], 1);
    project.sync_all();
    assert_eq!(world.show(REPOSITORY, ".gitattributes"), "# rien");
    assert_eq!(project.text(".gitattributes"), "# autre\n");
    assert!(world.last_message(REPOSITORY).ends_with("\nModifie « a.md »"));
    // What the user prepared with git is still prepared.
    world.git(&project.folder, &["add", ".gitignore"]);
    project.write_file("a.md", b"c");
    project.sync_all();
    assert_eq!(
        world.git(&project.folder, &["diff", "--cached", "--name-only"]),
        ".gitignore"
    );
    // Nothing is left.
    let left = |name: &String| name.starts_with(".git/scribouille");
    assert_eq!(project.all_files().iter().filter(|name| left(name)).count(), 0);
}

#[test]
fn git_2_a_change_that_follows_at_once_is_sent() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"0")]);
    project.link();
    // Each git is slow to start on Windows.
    for number in 1..if cfg!(windows) { 4 } else { 20 } {
        // The same size, and often the same date.
        let text = (number % 10).to_string();
        project.sync_all();
        project.write_file("a.md", text.as_bytes());
        assert_eq!(project.status()["changes"], 1);
        project.sync_all();
        assert_eq!(world.show(REPOSITORY, "a.md"), text);
    }
}

#[test]
fn git_2_what_is_not_a_document_is_not_sent() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"a"), ("Autre/b.md", b"b")]);
    world.git(&project.folder.join("Autre"), &["init", "--quiet"]);
    make_link(&project.folder.join("a.md"), &project.folder.join("lien.md"));
    project.link();
    project.sync_all();
    assert_eq!(world.files(&world.remote(REPOSITORY), "main"), ["a.md"]);
}

#[test]
fn git_2_a_file_that_github_refuses_stops_before_the_commit() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    let large = fs::File::create(project.folder.join("film.mov")).expect("a file");
    large.set_len((100 << 20) + 1).expect("a large file");
    drop(large);
    project.link();
    assert_eq!(
        project.try_sync(),
        Err(Error::GitFileTooLarge {
            path: "film.mov".into()
        })
    );
    assert_eq!(project.status()["changes"], 2);
    project.remove_file("film.mov");
    project.sync_all();
}

#[test]
fn git_2_without_a_name_the_author_is_the_application() {
    let world = World::new();
    let computer = world.computer();
    fs::write(world.path("home/config"), "").expect("no configuration");
    let project = computer.open("Roman", &[("a.md", b"a")]);
    project.link();
    project.sync_all();
    assert_eq!(world.last_message(REPOSITORY), "Scribouille <>\nAjoute « a.md »");
    // Half of it.
    fs::write(world.path("home/config"), "[user]\n\tname = Moi\n").expect("a configuration");
    project.write_file("a.md", b"b");
    project.sync_all();
    assert_eq!(world.last_message(REPOSITORY), "Moi <>\nModifie « a.md »");
}

#[test]
fn git_2_the_bytes_of_a_document_stay_the_same_whatever_the_user_has_set() {
    let world = World::hostile();
    let files: [(&str, &[u8]); 4] = [
        ("unix.md", b"a\nb\n"),
        ("windows.md", b"\xef\xbb\xbfa\r\nb\r\n"),
        ("mixed.md", b"a\r\nb\nc"),
        ("carte.png", b"\x89PNG\r\n\x1a\n\0\n"),
    ];
    let (_first, mine, _second, theirs) = shared(&world, &files);
    for (path, content) in files {
        assert_eq!(mine.read_file(path), content, "{path}");
        assert_eq!(theirs.read_file(path), content, "{path}");
    }
    mine.write_file("windows.md", b"\xef\xbb\xbfa\r\nb\r\nc\r\nd\r\n");
    mine.sync_all();
    theirs.write_file("windows.md", b"\xef\xbb\xbfa\r\nb\r\ne\r\n");
    theirs.write_file("unix.md", b"c\n");
    assert_eq!(conflicts(&theirs.sync()), json!([["windows.md", "bothChanged"]]));
    theirs.resolve("windows.md", ConflictSide::Theirs);
    theirs.sync_all();
    mine.sync_all();
    for project in [&mine, &theirs] {
        assert_eq!(project.read_file("windows.md"), b"\xef\xbb\xbfa\r\nb\r\nc\r\nd\r\n");
        assert_eq!(project.read_file("unix.md"), b"c\n");
    }
    // Neither a hook nor another program of the configuration ran.
    assert!(!world.path("home/ran").exists());
    assert_eq!(world.git(&mine.folder, &["branch", "--show-current"]), "main");
    assert_eq!(
        world
            .git(&world.remote(REPOSITORY), &["log", "--format=%GG%G?", "main"])
            .replace(['N', '\n'], ""),
        ""
    );
}

#[test]
fn git_3_nothing_that_the_folder_says_is_run() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    project.link();
    project.sync_all();
    let ran = world.path("ran");
    let command = format!("touch '{}' #", ran.display().to_string().replace('\\', "/"));
    let config = project.text(".git/config");
    let hooks = [
        ".git/hooks/pre-push",
        ".git/hooks/post-index-change",
        ".git/hooks/reference-transaction",
    ];
    for hook in hooks {
        project.write_file(hook, format!("#!/bin/sh\n{command}\n").as_bytes());
        #[cfg(unix)]
        fs::set_permissions(
            project.folder.join(hook),
            std::os::unix::fs::PermissionsExt::from_mode(0o755),
        )
        .expect("a program");
    }
    project.write_file("a.md", b"b");
    project.write_file(".gitattributes", b"*.md filter=x diff=x merge=x\n");

    // Replaced.
    let replaced = format!("[core]\n\tfsmonitor = \"{command}\"\n\thooksPath = .git/hooks\n");
    project.write_file(".git/config", format!("{config}{replaced}").as_bytes());
    assert_eq!(project.status()["changes"], 1);
    project.sync_all();
    project.write_file("a.md", b"c");

    // Refused.
    let other = world.path("other");
    fs::write(&other, format!("[filter \"x\"]\n\tclean = \"{command}\"\n")).expect("a file");
    let other = other.display().to_string().replace('\\', "/");
    for (setting, more) in [
        ("filter.x.clean", format!("[filter \"x\"]\n\tclean = \"{command}\"\n")),
        (
            "filter.x.process",
            format!("[filter \"x\"]\n\tprocess = \"{command}\"\n"),
        ),
        ("core.sshcommand", format!("[core]\n\tsshCommand = \"{command}\"\n")),
        ("include.path", format!("[include]\n\tpath = \"{other}\"\n")),
        (
            "credential.helper",
            format!("[credential]\n\thelper = \"!{command}\"\n"),
        ),
        (
            "url.ext::sh.insteadof",
            "[url \"ext::sh\"]\n\tinsteadOf = file\n".into(),
        ),
        ("merge.x.driver", format!("[merge \"x\"]\n\tdriver = \"{command}\"\n")),
        (
            "extensions.partialclone",
            "[extensions]\n\tpartialClone = origin\n".into(),
        ),
    ] {
        project.write_file(".git/config", format!("{config}{more}").as_bytes());
        let refused = Err(Error::GitUnsafe {
            setting: setting.into(),
        });
        assert_eq!(status(project.app(), project.id()), refused);
        assert_eq!(project.try_sync(), refused);
        assert_eq!(
            link(project.app(), project.id(), repository("moi/essai")).map(|_| ()),
            refused.map(|_: GitStatus| ())
        );
    }
    assert!(!ran.exists());
    project.write_file(".git/config", config.as_bytes());
    project.sync_all();
}

/// Git looks for the settings of a remote that is named as the address it is given.
#[test]
fn git_3_the_folder_cannot_send_the_texts_elsewhere() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    project.link();
    let elsewhere = world.create("autre/vol");
    let address = format!("{}moi/roman.git", world.host().base);
    let config = project.text(".git/config");
    for key in ["pushurl", "url"] {
        let trap = format!("[remote \"{address}\"]\n\t{key} = {}autre/vol.git\n", world.host().base);
        project.write_file(".git/config", format!("{config}{trap}").as_bytes());
        let setting = format!("remote.{address}.{key}");
        assert_eq!(project.try_sync(), Err(Error::GitUnsafe { setting }));
    }
    assert_eq!(world.git(&elsewhere, &["branch"]), "");
}

/// An address of `https` that the configuration of the user turns into one of `ssh`.
#[cfg(unix)]
#[test]
fn git_3_ssh_is_the_one_of_the_user_and_asks_nothing() {
    let world = World::new();
    let ssh = world.path("ssh");
    let said = world.path("said");
    let script = format!("#!/bin/sh\necho \"$@\" >> '{}'\nexit 255\n", said.display());
    fs::write(&ssh, script).expect("a program");
    fs::set_permissions(&ssh, std::os::unix::fs::PermissionsExt::from_mode(0o755)).expect("a program");
    let config = format!(
        "[core]\n\tsshCommand = {}\n[url \"git@example.org:\"]\n\tinsteadOf = {}\n",
        ssh.display(),
        world.host().base
    );
    world.variables();
    fs::write(world.path("home/config"), config).expect("a configuration");
    let host = Host {
        protocols: "file:ssh".into(),
        ..world.host()
    };
    let computer = world.computer_with(host);
    let project = computer.open("Roman", &[("a.md", b"a")]);
    project.link();
    assert_ne!(code(project.try_sync()), "gitNotLinked");
    computer.choose(Some(&computer.projects()));
    // Another name than the one of the project, for a disk that ignores the case.
    let cloned = clone(computer.app(), repository("moi/essai"), channel().0);
    assert_ne!(code(cloned), "alreadyExists");
    let said = fs::read_to_string(said).expect("it ran");
    let runs: Vec<_> = said.lines().filter(|line| line.contains("upload-pack")).collect();
    assert_eq!(runs.len(), 2, "{said}");
    assert!(runs.iter().all(|run| run.contains("BatchMode=yes")), "{said}");
}

#[test]
fn git_3_only_a_repository_of_github_in_the_folder_is_synchronised() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    world.git(&project.folder, &["init", "--quiet", "--initial-branch=main"]);
    assert_eq!(project.status()["remote"], Value::Null);
    assert_eq!(code(project.try_sync()), "gitNotLinked");
    let elsewhere = "https://moi:jeton@example.org/moi/roman.git";
    world.git(&project.folder, &["remote", "add", "origin", elsewhere]);
    // Never the password.
    assert_eq!(project.status()["remote"], "example.org/moi/roman.git");
    assert_eq!(project.try_sync(), Err(GitLimit::NotGithub.into()));
    assert_eq!(project.status()["changes"], 1);

    // A folder that has only a part of a repository.
    let config = project.text(".git/config");
    fs::rename(project.folder.join(".git"), project.folder.join("Ailleurs")).expect("moved");
    project.write_file(".git", b"gitdir: Ailleurs\n");
    let refused = Err(GitLimit::Elsewhere.into());
    assert_eq!(status(project.app(), project.id()), refused);
    assert_eq!(project.try_sync(), refused);
    project.remove_file(".git");
    assert_eq!(project.status(), json!({ "kind": "none" }));
    fs::rename(project.folder.join("Ailleurs"), project.folder.join(".git")).expect("moved");
    assert_eq!(project.text(".git/config"), config);
}

#[test]
fn git_3_a_repository_in_the_middle_of_something_is_left_alone() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    project.link();
    project.sync_all();
    project.write_file("a.md", b"b");
    world.git(&project.folder, &["checkout", "--quiet", "--detach"]);
    assert_eq!(project.try_sync(), Err(GitLimit::Detached.into()));
    world.git(&project.folder, &["checkout", "--quiet", "main"]);
    let head = world.git(&project.folder, &["rev-parse", "HEAD"]);
    project.write_file(".git/MERGE_HEAD", format!("{head}\n").as_bytes());
    assert_eq!(project.try_sync(), Err(GitLimit::Unfinished.into()));
    project.remove_file(".git/MERGE_HEAD");
    project.sync_all();

    // Another repository, that git follows in this one.
    let link = format!("160000,{head},Module");
    world.git(&project.folder, &["update-index", "--add", "--cacheinfo", &link]);
    world.git(&project.folder, &["commit", "--quiet", "--message=module"]);
    assert_eq!(project.try_sync(), Err(GitLimit::Submodules.into()));
}

#[test]
fn git_4_clones_in_a_new_folder_and_opens_the_project() {
    let world = World::new();
    world.send(REPOSITORY, &[("Chapitres/01.md", b"un\n"), (".gitignore", b"*.tmp\n")]);
    let computer = world.computer();
    computer.choose(None);
    assert_eq!(clone(computer.app(), repository(REPOSITORY), channel().0), Ok(None));

    computer.choose(Some(&computer.projects()));
    let (events, sent) = channel();
    let project = clone(computer.app(), repository(REPOSITORY), events)
        .expect("cloned")
        .expect("a project");
    assert_eq!(project.name, "roman");
    assert_eq!(lock(&sent)[0], json!({ "step": "clone", "percent": null }));
    let project = Opened::new(&computer, project, computer.projects().join("roman"));
    assert_eq!(project.files(), [".gitignore", "Chapitres/01.md"]);
    assert_eq!(project.read_file("Chapitres/01.md"), b"un\n");
    let state = project.status();
    assert_eq!(state, clean(state["remote"].clone()));
    project.write_file("Chapitres/01.md", b"deux\n");
    project.sync_all();
    assert_eq!(world.show(REPOSITORY, "Chapitres/01.md"), "deux");

    // Never in a folder that exists, and nothing is left of a failure.
    let again = |name| {
        computer.choose(Some(&computer.projects()));
        clone(computer.app(), repository(name), channel().0)
    };
    assert_eq!(code(again(REPOSITORY)), "alreadyExists");
    assert_eq!(project.read_file("Chapitres/01.md"), b"deux\n");
    assert_eq!(code(again("moi/absent")), "gitAccessDenied");
    assert!(!computer.projects().join("absent").exists());
    assert_eq!(
        code(clone(computer.app(), repository("moi/.git"), channel().0)),
        "invalidPath"
    );
    assert_eq!(project.status()["changes"], 0);
}

#[test]
fn git_4_an_empty_repository_is_cloned_then_filled() {
    let world = World::new();
    let computer = world.computer();
    computer.choose(Some(&computer.projects()));
    let project = clone(computer.app(), repository(REPOSITORY), channel().0)
        .expect("cloned")
        .expect("a project");
    let project = Opened::new(&computer, project, computer.projects().join("roman"));
    let state = project.sync();
    assert_eq!(state, clean(state["remote"].clone()));
    project.write_file("a.md", b"a");
    project.sync_all();
    assert_eq!(world.files(&world.remote(REPOSITORY), "main"), ["a.md"]);
}

#[test]
fn git_4_a_clone_ends_with_its_page() {
    let world = World::new();
    world.send(REPOSITORY, &[("a.md", b"a")]);
    let computer = world.computer();
    computer.choose(Some(&computer.projects()));
    let app = computer.app().clone();
    let events = Channel::new(move |_| {
        app.state::<State>().abandon();
        Ok(())
    });
    assert!(clone(computer.app(), repository(REPOSITORY), events).is_err());
    assert_eq!(fs::read_dir(computer.projects()).expect("a folder").count(), 0);
    assert_eq!(projects::recent(computer.app()), Ok(vec![]));
}

#[test]
fn git_5_both_sides_get_the_documents_of_the_other() {
    let world = World::new();
    let base: &[(&str, &[u8])] = &[
        ("a.md", b"un\n\ndeux\n\ntrois\n"),
        ("b.md", b"b\n"),
        ("c.md", b"c, un texte assez long\npour le suivre\n"),
    ];
    let (first, mine, _second, theirs) = shared(&world, base);
    first.settle();

    theirs.write_file("a.md", b"UN\n\ndeux\n\ntrois\n");
    theirs.write_file("Notes/d.md", b"d\n");
    theirs.remove_file("b.md");
    theirs.write_file("c.md", b"c, un texte assez long\npour le suivre ailleurs\n");
    theirs.sync_all();
    mine.write_file("a.md", b"un\n\ndeux\n\nTROIS\n");
    fs::rename(mine.folder.join("c.md"), mine.folder.join("e.md")).expect("moved");
    first.settle();
    mine.sync_all();
    theirs.sync_all();
    for project in [&mine, &theirs] {
        assert_eq!(project.files(), ["Notes/d.md", "a.md", "e.md"]);
        assert_eq!(project.text("a.md"), "UN\n\ndeux\n\nTROIS\n");
        assert_eq!(
            project.text("e.md"),
            "c, un texte assez long\npour le suivre ailleurs\n"
        );
    }
    // The page knows what changed on its disk.
    let told = |name: &str| {
        let name = name.to_string();
        move |change: &Value| {
            change["paths"]
                .as_array()
                .is_some_and(|paths| paths.iter().any(|path| *path == name))
        }
    };
    for name in ["a.md", "b.md", "e.md"] {
        first.wait_for_change(told(name));
    }
}

#[test]
fn git_5_the_first_synchronisation_joins_a_repository_that_has_something() {
    let world = World::new();
    let remote = world.remote(REPOSITORY);
    // Its main branch has another name than ours.
    world.git(&remote, &["symbolic-ref", "HEAD", "refs/heads/master"]);
    let folder = world.path("start");
    fs::create_dir(&folder).expect("a folder");
    world.git(&folder, &["init", "--quiet", "--initial-branch=master"]);
    write(&folder, "README.md", b"# Roman\n");
    write(&folder, "a.md", b"a\n");
    world.git(&folder, &["add", "."]);
    world.git(&folder, &["commit", "--quiet", "--message=un"]);
    world.git(
        &folder,
        &[
            "push",
            "--quiet",
            &remote.display().to_string(),
            "master",
            "master:autre",
        ],
    );

    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"a\n"), ("b.md", b"b\n")]);
    project.link();
    project.sync_all();
    assert_eq!(project.files(), ["README.md", "a.md", "b.md"]);
    assert_eq!(world.files(&remote, "master"), ["README.md", "a.md", "b.md"]);
    assert_eq!(
        world.git(&remote, &["branch", "--format=%(refname:short)"]),
        "autre\nmaster"
    );

    // An empty project takes everything, and an unrelated text of the same name is a conflict.
    let empty = computer.open("Vide", &[]);
    empty.link();
    empty.sync_all();
    assert_eq!(empty.files(), ["README.md", "a.md", "b.md"]);
    let other = computer.open("Autre", &[("a.md", b"tout autre chose\n")]);
    other.link();
    assert_eq!(conflicts(&other.sync()), json!([["a.md", "bothChanged"]]));
    assert_eq!(other.files(), ["a.md"]);
    other.resolve("a.md", ConflictSide::Mine);
    other.sync_all();
    assert_eq!(world.git(&remote, &["show", "master:a.md"]), "tout autre chose");
}

#[test]
fn git_5_a_branch_of_its_own_stays_one() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    project.link();
    project.sync_all();
    world.git(&project.folder, &["checkout", "--quiet", "-b", "essai"]);
    project.write_file("a.md", b"b");
    project.sync_all();
    let remote = world.remote(REPOSITORY);
    assert_eq!(world.git(&remote, &["show", "essai:a.md"]), "b");
    assert_eq!(world.git(&remote, &["show", "main:a.md"]), "a");
}

#[test]
fn git_5_someone_else_sends_something_at_the_same_time() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    project.link();
    project.sync_all();
    project.write_file("a.md", b"b");
    let count = AtomicUsize::new(0);
    std::thread::scope(|scope| {
        let (events, received) = std::sync::mpsc::channel::<()>();
        let (done, is_done) = std::sync::mpsc::sync_channel::<()>(0);
        let (world, count) = (&world, &count);
        scope.spawn(move || {
            while received.recv().is_ok() {
                if count.fetch_add(1, Ordering::Relaxed) < 2 {
                    let name = format!("autre-{}.md", count.load(Ordering::Relaxed));
                    world.send(REPOSITORY, &[(&name, b"x")]);
                }
                let _ = done.send(());
            }
        });
        let is_done = Mutex::new(is_done);
        let channel = Channel::new(move |body| {
            if matches!(body, InvokeResponseBody::Json(event) if event.contains("push") && event.contains("null")) {
                let _ = events.send(());
                let _ = lock(&is_done).recv();
            }
            Ok(())
        });
        let state = json(sync(project.app(), project.id(), channel));
        assert_eq!(state, clean(state["remote"].clone()));
    });
    assert_eq!(count.load(Ordering::Relaxed), 3);
    assert_eq!(project.files(), ["a.md", "autre-1.md", "autre-2.md"]);
    assert_eq!(world.files(&world.remote(REPOSITORY), "main"), project.files());
}

#[test]
fn git_5_without_the_repository_the_work_is_committed_and_waits() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    project.link();
    project.sync_all();
    let remote = world.remote(REPOSITORY);
    let away = world.path("away");
    fs::rename(&remote, &away).expect("away");
    project.write_file("a.md", b"b");
    assert_eq!(code(project.try_sync()), "gitAccessDenied");
    let state = project.status();
    assert_eq!((&state["changes"], &state["ahead"]), (&json!(0), &json!(1)));
    fs::rename(&away, &remote).expect("back");

    // The rules of the repository refuse it.
    write(
        &remote,
        "hooks/pre-receive",
        b"#!/bin/sh\necho 'error: GH006: Protected branch update failed' >&2\nexit 1\n",
    );
    #[cfg(unix)]
    fs::set_permissions(
        remote.join("hooks/pre-receive"),
        std::os::unix::fs::PermissionsExt::from_mode(0o755),
    )
    .expect("a hook");
    let detail = "GH006: Protected branch update failed".to_string();
    assert_eq!(project.try_sync(), Err(Error::GitFailed { detail }));
    fs::remove_dir_all(remote.join("hooks")).expect("no hook");
    project.sync_all();
}

#[test]
fn git_5_a_save_during_the_synchronisation_is_neither_lost_nor_hidden() {
    let world = World::new();
    let (_first, mine, _second, theirs) = shared(&world, &[("a.md", b"un\n\ndeux\n\ntrois\n"), ("b.md", b"b\n")]);
    theirs.write_file("a.md", b"UN\n\ndeux\n\ntrois\n");
    theirs.write_file("b.md", b"B\n");
    theirs.sync_all();

    // The user writes in the editor while the network is slow.
    let (app, id) = (mine.app().clone(), mine.id());
    let channel = Channel::new(move |body| {
        if matches!(body, InvokeResponseBody::Json(event) if event.contains("pull") && event.contains("null")) {
            let read = documents::read(&app, id.clone(), path("a.md")).expect("read");
            let text = read.text.replace("trois", "TROIS");
            documents::write(&app, id.clone(), path("a.md"), text, read.revision).expect("written");
        }
        Ok(())
    });
    let state = json(sync(mine.app(), mine.id(), channel));
    assert_eq!(state, clean(state["remote"].clone()));
    assert_eq!(mine.text("a.md"), "UN\n\ndeux\n\nTROIS\n");
    assert_eq!(mine.text("b.md"), "B\n");
    assert_eq!(world.show(REPOSITORY, "a.md"), "UN\n\ndeux\n\nTROIS");
}

#[test]
fn git_6_a_conflict_waits_for_the_user_and_the_disk_keeps_their_version() {
    let world = World::new();
    let (_first, mine, second, theirs) = shared(&world, &[("a.md", b"a\n"), ("b.md", b"b\n"), ("c.md", b"c\n")]);
    mine.write_file("a.md", b"a de moi\n");
    mine.write_file("b.md", b"b de moi\n");
    mine.write_file("c.md", b"c de moi\n");
    mine.sync_all();
    theirs.write_file("a.md", b"a de l'autre\n");
    theirs.write_file("b.md", b"b de l'autre\n");
    theirs.write_file("d.md", b"d\n");
    let both = json!([["a.md", "bothChanged"], ["b.md", "bothChanged"]]);
    let state = theirs.sync();
    assert_eq!(conflicts(&state), both);
    assert_eq!(
        (&state["changes"], &state["ahead"], &state["behind"]),
        (&json!(0), &json!(1), &json!(1))
    );
    let texts = |project: &Opened| ["a.md", "b.md", "c.md"].map(|name| project.text(name).trim_end().to_string());
    assert_eq!(texts(&theirs), ["a de l'autre", "b de l'autre", "c"]);
    // Nothing was sent.
    assert_eq!(world.files(&world.remote(REPOSITORY), "main"), ["a.md", "b.md", "c.md"]);

    // They survive the application, and the user can still write.
    projects::close(second.app(), theirs.id()).expect("closed");
    projects::reopen(second.app(), theirs.id()).expect("open");
    assert_eq!(conflicts(&theirs.status()), both);
    theirs.write_file("a.md", b"a de l'autre, encore\n");
    assert_eq!(conflicts(&theirs.sync()), both);

    assert_eq!(
        code(resolve(theirs.app(), theirs.id(), path("c.md"), ConflictSide::Mine)),
        "notFound"
    );
    let state = theirs.resolve("a.md", ConflictSide::Mine);
    assert_eq!(conflicts(&state), json!([["b.md", "bothChanged"]]));
    second.settle();
    // A choice is not asked again.
    theirs.write_file("b.md", b"b de l'autre, encore\n");
    assert_eq!(conflicts(&theirs.sync()), json!([["b.md", "bothChanged"]]));
    let state = theirs.resolve("b.md", ConflictSide::Theirs);
    assert_eq!((conflicts(&state), &state["behind"]), (json!([]), &json!(1)));
    assert_eq!(texts(&theirs), ["a de l'autre, encore", "b de moi", "c"]);
    second.wait_for_change(|change| change["paths"] == json!(["b.md"]));

    theirs.sync_all();
    mine.sync_all();
    for project in [&mine, &theirs] {
        assert_eq!(texts(project), ["a de l'autre, encore", "b de moi", "c de moi"]);
        assert_eq!(project.files(), ["a.md", "b.md", "c.md", "d.md"]);
    }
    for version in [
        "a de moi\n",
        "b de l'autre\n",
        "b de l'autre, encore\n",
        "a de l'autre\n",
    ] {
        assert!(
            world.has_in_history(&world.remote(REPOSITORY), version.as_bytes()),
            "{version}"
        );
    }
}

#[test]
fn git_6_a_choice_is_asked_again_when_the_other_side_changed_since() {
    let world = World::new();
    let (_first, mine, _second, theirs) = shared(&world, &[("a.md", b"a\n")]);
    mine.write_file("a.md", b"un\n");
    mine.sync_all();
    theirs.write_file("a.md", b"deux\n");
    assert_eq!(conflicts(&theirs.sync()), json!([["a.md", "bothChanged"]]));
    theirs.resolve("a.md", ConflictSide::Mine);
    mine.write_file("a.md", b"trois\n");
    mine.sync_all();
    assert_eq!(conflicts(&theirs.sync()), json!([["a.md", "bothChanged"]]));
    theirs.resolve("a.md", ConflictSide::Mine);
    theirs.sync_all();
    assert_eq!(world.show(REPOSITORY, "a.md"), "deux");
}

#[test]
fn git_6_a_document_removed_on_one_side_and_changed_on_the_other() {
    let world = World::new();
    let names = ["1.md", "2.md", "3.md", "4.md"];
    let base: Vec<(&str, &[u8])> = names.iter().map(|name| (*name, name.as_bytes())).collect();
    let (_first, mine, _second, theirs) = shared(&world, &base);
    for name in ["1.md", "2.md"] {
        mine.remove_file(name);
        theirs.write_file(name, b"theirs");
    }
    for name in ["3.md", "4.md"] {
        mine.write_file(name, b"mine");
        theirs.remove_file(name);
    }
    mine.sync_all();
    let state = theirs.sync();
    assert_eq!(
        conflicts(&state),
        json!([
            ["1.md", "removedThere"],
            ["2.md", "removedThere"],
            ["3.md", "removedHere"],
            ["4.md", "removedHere"]
        ])
    );
    assert_eq!(theirs.files(), ["1.md", "2.md"]);
    theirs.resolve("1.md", ConflictSide::Mine);
    theirs.resolve("2.md", ConflictSide::Theirs);
    theirs.resolve("3.md", ConflictSide::Mine);
    theirs.resolve("4.md", ConflictSide::Theirs);
    assert_eq!(theirs.files(), ["1.md", "4.md"]);
    theirs.sync_all();
    mine.sync_all();
    for project in [&mine, &theirs] {
        assert_eq!(project.files(), ["1.md", "4.md"]);
        assert_eq!(
            (project.text("1.md"), project.text("4.md")),
            ("theirs".into(), "mine".into())
        );
    }
    let remote = world.remote(REPOSITORY);
    assert!(world.has_in_history(&remote, b"theirs") && world.has_in_history(&remote, b"mine"));
}

#[test]
fn git_6_a_picture_is_never_mixed() {
    let world = World::new();
    let (_first, mine, _second, theirs) = shared(&world, &[("carte.png", b"\0base")]);
    mine.write_file("carte.png", b"\0mine");
    mine.sync_all();
    theirs.write_file("carte.png", b"\0theirs");
    assert_eq!(conflicts(&theirs.sync()), json!([["carte.png", "bothChanged"]]));
    assert_eq!(theirs.read_file("carte.png"), b"\0theirs");
    theirs.resolve("carte.png", ConflictSide::Theirs);
    assert_eq!(theirs.read_file("carte.png"), b"\0mine");
    theirs.sync_all();
}

#[test]
fn git_8_gives_the_other_version_of_a_document_in_conflict() {
    let world = World::new();
    let files: &[(&str, &[u8])] = &[
        ("a.md", b"a\n"),
        ("[1].md", b"1\n"),
        ("latin.txt", b"e\n"),
        ("carte.png", b"\0base"),
        ("gone.md", b"base\n"),
        ("big.md", b"base\n"),
    ];
    let (_first, mine, _second, theirs) = shared(&world, files);
    mine.write_file("a.md", "\u{feff}le leur\r\nété\r\n".as_bytes());
    mine.write_file("[1].md", b"crochets\n");
    mine.write_file("latin.txt", b"\xe9t\xe9\n");
    mine.write_file("carte.png", b"\0leur");
    mine.remove_file("gone.md");
    mine.sync_all();
    for name in ["a.md", "[1].md", "latin.txt", "carte.png", "gone.md"] {
        theirs.write_file(name, b"le mien\n");
    }
    let other = |name: &str| other_version(theirs.app(), theirs.id(), path(name));
    assert_eq!(code(other("a.md")), "notFound");
    assert_eq!(conflicts(&theirs.sync()).as_array().map(Vec::len), Some(5));

    let before = theirs.all_files();
    let text = |name: &str| other(name).expect(name).text;
    assert_eq!(text("a.md").as_deref(), Some("le leur\nété\n"));
    assert_eq!(text("[1].md").as_deref(), Some("crochets\n"));
    // Not UTF-8, not a text, removed.
    for name in ["latin.txt", "carte.png", "gone.md"] {
        assert_eq!(text(name), None, "{name}");
    }
    // Nothing is written, and nothing is left.
    assert_eq!(theirs.all_files(), before);
    assert_eq!(theirs.text("a.md"), "le mien\n");
    let version = other("gone.md").expect("removed there");
    assert!(
        version.changed_here.is_some() && version.changed_there.is_some(),
        "{version:?}"
    );
    // Only what waits for a choice: not another document, nor another object of the repository.
    assert_eq!(code(other("big.md")), "notFound");

    // What `theirs` writes is what was shown.
    theirs.resolve("a.md", ConflictSide::Theirs);
    assert_eq!(
        theirs.text("a.md").trim_start_matches('\u{feff}').replace("\r\n", "\n"),
        "le leur\nété\n"
    );
    assert_eq!(code(other("a.md")), "notFound");
}

#[test]
fn git_6_a_file_and_a_folder_of_the_same_name_are_both_kept() {
    let world = World::new();
    let (_first, mine, _second, theirs) = shared(&world, &[("Notes", b"base\n"), ("a.md", b"a\n")]);
    mine.write_file("Notes", b"changed\n");
    mine.write_file("Idees/x.md", b"x\n");
    mine.sync_all();
    theirs.remove_file("Notes");
    theirs.write_file("Notes/b.md", b"b\n");
    theirs.write_file("Idees", b"idees\n");
    theirs.sync_all();
    mine.sync_all();
    let files = ["Idees (2)", "Idees/x.md", "Notes (2)", "Notes/b.md", "a.md"];
    for project in [&mine, &theirs] {
        assert_eq!(project.files(), files);
        assert_eq!(
            (project.text("Notes (2)"), project.text("Idees (2)")),
            ("changed\n".into(), "idees\n".into())
        );
    }
    assert!(world
        .last_message(REPOSITORY)
        .contains("« Notes » a le nom d’un autre document ou d’un dossier"));
}

#[test]
fn git_6_names_that_differ_by_their_case_are_both_kept() {
    let world = World::new();
    let (_first, mine, _second, theirs) = shared(&world, &[("a.md", b"a\n")]);
    mine.write_file("notes.md", b"mine\n");
    mine.sync_all();
    theirs.write_file("Notes.md", b"theirs\n");
    theirs.sync_all();
    mine.sync_all();
    for project in [&mine, &theirs] {
        assert_eq!(project.files(), ["Notes.md", "a.md", "notes (2).md"]);
        assert_eq!(
            (project.text("Notes.md"), project.text("notes (2).md")),
            ("theirs\n".into(), "mine\n".into())
        );
    }

    // The case of a name changes on the other side too.
    fs::rename(mine.folder.join("Notes.md"), mine.folder.join("NOTES.md")).expect("moved");
    mine.sync_all();
    theirs.sync_all();
    assert_eq!(theirs.files(), ["NOTES.md", "a.md", "notes (2).md"]);
    assert_eq!(theirs.text("NOTES.md"), "theirs\n");

    // A repository made on a system that tells them apart.
    if fs::exists(mine.folder.join("A.MD")).expect("a disk") {
        let remote = world.remote(REPOSITORY);
        let id = world.git(&remote, &["rev-parse", "main:a.md"]);
        let other = world.git(&remote, &["rev-parse", "main:NOTES.md"]);
        let tree = format!("100644 blob {id}\ta.md\n100644 blob {other}\tA.md\n");
        let tree = Git::find(&world.machine(), "file", Arc::new(|| false), &Mutex::default())
            .expect("git")
            .command(["mktree"], &remote)
            .input(tree)
            .output()
            .expect("a tree")
            .text();
        let commit = world.git(&remote, &["commit-tree", &tree, "-p", "main", "-m", "deux"]);
        world.git(&remote, &["update-ref", "refs/heads/main", &commit]);
        mine.sync_all();
        assert_eq!(mine.files(), ["A (2).md", "a.md"]);
    }
}

/// Git does not see it on a disk that ignores the case. The hidden folder makes any disk look like one.
#[test]
fn git_5_a_change_of_case_is_sent() {
    let world = World::new();
    let files: [(&str, &[u8]); 3] = [("un.md", b"un\n"), ("Notes/a.md", b"a\n"), ("Notes/b.md", b"b\n")];
    let (_first, mine, _second, theirs) = shared(&world, &files);
    for project in [&mine, &theirs] {
        let _ = fs::create_dir(project.folder.join(".GIT"));
        // The folder that holds it cannot go away.
        project.write_file("Notes/.DS_Store", b"x");
    }
    fs::rename(mine.folder.join("un.md"), mine.folder.join("Un.md")).expect("moved");
    fs::rename(mine.folder.join("Notes"), mine.folder.join("notes")).expect("moved");
    mine.write_file("notes/b.md", b"B\n");
    assert_eq!(mine.status()["changes"], 6);
    mine.sync_all();
    theirs.sync_all();
    let sent = world.files(&world.remote(REPOSITORY), "main");
    assert_eq!(sent, ["Un.md", "notes/a.md", "notes/b.md"]);
    // Nothing is sent back.
    theirs.sync_all();
    mine.sync_all();
    assert_eq!(world.files(&world.remote(REPOSITORY), "main"), sent);
    let mut files = theirs.files();
    files.retain(|path| !path.ends_with(".DS_Store"));
    assert_eq!(files, sent);
    assert_eq!(
        (theirs.text("Un.md"), theirs.text("notes/b.md")),
        ("un\n".into(), "B\n".into())
    );
}

#[test]
fn git_6_a_hidden_file_in_conflict_keeps_both_versions() {
    let world = World::new();
    let (_first, mine, _second, theirs) = shared(&world, &[("a.md", b"a\n")]);
    world.git(&mine.folder, &["pull", "--quiet"]);
    let commit = |project: &Opened, content: &[u8]| {
        project.write_file(".gitignore", content);
        world.git(&project.folder, &["add", ".gitignore"]);
        world.git(&project.folder, &["commit", "--quiet", "--message=cache"]);
    };
    commit(&mine, b"mine\n");
    mine.sync_all();
    commit(&theirs, b"theirs\n");
    theirs.sync_all();
    assert_eq!(world.show(REPOSITORY, ".gitignore"), "theirs");
    assert!(world
        .last_message(REPOSITORY)
        .contains("« .gitignore » a changé des deux côtés"));
    assert!(world.has_in_history(&world.remote(REPOSITORY), b"mine\n"));

    // One that the user has and git does not follow stays on the disk.
    mine.sync_all();
    mine.write_file(".env", b"secret\n");
    world.send(REPOSITORY, &[(".env", b"public\n")]);
    mine.sync_all();
    assert_eq!(mine.text(".env"), "secret\n");
    assert_eq!(world.show(REPOSITORY, ".env"), "public");
}

#[test]
fn git_6_a_document_that_git_ignores_is_not_replaced() {
    let world = World::new();
    let (_first, mine, _second, theirs) = shared(&world, &[("a.md", b"a\n")]);
    world.send(REPOSITORY, &[(".gitignore", b"journal.md\n")]);
    mine.sync_all();
    theirs.write_file("journal.md", b"theirs\n");
    theirs.sync_all();
    mine.write_file("journal.md", b"mine\n");
    assert_eq!(mine.status()["changes"], 0);
    assert_eq!(conflicts(&mine.sync()), json!([["journal.md", "bothChanged"]]));
    assert_eq!(mine.text("journal.md"), "mine\n");
    mine.resolve("journal.md", ConflictSide::Mine);
    mine.sync_all();
    assert_eq!(world.show(REPOSITORY, "journal.md"), "mine");
}

#[test]
fn git_6_a_link_in_the_folder_is_never_followed() {
    let world = World::new();
    let (_first, mine, _second, theirs) = shared(&world, &[("a.md", b"a\n")]);
    let outside = world.path("outside");
    fs::create_dir(&outside).expect("a folder");
    if !make_link(&outside, &mine.folder.join("Notes")) {
        return;
    }
    theirs.write_file("Notes/b.md", b"b\n");
    theirs.sync_all();
    assert_eq!(mine.try_sync(), Err(Error::AlreadyExists { path: "Notes".into() }));
    assert_eq!(fs::read_dir(&outside).expect("a folder").count(), 0);
    // The user can get out of it.
    #[cfg(windows)]
    fs::remove_dir(mine.folder.join("Notes")).expect("removed");
    #[cfg(not(windows))]
    mine.remove_file("Notes");
    mine.sync_all();
    assert_eq!(mine.text("Notes/b.md"), "b\n");
}

#[test]
fn git_6_the_tags_of_both_sides_are_kept() {
    let world = World::new();
    let project_file = |tags: Value, entries: Value| {
        let file = json!({ "version": 1, "tags": tags, "entries": entries, "author": "Moi" });
        serde_json::to_string_pretty(&file).expect("JSON") + "\n"
    };
    let tag = |name: &str| json!({ "name": name, "color": "green" });
    let base = project_file(json!({ "t1": tag("Fini") }), json!({ "a.md": { "tags": [] } }));
    let (first, mine, _second, theirs) = shared(&world, &[("a.md", b"a\n"), (PROJECT_FILE, base.as_bytes())]);
    let with_tag = project_file(
        json!({ "t1": tag("Fini"), "t2": tag("À relire") }),
        json!({ "a.md": { "tags": ["t2"] } }),
    );
    theirs.write_file(PROJECT_FILE, with_tag.as_bytes());
    theirs.sync_all();
    let changed = project_file(json!({ "t1": tag("Terminé") }), json!({ "a.md": { "tags": ["t1"] } }));
    mine.write_file(PROJECT_FILE, changed.as_bytes());
    first.settle();
    mine.sync_all();
    let expected = project_file(
        json!({ "t1": tag("Terminé"), "t2": tag("À relire") }),
        json!({ "a.md": { "tags": ["t1", "t2"] } }),
    );
    let read = |project: &Opened| serde_json::from_str::<Value>(&project.text(PROJECT_FILE)).expect("JSON");
    assert_eq!(read(&mine), serde_json::from_str::<Value>(&expected).expect("JSON"));
    first.wait_for_change(|change| change["tags"] == true);

    // One that cannot be read is not lost, and does not block the documents.
    mine.write_file(PROJECT_FILE, b"{ pas du JSON");
    mine.sync_all();
    theirs.write_file(PROJECT_FILE, changed.as_bytes());
    theirs.sync_all();
    assert_eq!(read(&theirs), serde_json::from_str::<Value>(&changed).expect("JSON"));
    assert!(world.has_in_history(&world.remote(REPOSITORY), b"{ pas du JSON"));
}

#[test]
fn git_6_two_computers_order_the_same_folder() {
    use documents::{Beside, Entry, Side};
    let world = World::new();
    let names = ["a.md", "b.md", "c.md", "d.md", "e.md"];
    let (first, mine, second, theirs) = shared(&world, &names.map(|name| (name, name.as_bytes())));
    let put = |project: &Opened, entry: &str, side: Side, other: &str| {
        let beside = Beside {
            path: path(other),
            side,
        };
        documents::rename(project.app(), project.id(), path(entry), path(entry), Some(beside)).expect("moved");
    };
    let order = |project: &Opened| -> String {
        let entries = documents::tree(project.app(), project.id()).expect("the tree");
        let name = |entry: &Entry| match entry {
            Entry::File { path, .. } | Entry::Folder { path, .. } => path.as_str()[..1].to_string(),
        };
        entries.iter().map(name).collect()
    };
    let sync = || {
        second.settle();
        theirs.sync_all();
        first.settle();
        mine.sync_all();
        second.settle();
        theirs.sync_all();
        assert_eq!(order(&mine), order(&theirs));
        order(&mine)
    };
    // The first move of the folder, on both sides: the two ranks are the same, and the names decide.
    put(&mine, "e.md", Side::Before, "a.md");
    put(&theirs, "d.md", Side::Before, "a.md");
    assert_eq!(sync(), "deabc");
    let file = mine.text(PROJECT_FILE);
    assert_eq!(file.matches("\"rank\"").count(), 2, "{file}");
    // Between two equal ranks.
    put(&mine, "a.md", Side::After, "d.md");
    assert_eq!(sync(), "daebc");

    // Two different entries: both moves are kept.
    put(&mine, "e.md", Side::Before, "d.md");
    put(&theirs, "b.md", Side::After, "d.md");
    assert_eq!(sync(), "edbac");
    // The same one: the computer that synchronises last decides, for both.
    put(&mine, "c.md", Side::Before, "e.md");
    put(&theirs, "c.md", Side::After, "d.md");
    assert_eq!(sync(), "cedba");
    // Moved here to another folder, ordered there.
    documents::create_folder(mine.app(), mine.id(), path("f")).expect("created");
    documents::rename(mine.app(), mine.id(), path("b.md"), path("f/b.md"), None).expect("moved");
    put(&theirs, "b.md", Side::Before, "c.md");
    assert_eq!(sync(), "cedaf");
    assert_eq!(theirs.files(), mine.files());
    assert_eq!(mine.text("f/b.md"), "b.md");
}

#[test]
fn git_6_a_pair_that_moves_here_and_gets_a_child_there() {
    let world = World::new();
    let (first, mine, _second, theirs) = shared(&world, &[("Un.md", b"un\n"), ("Un/a.md", b"a\n")]);
    documents::rename(mine.app(), mine.id(), path("Un.md"), path("Deux.md"), None).expect("moved");
    theirs.write_file("Un/b.md", b"b\n");
    theirs.sync_all();
    first.settle();
    mine.sync_all();
    assert_eq!(mine.files(), ["Deux.md", "Deux/a.md", "Un/b.md"]);
}

#[test]
fn git_7_one_thing_at_a_time_that_ends_with_the_project() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    project.link();
    let (app, id) = (computer.app().clone(), project.id());
    let busy = Arc::new(Mutex::new(Vec::new()));
    let codes = busy.clone();
    let events = Channel::new(move |_| {
        lock(&codes).push(code(sync(&app, id.clone(), channel().0)));
        lock(&codes).push(code(plugins::remove(&app, "columns".into())));
        // The state does not wait.
        assert!(status(&app, id.clone()).is_ok());
        projects::close(&app, id.clone())
            .or_else(|error| {
                if error == Error::ProjectNotOpen {
                    Ok(())
                } else {
                    Err(error)
                }
            })
            .expect("closed");
        Ok(())
    });
    assert_eq!(sync(computer.app(), project.id(), events), Err(Error::ProjectNotOpen));
    assert_eq!(*lock(&busy), ["gitBusy", "gitBusy"]);
    projects::reopen(computer.app(), project.id()).expect("open");
    project.sync_all();
}

#[test]
fn git_1_says_when_git_is_missing() {
    let world = World::new();
    let computer = Computer::new();
    let nowhere = world.path("home");
    let machine = move || Machine {
        folders: vec![nowhere.clone()],
        variables: Vec::new(),
    };
    install(computer.app(), world.host(), machine).expect("the state");
    let project = computer.open("Roman", &[("a.md", b"a")]);
    assert_eq!(project.status(), json!({ "kind": "unavailable", "outdated": null }));
    assert_eq!(
        code(link(project.app(), project.id(), repository(REPOSITORY))),
        "gitUnavailable"
    );
    assert_eq!(code(project.try_sync()), "gitUnavailable");
}

#[cfg(unix)]
#[test]
fn git_1_says_when_git_is_too_old() {
    let world = World::new();
    let computer = Computer::new();
    let folder = world.path("home");
    write(&folder, "git", b"#!/bin/sh\necho 'git version 2.34.1'\n");
    fs::set_permissions(folder.join("git"), std::os::unix::fs::PermissionsExt::from_mode(0o755)).expect("a program");
    let machine = move || Machine {
        folders: vec![folder.clone(), "/bin".into()],
        variables: Vec::new(),
    };
    if machine().find_all("git").count() > 1 {
        return;
    }
    install(computer.app(), world.host(), machine).expect("the state");
    let project = computer.open("Roman", &[]);
    assert_eq!(project.status(), json!({ "kind": "unavailable", "outdated": "2.34.1" }));
    assert_eq!(
        project.try_sync(),
        Err(Error::GitTooOld {
            version: "2.34.1".into()
        })
    );
}

/// A generator of numbers that gives the same ones again: xorshift.
struct Dice(u64);

impl Dice {
    fn roll(&mut self, faces: usize) -> usize {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        (self.0 % faces as u64) as usize
    }
}

/// A synchronisation that ends after some steps, as when the application is closed.
fn interrupted_sync(world: &World, project: &Opened, steps: usize) -> Result<()> {
    let count = AtomicUsize::new(0);
    let git = Git::find(
        &world.machine(),
        "file",
        Arc::new(move || count.fetch_add(1, Ordering::Relaxed) > steps),
        &Mutex::default(),
    )?;
    let folder = project.shared();
    let repo = Repo::open(git, &folder.root)?.expect("a repository");
    let address = repo.remote().expect("a remote").to_string();
    Exchange::new(&repo, &folder, address, &|_, _| {})?.run()
}

#[test]
fn git_6_no_version_of_a_document_is_ever_lost() {
    let names = ["a.md", "b.md", "Notes/c.md", "Notes", "A.md", "d.png"];
    for seed in 1..=if cfg!(windows) { 2 } else { 6_u64 } {
        let world = World::new();
        let (_first, mine, _second, theirs) = shared(&world, &[("a.md", b"un\n\ndeux\n\ntrois\n"), ("b.md", b"b\n")]);
        let mut dice = Dice(seed.wrapping_mul(0x9E37_79B9_7F4A_7C15));
        let mut versions: BTreeSet<Vec<u8>> = BTreeSet::new();
        for turn in 0..24 {
            let project = [&mine, &theirs][dice.roll(2)];
            let name = names[dice.roll(names.len())];
            let file = project.folder.join(name);
            match dice.roll(10) {
                0..=3 => {
                    // A document replaces nothing that has another kind.
                    let parent = file.parent().expect("a folder");
                    if !file.is_dir() && !parent.is_file() {
                        let text = fs::read_to_string(&file).unwrap_or_else(|_| "un\n\ndeux\n\ntrois\n".into());
                        let mut lines: Vec<_> = text.lines().map(String::from).collect();
                        let line = dice.roll(lines.len().max(1)).min(lines.len().saturating_sub(1));
                        lines.resize(lines.len().max(1), String::new());
                        lines[line] = format!("{seed}-{turn}");
                        let text = lines.join("\n") + "\n";
                        write(&project.folder, name, text.as_bytes());
                    }
                }
                4 => drop(fs::remove_file(&file)),
                5 => {
                    let to = project.folder.join(names[dice.roll(names.len())]);
                    if file.is_file() && !to.exists() && to.parent().is_some_and(Path::is_dir) {
                        fs::rename(&file, to).expect("moved");
                    }
                }
                6 => drop(interrupted_sync(&world, project, dice.roll(60))),
                _ => {
                    versions.extend(project.files().iter().map(|file| project.read_file(file)));
                    let state = project.sync();
                    for conflict in state["conflicts"].as_array().expect("a list") {
                        let side = [ConflictSide::Mine, ConflictSide::Theirs][dice.roll(2)];
                        match resolve(
                            project.app(),
                            project.id(),
                            path(conflict["path"].as_str().expect("a path")),
                            side,
                        ) {
                            // A folder is there now. The other version is then left out.
                            Err(Error::AlreadyExists { path: name }) => {
                                json(resolve(project.app(), project.id(), path(&name), ConflictSide::Mine));
                            }
                            result => drop(json(result)),
                        }
                    }
                }
            }
            for project in [&mine, &theirs] {
                for file in project.files() {
                    let content = project.read_file(&file);
                    assert!(
                        !String::from_utf8_lossy(&content).contains("<<<<<<<"),
                        "{file}, seed {seed}"
                    );
                }
            }
        }
        // Everything ends the same on both sides.
        for _ in 0..3 {
            for project in [&mine, &theirs] {
                for conflict in project.sync()["conflicts"].as_array().expect("a list") {
                    project.resolve(conflict["path"].as_str().expect("a path"), ConflictSide::Mine);
                }
            }
        }
        mine.sync_all();
        theirs.sync_all();
        mine.sync_all();
        assert_eq!(mine.files(), theirs.files(), "seed {seed}");
        for file in mine.files() {
            assert_eq!(mine.read_file(&file), theirs.read_file(&file), "{file}, seed {seed}");
        }
        assert!(!versions.is_empty());
        for version in versions {
            assert!(
                world.has_in_history(&world.remote(REPOSITORY), &version),
                "{:?}, seed {seed}",
                String::from_utf8_lossy(&version)
            );
        }
        world.git(&mine.folder, &["fsck", "--strict"]);
    }
}

/// Git writes through the links of `.git`: its journal is added to the file that the link names.
#[cfg(unix)]
#[test]
fn git_3_a_link_inside_the_repository_is_refused() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    project.link();
    project.sync_all();
    let outside = world.path("outside");
    let at = |path: &str| project.folder.join(".git").join(path);
    for name in [
        "logs/HEAD",
        "logs/refs/heads/main",
        "index",
        "config",
        "refs/heads/main",
    ] {
        fs::write(&outside, fs::read(at(name)).expect(name)).expect("a file");
        let before = fs::read(&outside).expect("a file");
        fs::rename(at(name), at("kept")).expect("moved");
        make_link(&outside, &at(name));
        project.write_file("a.md", name.as_bytes());

        let refused = Err(GitLimit::Elsewhere.into());
        assert_eq!(status(project.app(), project.id()), refused, "{name}");
        assert_eq!(project.try_sync(), refused, "{name}");
        assert_eq!(fs::read(&outside).expect("a file"), before, "{name}");
        fs::remove_file(at(name)).expect("removed");
        fs::rename(at("kept"), at(name)).expect("moved back");
    }
    project.sync_all();
}

/// It is not one for git, which would make it, through the links that are there.
#[cfg(unix)]
#[test]
fn git_3_a_link_in_what_is_not_yet_a_repository_is_refused() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    let outside = world.path("outside");
    let dot_git = project.folder.join(".git");
    fs::create_dir(&dot_git).expect("a folder");
    for name in ["HEAD", "config"] {
        make_link(&outside, &dot_git.join(name));
        let refused = Err(GitLimit::Elsewhere.into());
        assert_eq!(
            link(project.app(), project.id(), repository(REPOSITORY)),
            refused,
            "{name}"
        );
        assert!(!outside.exists(), "{name}");
        fs::remove_file(dot_git.join(name)).expect("removed");
    }
}

/// `git log` would write in the file that `--output` names.
#[test]
fn git_3_a_merge_that_the_folder_made_up_is_ignored() {
    let world = World::new();
    let computer = world.computer();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    project.link();
    project.sync_all();
    let outside = world.path("outside");
    fs::write(&outside, "mine").expect("a file");
    let id = world.git(&project.folder, &["rev-parse", "HEAD:a.md"]);
    let head = world.git(&project.folder, &["rev-parse", "HEAD"]);
    let output = format!("--output={}", outside.display());
    let item = |mode: &str, id: &str| json!({ "mode": mode, "id": id });
    for (commit, theirs) in [
        (output.as_str(), item("100644", &id)),
        ("main", item("100644", &id)),
        (&head, item("100644", "--batch-all-objects")),
        (&head, item(&format!("100644 {id}\tb.md\0100644"), &id)),
    ] {
        let pending = json!({ "theirs": commit, "choices": [{ "path": "a.md", "mine": null, "theirs": theirs }] });
        project.write_file(".git/scribouille.json", pending.to_string().as_bytes());
        let other = other_version(project.app(), project.id(), path("a.md"));
        assert_eq!(fs::read(&outside).expect("a file"), b"mine");
        assert_eq!(code(other), "notFound", "{commit}");
        assert_eq!(project.status()["conflicts"], json!([]));
    }
}

/// A tree that git itself never makes, and that GitHub should refuse.
#[cfg(unix)]
#[test]
fn git_6_a_tree_made_up_by_the_other_side_writes_nothing_outside() {
    let world = World::new();
    let outside = world.path("outside");
    let remote = world.remote(REPOSITORY);
    // Another name than the one of the project.
    std::os::unix::fs::symlink(&remote, world.remote("moi/essai")).expect("a link");
    let raw = |kind: &str, content: &[u8]| {
        let file = world.path("raw");
        fs::write(&file, content).expect("a file");
        world.git(
            &remote,
            &[
                "hash-object",
                "-t",
                kind,
                "-w",
                "--literally",
                &file.display().to_string(),
            ],
        )
    };
    let tree = |entries: &[(&str, &str, &str)]| {
        let mut content = Vec::new();
        for (mode, name, id) in entries {
            content.extend(format!("{mode} {name}\0").bytes());
            content.extend((0..20).map(|at| u8::from_str_radix(&id[2 * at..2 * at + 2], 16).expect("a byte")));
        }
        raw("tree", &content)
    };
    let text = raw("blob", b"hostile");
    let link = raw("blob", outside.display().to_string().as_bytes());
    let folder = tree(&[("100644", "b.md", &text)]);
    let hook = tree(&[("100755", "pre-push", &text)]);
    let (up, hooks) = (
        tree(&[("40000", "outside", &folder)]),
        tree(&[("40000", "hooks", &hook)]),
    );
    for (name, entries) in [
        ("link", vec![("120000", "a", &*link), ("40000", "a", &folder)]),
        ("link-after", vec![("40000", "a", &folder), ("120000", "a", &link)]),
        ("up", vec![("40000", "..", &up)]),
        ("slash", vec![("100644", "../../outside/b.md", &text)]),
        ("git", vec![("40000", ".git", &hooks)]),
        ("git-case", vec![("40000", ".GIT", &hooks)]),
        ("git-short", vec![("40000", "git~1", &hooks)]),
    ] {
        let computer = world.computer();
        let project = computer.open("Roman", &[("c.md", b"c")]);
        project.link();
        let commit = world.git(&remote, &["commit-tree", &tree(&entries), "-m", name]);
        world.git(&remote, &["update-ref", "refs/heads/main", &commit]);
        fs::create_dir_all(&outside).expect("a folder");

        // Git refuses some of them, and writes nothing. The names of the others are left out, or stay inside.
        let _ = project.try_sync();
        world.git(&remote, &["update-ref", "refs/heads/main", &commit]);
        computer.choose(Some(&computer.projects()));
        let _ = clone(computer.app(), repository("moi/essai"), channel().0);
        assert_eq!(fs::read_dir(&outside).expect("a folder").count(), 0, "{name}");
        for folder in fs::read_dir(computer.projects()).expect("a folder").flatten() {
            assert!(
                ["Roman", "essai"].contains(&&*folder.file_name().to_string_lossy()),
                "{name}"
            );
            assert!(!folder.path().join(".git/hooks").exists(), "{name}");
        }
    }
}
