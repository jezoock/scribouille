use super::*;
use crate::documents;
use crate::testing::{code, link, path, Computer};
use serde_json::json;

#[test]
fn prj_1_the_user_chooses_the_folder_or_gives_up() {
    let computer = Computer::new();
    let roman = computer.open("Roman", &[]);
    assert_eq!(roman.project.name, "Roman");
    assert!(roman.project.location.ends_with("Roman"));
    assert!(!roman.project.location.contains(r"\\?\"), "{}", roman.project.location);

    computer.choose(None);
    assert_eq!(open(computer.app()), Ok(None));
    assert!(opened(computer.app(), &roman.id()).is_ok());
}

#[test]
fn prj_2_one_project_is_open_at_a_time() {
    let computer = Computer::new();
    let first = computer.open("Roman", &[("notes.md", b"a")]);
    let second = computer.open("Essai", &[]);

    assert_eq!(
        code(documents::read(computer.app(), first.id(), path("notes.md"))),
        "projectNotOpen"
    );
    assert_eq!(code(close(computer.app(), first.id())), "projectNotOpen");
    close(computer.app(), second.id()).expect("closed");
    assert_eq!(code(documents::tree(computer.app(), second.id())), "projectNotOpen");
}

#[test]
fn prj_3_opening_a_project_writes_nothing_in_it() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("notes.md", b"a")]);
    documents::tree(computer.app(), project.id()).expect("the tree");
    close(computer.app(), project.id()).expect("closed");
    assert_eq!(project.all_files(), ["notes.md"]);
}

#[test]
fn prj_4_the_recent_projects_are_listed_once_and_keep_their_id() {
    let computer = Computer::new();
    assert_eq!(recent(computer.app()), Ok(vec![]));
    let first = computer.open("Roman", &[("notes.md", b"a")]);
    let second = computer.open("Essai", &[]);
    assert_eq!(
        recent(computer.app()),
        Ok(vec![second.project.clone(), first.project.clone()])
    );

    assert_eq!(reopen(computer.app(), first.id()), Ok(first.project.clone()));
    // Already open: nothing changes.
    assert_eq!(reopen(computer.app(), first.id()), Ok(first.project.clone()));
    assert_eq!(
        recent(computer.app()),
        Ok(vec![first.project.clone(), second.project.clone()])
    );
    assert_eq!(
        code(reopen(computer.app(), ProjectId("unknown".into()))),
        "projectNotOpen"
    );

    // The same folder by another way: a link, `.`, another case.
    let mut ways = vec![
        computer.projects().join(".").join("Essai"),
        computer.projects().join("Roman/../Essai"),
    ];
    if link(&second.folder, &computer.projects().join("Lien")) {
        ways.push(computer.projects().join("Lien"));
    }
    if computer.projects().join("ESSAI").exists() {
        ways.push(computer.projects().join("ESSAI"));
    }
    for way in ways {
        computer.choose(Some(&way));
        assert_eq!(open(computer.app()), Ok(Some(second.project.clone())), "{way:?}");
    }
    assert_eq!(recent(computer.app()).expect("the projects").len(), 2);
}

#[test]
fn prj_4_a_project_whose_folder_is_missing_stays_in_the_list_and_does_not_close_the_other() {
    let computer = Computer::new();
    let first = computer.open("Roman", &[]);
    let second = computer.open("Essai", &[]);
    fs::remove_dir(&first.folder).expect("removed");

    assert_eq!(code(reopen(computer.app(), first.id())), "projectMissing");
    assert!(opened(computer.app(), &second.id()).is_ok());
    assert_eq!(
        recent(computer.app()),
        Ok(vec![second.project.clone(), first.project.clone()])
    );
    assert_eq!(
        settings::read(computer.app()).expect("the settings").last_project,
        Some(second.id())
    );

    fs::write(&first.folder, b"a file").expect("written");
    assert!(["projectMissing", "diskFailed"].contains(&code(reopen(computer.app(), first.id())).as_str()));
}

#[test]
fn prj_5_the_last_project_is_remembered_until_the_user_closes_it() {
    let computer = Computer::new();
    let last = || settings::read(computer.app()).expect("the settings").last_project;
    let project = computer.open("Roman", &[]);
    assert_eq!(last(), Some(project.id()));
    close(computer.app(), project.id()).expect("closed");
    assert_eq!(last(), None);
    assert_eq!(recent(computer.app()), Ok(vec![project.project]));
}

