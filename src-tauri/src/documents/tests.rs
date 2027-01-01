use super::*;
use crate::disk::LARGEST_FILE;
use crate::project_file::PROJECT_FILE;
use crate::testing::{code, link, path, Computer, Opened, DOCUMENT_TYPES};
use crate::watch::lock;
use std::thread;

impl Opened {
    fn read(&self, at: &str) -> Result<DocumentContent> {
        read(self.app(), self.id(), path(at))
    }

    fn write(&self, at: &str, text: &str, base: &Revision) -> Result<Revision> {
        write(self.app(), self.id(), path(at), text.into(), base.clone())
    }

    fn create(&self, at: &str, text: &str) -> Result<Revision> {
        create(self.app(), self.id(), path(at), text.into())
    }

    fn create_folder(&self, at: &str) -> Result<()> {
        create_folder(self.app(), self.id(), path(at))
    }

    fn rename(&self, from: &str, to: &str) -> Result<()> {
        rename(self.app(), self.id(), path(from), path(to), None)
    }

    fn put(&self, from: &str, to: &str, side: Side, other: &str) -> Result<()> {
        let beside = Beside {
            path: path(other),
            side,
        };
        rename(self.app(), self.id(), path(from), path(to), Some(beside))
    }

    fn trash(&self, at: &str) -> Result<()> {
        trash(self.app(), self.id(), path(at))
    }

    fn tree(&self) -> Vec<String> {
        let mut paths = self.order();
        paths.sort();
        paths
    }

    /// Every entry, in the order of the project.
    fn order(&self) -> Vec<String> {
        fn add(entries: Vec<Entry>, paths: &mut Vec<String>) {
            for entry in entries {
                match entry {
                    Entry::Folder { path, children } => {
                        paths.push(path.to_string());
                        add(children, paths);
                    }
                    Entry::File { path, children, .. } => {
                        paths.push(path.to_string());
                        add(children.unwrap_or_default(), paths);
                    }
                }
            }
        }
        let mut paths = Vec::new();
        add(tree(self.app(), self.id()).expect("the tree"), &mut paths);
        paths
    }
}

#[test]
fn the_extension_gives_the_type_of_a_document() {
    let document_type = |at: &str| DocumentType::of(&path(at));

    assert_eq!(document_type("Chapitres/01.md"), Some(DocumentType::Markdown));
    assert_eq!(document_type("notes.TXT"), Some(DocumentType::Plain));
    assert_eq!(document_type("roman.v2.md"), Some(DocumentType::Markdown));
    for path in ["image.png", "page.html", "sans-extension", "dossier.md/fichier"] {
        assert_eq!(document_type(path), None, "{path}");
    }
}

/// With an extension that no other test has.
#[test]
fn plg_2_a_type_of_a_plugin_is_one_like_the_others_while_the_plugin_is_there() {
    let _types = lock(&DOCUMENT_TYPES);
    let computer = Computer::new();
    let project = computer.open("Roman", &[("Un.sampling", b"a"), ("Un/Deux.md", b""), ("Un.txt", b"")]);
    let entries = || {
        let entries = tree(project.app(), project.id()).expect("the tree");
        let entry = |entry| match entry {
            Entry::File {
                path,
                document_type,
                children,
                ..
            } => (path.to_string(), document_type, children.is_some()),
            Entry::Folder { path, .. } => (path.to_string(), None, true),
        };
        entries.into_iter().map(entry).collect::<Vec<_>>()
    };
    let is_known = || serde_json::from_value::<DocumentType>("sample".into()).is_ok();
    let created = |at: &str| create(project.app(), project.id(), path(at), String::new());
    let without = [
        ("Un.txt".to_string(), Some(DocumentType::Plain), true),
        ("Un.sampling".to_string(), None, false),
    ];
    assert_eq!(entries(), without);
    assert!(!is_known());
    assert_eq!(code(created("Trois.sampling")), "notEditable");

    let sample = DocumentType::OfPlugin("sample".into());
    DocumentType::add(vec![("sampling".into(), "sample".into())]);
    assert!(is_known());
    let content = read(project.app(), project.id(), path("Un.sampling")).expect("a document");
    assert_eq!(content.document_type, sample);
    created("Trois.sampling").expect("a new document");
    // Those of the application come first: they keep their folder.
    assert_eq!(
        entries(),
        [
            ("Trois.sampling".to_string(), Some(sample.clone()), false),
            ("Un.sampling".to_string(), Some(sample.clone()), false),
            ("Un.txt".to_string(), Some(DocumentType::Plain), true),
        ]
    );
    trash(project.app(), project.id(), path("Trois.sampling")).expect("in the trash");
    rename(
        project.app(),
        project.id(),
        path("Un.txt"),
        path("Quatre.sampling"),
        None,
    )
    .expect("another type");
    assert_eq!(
        project
            .all_files()
            .iter()
            .filter(|path| path.starts_with("Quatre"))
            .count(),
        3
    );
    rename(
        project.app(),
        project.id(),
        path("Quatre.sampling"),
        path("Un.txt"),
        None,
    )
    .expect("back");

    DocumentType::add(Vec::new());
    assert_eq!(entries(), without);
}

