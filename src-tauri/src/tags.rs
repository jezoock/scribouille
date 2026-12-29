//! The tags of a project, kept in its `project.json`.

use serde::{Deserialize, Serialize};
use serde_json::Map;
use std::collections::BTreeMap;
use tauri::{AppHandle, Runtime};

use crate::error::{Error, Result};
use crate::path::EntryPath;
use crate::project_file::{self, ProjectFile, TagDefinition};
use crate::projects::{opened, ProjectId};

/// Names a tag, which keeps it when its name changes. Made by the backend.
#[derive(Clone, Debug, PartialEq, Eq, Hash, PartialOrd, Ord, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct TagId(pub String);

/// A role of the palette (`scss/_palette.scss`), which gives its value in the light and the dark mode.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum TagColor {
    Gray,
    Red,
    Orange,
    Green,
    Blue,
    Purple,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct Tag {
    pub id: TagId,
    /// Not empty, without spaces around, and different from the other names in any case.
    pub name: String,
    pub color: TagColor,
}

/// The tags of a project.
///
/// They belong to a path. `entry_move` moves those of a document, or of a folder and all it holds, to the new path; `entry_trash`
/// removes them. What another application moves or removes keeps its tags at the old path: they are not lost, and come back with
/// the entry. Those of the folder of a document are at the path of the document. Read them again after both commands.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ProjectTags {
    /// In the order of their names.
    pub tags: Vec<Tag>,
    /// The tags of each path that has some. The path may have no entry.
    pub assigned: BTreeMap<EntryPath, Vec<TagId>>,
}

pub fn list<R: Runtime>(app: &AppHandle<R>, project: ProjectId) -> Result<ProjectTags> {
    let folder = &opened(app, &project)?.folder;
    folder.check(project_file::load(folder).map(tags_of))
}

pub fn create<R: Runtime>(app: &AppHandle<R>, project: ProjectId, name: String, color: TagColor) -> Result<Tag> {
    let id = TagId(uuid::Uuid::new_v4().to_string());
    change(app, project, |file| {
        check_name(file, &name, None)?;
        let definition = TagDefinition {
            name: name.clone(),
            color,
            other: Map::new(),
        };
        file.tags.insert(id.clone(), definition);
        Ok(())
    })?;
    Ok(Tag { id, name, color })
}

pub fn update<R: Runtime>(app: &AppHandle<R>, project: ProjectId, tag: Tag) -> Result<()> {
    change(app, project, |file| {
        if !file.tags.contains_key(&tag.id) {
            return Err(Error::TagNotFound);
        }
        check_name(file, &tag.name, Some(&tag.id))?;
        let definition = file.tags.get_mut(&tag.id).ok_or(Error::TagNotFound)?;
        definition.name.clone_from(&tag.name);
        definition.color = tag.color;
        Ok(())
    })
}

pub fn delete<R: Runtime>(app: &AppHandle<R>, project: ProjectId, tag: TagId) -> Result<()> {
    change(app, project, |file| {
        file.tags.remove(&tag).ok_or(Error::TagNotFound)?;
        file.entries.retain(|_, entry| {
            let had = entry.tags.len();
            entry.tags.retain(|other| *other != tag);
            // An entry that only had this tag has nothing left to say.
            entry.tags.len() == had || !entry.tags.is_empty() || !entry.other.is_empty()
        });
        Ok(())
    })
}

pub fn assign<R: Runtime>(app: &AppHandle<R>, project: ProjectId, path: EntryPath, tags: Vec<TagId>) -> Result<()> {
    let folder = &opened(app, &project)?.folder;
    let assign = || {
        // Held while the entry is looked at, so that no move comes in between.
        let mut change = folder.change();
        folder.root.entry(&path)?;
        project_file::update(folder, &mut change, |file| set_tags(file, &path, &tags))
    };
    folder.check(assign())
}

/// Changes `project.json`, alone in the folder.
fn change<R: Runtime>(
    app: &AppHandle<R>,
    project: ProjectId,
    edit: impl Fn(&mut ProjectFile) -> Result<()>,
) -> Result<()> {
    let folder = &opened(app, &project)?.folder;
    let mut change = folder.change();
    folder.check(project_file::update(folder, &mut change, edit))
}

fn set_tags(file: &mut ProjectFile, path: &EntryPath, tags: &[TagId]) -> Result<()> {
    let mut unique: Vec<TagId> = Vec::new();
    for tag in tags {
        if !file.tags.contains_key(tag) {
            return Err(Error::TagNotFound);
        }
        if !unique.contains(tag) {
            unique.push(tag.clone());
        }
    }
    let mut entry = file.entries.remove(path.as_str()).unwrap_or_default();
    entry.tags = unique;
    if !entry.tags.is_empty() || !entry.other.is_empty() {
        file.entries.insert(path.to_string(), entry);
    }
    Ok(())
}

/// A name that another tag has, after a merge of git, stays allowed to the tag that already has it.
fn check_name(file: &ProjectFile, name: &str, tag: Option<&TagId>) -> Result<()> {
    if name.is_empty() || name != name.trim() {
        return Err(Error::InvalidArgument { name: "name".into() });
    }
    let folded = name.to_lowercase();
    let has_it = |definition: &TagDefinition| definition.name.to_lowercase() == folded;
    let keeps_it = tag.and_then(|tag| file.tags.get(tag)).is_some_and(has_it);
    if !keeps_it && file.tags.values().any(has_it) {
        return Err(Error::TagExists { name: name.into() });
    }
    Ok(())
}

/// The tags by name, and the paths that have some.
fn tags_of(file: ProjectFile) -> ProjectTags {
    let mut tags: Vec<Tag> = file
        .tags
        .into_iter()
        .map(|(id, definition)| Tag {
            id,
            name: definition.name,
            color: definition.color,
        })
        .collect();
    tags.sort_by_cached_key(|tag| (sort_key(&tag.name), tag.name.clone(), tag.id.clone()));
    let assigned = file
        .entries
        .into_iter()
        .filter(|(_, entry)| !entry.tags.is_empty())
        .filter_map(|(path, entry)| Some((EntryPath::try_from(path).ok()?, entry.tags)))
        .collect();
    ProjectTags { tags, assigned }
}

/// The name without its case nor the accents of French, so that "Été" comes before "Fini".
fn sort_key(name: &str) -> String {
    let mut key = String::with_capacity(name.len());
    for letter in name.to_lowercase().chars() {
        match letter {
            'à' | 'â' | 'ä' => key.push('a'),
            'ç' => key.push('c'),
            'é' | 'è' | 'ê' | 'ë' => key.push('e'),
            'î' | 'ï' => key.push('i'),
            'ô' | 'ö' => key.push('o'),
            'ù' | 'û' | 'ü' => key.push('u'),
            'ÿ' => key.push('y'),
            'œ' => key.push_str("oe"),
            'æ' => key.push_str("ae"),
            other => key.push(other),
        }
    }
    key
}

#[cfg(test)]
mod tests;
