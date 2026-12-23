//! Puts two versions of a project together, in the repository only: nothing is written in the folder.

use std::collections::{BTreeMap, BTreeSet};
use std::ffi::OsString;
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};

use super::repository::{disk_failure, is_shown, Item, Repo, Tree};
use super::{Conflict, ConflictKind};
use crate::error::{Error, Result};
use crate::path::{is_allowed_on_windows, EntryPath};
use crate::project_file::{ProjectFile, PROJECT_FILE};

/// Two versions of a document between which the user has to choose. None: this side has removed it.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Choice {
    pub path: EntryPath,
    pub mine: Option<Item>,
    pub theirs: Option<Item>,
}

impl Choice {
    pub fn conflict(&self) -> Conflict {
        Conflict {
            path: self.path.clone(),
            kind: match (&self.mine, &self.theirs) {
                (None, _) => ConflictKind::RemovedHere,
                (_, None) => ConflictKind::RemovedThere,
                _ => ConflictKind::BothChanged,
            },
        }
    }
}

/// The versions of the other side that the user refused, by path: asked once, as long as the other side does not change again.
pub type Refused = BTreeMap<String, Option<Item>>;

pub enum Merged {
    /// The tree of both sides together, and what a message says of what was decided without the user.
    Tree {
        id: String,
        notes: Vec<String>,
    },
    Choices(Vec<Choice>),
}

/// The stages of a path in conflict: the common version, ours and theirs.
type Stages = [Option<Item>; 3];

/// Merges two commits. `index` is a file to work with, in a folder to work in.
pub fn merge(repo: &Repo, index: &Path, ours: &str, theirs: &str, refused: &Refused) -> Result<Merged> {
    let mine = repo.tree(Some(ours))?;
    let other = repo.tree(Some(theirs))?;
    let output = repo.run(["merge-base", ours, theirs]).any_output()?;
    // None: the first synchronisation of a project with a repository that has something.
    let common = (output.code == Some(0)).then(|| output.text());
    let base = repo.tree(common.as_deref())?;

    // Git follows the documents that were moved. When this makes a conflict that is not about the versions of one path, they are not
    // followed: a document that was moved is then removed at one place, and added at the other.
    let (mut tree, conflicts) = merge_with_moves(repo, ours, theirs)?;
    let is_simple = |(path, [_, our, their]): (&String, &Stages)| {
        mine.get(path) == our.as_ref() && other.get(path) == their.as_ref()
    };
    let conflicts = if conflicts.iter().all(is_simple) {
        conflicts
    } else {
        let conflicts;
        (tree, conflicts) = merge_by_path(repo, index, &base, &mine, &other)?;
        conflicts
    };

    let mut notes = Vec::new();
    let mut choices = Vec::new();
    for (path, stages) in conflicts {
        let [_, our, their] = stages;
        let ids = [&our, &their].map(|item| item.as_ref().map(|item| &item.id));
        let kept = if path == PROJECT_FILE {
            continue;
        } else if ids[0] == ids[1] || refused.get(&path) == Some(&their) {
            // The same content, with another right to run it for example.
            our
        } else if !is_shown(&path) {
            notes.push(format!(
                "« {path} » a changé des deux côtés : la version de cet ordinateur est gardée."
            ));
            our.or(their)
        } else {
            choices.push(Choice {
                path: path.try_into().map_err(Error::internal)?,
                mine: our,
                theirs: their,
            });
            continue;
        };
        set(&mut tree, path, kept);
    }
    if !choices.is_empty() {
        return Ok(Merged::Choices(choices));
    }
    // Always by its fields: lines that git puts together well may still not be JSON.
    let [base, our, their] = [&base, &mine, &other].map(|side| side.get(PROJECT_FILE).cloned());
    if our != their && our != base && their != base {
        let merged = merge_project_files(repo, &base, &our, &their)?;
        set(&mut tree, PROJECT_FILE.into(), merged);
    }
    notes.extend(separate_names(&mut tree, &mine, &other, repo.ignores_case()));
    let id = write_tree(repo, index, ours, &mine, &tree)?;
    Ok(Merged::Tree { id, notes })
}