#[test]
fn par_1_a_document_of_an_official_plugin_keeps_its_folder_and_its_place_without_the_plugin() {
    let _types = lock(&DOCUMENT_TYPES);
    let computer = Computer::new();
    let files = [
        "Film.fountain",
        "Film/a.md",
        "Un.fountain",
        "Un.md",
        "Un/a.md",
        "Deux.fountain",
        "Deux.other",
        "Deux/a.md",
    ];
    let project = computer.open("Roman", &files.map(|path| (path, &b""[..])));
    // The document of each folder, and its type.
    let pairs = || {
        let entries = tree(project.app(), project.id()).expect("the tree");
        let pair = |entry| match entry {
            Entry::File {
                path,
                document_type,
                children: Some(_),
                ..
            } => Some((path.to_string(), document_type)),
            _ => None,
        };
        entries.into_iter().filter_map(pair).collect::<Vec<_>>()
    };
    let expected = |document_type: Option<DocumentType>| {
        [
            ("Deux.fountain".to_string(), document_type.clone()),
            ("Film.fountain".to_string(), document_type),
            ("Un.md".to_string(), Some(DocumentType::Markdown)),
        ]
    };
    assert_eq!(pairs(), expected(None));
    assert_eq!(code(project.read("Film.fountain")), "notEditable");
    assert_eq!(code(project.create("Trois.fountain", "")), "notEditable");
    let before = project.all_files();
    project.rename("Film.fountain", "Court.fountain").expect("moved");
    assert!(project.all_files().contains(&"Court/a.md".to_string()));
    project.rename("Court", "Film").expect("moved");
    assert_eq!(project.all_files(), before);

    // A plugin that comes before it does not change its place.
    DocumentType::add(vec![
        ("other".into(), "another".into()),
        ("fountain".into(), "screenplay".into()),
    ]);
    assert_eq!(pairs(), expected(Some(DocumentType::OfPlugin("screenplay".into()))));
    DocumentType::add(Vec::new());
}

#[test]
fn doc_2_the_tree_has_the_folders_and_the_files_with_their_type() {
    let computer = Computer::new();
    let project = computer.open(
        "Roman",
        &[
            ("Chapitres/01.md", b""),
            ("notes.TXT", b""),
            ("carte.png", b""),
            (".gitignore", b""),
            (".git/config", b""),
            (".scribouille/project.json", b"{ \"version\": 1 }"),
        ],
    );
    fs::create_dir(project.folder.join("Vide")).expect("a folder");
    if link(&project.folder.join("Chapitres"), &project.folder.join("Lien")) {
        link(&project.folder.join("notes.TXT"), &project.folder.join("lien.md"));
    }

    let mut entries = tree(project.app(), project.id()).expect("the tree");
    entries.sort_by_key(|entry| match entry {
        Entry::Folder { path, .. } | Entry::File { path, .. } => path.to_string(),
    });
    let file = |at: &str, document_type, folder: Option<&str>| Entry::File {
        path: path(at),
        document_type,
        folder: folder.map(path),
        children: None,
    };
    assert_eq!(
        entries,
        [
            Entry::Folder {
                path: path("Chapitres"),
                children: vec![file(
                    "Chapitres/01.md",
                    Some(DocumentType::Markdown),
                    Some("Chapitres/01")
                )]
            },
            Entry::Folder {
                path: path("Vide"),
                children: vec![]
            },
            file("carte.png", None, None),
            file("notes.TXT", Some(DocumentType::Plain), Some("notes")),
        ]
    );
}

#[test]
fn doc_2_a_name_that_is_not_unicode_or_not_allowed_is_left_out() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("notes.md", b"")]);
    #[cfg(unix)]
    let strange: std::ffi::OsString = std::os::unix::ffi::OsStringExt::from_vec(b"\xff.md".to_vec());
    #[cfg(windows)]
    let strange: std::ffi::OsString = std::os::windows::ffi::OsStringExt::from_wide(&[0xd800, 0x2e, 0x6d, 0x64]);
    // The disks of macOS refuse it.
    let exists = fs::write(project.folder.join(&strange), b"a").is_ok();
    assert!(exists || cfg!(target_os = "macos"));
    #[cfg(unix)]
    fs::write(project.folder.join("a\\b.md"), b"a").expect("a file");

    assert_eq!(project.tree(), ["notes.md"]);
    assert_eq!(project.folder.join(strange).exists(), exists);
}

#[cfg(unix)]
#[test]
fn doc_2_what_is_not_a_file_is_left_out_and_never_read() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[]);
    let made = std::process::Command::new("mkfifo")
        .arg(project.folder.join("tube.md"))
        .status();
    assert!(made.is_ok_and(|status| status.success()));

    assert_eq!(project.tree(), [""; 0]);
    assert_eq!(code(project.read("tube.md")), "notEditable");
}

#[cfg(unix)]
#[test]
fn doc_2_a_tree_deeper_than_any_project_is_cut() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[]);
    let mut folder = project.folder.clone();
    folder.extend(std::iter::repeat_n("a", 300));
    fs::create_dir_all(folder).expect("the folders");

    assert_eq!(project.tree().len(), DEEPEST_FOLDER);
}

const CONTENTS: &[&str] = &[
    "a\nb\n",
    "\u{feff}a\r\nb\r\n",
    "a\nb",
    "a\r\nb",
    "a\nb\n\n\n",
    "a\r\nb\nc\r\n",
    "a\r\nb\nc\n",
    "a\rb\r\r\nc",
    "\r\n",
    "\n",
    "",
    "\u{feff}",
    "\u{feff}\u{feff}a",
    "été 👩‍💻\u{2028}\n",
];

#[test]
fn doc_3_the_text_that_was_read_is_written_without_changing_a_byte() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[]);
    for content in CONTENTS {
        project.write_file("notes.md", content.as_bytes());
        let DocumentContent { text, revision, .. } = project.read("notes.md").expect("a document");
        assert_eq!(
            text,
            content
                .strip_prefix('\u{feff}')
                .unwrap_or(content)
                .replace("\r\n", "\n"),
            "{content:?}"
        );
        assert_eq!(project.write("notes.md", &text, &revision), Ok(revision), "{content:?}");
        assert_eq!(project.read_file("notes.md"), content.as_bytes(), "{content:?}");
    }
}

