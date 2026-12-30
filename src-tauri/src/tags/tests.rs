use serde_json::{json, Value};
use std::fs;

use super::*;
use crate::documents;
use crate::project_file::{PROJECT_FILE, PROJECT_FOLDER};
use crate::testing::{code, path, Computer, Opened};

fn tags(project: &Opened) -> ProjectTags {
    list(project.app(), project.id()).expect("the tags")
}

fn made(project: &Opened, name: &str, color: TagColor) -> Tag {
    create(project.app(), project.id(), name.into(), color).expect("a new tag")
}

fn put(project: &Opened, entry: &str, ids: &[&TagId]) -> Result<()> {
    let ids = ids.iter().map(|id| (*id).clone()).collect();
    assign(project.app(), project.id(), path(entry), ids)
}

fn file(project: &Opened) -> Value {
    serde_json::from_slice(&project.read_file(PROJECT_FILE)).expect("JSON")
}

fn assigned(entries: &[(&str, &[&Tag])]) -> BTreeMap<EntryPath, Vec<TagId>> {
    let entry = |(entry, tags): &(&str, &[&Tag])| (path(entry), tags.iter().map(|tag| tag.id.clone()).collect());
    entries.iter().map(entry).collect()
}

#[test]
fn tag_1_the_tags_are_listed_by_name_and_assign_replaces_those_of_an_entry() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b""), ("Notes/b.md", b"")]);
    assert_eq!(tags(&project), ProjectTags::default());
    // PRJ-3: nothing is written before the first tag, not even to take off what is not there.
    put(&project, "a.md", &[]).expect("nothing to do");
    assert_eq!(project.all_files(), ["Notes", "Notes/b.md", "a.md"]);

    let end = made(&project, "Fini", TagColor::Green);
    let summer = made(&project, "Été", TagColor::Orange);
    let draft = made(&project, "brouillon", TagColor::Gray);
    let again = made(&project, "à relire", TagColor::Red);
    assert_eq!(
        tags(&project).tags,
        [again.clone(), draft.clone(), summer.clone(), end.clone()]
    );

    put(&project, "a.md", &[&end.id, &draft.id, &end.id]).expect("assigned");
    put(&project, "Notes", &[&summer.id]).expect("assigned to a folder");
    assert_eq!(
        tags(&project).assigned,
        assigned(&[("Notes", &[&summer]), ("a.md", &[&end, &draft])])
    );
    put(&project, "a.md", &[&again.id]).expect("replaced");
    put(&project, "Notes", &[]).expect("taken off");
    assert_eq!(tags(&project).assigned, assigned(&[("a.md", &[&again])]));
    assert_eq!(file(&project)["entries"], json!({ "a.md": { "tags": [again.id] } }));

    let renamed = Tag {
        name: "Brouillon".into(),
        color: TagColor::Blue,
        ..draft
    };
    update(project.app(), project.id(), renamed.clone()).expect("changed");
    delete(project.app(), project.id(), again.id.clone()).expect("deleted");
    assert_eq!(tags(&project).tags, [renamed, summer, end]);
    assert_eq!(tags(&project).assigned, BTreeMap::new());
    assert_eq!(file(&project)["entries"], json!({}));
}

#[test]
fn tag_2_a_name_has_no_space_around_and_is_not_taken_in_any_case() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b"")]);
    let summer = made(&project, "Été", TagColor::Orange);
    let end = made(&project, "Fini", TagColor::Green);
    let create_as = |name: &str| create(project.app(), project.id(), name.into(), TagColor::Red);
    for name in ["Été", "été", "ÉTÉ"] {
        assert_eq!(code(create_as(name)), "tagExists", "{name}");
    }
    for name in ["", " ", " Lieu", "Lieu ", "Lieu\n", "\u{a0}Lieu"] {
        assert_eq!(code(create_as(name)), "invalidArgument", "{name:?}");
    }
    // The accents count.
    let other = create_as("ete").expect("another name");
    assert_ne!(other.id, summer.id);

    let taken = Tag {
        name: "été".into(),
        ..end.clone()
    };
    assert_eq!(code(update(project.app(), project.id(), taken)), "tagExists");
    let same = Tag {
        name: "ÉTÉ".into(),
        ..summer.clone()
    };
    update(project.app(), project.id(), same.clone()).expect("its own name in another case");
    let unknown = TagId("unknown".into());
    let absent = Tag {
        id: unknown.clone(),
        ..end.clone()
    };
    assert_eq!(code(update(project.app(), project.id(), absent)), "tagNotFound");
    assert_eq!(
        code(delete(project.app(), project.id(), unknown.clone())),
        "tagNotFound"
    );
    assert_eq!(code(put(&project, "a.md", &[&end.id, &unknown])), "tagNotFound");
    assert_eq!(code(put(&project, "absent.md", &[&end.id])), "notFound");
    assert_eq!(code(put(&project, "Absent/a.md", &[&end.id])), "notFound");
    assert_eq!(tags(&project).tags, [other, same, end]);
    assert_eq!(tags(&project).assigned, BTreeMap::new());
}

#[test]
fn tag_2_two_tags_that_a_merge_named_alike_can_still_be_changed() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[]);
    let content = json!({ "version": 1, "tags": {
        "t1": { "name": "Fini", "color": "green" },
        "t2": { "name": "fini", "color": "red" },
    } });
    project.write_file(PROJECT_FILE, content.to_string().as_bytes());
    let tag = Tag {
        id: TagId("t2".into()),
        name: "fini".into(),
        color: TagColor::Blue,
    };
    update(project.app(), project.id(), tag).expect("a new color");
    assert_eq!(tags(&project).tags.len(), 2);
}

