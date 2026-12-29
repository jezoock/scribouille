//! What a folder holds, as the tree shows it. A document and the folder of the same name beside it are one entry: a pair.

use std::collections::BTreeMap;
use std::fs::{self, FileType};
use std::io;
use std::path::Path;

use crate::documents::DocumentType;
use crate::path::EntryPath;
use crate::watch::Folder;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Kind {
    File,
    Folder,
    /// A link, a pipe… The tree does not show it, but its name is taken.
    Other,
}

impl From<FileType> for Kind {
    fn from(file_type: FileType) -> Self {
        if file_type.is_file() {
            Self::File
        } else if file_type.is_dir() {
            Self::Folder
        } else {
            Self::Other
        }
    }
}

/// An entry of the tree, without what it holds.
#[derive(Clone, Debug, PartialEq)]
pub struct Node {
    /// The path of the document, for a pair.
    pub path: EntryPath,
    pub is_folder: bool,
    /// The folder of a document, that exists or not. None: it cannot have one.
    pub folder: Option<EntryPath>,
    /// Whether `folder` exists: it is then a pair.
    pub has_folder: bool,
}

impl Node {
    /// The folder of a pair.
    pub fn pair(&self) -> Option<&EntryPath> {
        self.folder.as_ref().filter(|_| self.has_folder)
    }

    /// Whether this path names it. Both paths of a pair do.
    pub fn is(&self, path: &EntryPath) -> bool {
        self.path == *path || self.pair() == Some(path)
    }
}

/// The names in a folder of the disk, the hidden ones included, to the byte.
#[derive(Clone, Debug, Default)]
pub struct Names(BTreeMap<String, Kind>);

impl Names {
    pub fn read(folder: &Path) -> io::Result<Self> {
        // An entry that goes away in the meantime is left out, and so is a name that is not Unicode.
        let named = |entry: fs::DirEntry| {
            let kind = entry.file_type().ok()?.into();
            Some((entry.file_name().into_string().ok()?, kind))
        };
        Ok(Self(fs::read_dir(folder)?.flatten().filter_map(named).collect()))
    }

    pub fn insert(&mut self, name: &str, kind: Kind) {
        self.0.insert(name.into(), kind);
    }

    pub fn remove(&mut self, name: &str) {
        self.0.remove(name);
    }

    pub fn has_folder(&self, name: &str) -> bool {
        self.0.get(name) == Some(&Kind::Folder)
    }

    /// The document that makes a pair with a folder of this name, that exists or not: the one of the first extension.
    pub fn document_of(&self, folder: &str) -> Option<&str> {
        let start = format!("{folder}.");
        let names = self.0.range(start.clone()..);
        names
            .take_while(|(name, _)| name.starts_with(&start))
            .filter(|(_, kind)| **kind == Kind::File)
            .filter_map(|(name, _)| {
                let (stem, extension) = DocumentType::split(name)?;
                // `Un.md` and `Un.MD` can be together on some disks.
                (stem == folder).then_some((extension, name))
            })
            .min()
            .map(|(_, name)| name.as_str())
    }

    /// The entries that the tree shows, for a folder of this path. None: the project itself.
    pub fn nodes(&self, parent: Option<&EntryPath>) -> Vec<Node> {
        let node = |(name, kind): (&String, &Kind)| {
            let path = EntryPath::try_from(parent.map_or(name.clone(), |parent| format!("{parent}/{name}"))).ok()?;
            match kind {
                Kind::Other => None,
                Kind::Folder => self.document_of(name).is_none().then_some(Node {
                    path,
                    is_folder: true,
                    folder: None,
                    has_folder: false,
                }),
                Kind::File => {
                    let stem = DocumentType::split(name)
                        .map(|(stem, _)| stem)
                        .filter(|stem| self.document_of(stem) == Some(name))
                        .filter(|stem| matches!(self.0.get(*stem), None | Some(Kind::Folder)));
                    let folder = stem.and_then(|_| path.without_extension());
                    Some(Node {
                        has_folder: folder.is_some() && stem.is_some_and(|stem| self.has_folder(stem)),
                        path,
                        is_folder: false,
                        folder,
                    })
                }
            }
        };
        self.0.iter().filter_map(node).collect()
    }
}