#[test]
fn doc_4_a_document_keeps_its_format_when_its_text_changes() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[]);
    for (content, texts, expected) in [
        ("\u{feff}a\r\n", &["a\nb\n"][..], "\u{feff}a\r\nb\r\n"),
        ("\u{feff}a\r\n", &["c"], "\u{feff}c\r\n"),
        // Even when a save comes while the document is empty.
        ("\u{feff}a\r\n", &["", "d\ne"], "\u{feff}d\r\ne\r\n"),
        ("a\nb", &["c\n\n"], "c"),
        ("a\nb", &["", "d\n"], "d"),
        ("a\nb", &["\n"], ""),
        ("a\r\nb\r\nc\n", &["d\ne\n"], "d\r\ne\r\n"),
        ("a\r\nb\n", &["d\ne\n"], "d\ne\n"),
        ("a\nb\n\n\n", &["c\n\n\n"], "c\n\n\n"),
        ("", &["a"], "a\n"),
        ("\u{feff}", &["a"], "\u{feff}a\n"),
        ("a", &["b\r\nc"], "b\nc"),
    ] {
        project.write_file("notes.md", content.as_bytes());
        let mut revision = project.read("notes.md").expect("a document").revision;
        for text in texts {
            revision = project
                .write("notes.md", text, &revision)
                .expect("the document is written");
        }
        let written = String::from_utf8(project.read_file("notes.md")).expect("UTF-8");
        assert_eq!(written, expected, "{content:?} {texts:?}");
    }
}

#[test]
fn doc_5_a_document_that_changed_on_the_disk_is_not_written() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("notes.md", b"a\n")]);
    let base = project.read("notes.md").expect("a document").revision;

    for content in [&b"b\n"[..], b"\xe9", b"a\r\n", b""] {
        project.write_file("notes.md", content);
        assert_eq!(code(project.write("notes.md", "c\n", &base)), "conflict");
        assert_eq!(project.read_file("notes.md"), content);
    }
    let theirs = project.read("notes.md").expect("a document").revision;
    project
        .write("notes.md", "c\n", &theirs)
        .expect("the document is written");
    assert_eq!(project.read_file("notes.md"), b"c\n");

    fs::remove_file(project.folder.join("notes.md")).expect("removed");
    assert_eq!(code(project.write("notes.md", "c\n", &base)), "notFound");
    assert_eq!(project.all_files(), [""; 0]);
}

#[test]
fn doc_5_only_one_of_the_writes_that_start_from_a_revision_succeeds() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("notes.md", b"a\n")]);
    for _ in 0..10 {
        let base = project.read("notes.md").expect("a document").revision;
        let results: Vec<_> = thread::scope(|scope| {
            let write = |number: usize| {
                let (project, base) = (&project, &base);
                scope.spawn(move || {
                    let text = format!("{number} {}\n", uuid::Uuid::new_v4());
                    (project.write("notes.md", &text, base), text)
                })
            };
            let threads: Vec<_> = (0..8).map(write).collect();
            threads
                .into_iter()
                .map(|thread| thread.join().expect("no panic"))
                .collect()
        });
        let written: Vec<_> = results.iter().filter(|(result, _)| result.is_ok()).collect();
        assert_eq!(written.len(), 1, "{results:?}");
        assert_eq!(project.read_file("notes.md"), written[0].1.as_bytes());
        assert_eq!(results.iter().filter(|(result, _)| result.is_err()).count(), 7);
    }
    assert_eq!(project.all_files(), ["notes.md"]);
}

#[test]
fn doc_5_a_revision_that_the_backend_did_not_give_writes_nothing() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("notes.md", b"a\n"), ("latin1.md", b"\xe9")]);
    for (base, expected) in [("", "invalidArgument"), (":n", "conflict"), ("é:bwn", "conflict")] {
        assert_eq!(
            code(project.write("notes.md", "b\n", &Revision(base.into()))),
            expected,
            "{base}"
        );
    }
    let forged = Revision::new(&hash(b"\xe9"), Format::NEW);
    assert_eq!(code(project.write("latin1.md", "b\n", &forged)), "notUtf8");
    assert_eq!(project.read_file("notes.md"), b"a\n");
    assert_eq!(project.read_file("latin1.md"), b"\xe9");
}

#[test]
fn doc_6_the_same_bytes_have_the_same_revision() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("notes.md", b"a\n")]);
    let base = project.read("notes.md").expect("a document").revision;

    let written = project
        .write("notes.md", "b\n", &base)
        .expect("the document is written");
    assert_ne!(written, base);
    assert_eq!(project.read("notes.md").expect("a document").revision, written);
    assert_eq!(project.write("notes.md", "a\n", &written), Ok(base.clone()));

    project.rename("notes.md", "idées.md").expect("moved");
    project.write("idées.md", "c\n", &base).expect("the revision follows");
}

/// A project from elsewhere may have one that takes no place on its disk, and would take all the memory.
#[test]
fn doc_11_a_file_that_is_too_large_is_not_read() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b"a"), (PROJECT_FILE, br#"{ "version": 1 }"#)]);
    let revision = project.read("a.md").expect("a document").revision;
    for path in ["a.md", PROJECT_FILE] {
        let file = fs::OpenOptions::new().write(true).open(project.folder.join(path));
        file.and_then(|file| file.set_len(LARGEST_FILE + 1))
            .expect("a large file");
    }
    assert_eq!(code(project.read("a.md")), "tooLarge");
    assert_eq!(code(project.write("a.md", "b", &revision)), "tooLarge");
    assert_eq!(code(crate::tags::list(project.app(), project.id())), "tooLarge");
    assert_eq!(
        fs::metadata(project.folder.join("a.md")).expect("a file").len(),
        LARGEST_FILE + 1
    );
}

#[test]
fn doc_7_what_is_not_utf_8_or_has_no_type_is_refused() {
    let computer = Computer::new();
    let project = computer.open(
        "Roman",
        &[
            ("latin1.md", b"L\xe9a"),
            ("utf16.txt", b"\xff\xfea\0"),
            ("carte.png", b""),
            ("Notes.md/a.md", b""),
        ],
    );
    assert_eq!(code(project.read("latin1.md")), "notUtf8");
    assert_eq!(code(project.read("utf16.txt")), "notUtf8");
    for path in ["carte.png", "Notes.md"] {
        assert_eq!(code(project.read(path)), "notEditable", "{path}");
        assert_eq!(
            code(project.write(path, "", &Revision(":".into()))),
            "notEditable",
            "{path}"
        );
    }
    assert_eq!(code(project.create("plan.png", "")), "notEditable");
    assert_eq!(code(project.read("absent.md")), "notFound");
    assert_eq!(code(project.read("latin1.md/a.md")), "notFound");
}