#[test]
fn tag_3_the_tags_follow_a_move_and_go_to_the_trash() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("Notes/a.md", b""), ("Notes 2.md", b"")]);
    let end = made(&project, "Fini", TagColor::Green);
    for entry in ["Notes", "Notes/a.md", "Notes 2.md"] {
        put(&project, entry, &[&end.id]).expect("assigned");
    }
    documents::rename(project.app(), project.id(), path("Notes"), path("Archives"), None).expect("moved");
    let entry: &[&Tag] = &[&end];
    assert_eq!(
        tags(&project).assigned,
        assigned(&[("Archives", entry), ("Archives/a.md", entry), ("Notes 2.md", entry)])
    );
    documents::trash(project.app(), project.id(), path("Archives")).expect("in the trash");
    assert_eq!(tags(&project).assigned, assigned(&[("Notes 2.md", entry)]));
}

#[test]
fn tag_4_the_tags_stay_when_another_application_removes_the_entry() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b"")]);
    let end = made(&project, "Fini", TagColor::Green);
    put(&project, "a.md", &[&end.id]).expect("assigned");
    fs::remove_file(project.folder.join("a.md")).expect("removed");
    assert_eq!(tags(&project).assigned, assigned(&[("a.md", &[&end])]));
    // It can no longer be tagged.
    assert_eq!(code(put(&project, "a.md", &[])), "notFound");
}

#[test]
fn tag_5_the_fields_the_application_does_not_know_are_kept() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b""), ("b.md", b"")]);
    let content = json!({
        "version": 1,
        "author": "Moi",
        "tags": {
            "t1": { "name": "Fini", "color": "green", "icon": "check" },
            "t2": { "name": "Lieu", "color": "blue" },
        },
        "entries": {
            "a.md": { "tags": ["t1", "t2"], "goal": 2000 },
            "b.md": { "tags": ["t1"], "goal": 10 },
            "../ailleurs.md": { "tags": [] },
        },
    });
    project.write_file(PROJECT_FILE, content.to_string().as_bytes());
    let tag = Tag {
        id: TagId("t1".into()),
        name: "Terminé".into(),
        color: TagColor::Gray,
    };
    update(project.app(), project.id(), tag).expect("changed");
    put(&project, "b.md", &[]).expect("taken off");
    delete(project.app(), project.id(), TagId("t2".into())).expect("deleted");
    assert_eq!(
        file(&project),
        json!({
            "version": 1,
            "author": "Moi",
            "tags": { "t1": { "name": "Terminé", "color": "gray", "icon": "check" } },
            "entries": {
                "a.md": { "tags": ["t1"], "goal": 2000 },
                "b.md": { "tags": [], "goal": 10 },
                "../ailleurs.md": { "tags": [] },
            },
        })
    );
}

#[test]
fn tag_6_a_file_that_is_not_understood_is_never_replaced() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b"")]);
    for (content, expected) in [
        (&b"{ \"version\": 1,"[..], "projectFileInvalid"),
        (br#"{ "version": 2, "tags": {} }"#, "projectFileTooRecent"),
    ] {
        project.write_file(PROJECT_FILE, content);
        let tag = Tag {
            id: TagId("t1".into()),
            name: "Fini".into(),
            color: TagColor::Green,
        };
        assert_eq!(code(list(project.app(), project.id())), expected);
        assert_eq!(
            code(create(project.app(), project.id(), "Fini".into(), TagColor::Green)),
            expected
        );
        assert_eq!(code(update(project.app(), project.id(), tag.clone())), expected);
        assert_eq!(code(delete(project.app(), project.id(), tag.id.clone())), expected);
        assert_eq!(code(put(&project, "a.md", &[])), expected);
        assert_eq!(project.read_file(PROJECT_FILE), content);
    }
}

#[test]
fn tag_7_the_changes_of_the_page_are_not_told_and_those_of_others_are() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b"")]);
    computer.settle();
    let end = made(&project, "Fini", TagColor::Green);
    put(&project, "a.md", &[&end.id]).expect("assigned");
    delete(project.app(), project.id(), end.id).expect("deleted");
    assert_eq!(computer.changes(), Vec::<Value>::new());

    project.write_file(PROJECT_FILE, br#"{ "version": 1 }"#);
    computer.wait_for_change(|change| change["tags"] == true && change["paths"] == json!([]));
}

#[test]
fn changes_made_at_the_same_time_are_all_kept() {
    let computer = Computer::new();
    let files: Vec<_> = (0..12).map(|number| format!("{number}.md")).collect();
    let project = computer.open(
        "Roman",
        &files.iter().map(|name| (name.as_str(), &b""[..])).collect::<Vec<_>>(),
    );
    let end = made(&project, "Fini", TagColor::Green);
    std::thread::scope(|scope| {
        for name in &files {
            let (project, end) = (&project, &end);
            scope.spawn(move || {
                made(project, name, TagColor::Red);
                put(project, name, &[&end.id]).expect("assigned");
            });
        }
    });
    let all = tags(&project);
    assert_eq!((all.tags.len(), all.assigned.len()), (13, 12));
    let files_of_the_application: Vec<_> = project
        .all_files()
        .into_iter()
        .filter(|name| name.starts_with('.'))
        .collect();
    assert_eq!(files_of_the_application, [PROJECT_FOLDER, PROJECT_FILE]);
}

#[test]
fn a_project_whose_folder_is_gone_says_so() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[]);
    fs::remove_dir_all(&project.folder).expect("removed");
    let result = create(project.app(), project.id(), "Fini".into(), TagColor::Green);
    assert_eq!(code(result), "projectMissing");
}
