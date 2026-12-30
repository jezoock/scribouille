use super::*;
use crate::testing::TemporaryFolder;

fn names(folder: &Path) -> Vec<String> {
    let entries = fs::read_dir(folder).expect("the folder").flatten();
    let mut names: Vec<_> = entries
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}

#[test]
fn a_draft_that_does_not_take_its_place_leaves_nothing() {
    let folder = TemporaryFolder::new();
    let file = folder.path().join("a.md");
    fs::write(&file, b"a").expect("written");

    let draft = Draft::of(&file, b"b").expect("a draft");
    assert_eq!(names(folder.path()).len(), 2);
    assert!(names(folder.path())[0].starts_with(".scribouille-"));
    drop(draft);
    assert_eq!(names(folder.path()), ["a.md"]);

    let draft = Draft::new(&file, b"b").expect("a draft");
    assert_eq!(
        draft.create(&file).expect_err("the file exists").kind(),
        ErrorKind::AlreadyExists
    );
    assert!(Draft::of(&folder.path().join("absent.md"), b"b").is_err());
    assert!(Draft::new(&folder.path().join("absent/b.md"), b"b").is_err());
    // A folder cannot be replaced by a file.
    fs::create_dir(folder.path().join("b")).expect("a folder");
    assert!(Draft::new(&file, b"b")
        .expect("a draft")
        .replace(&folder.path().join("b"))
        .is_err());
    assert_eq!(names(folder.path()), ["a.md", "b"]);
    assert_eq!(fs::read(&file).expect("the file"), b"a");
}

#[cfg(unix)]
#[test]
fn a_file_that_is_replaced_keeps_its_permissions() {
    use std::os::unix::fs::{MetadataExt, PermissionsExt};

    let folder = TemporaryFolder::new();
    let file = folder.path().join("a.md");
    fs::write(&file, b"a").expect("written");
    for mode in [0o600, 0o644, 0o664, 0o755] {
        fs::set_permissions(&file, fs::Permissions::from_mode(mode)).expect("the permissions");
        let before = fs::metadata(&file).expect("the file");
        Draft::of(&file, b"b")
            .and_then(|draft| draft.replace(&file))
            .expect("replaced");
        let after = fs::metadata(&file).expect("the file");
        assert_eq!(after.mode(), before.mode());
        assert_eq!((after.uid(), after.gid()), (before.uid(), before.gid()));
        assert_ne!(after.ino(), before.ino());
    }
}

#[cfg(unix)]
#[test]
fn a_file_that_is_replaced_keeps_its_owner_when_the_system_allows_it() {
    use std::os::unix::fs::{chown, MetadataExt};

    let folder = TemporaryFolder::new();
    let file = folder.path().join("a.md");
    fs::write(&file, b"a").expect("written");
    if chown(&file, Some(12345), Some(12345)).is_err() {
        eprintln!("not tested: only an administrator can give a file away");
        return;
    }
    Draft::of(&file, b"b")
        .and_then(|draft| draft.replace(&file))
        .expect("replaced");
    let after = fs::metadata(&file).expect("the file");
    assert_eq!((after.uid(), after.gid()), (12345, 12345));
}

#[cfg(any(target_os = "linux", target_os = "macos"))]
#[test]
fn a_file_that_is_replaced_keeps_its_attributes() {
    use rustix::fs::{getxattr, setxattr, XattrFlags};

    let folder = TemporaryFolder::new();
    let file = folder.path().join("a.md");
    fs::write(&file, b"a").expect("written");
    if setxattr(&file, "user.scribouille", b"tag", XattrFlags::empty()).is_err() {
        eprintln!("not tested: this disk has no attributes");
        return;
    }
    Draft::of(&file, b"b")
        .and_then(|draft| draft.replace(&file))
        .expect("replaced");
    let mut value = [0; 8];
    let size = getxattr(&file, "user.scribouille", &mut value).expect("the attribute");
    assert_eq!(&value[..size], b"tag");
}