#[test]
fn doc_8_a_creation_replaces_nothing_and_needs_its_folder() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("notes.md", b"a")]);

    project.create_folder("Chapitres").expect("created");
    let revision = project.create("Chapitres/01.md", "un\ndeux").expect("created");
    assert_eq!(project.read_file("Chapitres/01.md"), b"un\ndeux\n");
    assert_eq!(project.read("Chapitres/01.md").expect("a document").revision, revision);
    project.create("vide.md", "").expect("created");
    assert_eq!(project.read_file("vide.md"), b"");

    assert_eq!(code(project.create("notes.md", "")), "alreadyExists");
    assert_eq!(code(project.create_folder("notes.md")), "alreadyExists");
    assert_eq!(code(project.create_folder("Chapitres")), "alreadyExists");
    assert_eq!(code(project.create("Absent/01.md", "")), "notFound");
    assert_eq!(code(project.create_folder("notes.md/Notes")), "notFound");
    assert_eq!(
        project.all_files(),
        ["Chapitres", "Chapitres/01.md", "notes.md", "vide.md"]
    );
    assert_eq!(project.read_file("notes.md"), b"a");
}

#[test]
fn doc_8_one_of_the_creations_of_a_document_succeeds() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[]);
    let created = thread::scope(|scope| {
        let threads: Vec<_> = (0..8)
            .map(|_| scope.spawn(|| project.create("notes.md", "a").is_ok()))
            .collect();
        threads
            .into_iter()
            .map(|thread| thread.join().expect("no panic"))
            .filter(|ok| *ok)
            .count()
    });
    assert_eq!(created, 1);
    assert_eq!(project.all_files(), ["notes.md"]);
}

#[test]
fn doc_8_a_name_too_long_for_the_disk_is_refused_and_a_long_one_can_be_saved() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[]);
    let name = |length: usize| format!("{}.md", "a".repeat(length - 3));

    let revision = project.create(&name(255), "a\n").expect("created");
    project.write(&name(255), "b\n", &revision).expect("written");
    assert_eq!(project.read_file(&name(255)), b"b\n");
    assert!(["invalidPath", "notFound"].contains(&code(project.create(&name(256), "a")).as_str()));
    assert!(["invalidPath", "notFound"].contains(&code(project.rename(&name(255), &name(256))).as_str()));
    assert_eq!(project.all_files(), [name(255)]);
}

#[test]
fn doc_8_a_path_longer_than_the_old_limit_of_windows_works() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[]);
    let mut at = String::new();
    for _ in 0..4 {
        at.push_str(&"d".repeat(100));
        project.create_folder(&at).expect("created");
        at.push('/');
    }
    let revision = project.create(&format!("{at}a.md"), "a\n").expect("created");
    project.write(&format!("{at}a.md"), "b\n", &revision).expect("written");
    project
        .rename(&format!("{at}a.md"), &format!("{at}b.md"))
        .expect("moved");
    assert_eq!(project.read(&format!("{at}b.md")).expect("a document").text, "b\n");
    assert_eq!(project.tree().len(), 5);
}

#[test]
fn doc_9_a_move_takes_all_an_entry_holds_and_replaces_nothing() {
    let computer = Computer::new();
    let project = computer.open(
        "Roman",
        &[
            ("Notes/a.md", b"a"),
            ("Notes/b/c.md", b"c"),
            ("Archives/x.md", b"x"),
            ("a.md", b"racine"),
        ],
    );
    fs::create_dir(project.folder.join("Vide")).expect("a folder");

    assert_eq!(code(project.rename("Notes/a.md", "a.md")), "alreadyExists");
    assert_eq!(code(project.rename("Notes", "Archives")), "alreadyExists");
    assert_eq!(code(project.rename("Notes", "Vide")), "alreadyExists");
    assert_eq!(code(project.rename("a.md", "Vide")), "alreadyExists");
    assert_eq!(code(project.rename("Notes", "Notes/b/Notes")), "invalidPath");
    assert_eq!(code(project.rename("a.md", "a.md/b.md")), "invalidPath");
    assert_eq!(code(project.rename("absent.md", "b.md")), "notFound");
    assert_eq!(code(project.rename("a.md", "Absent/a.md")), "notFound");
    project.rename("a.md", "a.md").expect("nothing to do");
    assert_eq!(project.read_file("a.md"), b"racine");
    assert_eq!(project.read_file("Notes/b/c.md"), b"c");

    project.rename("Notes", "Archives/Notes").expect("moved");
    project.rename("Vide", "Plein").expect("moved");
    assert_eq!(project.read_file("Archives/Notes/b/c.md"), b"c");
    assert!(!project.folder.join("Notes").exists());
}

#[test]
fn doc_9_a_move_can_change_the_case_or_the_accents_of_a_name() {
    let computer = Computer::new();
    let project = computer.open(
        "Roman",
        &[("a.md", b"a"), ("Notes/b.md", b"b"), ("\u{e9}t\u{e9}.md", b"c")],
    );

    project.rename("a.md", "A.md").expect("moved");
    project.rename("Notes", "notes").expect("moved");
    // The same name for macOS, another one elsewhere.
    project
        .rename("\u{e9}t\u{e9}.md", "e\u{301}te\u{301}.md")
        .expect("moved");
    assert_eq!(
        project.all_files(),
        ["A.md", "e\u{301}te\u{301}.md", "notes", "notes/b.md"]
    );
    assert_eq!(project.read_file("notes/b.md"), b"b");
    assert_eq!(code(project.rename("notes", "notes/c")), "invalidPath");
}

