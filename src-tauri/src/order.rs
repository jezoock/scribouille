//! The order of the entries of a folder. An entry that was moved has a rank in `project.json`: a text between those of its
//! neighbours, so that moving it changes nothing else. The others come after, by name.

use icu_normalizer::DecomposingNormalizerBorrowed;
use serde_json::Value;

use crate::documents::{Beside, DocumentType, Side};
use crate::pairs::Node;
use crate::path::EntryPath;
use crate::project_file::ProjectFile;

const RANK: &str = "rank";
const DIGITS: &[u8] = b"0123456789abcdefghijklmnopqrstuvwxyz";
/// Longer than any order needs: ranks are then given again. It also bounds what a file from elsewhere can ask.
const LONGEST: usize = 64;

/// The last digit is not a zero, or nothing could come just before it.
fn is_rank(text: &str) -> bool {
    text.len() <= LONGEST && !text.ends_with('0') && !text.is_empty() && text.bytes().all(|byte| DIGITS.contains(&byte))
}

fn digit(byte: u8) -> usize {
    DIGITS.iter().position(|digit| *digit == byte).unwrap_or_default()
}

/// A rank between two others: "" and none when there is none. After the last one, the step is small, so that a long list has short
/// ranks.
fn between(low: &str, high: Option<&str>) -> String {
    let mut rank = String::new();
    let mut top = high.map(str::as_bytes);
    for at in 0.. {
        let from = low.as_bytes().get(at).map_or(0, |byte| digit(*byte));
        let to = top.map_or(DIGITS.len(), |top| top.get(at).map_or(0, |byte| digit(*byte)));
        if to > from + 1 {
            let is_last = high.is_none() && !low.is_empty();
            rank.push(DIGITS[if is_last { from + 1 } else { (from + to) / 2 }].into());
            break;
        }
        rank.push(DIGITS[from].into());
        if to > from {
            top = None;
        }
    }
    rank
}

/// This many ranks after another one, or the first ones.
fn after(low: &str, count: usize) -> Vec<String> {
    if count == 1 {
        return vec![between(low, None)];
    }
    let start = if low.is_empty() {
        String::new()
    } else {
        between(low, None)
    };
    let width = (1..).find(|width| DIGITS.len().pow(*width) > count).unwrap_or(1);
    let number = |number: usize| -> String {
        let digits = (0..width)
            .rev()
            .map(|place| DIGITS[number / DIGITS.len().pow(place) % DIGITS.len()]);
        digits.map(char::from).collect()
    };
    (1..=count).map(|at| format!("{start}{}i", number(at))).collect()
}

/// A document without a rank has the one of its folder, which may have become its folder since.
fn rank_of<'a>(file: &'a ProjectFile, node: &Node) -> Option<&'a str> {
    let rank = |path: &EntryPath| file.entries.get(path.as_str())?.other.get(RANK)?.as_str();
    let mut ranks = [Some(&node.path), node.pair()].into_iter().flatten().filter_map(rank);
    ranks.find(|rank| is_rank(rank))
}

/// A pair has one rank, on its document.
pub fn set_rank(file: &mut ProjectFile, node: &Node, rank: Option<String>) {
    for path in [Some(&node.path), node.pair()].into_iter().flatten() {
        if let Some(entry) = file.entries.get_mut(path.as_str()) {
            if entry.other.remove(RANK).is_some() && entry.is_empty() {
                file.entries.remove(path.as_str());
            }
        }
    }
    if let Some(rank) = rank {
        let entry = file.entries.entry(node.path.to_string()).or_default();
        entry.other.insert(RANK.into(), Value::String(rank));
    }
}

pub fn sort(nodes: &mut [Node], file: &ProjectFile) {
    nodes.sort_by_cached_key(|node| {
        let rank = rank_of(file, node).map(String::from);
        let name = node.path.name();
        let short = if node.is_folder { name } else { short_name(name) };
        (
            rank.is_none(),
            rank,
            !node.is_folder,
            NameKey::new(short),
            NameKey::new(name),
            node.path.clone(),
        )
    });
}

