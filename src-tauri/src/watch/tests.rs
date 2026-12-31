use super::*;
use crate::documents;
use crate::projects;
use crate::testing::{link, path, Computer, Opened};
use serde_json::{json, Value};

/// The changes told, without the name of the project.
fn told(computer: &Computer) -> Vec<(Value, bool)> {
    let changes = computer.changes().into_iter();
    changes
        .map(|change| (change["paths"].clone(), change["tags"] == true))
        .collect()
}

/// The same, once for the changes of a folder and of its file, that a slow machine tells apart.
fn told_once(computer: &Computer) -> Vec<(Value, bool)> {
    let mut told = told(computer);
    told.dedup();
    told
}

fn has(path: &str) -> impl Fn(&Value) -> bool + '_ {
    move |change| {
        change["paths"]
            .as_array()
            .is_some_and(|paths| paths.contains(&json!(path)))
    }
}

fn is_anything(change: &Value) -> bool {
    change["paths"] == json!([]) && change["tags"] == true
}

fn write(project: &Opened, at: &str, text: &str) {
    let (app, id) = (project.app(), project.id());
    let base = documents::read(app, id.clone(), path(at)).expect("a document").revision;
    documents::write(app, id, path(at), text.into(), base).expect("written");
}

fn rename(project: &Opened, from: &str, to: &str) {
    documents::rename(project.app(), project.id(), path(from), path(to), None).expect("moved");
}

#[test]
fn prj_7_nothing_the_page_does_is_told() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b"a"), ("Notes/b.md", b"b"), ("Notes/c/d.md", b"d")]);
    project.write_file(PROJECT_FILE, br#"{ "version": 1, "entries": { "Notes": {} } }"#);
    computer.settle();
    let (app, id) = (project.app(), project.id());

    write(&project, "a.md", "b");
    documents::create_folder(app, id.clone(), path("Archives")).expect("created");
    documents::create(app, id.clone(), path("Archives/e.md"), "e".into()).expect("created");
    write(&project, "Archives/e.md", "f");
    rename(&project, "a.md", "A.md");
    rename(&project, "Notes", "Archives/Notes");
    write(&project, "Archives/Notes/b.md", "c");
    rename(&project, "Archives", "Vieilles archives");
    rename(&project, "Vieilles archives/e.md", "e.md");
    documents::trash(app, id.clone(), path("Vieilles archives/Notes")).expect("in the trash");
    documents::trash(app, id, path("A.md")).expect("in the trash");
    assert_eq!(told(&computer), []);
}

#[test]
fn prj_7_the_changes_after_the_ones_of_the_page_are_told() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b"a\n"), ("Notes/b.md", b"b\n")]);
    computer.settle();

    write(&project, "a.md", "page\n");
    assert_eq!(told(&computer), []);
    // Even when the disk comes back to what the page wrote.
    for content in ["other\n", "page\n"] {
        project.write_file("a.md", content.as_bytes());
        assert_eq!(told(&computer), [(json!(["a.md"]), false)], "{content}");
        computer.settle();
    }

    rename(&project, "Notes", "Archives");
    computer.settle();
    project.write_file("Archives/b.md", b"other\n");
    computer.wait_for_change(has("Archives/b.md"));
    // An entry comes back where the page took one away.
    documents::trash(project.app(), project.id(), path("a.md")).expect("in the trash");
    computer.settle();
    project.write_file("a.md", b"page\n");
    computer.wait_for_change(has("a.md"));
    project.write_file("Notes/c.md", b"c\n");
    computer.wait_for_change(has("Notes"));
}

#[test]
fn prj_7_changes_that_come_together_are_told_together() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b"a"), ("Notes/b.md", b"b"), ("c.md", b"c")]);
    computer.settle();

    project.write_file("a.md", b"b");
    fs::rename(project.folder.join("Notes"), project.folder.join("Archives")).expect("moved");
    fs::remove_file(project.folder.join("c.md")).expect("removed");
    project.write_file("Nouveau/dossier/d.md", b"d");
    assert_eq!(
        told(&computer),
        [(json!(["Archives", "Notes", "Nouveau", "a.md", "c.md"]), false)]
    );
}

#[test]
fn prj_7_a_file_that_another_editor_replaces_is_told() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    computer.settle();
    for content in ["b", "c"] {
        project.write_file(".a.md.swp", content.as_bytes());
        fs::rename(project.folder.join(".a.md.swp"), project.folder.join("a.md")).expect("replaced");
        assert_eq!(told(&computer), [(json!(["a.md"]), false)]);
        computer.settle();
    }
}