#[test]
fn doc_9_another_entry_is_never_replaced_by_a_name_in_another_case() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b"a"), ("b.md", b"b")]);
    let ignores_case = project.folder.join("A.md").exists();
    if ignores_case {
        assert_eq!(code(project.rename("b.md", "A.md")), "alreadyExists");
        assert_eq!(code(project.create("A.md", "")), "alreadyExists");
        assert_eq!(code(project.create_folder("A.MD")), "alreadyExists");
    } else {
        // Two links to the same file are still two entries.
        fs::hard_link(project.folder.join("a.md"), project.folder.join("A.md")).expect("a link");
        assert_eq!(code(project.rename("a.md", "A.md")), "alreadyExists");
    }
    assert_eq!(project.read_file("a.md"), b"a");
    assert_eq!(project.read_file("b.md"), b"b");
}

#[test]
fn doc_10_an_entry_goes_to_the_trash_with_what_it_holds() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("Notes/a.md", b"a"), ("Notes 2/a.md", b"a")]);
    project.trash("Notes").expect("in the trash");
    assert_eq!(project.all_files(), ["Notes 2", "Notes 2/a.md"]);
    assert_eq!(code(project.trash("Notes")), "notFound");

    computer.remove_trash();
    assert_eq!(code(project.trash("Notes 2")), "trashUnavailable");
    assert_eq!(project.all_files(), ["Notes 2", "Notes 2/a.md"]);
}

#[test]
fn par_1_a_document_and_its_folder_are_one_entry() {
    let computer = Computer::new();
    let project = computer.open(
        "Roman",
        &[
            ("Un.md", b""),
            ("Un/a.md", b""),
            ("Un.txt", b""),
            ("Deux.md", b""),
            ("Trois.png", b""),
            ("Trois/a.md", b""),
        ],
    );
    assert_eq!(
        project.order(),
        [
            "Trois",
            "Trois/a.md",
            "Deux.md",
            "Trois.png",
            "Un.md",
            "Un/a.md",
            "Un.txt"
        ]
    );
    let entries = tree(project.app(), project.id()).expect("the tree");
    let folders = entries.iter().filter_map(|entry| match entry {
        Entry::File { folder, children, .. } => {
            Some((folder.as_ref().map(EntryPath::as_str), children.as_ref().map(Vec::len)))
        }
        Entry::Folder { .. } => None,
    });
    assert_eq!(
        folders.collect::<Vec<_>>(),
        [(Some("Deux"), None), (None, None), (Some("Un"), Some(1)), (None, None)]
    );
}

#[test]
fn par_1_a_folder_that_is_a_link_makes_no_pair() {
    let computer = Computer::new();
    let outside = computer.folder("Ailleurs", &[("secret.md", b"secret")]);
    let project = computer.open("Roman", &[("Un.md", b"un"), ("Notes/a.md", b"a"), ("Deux.md", b"deux")]);
    if !link(&outside, &project.folder.join("Un")) {
        return;
    }
    link(&project.folder.join("Notes"), &project.folder.join("Deux"));
    assert_eq!(project.tree(), ["Deux.md", "Notes", "Notes/a.md", "Un.md"]);
    let folder = |at: &str| node_at(&project.shared(), &path(at)).expect("an entry").folder;
    assert_eq!([folder("Un.md"), folder("Deux.md")], [None, None]);

    assert_eq!(code(project.create("Un/b.md", "")), "outsideProject");
    assert_eq!(code(project.rename("Deux.md", "Un/Deux.md")), "outsideProject");
    // The document goes alone, and the link stays.
    project.rename("Un.md", "Trois.md").expect("moved");
    project.trash("Trois.md").expect("in the trash");
    assert!(project
        .folder
        .join("Un")
        .symlink_metadata()
        .expect("a link")
        .is_symlink());
    assert_eq!(fs::read(outside.join("secret.md")).expect("still there"), b"secret");
}

#[test]
fn par_2_both_parts_move_together() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("Un.md", b"un"), ("Un/a.md", b"a"), ("Notes/x.md", b"x")]);
    project.rename("Un.md", "Notes/Deux.txt").expect("moved");
    assert_eq!(
        project.all_files(),
        ["Notes", "Notes/Deux", "Notes/Deux.txt", "Notes/Deux/a.md", "Notes/x.md"]
    );
    assert_eq!(project.read_file("Notes/Deux.txt"), b"un");
    project.rename("Notes/Deux", "deux").expect("moved");
    // Another case, for both.
    project.rename("deux.txt", "DEUX.txt").expect("moved");
    assert_eq!(
        project.all_files(),
        ["DEUX", "DEUX.txt", "DEUX/a.md", "Notes", "Notes/x.md"]
    );

    for to in ["DEUX/DEUX.txt", "DEUX/b/c.txt", "DEUX.txt/a.txt"] {
        assert_eq!(code(project.rename("DEUX.txt", to)), "invalidPath", "{to}");
    }
    project.trash("DEUX.txt").expect("in the trash");
    assert_eq!(project.all_files(), ["Notes", "Notes/x.md"]);
    assert_eq!(computer.trashed(), 2);
}

/// On Windows, both names are the same place for the disk. For the project they never make a pair, and nothing is replaced.
#[test]
fn par_1_a_folder_of_another_case_stays_apart() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("Un.md", b"un"), ("un/a.md", b"a"), ("Deux.md", b"deux")]);
    assert_eq!(project.order(), ["un", "un/a.md", "Deux.md", "Un.md"]);

    project.create("Un/b.md", "b").expect("created");
    let _ = project.create("Un/a.md", "autre");
    let _ = project.rename("Deux.md", "UN.md");
    project.rename("Un.md", "Trois.md").expect("moved");
    assert_eq!(project.read_file("Trois.md"), b"un");
    assert_eq!(project.read_file("un/a.md"), b"a");
    let files = project.all_files();
    assert!(
        files.contains(&"Deux.md".into()) || files.contains(&"UN.md".into()),
        "{files:?}"
    );
    project.trash("un").expect("in the trash");
    assert_eq!(project.read_file("Trois.md"), b"un");
}