fn set(tree: &mut Tree, path: String, item: Option<Item>) {
    match item {
        Some(item) => tree.insert(path, item),
        None => tree.remove(&path),
    };
}

/// The tree of a commit as this disk can hold it.
pub fn fit(repo: &Repo, index: &Path, ours: &Tree, theirs: &str) -> Result<Merged> {
    let before = repo.tree(Some(theirs))?;
    let mut tree = before.clone();
    let notes = separate_names(&mut tree, ours, &before, repo.ignores_case());
    let id = write_tree(repo, index, theirs, &before, &tree)?;
    Ok(Merged::Tree { id, notes })
}

/// Writes a tree that starts from another one.
fn write_tree(repo: &Repo, index: &Path, from: &str, before: &Tree, tree: &Tree) -> Result<String> {
    check_names(before, tree)?;
    repo.run_with(index, ["read-tree", from]).output()?;
    let gone = before.keys().filter(|path| !tree.contains_key(*path));
    let mut items: Vec<_> = gone.map(|path| (path.clone(), None)).collect();
    let set = tree.iter().filter(|(path, item)| before.get(*path) != Some(item));
    items.extend(set.map(|(path, item)| (path.clone(), Some(item.clone()))));
    repo.set_items(Some(index), &items)?;
    Ok(repo.run_with(index, ["write-tree"]).output()?.text())
}

/// Windows cannot write some names, that git refuses there for the whole commit.
fn check_names(before: &Tree, tree: &Tree) -> Result<()> {
    let mut paths = before.keys().chain(tree.keys());
    match paths.find(|path| cfg!(windows) && !is_allowed_on_windows(path)) {
        Some(path) => Err(Error::InvalidPath { path: path.clone() }),
        None => Ok(()),
    }
}

/// A tree, and the paths in conflict, whose content in the tree is not to be used.
type Mixed = (Tree, BTreeMap<String, Stages>);

fn merge_with_moves(repo: &Repo, ours: &str, theirs: &str) -> Result<Mixed> {
    let arguments = ["merge-tree", "--write-tree", "-z", "--no-messages"];
    let command = repo.run(
        arguments
            .into_iter()
            .chain(["--allow-unrelated-histories", ours, theirs]),
    );
    let output = command.any_output()?;
    if !matches!(output.code, Some(0 | 1)) {
        return Err(output.failure());
    }
    let mut parts = output.parts();
    let tree = parts.next().ok_or_else(|| output.failure())?;
    let mut conflicts: BTreeMap<String, Stages> = BTreeMap::new();
    for part in parts {
        // `mode id stage`, then the path.
        let Some((item, path)) = part.split_once('\t') else {
            continue;
        };
        if let [mode, id, stage] = item.split(' ').collect::<Vec<_>>()[..] {
            let stage: usize = stage.parse().map_err(Error::internal)?;
            let (mode, id) = (mode.into(), id.into());
            if let Some(place) = conflicts.entry(path.into()).or_default().get_mut(stage.wrapping_sub(1)) {
                *place = Some(Item { mode, id });
            }
        }
    }
    Ok((repo.tree(Some(&tree))?, conflicts))
}

/// Merges each path by itself. Not every version of git can do so.
fn merge_by_path(repo: &Repo, index: &Path, base: &Tree, ours: &Tree, theirs: &Tree) -> Result<Mixed> {
    let is_folder = |side: &Tree, path: &str| {
        let start = format!("{path}/");
        side.range(start.clone()..)
            .next()
            .is_some_and(|(other, _)| other.starts_with(&start))
    };
    let mut tree = Tree::new();
    let mut conflicts = BTreeMap::new();
    let paths: BTreeSet<_> = base.keys().chain(ours.keys()).chain(theirs.keys()).collect();
    for path in paths {
        let stages @ [base, our, their] = [base, ours, theirs].map(|side| side.get(path));
        let kept = if our == their || their == base {
            our.cloned()
        } else if our == base {
            their.cloned()
        } else if let (Some(our), Some(their)) = (our, their) {
            match merge_contents(repo, index, base, our, their)? {
                Some(merged) => Some(merged),
                None => {
                    conflicts.insert(path.clone(), stages.map(Option::<&Item>::cloned));
                    continue;
                }
            }
        } else if is_folder(if our.is_none() { ours } else { theirs }, path) {
            // Its name was needed for a folder: the document gets another one.
            our.or(their).cloned()
        } else {
            conflicts.insert(path.clone(), stages.map(Option::<&Item>::cloned));
            continue;
        };
        if let Some(item) = kept {
            tree.insert(path.clone(), item);
        }
    }
    Ok((tree, conflicts))
}

