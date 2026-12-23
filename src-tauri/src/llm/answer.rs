//! From what a program writes to the text that replaces the document.

use std::mem;

use super::prompt::Prompt;
use super::{Action, RunRequest};

/// Decodes UTF-8 that comes in pieces, cut anywhere. What is not UTF-8 becomes `�`.
#[derive(Default)]
pub struct Decoder {
    rest: Vec<u8>,
}

impl Decoder {
    pub fn push(&mut self, bytes: &[u8]) -> String {
        self.rest.extend_from_slice(bytes);
        let mut text = String::new();
        let mut start = 0;
        loop {
            match std::str::from_utf8(&self.rest[start..]) {
                Ok(valid) => {
                    text.push_str(valid);
                    self.rest.clear();
                    return text;
                }
                Err(error) => {
                    let end = start + error.valid_up_to();
                    text.push_str(&String::from_utf8_lossy(&self.rest[start..end]));
                    match error.error_len() {
                        Some(length) => {
                            text.push(char::REPLACEMENT_CHARACTER);
                            start = end + length;
                        }
                        // The end of a character is still to come.
                        None => {
                            self.rest.drain(..end);
                            return text;
                        }
                    }
                }
            }
        }
    }

    pub fn end(&mut self) -> String {
        String::from_utf8_lossy(&mem::take(&mut self.rest)).into_owned()
    }
}

/// Removes the colors, the moves of the cursor and the other control characters of a terminal, from a text that comes in
/// pieces.
#[derive(Default)]
pub struct Plain {
    state: Sequence,
}

#[derive(Clone, Copy, Default, PartialEq)]
enum Sequence {
    #[default]
    None,
    Escape,
    /// `ESC [ … letter`
    Control,
    /// `ESC ] … BEL`, or `… ESC \`
    Command,
    CommandEscape,
}

impl Plain {
    pub fn push(&mut self, text: &str) -> String {
        text.chars().filter(|char| self.keeps(*char)).collect()
    }

    fn keeps(&mut self, char: char) -> bool {
        let (state, keeps) = match (self.state, char) {
            (Sequence::Command, '\u{7}') => (Sequence::None, false),
            (Sequence::Command, '\u{1b}') => (Sequence::CommandEscape, false),
            (Sequence::Command, _) => (Sequence::Command, false),
            (Sequence::CommandEscape, '\\') => (Sequence::None, false),
            (_, '\u{1b}') => (Sequence::Escape, false),
            (Sequence::None | Sequence::CommandEscape, _) => {
                (Sequence::None, !char.is_control() || matches!(char, '\n' | '\t'))
            }
            (Sequence::Escape, '[') => (Sequence::Control, false),
            (Sequence::Escape, ']' | 'P' | '_' | '^' | 'X') => (Sequence::Command, false),
            // `ESC ( B`: the letter follows.
            (Sequence::Escape, ' '..='/') => (Sequence::Escape, false),
            (Sequence::Escape, _) => (Sequence::None, false),
            (Sequence::Control, '@'..='~') => (Sequence::None, false),
            // Never in a sequence: it was not one.
            (Sequence::Control, '\n') => (Sequence::None, true),
            (Sequence::Control, _) => (Sequence::Control, false),
        };
        self.state = state;
        keeps
    }
}

/// The text of a document, out of the whole answer: empty when there is none.
pub fn clean(answer: &str, prompt: &Prompt, request: &RunRequest) -> String {
    const SPACES: [char; 4] = [' ', '\t', '\n', '\r'];
    let original = request.text.as_str();

    let mut text = answer.replace(prompt.mark, "");
    if !original.contains('\r') {
        text = text.replace("\r\n", "\n");
    }
    let mut text = text.trim_matches(SPACES);
    let (open, close) = (format!("<{}>", prompt.tag), format!("</{}>", prompt.tag));
    let whole = without_fence(text, request);
    if let Some(inside) = whole.strip_prefix(&open).and_then(|rest| rest.strip_suffix(&close)) {
        text = without_fence(inside.trim_matches(['\n', '\r']), request);
    } else {
        text = whole;
    }
    let text = text.trim_end_matches(SPACES).trim_start_matches(['\n', '\r']);
    if text.trim_matches(SPACES).is_empty() {
        return String::new();
    }

    // The spaces around the document are not the business of the model, which never keeps them.
    let content = original.trim_start_matches(SPACES);
    let start = &original[..original.len() - content.len()];
    let end = &content[content.trim_end_matches(SPACES).len()..];
    format!("{start}{}{end}", text.trim_start_matches(SPACES))
}

/// Removes a code fence that a model puts around its answer, and only this one: a document can start with a fence of its own.
fn without_fence<'a>(text: &'a str, request: &RunRequest) -> &'a str {
    let Some((mark, length, language)) = fence(text.lines().next().unwrap_or_default()) else {
        return text;
    };
    if fence(request.text.trim_start().lines().next().unwrap_or_default()).is_some() {
        return text;
    }
    let is_ours = matches!(
        language,
        "markdown" | "md" | "fountain" | "text" | "txt" | "plaintext" | "plain"
    );
    // The user may have asked for a block of code.
    if !is_ours && (!language.is_empty() || matches!(request.action, Action::Modify { .. })) {
        return text;
    }
    let Some((_, inside)) = text.split_once('\n') else {
        return text;
    };
    let (inside, last) = inside.rsplit_once('\n').unwrap_or(("", inside));
    let closes =
        |line: &str| fence(line).is_some_and(|(m, l, language)| m == mark && l >= length && language.is_empty());
    if !closes(last) {
        return text;
    }

    // The fences inside go by two when they are blocks of the document. Otherwise one of them closes the first line, which was
    // then a block of the answer. Without a language on the first line, nothing tells one from the other.
    let mut is_open = false;
    for line in inside.lines() {
        if fence(line).is_some_and(|(m, l, _)| m == mark && l >= length) {
            if !is_ours {
                return text;
            }
            is_open = !(is_open && closes(line));
        }
    }
    if is_open {
        text
    } else {
        inside
    }
}