/// The folder has the longest name of the disk, that the one of the document would exceed.
#[test]
fn par_2_the_folder_comes_back_when_the_document_cannot_follow() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("Un.md", b"un"), ("Un/a.md", b"a"), ("Deux.md", b"")]);
    let before = project.all_files();
    let long = "a".repeat(254);
    let refused = code(project.rename("Un.md", &format!("{long}.md")));
    assert!(["invalidPath", "notFound"].contains(&refused.as_str()), "{refused}");
    // In the folder that a document does not have yet.
    assert!(project.rename("Un.md", &format!("Deux/{long}.md")).is_err());
    assert_eq!(project.all_files(), before);
    assert_eq!(project.read_file("Un/a.md"), b"a");
}

#[test]
fn par_2_both_parts_come_back_when_project_json_cannot_be_written() {
    let computer = Computer::new();
    let file = br#"{ "version": 1, "entries": { "Un.md": { "rank": "i" }, "Un/a.md": { "rank": "i" } } }"#;
    let project = computer.open("Roman", &[("Un.md", b"un"), ("Un/a.md", b"a"), (PROJECT_FILE, file)]);
    let before = project.all_files();
    let at = project.folder.join(PROJECT_FILE);
    let writable = fs::metadata(&at).expect("the file").permissions();
    let mut read_only = writable.clone();
    read_only.set_readonly(true);
    fs::set_permissions(&at, read_only).expect("read-only");

    assert_eq!(code(project.rename("Un.md", "Deux.md")), "accessDenied");
    assert_eq!(project.all_files(), before);
    assert_eq!(project.read_file(PROJECT_FILE), file);
    fs::set_permissions(&at, writable).expect("writable");
}

#[test]
fn par_2_what_does_not_come_back_is_told() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("Un.md", b"un"), ("Un/a.md", b"a")]);
    let shared = project.shared();
    let room = Room::of(&shared, &path("Deux.md")).expect("a room");
    let part = |from: &str, to: &str| Move::new(&shared, &room, path(from), path(to)).expect("a part");
    let parts = [part("Un", "Deux"), part("Un.md", "Deux.md")];
    assert!(parts.iter().all(|part| part.rename(&part.source, &part.target).is_ok()));
    // Another application takes the place of the folder meanwhile.
    project.write_file("Un", b"");
    assert_eq!(put_back(&parts), 1);
    assert_eq!(
        separated(&parts),
        Error::MoveIncomplete {
            path: "Un.md".into(),
            folder: "Deux".into()
        }
    );
    assert_eq!(project.all_files(), ["Deux", "Deux/a.md", "Un", "Un.md"]);
}

/// The disk as a crash leaves it between the two parts: the folder is at its new name, and nothing else has changed.
#[test]
fn par_2_a_crash_between_the_two_parts_loses_nothing() {
    let computer = Computer::new();
    let file = br#"{ "version": 1, "entries": { "Un.md": { "rank": "i" }, "Un/a.md": { "rank": "i" } } }"#;
    let project = computer.open("Roman", &[("Un.md", b"un"), ("Un/a.md", b"a"), (PROJECT_FILE, file)]);
    fs::rename(project.folder.join("Un"), project.folder.join("Deux")).expect("moved");

    assert_eq!(project.order(), ["Un.md", "Deux", "Deux/a.md"]);
    assert_eq!(project.read("Un.md").expect("a document").text, "un");
    assert_eq!(project.read("Deux/a.md").expect("a document").text, "a");
    assert_eq!(project.read_file(PROJECT_FILE), file);
    // Neither is taken for the other part by a move.
    assert_eq!(code(project.rename("Un.md", "Deux.md")), "alreadyExists");
    project.rename("Un.md", "Trois.md").expect("moved");
    assert_eq!(project.tree(), ["Deux", "Deux/a.md", "Trois.md"]);
}

#[test]
fn par_2_the_trash_tells_when_only_one_part_could_go() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("Un.md", b"un"), ("Un/a.md", b"a")]);
    computer.keep_from_trash("Un");
    assert_eq!(code(project.trash("Un.md")), "trashUnavailable");
    assert_eq!(project.all_files(), ["Un", "Un.md", "Un/a.md"]);

    computer.keep_from_trash("Un.md");
    computer.settle();
    assert_eq!(code(project.trash("Un.md")), "trashIncomplete");
    assert_eq!(project.all_files(), ["Un.md"]);
    assert_eq!(computer.trashed(), 1);
    // The page learns it as a change of another application: it asked for something else.
    computer.wait_for_change(|change| change["paths"] == serde_json::json!(["Un"]));
}

#[test]
fn par_3_a_move_neither_makes_a_pair_nor_breaks_one() {
    let computer = Computer::new();
    let files: Vec<_> = [
        "Un.md",
        "Un/a.md",
        "Un.txt",
        "Deux/a.md",
        "Trois.md",
        "Cinq.txt",
        "Cinq/a.md",
        "Six.md",
        "image.png",
    ]
    .map(|path| (path, &b""[..]))
    .into();
    let project = computer.open("Roman", &files);
    let before = project.all_files();
    let refused = |from: &str, to: &str, path: &str| {
        let result = project.rename(from, to);
        assert_eq!(result, Err(Error::AlreadyExists { path: path.into() }), "{from} {to}");
    };
    refused("Trois.md", "Deux.md", "Deux");
    refused("Un/a.md", "Deux.md", "Deux");
    refused("image.png", "Deux.txt", "Deux");
    refused("Deux", "Trois", "Trois.md");
    refused("Trois.md", "Cinq.md", "Cinq");
    refused("Un.md", "Un.fountain", "Un.txt");
    refused("Cinq.txt", "Six.txt", "Six.md");
    refused("Un.md", "Deux.md", "Deux");
    assert_eq!(code(project.rename("Cinq.txt", "Cinq.png")), "notEditable");
    assert_eq!(
        project.create("Cinq.md", ""),
        Err(Error::AlreadyExists {
            path: "Cinq.txt".into()
        })
    );
    assert_eq!(project.all_files(), before);

    // Beside a pair that keeps its document.
    project.rename("Trois.md", "Un.fountain").expect("moved");
    project.rename("Un.txt", "Trois.txt").expect("moved");
    project.rename("Cinq.txt", "Cinq.md").expect("moved");
    project.create("Cinq.txt", "").expect("created");
    project.create("Deux.txt", "").expect("created");
    let pair = |at: &str| node_at(&project.shared(), &path(at)).expect("an entry").path;
    assert_eq!(
        [pair("Un"), pair("Cinq"), pair("Deux")],
        [path("Un.md"), path("Cinq.md"), path("Deux.txt")]
    );
}