#[cfg(not(target_os = "linux"))]
#[test]
fn a_file_that_is_replaced_keeps_the_date_of_its_creation() {
    let folder = TemporaryFolder::new();
    let file = folder.path().join("a.md");
    fs::write(&file, b"a").expect("written");
    let created = || {
        fs::metadata(&file)
            .and_then(|metadata| metadata.created())
            .expect("a date")
    };
    let before = created();
    thread::sleep(Duration::from_millis(1100));
    Draft::of(&file, b"b")
        .and_then(|draft| draft.replace(&file))
        .expect("replaced");
    assert_eq!(created(), before);
}

#[cfg(unix)]
#[test]
fn a_folder_that_cannot_be_written_leaves_its_files_as_they_are() {
    use std::os::unix::fs::PermissionsExt;

    let folder = TemporaryFolder::new();
    let file = folder.path().join("a.md");
    fs::write(&file, b"a").expect("written");
    fs::set_permissions(folder.path(), fs::Permissions::from_mode(0o500)).expect("the permissions");
    let result = Draft::of(&file, b"b").and_then(|draft| draft.replace(&file));
    fs::set_permissions(folder.path(), fs::Permissions::from_mode(0o700)).expect("the permissions");
    match result {
        Err(error) => {
            assert_eq!(error.kind(), ErrorKind::PermissionDenied);
            assert_eq!(fs::read(&file).expect("the file"), b"a");
        }
        Ok(()) => eprintln!("not tested: an administrator can write everywhere"),
    }
    assert_eq!(names(folder.path()), ["a.md"]);
}

#[test]
fn a_rename_never_replaces_a_file_or_a_folder() {
    let folder = TemporaryFolder::new();
    let at = |name: &str| folder.path().join(name);
    for name in ["a", "b"] {
        fs::write(at(name), name).expect("written");
        fs::create_dir(at(&format!("folder {name}"))).expect("a folder");
    }
    for (from, to) in [
        ("a", "b"),
        ("a", "folder a"),
        ("folder a", "folder b"),
        ("folder a", "a"),
    ] {
        let error = rename_new(&at(from), &at(to)).expect_err("refused");
        assert_eq!(error.kind(), ErrorKind::AlreadyExists, "{from} {to}: {error}");
    }
    assert_eq!(names(folder.path()), ["a", "b", "folder a", "folder b"]);
    assert_eq!(fs::read(at("b")).expect("the file"), b"b");
}

#[test]
fn the_errors_of_the_system_have_a_code() {
    let code = |kind: ErrorKind| serde_json::to_value(failure(kind.into(), "a.md")).expect("JSON")["code"].clone();
    assert_eq!(code(ErrorKind::NotFound), "notFound");
    assert_eq!(code(ErrorKind::NotADirectory), "notFound");
    assert_eq!(code(ErrorKind::PermissionDenied), "accessDenied");
    assert_eq!(code(ErrorKind::ReadOnlyFilesystem), "accessDenied");
    assert_eq!(code(ErrorKind::AlreadyExists), "alreadyExists");
    assert_eq!(code(ErrorKind::InvalidFilename), "invalidPath");
    assert_eq!(code(ErrorKind::StorageFull), "diskFailed");
}

#[test]
fn a_file_over_the_limit_is_not_read() {
    let folder = TemporaryFolder::new();
    let file = folder.path().join("a.js");
    fs::write(&file, b"12345").expect("a file");
    assert_eq!(read_file_up_to(&file, 5).expect("a small file"), b"12345");
    let refused = |path: &Path| read_file_up_to(path, 4).map_err(|error| error.kind());
    assert_eq!(refused(&file), Err(ErrorKind::FileTooLarge));
    // Linux says that this one is empty, as if it had grown since.
    if cfg!(target_os = "linux") {
        assert_eq!(refused(Path::new("/proc/self/status")), Err(ErrorKind::FileTooLarge));
    }
}