#[test]
fn prj_6_a_project_is_created_in_a_new_folder_only() {
    let computer = Computer::new();
    let new = |name: &str, folder: Option<&Path>| {
        computer.choose(folder);
        create(computer.app(), path(name))
    };
    let parent = computer.projects();
    let project = new("Nouveau roman", Some(&parent))
        .expect("created")
        .expect("a project");
    assert_eq!(project.name, "Nouveau roman");
    assert!(parent.join("Nouveau roman").is_dir());
    assert!(opened(computer.app(), &project.id).is_ok());

    assert_eq!(code(new("Nouveau roman", Some(&parent))), "alreadyExists");
    assert_eq!(new("Autre", None), Ok(None));
    assert!(!parent.join("Autre").exists());
    assert_eq!(code(create(computer.app(), path("a/b"))), "invalidPath");
}

#[test]
fn prj_7_the_page_is_told_what_another_application_changes_and_not_what_it_does() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("Chapitres/01.md", b"a")]);
    computer.settle();
    let change = |paths: &[&str]| json!({ "project": project.id(), "paths": paths, "tags": false });

    documents::create(project.app(), project.id(), path("notes.md"), "a".into()).expect("created");
    project.write_file("Chapitres/01.md", b"b");
    computer.wait_for_change(|told| *told == change(&["Chapitres/01.md"]));
    fs::remove_dir_all(project.folder.join("Chapitres")).expect("removed");
    let told = computer.wait_for_change(|told| *told == change(&["Chapitres"]));
    assert!(
        !told.iter().any(|told| told.to_string().contains("notes.md")),
        "{told:?}"
    );

    // Once closed, nothing more.
    close(computer.app(), project.id()).expect("closed");
    computer.settle();
    project.write_file("notes.md", b"b");
    assert_eq!(computer.changes(), [json!(null); 0]);
}

#[test]
fn prj_7_only_the_open_project_is_watched() {
    let computer = Computer::new();
    let first = computer.open("Roman", &[]);
    let second = computer.open("Essai", &[]);
    computer.settle();
    first.write_file("a.md", b"a");
    second.write_file("b.md", b"b");
    computer.wait_for_change(|told| told["paths"] == json!(["b.md"]));
    assert!(computer
        .changes()
        .iter()
        .all(|told| told["project"] == json!(second.id())));
}

#[test]
fn the_location_of_a_project_is_written_for_the_user() {
    let computer = Computer::new();
    let shared = RecentProject {
        id: ProjectId("p2".into()),
        folder: r"\\?\UNC\serveur\partage\Roman".into(),
    };
    assert_eq!(describe(computer.app(), &shared).location, r"\\serveur\partage\Roman");

    let home = computer.app().path().home_dir().expect("a home folder");
    let recent = RecentProject {
        id: ProjectId("p1".into()),
        folder: home.join("Documents").join("Roman"),
    };
    let expected = Path::new("~").join("Documents").join("Roman").display().to_string();
    assert_eq!(describe(computer.app(), &recent).location, expected);
}

#[test]
fn doc_10_the_system_takes_a_file_in_its_trash_or_leaves_it() {
    let computer = Computer::new();
    let name = format!("scribouille-test-{}.md", uuid::Uuid::new_v4().simple());
    let folder = computer.folder("Roman", &[(&name, b"a")]);
    let file = Root::new(&folder).expect("the folder").join(&name);

    let system = System(computer.app().clone());
    let is_in_trash = system.trash(&file);
    assert_ne!(is_in_trash, file.exists());
    assert!(!system.trash(&file.with_file_name("absent.md")));
    if !is_in_trash {
        eprintln!("not tested: this computer has no trash");
        return;
    }
    // On macOS, only the user can look into the trash.
    #[cfg(not(target_os = "macos"))]
    {
        let mut items = trash::os_limited::list().expect("the trash");
        items.retain(|item| Path::new(&item.name).file_stem() == Path::new(&name).file_stem());
        assert_eq!(items.len(), 1);
        trash::os_limited::purge_all(items).expect("removed from the trash");
    }
}