/// The lines of both sides. None: they changed the same ones, or are not texts.
fn merge_contents(repo: &Repo, index: &Path, base: Option<&Item>, ours: &Item, theirs: &Item) -> Result<Option<Item>> {
    if ours.mode != theirs.mode || !ours.mode.starts_with("100") {
        return Ok(None);
    }
    let names = ["mine", "base", "theirs"].map(|name| index.with_file_name(name));
    for (name, item) in names.iter().zip([Some(ours), base, Some(theirs)]) {
        let content = item.map_or(Ok(Vec::new()), |item| repo.content(item))?;
        fs::write(name, content).map_err(disk_failure)?;
    }
    let arguments = ["merge-file", "--stdout", "--quiet"].map(OsString::from);
    let output = repo
        .run(arguments.into_iter().chain(names.map(OsString::from)))
        .any_output()?;
    if output.code != Some(0) {
        return Ok(None);
    }
    let id = repo.store(output.bytes)?;
    let mode = ours.mode.clone();
    Ok(Some(Item { mode, id }))
}

/// A name that no entry has: `Notes (2).md` for `Notes.md`.
fn free_name(path: &str, tree: &Tree) -> String {
    let names = Names::of(tree);
    let folder = path.rfind('/').map_or(0, |slash| slash + 1);
    let dot = path[folder..].rfind('.').filter(|dot| *dot > 0);
    let (stem, extension) = path.split_at(dot.map_or(path.len(), |dot| folder + dot));
    let mut number = 2;
    loop {
        let name = format!("{stem} ({number}){extension}");
        if !names.has(&name) {
            return name;
        }
        number += 1;
    }
}

/// The names of a tree, files and folders, as a disk that ignores the case sees them.
struct Names(BTreeSet<String>);

impl Names {
    fn of(tree: &Tree) -> Self {
        let folders = tree.keys().flat_map(|path| folders_of(path));
        Self(
            tree.keys()
                .map(String::as_str)
                .chain(folders)
                .map(str::to_lowercase)
                .collect(),
        )
    }

    fn has(&self, path: &str) -> bool {
        self.0.contains(&path.to_lowercase())
    }
}

fn folders_of(path: &str) -> impl Iterator<Item = &str> {
    path.match_indices('/').map(|(slash, _)| &path[..slash])
}

/// Gives another name to a file whose name is also the one of a folder, or the one of another entry in another case: macOS and Windows
/// would write one over the other. On a disk that tells the cases apart, only when the merge itself puts them together. The one that
/// is not on this disk moves.
fn separate_names(tree: &mut Tree, ours: &Tree, theirs: &Tree, ignores_case: bool) -> Vec<String> {
    let mut seen: BTreeMap<String, String> = BTreeMap::new();
    let mut moved = Vec::new();
    let has_both = |side: &Tree, path: &str, other: &str| {
        let has = |name: &str| {
            side.contains_key(name) || side.keys().any(|path| folders_of(path).any(|folder| folder == name))
        };
        has(path) && has(other)
    };
    // The folders keep their name, then the files of this disk.
    let folders: BTreeSet<_> = tree
        .keys()
        .flat_map(|path| folders_of(path))
        .map(String::from)
        .collect();
    for folder in &folders {
        seen.entry(folder.to_lowercase()).or_insert_with(|| folder.clone());
    }
    let (here, elsewhere): (Vec<_>, Vec<_>) = tree.keys().cloned().partition(|path| ours.contains_key(path));
    for path in here.into_iter().chain(elsewhere) {
        if folders.contains(&path) {
            moved.push(path);
            continue;
        }
        let other = seen.entry(path.to_lowercase()).or_insert_with(|| path.clone());
        let is_free = *other == path;
        if !is_free
            && is_shown(&path)
            && (ignores_case || !(has_both(ours, &path, other) || has_both(theirs, &path, other)))
        {
            moved.push(path);
        }
    }
    let mut notes = Vec::new();
    for path in moved {
        let free = free_name(&path, tree);
        if let Some(item) = tree.remove(&path) {
            notes.push(format!(
                "« {path} » a le nom d’un autre document ou d’un dossier : il devient « {free} »."
            ));
            tree.insert(free, item);
        }
    }
    notes
}