#[test]
fn par_4_the_first_child_makes_the_folder_of_a_document() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("Un.md", b""), ("Deux.md", b""), ("image.png", b"")]);
    computer.settle();
    project.create("Un/a.md", "a").expect("created");
    project.create_folder("Un/a/Notes").expect("created");
    project.rename("Deux.md", "Un/a/Notes/Deux.md").expect("moved");
    project.rename("image.png", "Un/a/Notes/Deux/image.png").expect("moved");
    assert_eq!(
        project.tree(),
        [
            "Un.md",
            "Un/a.md",
            "Un/a/Notes",
            "Un/a/Notes/Deux.md",
            "Un/a/Notes/Deux/image.png"
        ]
    );
    // The page did it all.
    assert_eq!(computer.changes(), Vec::<serde_json::Value>::new());

    // Nothing is left of a creation that fails.
    assert_eq!(code(project.create("Un/a/Notes/Deux.md", "")), "alreadyExists");
    assert!(project
        .create(&format!("Un/a/Notes/b/{}.md", "b".repeat(300)), "")
        .is_err());
    project.create("b.md", "").expect("created");
    assert!(project.create(&format!("b/{}.md", "b".repeat(300)), "").is_err());
    assert!(!project.folder.join("b").exists());
    assert_eq!(code(project.create("absent/a.md", "")), "notFound");
    assert_eq!(code(project.rename("b.md", "b/b.md")), "invalidPath");
}

#[test]
fn ord_2_an_entry_moves_and_gets_its_place_at_once() {
    let computer = Computer::new();
    let project = computer.open(
        "Roman",
        &[
            ("Notes/a.md", b""),
            ("Notes/b.md", b""),
            ("c.md", b"c"),
            ("c/d.md", b"d"),
        ],
    );
    project
        .put("c.md", "Notes/c.md", Side::Before, "Notes/a.md")
        .expect("moved");
    assert_eq!(
        project.order(),
        ["Notes", "Notes/c.md", "Notes/c/d.md", "Notes/a.md", "Notes/b.md"]
    );
    project
        .put("Notes/a.md", "Notes/a.md", Side::After, "Notes/b.md")
        .expect("moved");
    assert_eq!(project.order()[3..], ["Notes/b.md", "Notes/a.md"]);

    let before = project.all_files();
    for (to, other) in [
        ("a.md", "Notes/b.md"),
        ("Notes/a.md", "Notes/x.md"),
        ("Notes/a.md", "Notes/a.md"),
    ] {
        assert_eq!(
            code(project.put("Notes/a.md", to, Side::After, other)),
            "notFound",
            "{to} {other}"
        );
    }
    assert_eq!(project.all_files(), before);
}

#[test]
fn ord_3_opening_and_moving_without_a_place_write_no_order() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("a.md", b""), ("b.md", b""), ("Notes/c.md", b"")]);
    assert_eq!(project.order(), ["Notes", "Notes/c.md", "a.md", "b.md"]);
    project.put("b.md", "b.md", Side::After, "a.md").expect("nothing to do");
    project.rename("b.md", "Notes/b.md").expect("moved");
    project.create("0.md", "").expect("created");
    assert!(!project.folder.join(PROJECT_FILE).exists());

    project.put("a.md", "a.md", Side::Before, "Notes").expect("moved");
    let version_1 = r#"{
  "version": 1,
  "tags": {},
  "entries": {
    "a.md": {
      "tags": [],
      "rank": "i"
    }
  }
}
"#;
    assert_eq!(
        String::from_utf8(project.read_file(PROJECT_FILE)).expect("UTF-8"),
        version_1
    );
    // Another folder: the rank means nothing there, and nothing is left to say.
    project.rename("a.md", "Notes/a.md").expect("moved");
    assert_eq!(
        project.order(),
        ["Notes", "Notes/a.md", "Notes/b.md", "Notes/c.md", "0.md"]
    );
    assert!(project_file::load(&project.shared())
        .expect("a valid file")
        .entries
        .is_empty());
}