#[test]
fn prj_7_what_is_hidden_is_not_told() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b"a"), (".git/index", b"")]);
    let outside = computer.folder("Ailleurs", &[("a.md", b"a")]);
    link(&outside, &project.folder.join("Lien"));
    computer.settle();
    project.write_file(".git/index", b"a");
    project.write_file(".git/objects/ab/cd", b"a");
    project.write_file(".DS_Store", b"a");
    project.write_file("Notes.md/.obsidian/app.json", b"a");
    crate::testing::write(&outside, "a.md", b"b");
    assert_eq!(told(&computer), [(json!(["Notes.md"]), false)]);
}

#[test]
fn tag_7_a_change_of_the_tags_by_another_application_is_told() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    computer.settle();

    project.write_file(PROJECT_FILE, br#"{ "version": 1, "entries": { "a.md": {} } }"#);
    assert_eq!(told_once(&computer), [(json!([]), true)]);
    computer.settle();
    // The tags follow the move of the page, which knows it.
    rename(&project, "a.md", "b.md");
    assert_eq!(told(&computer), []);
    fs::remove_dir_all(project.folder.join(PROJECT_FOLDER)).expect("removed");
    assert_eq!(told_once(&computer), [(json!([]), true)]);
}

#[test]
fn prj_7_many_changes_are_told_as_anything() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[]);
    computer.settle();
    {
        // The watch waits for it to tell its first group: the second one has all the others, even on a slow machine.
        let folder = project.shared();
        let _alone = folder.change();
        for number in 0..=2 * MOST_PATHS {
            project.write_file(&format!("{number}.md"), b"a");
        }
    }
    computer.wait_for_change(is_anything);
}

#[test]
fn prj_7_the_folder_of_the_project_can_go_away_and_come_back() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    computer.settle();
    let elsewhere = computer.projects().join("Ailleurs");

    fs::rename(&project.folder, &elsewhere).expect("moved");
    computer.wait_for_change(is_anything);
    computer.settle();
    fs::rename(&elsewhere, &project.folder).expect("moved back");
    computer.wait_for_change(is_anything);
    computer.settle();
    project.write_file("a.md", b"b");
    computer.wait_for_change(has("a.md"));

    fs::remove_dir_all(&project.folder).expect("removed");
    computer.wait_for_change(is_anything);
    computer.settle();
    project.write_file("b.md", b"b");
    computer.wait_for_change(is_anything);
    computer.settle();
    project.write_file("b.md", b"c");
    computer.wait_for_change(has("b.md"));
}

#[test]
fn a_folder_that_the_system_cannot_watch_is_read_again_from_time_to_time() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b"a")]);
    let shared = project.shared();
    let (messages, received) = channel();
    let mut watcher = FolderWatcher {
        folder: shared.clone(),
        messages,
        stopped: Arc::default(),
        tell: |_| (),
        identity: None,
        system: None,
    };
    let config = Config::default().with_poll_interval(Duration::from_millis(100));
    watcher.system = watcher.start::<PollWatcher>(&shared.root, config).ok();
    project.write_file("Notes/b.md", b"b");
    project.write_file("a.md", b"other");
    let mut keys = BTreeSet::new();
    while !(keys.contains("Notes") && keys.contains("a.md")) {
        if let Message::Entry(key, _) = received.recv_timeout(Duration::from_secs(10)).expect("a change") {
            keys.insert(key);
        }
    }
}

#[test]
fn an_error_of_the_system_may_hide_any_change() {
    let root = Root::new(&std::env::temp_dir()).expect("a folder");
    let limit = to_messages(&root, Err(notify::Error::new(ErrorKind::MaxFilesWatch)));
    assert!(matches!(limit[..], [Message::Limit]));
    let error = to_messages(&root, Err(notify::Error::generic("unknown")));
    assert!(matches!(error[..], [Message::Unknown]));
    let rescan = notify::Event::new(EventKind::Other).set_flag(notify::event::Flag::Rescan);
    assert!(matches!(to_messages(&root, Ok(rescan))[..], [Message::Unknown]));
}

#[test]
fn a_command_of_a_closed_project_does_not_run_with_one_of_the_next() {
    let computer = Computer::new();
    let first = computer.open("Roman", &[]).shared();
    let second = computer.open("Essai", &[]);
    let change = first.change();
    let is_free = |folder: &Folder| folder.one_at_a_time.try_lock().is_ok();
    assert!(!is_free(&second.shared()));
    drop(change);
    assert!(is_free(&second.shared()));
    projects::close(second.app(), second.id()).expect("closed");
}