/// Puts an entry of a folder before or after another one. `nodes` has all those of the folder. Only this entry gets a rank, and those
/// before it that have none, unless there is no room between its neighbours.
pub fn put_beside(file: &mut ProjectFile, nodes: &[Node], entry: &EntryPath, beside: &Beside) {
    let mut others = nodes.to_vec();
    sort(&mut others, file);
    let Some(from) = others.iter().position(|node| node.path == *entry) else {
        return;
    };
    let node = others.remove(from);
    let Some(other) = others.iter().position(|node| node.is(&beside.path)) else {
        return;
    };
    let at = other + usize::from(beside.side == Side::After);
    let ranks: Vec<_> = others
        .iter()
        .map(|node| rank_of(file, node).map(String::from))
        .collect();
    if at == from && (rank_of(file, &node).is_some() || ranks.iter().all(Option::is_none)) {
        return;
    }
    others.insert(at, node);

    let ranked = ranks.iter().flatten().count();
    let first = at.min(ranked);
    let low = first
        .checked_sub(1)
        .and_then(|before| ranks[before].as_deref())
        .unwrap_or_default();
    let new = match ranks.get(at).and_then(Option::as_deref) {
        None => after(low, at - first + 1),
        Some(high) if low < high => vec![between(low, Some(high))],
        // Two equal ranks, after a synchronisation.
        Some(_) => Vec::new(),
    };
    let (first, new) = if !new.is_empty() && new.iter().all(|rank| is_rank(rank)) {
        (first, new)
    } else {
        (0, after("", ranked.max(at) + 1))
    };
    for (node, rank) in others[first..].iter().zip(new) {
        set_rank(file, node, Some(rank));
    }
}

/// The name as the page shows it: without the extension of a document, when the rest still is a name by itself.
fn short_name(name: &str) -> &str {
    match DocumentType::split(name) {
        Some((stem, _)) if stem.trim() == stem && DocumentType::split(stem).is_none() => stem,
        _ => name,
    }
}

/// Compares two names as a French reader does, and as `Intl.Collator` does in the page: 2 before 10, whatever the accents and the
/// case, which only tell apart two names that are otherwise the same. `test/contract/names.json` has the cases.
#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
pub struct NameKey {
    letters: Vec<Unit>,
    accents: Vec<String>,
    capitals: Vec<bool>,
}

#[derive(Debug, PartialEq, Eq, PartialOrd, Ord)]
enum Unit {
    /// Its place in `SYMBOLS`, or itself after them.
    Symbol(usize, char),
    /// How many digits, and the digits.
    Number(usize, String),
    Letter(char),
}

const SYMBOLS: &str = " _-\u{2011}–—,;:!¡?¿.…·'\"«»()[]{}§@*/\\&#%†•`^°©®→+÷×<=>|~−$£€";

impl NameKey {
    pub fn new(name: &str) -> Self {
        let decomposed = DecomposingNormalizerBorrowed::new_nfd().normalize(name);
        let mut key = Self {
            letters: Vec::new(),
            accents: Vec::new(),
            capitals: Vec::new(),
        };
        let mut letters = decomposed.chars().peekable();
        while let Some(letter) = letters.next() {
            if letter.is_ascii_digit() {
                let mut number = String::from(letter);
                while let Some(next) = letters.next_if(char::is_ascii_digit) {
                    number.push(next);
                }
                let number = number.trim_start_matches('0');
                key.push(Unit::Number(number.len(), number.into()), "", false);
                continue;
            }
            if matches!(letter, '\u{300}'..='\u{36f}') {
                if let Some(accents) = key.accents.last_mut() {
                    accents.push(letter);
                }
                continue;
            }
            let is_capital = letter.is_uppercase();
            for lower in letter.to_lowercase() {
                match lower {
                    'œ' => key.push_two('o', 'e', is_capital),
                    'æ' => key.push_two('a', 'e', is_capital),
                    'ß' => key.push_two('s', 's', is_capital),
                    lower if lower.is_alphanumeric() => key.push(Unit::Letter(lower), "", is_capital),
                    symbol => key.push_symbol(symbol),
                }
            }
        }
        key
    }

    fn push(&mut self, letter: Unit, accent: &str, is_capital: bool) {
        self.letters.push(letter);
        self.accents.push(accent.into());
        self.capitals.push(is_capital);
    }

    /// After the same two letters written apart.
    fn push_two(&mut self, first: char, second: char, is_capital: bool) {
        self.push(Unit::Letter(first), "+", is_capital);
        self.push(Unit::Letter(second), "", is_capital);
    }

    fn push_symbol(&mut self, symbol: char) {
        let (same, accent) = match symbol {
            '\u{a0}' | '\u{202f}' => (' ', "+"),
            '‘' | '’' | '‚' => ('\'', "+"),
            '“' | '”' | '„' => ('"', "+"),
            other => (other, ""),
        };
        let place = SYMBOLS.chars().position(|known| known == same).unwrap_or(usize::MAX);
        self.push(Unit::Symbol(place, same), accent, false);
    }
}

#[cfg(test)]
mod tests;