#[test]
fn a_link_is_followed_inside_the_project_only() {
    let computer = Computer::new();
    let outside = computer.folder(
        "Ailleurs",
        &[("secret.md", b"secret"), ("Dossier/secret.md", b"secret")],
    );
    let project = computer.open(
        "Roman",
        &[
            ("a.md", b"a\n"),
            ("Notes/b.md", b"b\n"),
            (".git/c.md", b"c"),
            (".env.md", b"d"),
        ],
    );
    let at = |name: &str| project.folder.join(name);
    if !link(&outside.join("secret.md"), &at("dehors.md")) {
        return;
    }
    link(&outside, &at("Dehors"));
    link(&at(".git"), &at("Git"));
    link(&at(".env.md"), &at("env.md"));
    link(&at("Notes"), &at("Raccourci"));
    link(&at("a.md"), &at("lien.md"));
    link(&at("absent.md"), &at("perdu.md"));

    let base = Revision::new(&hash(b"secret"), Format::NEW);
    for path in [
        "dehors.md",
        "Dehors/secret.md",
        "Dehors/Dossier/secret.md",
        "Git/c.md",
        "env.md",
    ] {
        assert_eq!(code(project.read(path)), "outsideProject", "{path}");
        assert_eq!(code(project.write(path, "b", &base)), "outsideProject", "{path}");
    }
    for folder in ["Dehors", "Git"] {
        let inside = |name: &str| format!("{folder}/{name}");
        assert_eq!(code(project.create(&inside("d.md"), "")), "outsideProject");
        assert_eq!(code(project.create_folder(&inside("d"))), "outsideProject");
        assert_eq!(code(project.rename("a.md", &inside("a.md"))), "outsideProject");
    }
    assert_eq!(code(project.rename("Dehors/secret.md", "secret.md")), "outsideProject");
    assert_eq!(code(project.trash("Dehors/secret.md")), "outsideProject");
    assert_eq!(code(project.trash("Git/c.md")), "outsideProject");

    // Inside the project, the file it points to is written, and the link stays.
    for (path, file) in [("lien.md", "a.md"), ("Raccourci/b.md", "Notes/b.md")] {
        let base = project.read(path).expect(path).revision;
        project.write(path, "écrit\n", &base).expect(path);
        assert_eq!(project.read_file(file), "écrit\n".as_bytes());
    }
    assert!(at("lien.md").symlink_metadata().expect("a link").is_symlink());
    assert_eq!(code(project.rename("Notes", "Raccourci/Notes")), "invalidPath");
    assert_eq!(code(project.read("perdu.md")), "notFound");
    assert_eq!(code(project.create("perdu.md", "")), "alreadyExists");

    // A move and a trash take the link itself.
    project.rename("dehors.md", "Notes/dehors.md").expect("moved");
    project.trash("Notes/dehors.md").expect("in the trash");
    project.trash("Dehors").expect("in the trash");
    project.trash("perdu.md").expect("in the trash");
    assert_eq!(fs::read(outside.join("secret.md")).expect("still there"), b"secret");
    assert!(outside.join("Dossier/secret.md").exists());
}

#[cfg(windows)]
#[test]
fn a_junction_and_a_short_name_do_not_reach_a_hidden_folder() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[(".github/a.md", b"a")]);
    let made = std::process::Command::new("cmd")
        .args(["/c", "mklink", "/J", "Jonction", ".github"])
        .current_dir(project.folder.to_str().expect("Unicode").trim_start_matches(r"\\?\"))
        .status();
    assert!(made.is_ok_and(|status| status.success()));
    assert_eq!(code(project.read("Jonction/a.md")), "outsideProject");
    assert_eq!(project.tree(), [""; 0]);

    // Not every disk has short names.
    if project.folder.join("GITHUB~1").exists() {
        assert_eq!(code(project.read("GITHUB~1/a.md")), "outsideProject");
        assert_eq!(code(project.create("GITHUB~1/b.md", "")), "outsideProject");
        assert_eq!(code(project.rename("GITHUB~1", "github")), "outsideProject");
        assert_eq!(code(project.trash("GITHUB~1")), "outsideProject");
    } else {
        eprintln!("not tested: this disk has no short names");
    }
}

#[test]
fn a_read_only_document_is_left_as_it_is() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("notes.md", b"a\n")]);
    let base = project.read("notes.md").expect("a document").revision;
    let file = project.folder.join("notes.md");
    let writable = fs::metadata(&file).expect("the file").permissions();
    let mut read_only = writable.clone();
    read_only.set_readonly(true);
    fs::set_permissions(&file, read_only).expect("read-only");

    assert_eq!(code(project.write("notes.md", "b\n", &base)), "accessDenied");
    assert_eq!(project.read_file("notes.md"), b"a\n");
    assert_eq!(project.all_files(), ["notes.md"]);
    fs::set_permissions(&file, writable).expect("writable");
    project.write("notes.md", "b\n", &base).expect("written");
}

#[cfg(windows)]
#[test]
fn a_document_that_another_program_holds_is_written_once_it_is_free() {
    use std::os::windows::fs::OpenOptionsExt;

    let computer = Computer::new();
    let project = computer.open("Roman", &[("notes.md", b"a\n")]);
    let base = project.read("notes.md").expect("a document").revision;
    let hold = |share: u32| {
        let mut options = fs::OpenOptions::new();
        options
            .read(true)
            .share_mode(share)
            .open(project.folder.join("notes.md"))
            .expect("held")
    };

    // Alone, or with those who read it only.
    for share in [0, 1] {
        let held = hold(share);
        assert_eq!(code(project.write("notes.md", "b\n", &base)), "accessDenied");
        assert_eq!(code(project.rename("notes.md", "b.md")), "accessDenied");
        drop(held);
        assert_eq!(project.read_file("notes.md"), b"a\n");
        assert_eq!(project.all_files(), ["notes.md"]);
    }
    let held = hold(0);
    thread::scope(|scope| {
        scope.spawn(move || {
            thread::sleep(std::time::Duration::from_millis(200));
            drop(held);
        });
        project.write("notes.md", "b\n", &base).expect("written");
    });
    assert_eq!(project.read_file("notes.md"), b"b\n");
}

#[test]
fn the_commands_say_that_the_folder_of_the_project_is_missing() {
    let computer = Computer::new();
    let project = computer.open("Roman", &[("notes.md", b"a\n")]);
    let base = project.read("notes.md").expect("a document").revision;
    fs::rename(&project.folder, computer.projects().join("Ailleurs")).expect("moved");

    assert_eq!(code(tree(project.app(), project.id())), "projectMissing");
    assert_eq!(code(project.read("notes.md")), "projectMissing");
    assert_eq!(code(project.write("notes.md", "b\n", &base)), "projectMissing");
    assert_eq!(code(project.create("a.md", "")), "projectMissing");
    assert_eq!(code(project.create_folder("a")), "projectMissing");
    assert_eq!(code(project.trash("notes.md")), "projectMissing");
    assert!(!project.folder.exists());
}