/// `project.json` with the changes of both sides, field by field. One that cannot be read is not mixed with the other: ours is kept.
fn merge_project_files(
    repo: &Repo,
    base: &Option<Item>,
    ours: &Option<Item>,
    theirs: &Option<Item>,
) -> Result<Option<Item>> {
    let (Some(our), Some(their)) = (ours, theirs) else {
        // The one that changed it wins over the one that removed it.
        return Ok(ours.clone().or(theirs.clone()));
    };
    let read = |item: &Item| -> Result<Option<Value>> {
        let content = repo.content(item)?;
        let text = content.strip_prefix("\u{feff}".as_bytes()).unwrap_or(&content);
        Ok(serde_json::from_slice(text).ok().filter(Value::is_object))
    };
    let base = base.as_ref().map(read).transpose()?.flatten();
    let merged = match (read(our)?, read(their)?) {
        (Some(ours), Some(theirs)) => merge_values(base.as_ref(), Some(ours), Some(theirs)).unwrap_or_default(),
        (None, Some(_)) => return Ok(theirs.clone()),
        _ => return Ok(ours.clone()),
    };
    let text = match ProjectFile::parse(&merged.to_string()) {
        Ok(mut file) => {
            unite_tags(&mut file);
            file.to_text()?
        }
        // From a newer version of the application.
        Err(_) => serde_json::to_string_pretty(&merged).map_err(Error::internal)? + "\n",
    };
    let id = repo.store(text.into_bytes())?;
    let mode = our.mode.clone();
    Ok(Some(Item { mode, id }))
}

/// Each side wins where only it changed something. Where both did: the fields of both, the elements of both, or else ours.
fn merge_values(base: Option<&Value>, ours: Option<Value>, theirs: Option<Value>) -> Option<Value> {
    if ours == theirs || theirs.as_ref() == base {
        return ours;
    }
    if ours.as_ref() == base {
        return theirs;
    }
    match (ours, theirs) {
        (Some(Value::Object(mut ours)), Some(Value::Object(mut theirs))) => {
            let nothing = Map::new();
            let base = base.and_then(Value::as_object).unwrap_or(&nothing);
            let keys: BTreeSet<String> = ours.keys().chain(theirs.keys()).cloned().collect();
            let merged = keys.into_iter().filter_map(|key| {
                let value = merge_values(base.get(&key), ours.remove(&key), theirs.remove(&key))?;
                Some((key, value))
            });
            Some(Value::Object(merged.collect()))
        }
        (Some(Value::Array(ours)), Some(Value::Array(theirs))) => {
            let nothing = Vec::new();
            let base = base.and_then(Value::as_array).unwrap_or(&nothing);
            let is_gone = |value: &Value| base.contains(value) && !(ours.contains(value) && theirs.contains(value));
            let mut merged: Vec<Value> = Vec::new();
            for value in ours.iter().chain(&theirs) {
                if !is_gone(value) && !merged.contains(value) {
                    merged.push(value.clone());
                }
            }
            Some(Value::Array(merged))
        }
        // What one side changed is worth more than what the other one removed.
        (ours, theirs) => ours.or(theirs),
    }
}

