use super::*;
use crate::pairs::{Kind, Names};
use crate::testing::path;
use serde_json::json;

#[test]
fn ord_1_the_names_are_sorted_as_in_the_page() {
    let names: Vec<String> =
        serde_json::from_str(include_str!("../../../test/contract/names.json")).expect("the names are valid");
    let mut sorted: Vec<_> = names.iter().rev().collect();
    sorted.sort_by_cached_key(|name| NameKey::new(name));
    assert_eq!(sorted, names.iter().collect::<Vec<_>>());
    // As the disks of macOS may write it.
    assert_eq!(NameKey::new("e\u{301}te\u{301}"), NameKey::new("\u{e9}t\u{e9}"));
}

#[test]
fn ord_4_there_is_always_a_rank_between_two_others() {
    let texts = ["", "0i", "1", "1i", "i", "i01", "i1", "iz", "z", "zz", "zzz1"];
    for (at, low) in texts.iter().enumerate() {
        for high in texts[at + 1..].iter().copied().map(Some).chain([None]) {
            let rank = between(low, high);
            assert!(is_rank(&rank), "{low} {rank} {high:?}");
            assert!(rank.as_str() > *low, "{low} {rank} {high:?}");
            assert!(high.is_none_or(|high| rank.as_str() < high), "{low} {rank} {high:?}");
        }
        for count in [1, 2, 35, 36, 5000] {
            let ranks = after(low, count);
            assert_eq!(ranks.len(), count);
            assert!(ranks[0].as_str() > *low && ranks.is_sorted());
            assert!(ranks.iter().all(|rank| is_rank(rank) && rank.len() <= low.len() + 6));
        }
    }
}

/// The paths in their order, and their ranks.
fn order(file: &ProjectFile, nodes: &[Node]) -> Vec<String> {
    let mut nodes = nodes.to_vec();
    sort(&mut nodes, file);
    nodes.into_iter().map(|node| node.path.into()).collect()
}

fn nodes(names: &[&str]) -> Vec<Node> {
    let mut all = Names::default();
    for name in names {
        all.insert(name, if name.contains('.') { Kind::File } else { Kind::Folder });
    }
    all.nodes(None)
}

fn put(file: &mut ProjectFile, nodes: &[Node], entry: &str, other: &str, side: Side) {
    let beside = Beside {
        path: path(other),
        side,
    };
    put_beside(file, nodes, &path(entry), &beside);
}

fn file(entries: Value) -> ProjectFile {
    ProjectFile::parse(&json!({ "version": 1, "entries": entries }).to_string()).expect("a valid file")
}

#[test]
fn ord_3_only_what_needs_a_rank_gets_one() {
    let nodes = nodes(&["Notes", "a.md", "b.md", "c.md"]);
    let mut project = ProjectFile::default();
    put(&mut project, &nodes, "a.md", "b.md", Side::Before);
    assert_eq!(project, ProjectFile::default());

    put(&mut project, &nodes, "c.md", "a.md", Side::Before);
    assert_eq!(order(&project, &nodes), ["Notes", "c.md", "a.md", "b.md"]);
    assert_eq!(project.entries.keys().collect::<Vec<_>>(), ["Notes", "c.md"]);
    let before = project.clone();
    put(&mut project, &nodes, "c.md", "Notes", Side::After);
    assert_eq!(project, before);

    put(&mut project, &nodes, "b.md", "c.md", Side::Before);
    assert_eq!(order(&project, &nodes), ["Notes", "b.md", "c.md", "a.md"]);
    for path in ["Notes", "c.md"] {
        assert_eq!(project.entries[path], before.entries[path]);
    }
}

#[test]
fn ord_4_a_rank_that_is_not_one_is_ignored_and_kept() {
    let long = "b".repeat(1_000_000);
    let entries = json!({
        "a.md": { "tags": [], "rank": 12 }, "b.md": { "tags": [], "rank": ["i"] }, "c.md": { "tags": [], "rank": "É" },
        "d.md": { "tags": [], "rank": long }, "e.md": { "tags": [], "rank": "b0" }, "f.md": { "tags": [], "rank": null },
        "h.md": { "tags": [], "rank": "z".repeat(LONGEST) },
    });
    let mut project = file(entries.clone());
    let nodes = nodes(&["a.md", "b.md", "c.md", "d.md", "e.md", "f.md", "g.md", "h.md"]);
    assert_eq!(
        order(&project, &nodes),
        ["h.md", "a.md", "b.md", "c.md", "d.md", "e.md", "f.md", "g.md"]
    );

    // Nothing comes after the longest rank: both get another one.
    put(&mut project, &nodes, "g.md", "h.md", Side::After);
    assert_eq!(order(&project, &nodes)[..3], ["h.md", "g.md", "a.md"]);
    let written: Value = serde_json::from_str(&project.to_text().expect("JSON")).expect("JSON");
    for path in ["a.md", "b.md", "c.md", "d.md", "e.md", "f.md"] {
        assert_eq!(written["entries"][path], entries[path], "{path}");
    }
}

#[test]
fn par_5_a_pair_has_the_rank_of_its_document_or_else_of_its_folder() {
    let nodes = nodes(&["Un", "Un.md", "a.md", "b.md"]);
    let mut project = file(json!({ "a.md": { "rank": "5" }, "Un": { "rank": "3" }, "b.md": { "rank": "1" } }));
    assert_eq!(order(&project, &nodes), ["b.md", "Un.md", "a.md"]);
    put(&mut project, &nodes, "Un.md", "b.md", Side::Before);
    assert_eq!(order(&project, &nodes), ["Un.md", "b.md", "a.md"]);
    assert_eq!(project.entries.keys().collect::<Vec<_>>(), ["Un.md", "a.md", "b.md"]);
    // Either path names it.
    put(&mut project, &nodes, "a.md", "Un", Side::After);
    assert_eq!(order(&project, &nodes), ["Un.md", "a.md", "b.md"]);
}