/// The character, the length and the language of the line of a code fence.
fn fence(line: &str) -> Option<(char, usize, &str)> {
    let line = line.trim();
    let mark = line.chars().next().filter(|mark| matches!(mark, '`' | '~'))?;
    let language = line.trim_start_matches(mark);
    let length = line.len() - language.len();
    (length >= 3 && !language.contains('`')).then(|| (mark, length, language.trim()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::documents::DocumentType;
    use crate::llm::prompt::{self, Guard};
    use crate::llm::ProviderId;

    fn cleaned_by(action: Action, original: &str, answer: &str) -> String {
        let request = RunRequest {
            provider: ProviderId::Ollama,
            action,
            text: original.into(),
            document_type: DocumentType::Markdown,
        };
        clean(answer, &prompt::write(&request, Guard::Media), &request)
    }

    fn cleaned(original: &str, answer: &str) -> String {
        cleaned_by(Action::Clean, original, answer)
    }

    #[test]
    fn llm_2_removes_the_fence_around_the_whole_answer() {
        assert_eq!(
            cleaned("# Un\n\nDeux\n", "```markdown\n# Un\n\nDeux\n```"),
            "# Un\n\nDeux\n"
        );
        assert_eq!(cleaned("Un", "```\nUn.\n```\n"), "Un.");
        assert_eq!(cleaned("Un", "~~~~ md\nUn.\n~~~~"), "Un.");
        let original = "Un\n\n```js\na();\n```\n\nDeux";
        assert_eq!(cleaned(original, &format!("```markdown\n{original}\n```")), original);
        assert_eq!(cleaned(original, &format!("````\n{original}\n````")), original);
    }

    #[test]
    fn llm_2_keeps_the_fences_of_the_document() {
        for text in [
            "```js\na();\n```",
            "```\na\n```",
            "```\na\n```\n\nUn\n\n```\nb\n```",
            "```markdown\na\n```\n\nUn\n\n```markdown\nb\n```",
        ] {
            assert_eq!(cleaned(text, text), text);
            // Even when the document did not start with it.
            let action = Action::Modify {
                instruction: "Commence par le code.".into(),
            };
            if !text.starts_with("```markdown") {
                assert_eq!(cleaned_by(action, "Un", text), text);
            }
        }
        for text in [
            "```js\na();\n```\n\nUn\n\n```js\nb();\n```",
            "```\na\n```\n\nUn\n\n```\nb\n```",
            "```",
            "```md\nUn",
        ] {
            assert_eq!(cleaned("Un", text), text);
        }
    }

    #[test]
    fn llm_2_gives_back_the_spaces_around_the_document() {
        assert_eq!(cleaned("\n  Un \n\n", "Un.\n"), "\n  Un. \n\n");
        assert_eq!(cleaned("Un", "\n\nUn.\n\n"), "Un.");
        assert_eq!(cleaned("Un\nDeux\n", "Un.\r\nDeux.\r\n"), "Un.\nDeux.\n");
        assert_eq!(cleaned("Un", " \n"), "");
        assert_eq!(cleaned("Un", "```\n```"), "");
    }

    #[test]
    fn llm_2_removes_the_tags_and_the_marks_of_the_prompt() {
        assert_eq!(cleaned("Un\n", "<document>\nUn.\n</document>"), "Un.\n");
        assert_eq!(
            cleaned("Un\n", "```markdown\n<document>\nUn.\n</document>\n```"),
            "Un.\n"
        );
        assert_eq!(cleaned("Voir /a/b.png", "Voir /a/b.\u{2060}png."), "Voir /a/b.png.");
        // The one of the document stays: the mark is then another one.
        assert_eq!(cleaned("a\u{2060}b", "a\u{2060}b\u{2063}"), "a\u{2060}b");
        assert_eq!(
            cleaned("<document>Un</document>", "<document>Un.</document>"),
            "<document>Un.</document>"
        );
    }

    #[test]
    fn llm_2_decodes_a_character_cut_in_two() {
        let text = "Été – « œuvre » 🦎";
        for size in 1..7 {
            let mut decoder = Decoder::default();
            let pieces: String = text.as_bytes().chunks(size).map(|piece| decoder.push(piece)).collect();
            assert_eq!(pieces + &decoder.end(), text);
        }
        let mut decoder = Decoder::default();
        assert_eq!(decoder.push(b"a\xffb\xc3"), "a\u{fffd}b");
        assert_eq!(decoder.push(b"c"), "\u{fffd}c");
        assert_eq!(decoder.push(b"\xe2\x80"), "");
        assert_eq!(decoder.end(), "\u{fffd}");
    }

    #[test]
    fn llm_2_removes_the_sequences_of_a_terminal() {
        let colored = "\u{1b}[?25l\u{1b}[1;31mUn\u{1b}[0m\u{1b}]0;titre\u{7} [deux]\r\n\u{1b}]8;;x\u{1b}\\trois\u{1b}(B\u{1b}[K\u{8}";
        for size in [1, 2, 5, 100] {
            let mut plain = Plain::default();
            let chars: Vec<char> = colored.chars().collect();
            let text: String = chars
                .chunks(size)
                .map(|piece| plain.push(&piece.iter().collect::<String>()))
                .collect();
            assert_eq!(text, "Un [deux]\ntrois");
        }
    }
}