/// Both sides may have made a tag of the same name: one of them takes the entries of the other.
fn unite_tags(file: &mut ProjectFile) {
    let mut kept = BTreeMap::new();
    let mut replaced = BTreeMap::new();
    for (id, tag) in &file.tags {
        let first = kept.entry(tag.name.to_lowercase()).or_insert_with(|| id.clone());
        if first != id {
            replaced.insert(id.clone(), first.clone());
        }
    }
    file.tags.retain(|id, _| !replaced.contains_key(id));
    for entry in file.entries.values_mut() {
        let mut tags = Vec::new();
        for id in &entry.tags {
            let id = replaced.get(id).unwrap_or(id);
            if !tags.contains(id) {
                tags.push(id.clone());
            }
        }
        entry.tags = tags;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn tree(paths: &[&str]) -> Tree {
        let item = |path: &&str| {
            let (mode, id) = ("100644".into(), path.to_string());
            (path.to_string(), Item { mode, id })
        };
        paths.iter().map(item).collect()
    }

    #[test]
    fn git_6_a_merge_never_puts_two_names_of_one_case_together() {
        let separate = |ours: &[&str], theirs: &[&str], ignores_case| {
            let mut both = tree(ours);
            both.extend(tree(theirs));
            let notes = separate_names(&mut both, &tree(ours), &tree(theirs), ignores_case);
            assert_eq!(
                both.len(),
                both.values().map(|item| &item.id).collect::<BTreeSet<_>>().len()
            );
            (both.into_keys().collect::<Vec<_>>(), notes.len())
        };
        let names = |names: &[&str]| names.iter().map(|name| name.to_string()).collect::<Vec<_>>();
        for ignores_case in [false, true] {
            assert_eq!(
                separate(&["notes.md", "notes (2).md"], &["Notes.md"], ignores_case),
                (names(&["Notes (3).md", "notes (2).md", "notes.md"]), 1)
            );
            // A file and a folder.
            assert_eq!(
                separate(&["notes"], &["Notes/a.md"], ignores_case),
                (names(&["Notes/a.md", "notes (2)"]), 1)
            );
            // Two writings of a folder are the same folder.
            let folders = ["Notes/a.md", "notes/b.md"];
            assert_eq!(
                separate(&folders[..1], &folders[1..], ignores_case),
                (names(&folders), 0)
            );
        }
        // From a computer that tells them apart.
        let both = ["Notes.md", "notes.md"];
        assert_eq!(separate(&[], &both, false), (names(&both), 0));
        assert_eq!(separate(&[], &both, true), (names(&["Notes.md", "notes (2).md"]), 1));
    }

    #[test]
    fn git_6_the_fields_of_both_sides_are_kept() {
        let merge = |base: Value, ours: Value, theirs: Value| merge_values(Some(&base), Some(ours), Some(theirs));
        assert_eq!(
            merge(
                json!({ "tags": { "a": { "name": "A" }, "b": { "name": "B" } }, "entries": { "1": ["a", "b"] }, "author": "Moi" }),
                json!({ "tags": { "a": { "name": "A2" }, "b": { "name": "B" }, "c": {} }, "entries": { "1": ["b", "c"] }, "author": "Moi" }),
                json!({ "tags": { "a": { "name": "A", "color": "red" } }, "entries": { "1": ["a", "b", "d"], "2": [] } }),
            ),
            Some(json!({
                "tags": { "a": { "name": "A2", "color": "red" }, "c": {} },
                "entries": { "1": ["b", "c", "d"], "2": [] },
            }))
        );
        // Changed here, removed there; and two values of one field.
        assert_eq!(
            merge(json!({ "a": 1, "b": 1 }), json!({ "a": 2, "b": 2 }), json!({ "b": 3 })),
            Some(json!({ "a": 2, "b": 2 }))
        );
    }

    #[test]
    fn git_6_two_tags_of_one_name_become_one() {
        let mut file = ProjectFile::parse(
            r#"{ "version": 1,
                "tags": { "t1": { "name": "Fini", "color": "green" }, "t2": { "name": "fini", "color": "blue" } },
                "entries": { "a.md": { "tags": ["t2", "t1"] }, "b.md": { "tags": ["t2"], "goal": 2 } } }"#,
        )
        .expect("a valid file");
        unite_tags(&mut file);
        let file: Value = serde_json::from_str(&file.to_text().expect("JSON")).expect("JSON");
        assert_eq!(
            file,
            json!({
                "version": 1,
                "tags": { "t1": { "name": "Fini", "color": "green" } },
                "entries": { "a.md": { "tags": ["t1"] }, "b.md": { "tags": ["t1"], "goal": 2 } }
            })
        );
    }
}