/// The entry of the tree that this path names, if any.
pub fn node_at(folder: &Folder, path: &EntryPath) -> Option<Node> {
    let place = folder.root.place(path).ok()?;
    let names = Names::read(place.path.parent()?).ok()?;
    names
        .nodes(path.parent().as_ref())
        .into_iter()
        .find(|node| node.is(path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::testing::path;

    fn names(names: &[(&str, Kind)]) -> Names {
        Names(names.iter().map(|(name, kind)| (name.to_string(), *kind)).collect())
    }

    /// The path of each entry, its folder, and whether this one exists.
    fn nodes(names: &Names) -> Vec<(String, Option<String>, bool)> {
        let node = |node: Node| {
            (
                node.path.to_string(),
                node.folder.map(|folder| folder.to_string()),
                node.has_folder,
            )
        };
        names.nodes(None).into_iter().map(node).collect()
    }

    #[test]
    fn par_1_the_first_extension_makes_the_pair_and_the_others_stay_apart() {
        use Kind::{File, Folder};
        let some = |text: &str| Some(text.to_string());
        let all = names(&[
            ("Un", Folder),
            ("Un.fountain", File),
            ("Un.txt", File),
            ("Un.v2.md", File),
        ]);
        assert_eq!(all.document_of("Un"), Some("Un.txt"));
        assert_eq!(
            nodes(&all),
            [
                ("Un.fountain".into(), None, false),
                ("Un.txt".into(), some("Un"), true),
                ("Un.v2.md".into(), some("Un.v2"), false),
            ]
        );
        // On a disk that tells the cases apart.
        let both = names(&[("Un", Folder), ("Un.MD", File), ("Un.md", File)]);
        assert_eq!(both.document_of("Un"), Some("Un.MD"));
        assert_eq!(nodes(&both).len(), 2);
    }

    /// As on Windows and macOS, whose disks would find one under the name of the other.
    #[test]
    fn par_1_neither_another_case_nor_another_writing_of_the_accents_makes_a_pair() {
        use Kind::{File, Folder};
        let all = names(&[
            ("chapitre.md", File),
            ("Chapitre", Folder),
            ("\u{e9}t\u{e9}.md", File),
            ("e\u{301}te\u{301}", Folder),
        ]);
        assert_eq!(nodes(&all).len(), 4);
        assert!(nodes(&all).iter().all(|(_, _, is_pair)| !is_pair));
    }

    #[test]
    fn par_1_a_name_that_is_taken_or_not_allowed_gives_no_folder() {
        use Kind::{File, Folder, Other};
        let all = names(&[
            ("Un.md", File),
            ("Un", File),
            ("Deux.md", File),
            ("Deux", Other),
            // The short name of a hidden folder.
            ("git~1.md", File),
            ("git~1", Folder),
            ("Lien.md", Other),
            ("Lien", Folder),
        ]);
        assert!(nodes(&all)
            .iter()
            .all(|(_, folder, is_pair)| folder.is_none() && !is_pair));
        assert_eq!(nodes(&all).len(), 5);
    }

    #[test]
    fn both_paths_name_a_pair() {
        let all = names(&[("Un", Kind::Folder), ("Un.md", Kind::File), ("Deux.md", Kind::File)]);
        let nodes = all.nodes(Some(&path("Notes")));
        let named = |at: &str| {
            nodes
                .iter()
                .find(|node| node.is(&path(at)))
                .map(|node| node.path.as_str())
        };
        assert_eq!(named("Notes/Un"), Some("Notes/Un.md"));
        assert_eq!(named("Notes/Un.md"), Some("Notes/Un.md"));
        assert_eq!(named("Notes/Deux"), None);
    }
}
