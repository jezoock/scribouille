//! What the programs write on their standard output: a flow of JSON lines for those that have one, or the answer itself.
//!
//! The lines are read strictly for the few events that matter, and the others are ignored, those of a later version included.

use std::ops::ControlFlow;

use serde::Deserialize;
use serde_json::Value;

use super::answer::{Decoder, Plain};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Format {
    Claude,
    Codex,
    Antigravity,
    /// The answer, and nothing else.
    Text,
}

/// An answer is about as long as its document. More than this is a program that does not stop.
pub const ANSWER_LIMIT: usize = 16 << 20;
/// The same for all that a program writes: the events of a long answer weigh much more than it does.
pub const OUTPUT_LIMIT: usize = 512 << 20;

pub const CUT: &str = "la réponse a été coupée : le texte est trop long pour ce modèle.";
pub const REFUSED: &str = "le modèle a refusé de répondre.";
pub const TOO_LONG: &str = "la réponse ne s’arrête pas.";
pub const INCOMPLETE: &str = "le programme s’est arrêté avant la fin de la réponse.";

/// Reads the output of a program, piece by piece.
pub struct Reader {
    format: Format,
    /// The line in progress.
    line: Vec<u8>,
    decoder: Decoder,
    plain: Plain,
    size: usize,

    answer: String,
    /// Codex says which of its messages is the answer.
    has_final_answer: bool,
    /// Claude goes on in another message, and its result only has the last one.
    is_cut: bool,
    /// The last error a program told about: it may still recover from it.
    error: Option<String>,
    result: Option<Result<(), String>>,
}

impl Reader {
    pub fn new(format: Format) -> Self {
        Self {
            format,
            line: Vec::new(),
            decoder: Decoder::default(),
            plain: Plain::default(),
            size: 0,
            answer: String::new(),
            has_final_answer: false,
            is_cut: false,
            error: None,
            result: None,
        }
    }

    /// Gives the pieces of the answer to `send`. Breaks when the answer is complete, or will never be.
    pub fn read(&mut self, mut bytes: &[u8], send: &mut dyn FnMut(&str)) -> ControlFlow<()> {
        self.size = self.size.saturating_add(bytes.len());
        if self.format == Format::Text {
            let text = self.decoder.push(bytes);
            self.add_plain(&text, send);
        } else {
            while let Some(end) = bytes.iter().position(|byte| *byte == b'\n') {
                self.line.extend_from_slice(&bytes[..end]);
                bytes = &bytes[end + 1..];
                self.end_line(send);
                if self.result.is_some() {
                    return ControlFlow::Break(());
                }
            }
            self.line.extend_from_slice(bytes);
        }
        if self.size > OUTPUT_LIMIT || self.answer.len() > ANSWER_LIMIT || self.line.len() > 4 * ANSWER_LIMIT {
            self.result = Some(Err(TOO_LONG.into()));
        }
        match self.result {
            Some(_) => ControlFlow::Break(()),
            None => ControlFlow::Continue(()),
        }
    }

    /// The whole answer once the output has ended, or why there is none: `None` when the output does not say it.
    pub fn end(mut self, is_success: bool, send: &mut dyn FnMut(&str)) -> Result<String, Option<String>> {
        if self.format == Format::Text {
            let text = self.decoder.end();
            self.add_plain(&text, send);
            if self.result.is_none() && is_success {
                self.result = Some(Ok(()));
            }
        } else {
            self.end_line(send);
        }
        match self.result {
            Some(Ok(())) => Ok(self.answer),
            Some(Err(error)) => Err(Some(error)),
            None => Err(self.error),
        }
    }

    fn add_plain(&mut self, text: &str, send: &mut dyn FnMut(&str)) {
        let text = self.plain.push(text);
        self.add(&text, send);
    }

    fn add(&mut self, text: &str, send: &mut dyn FnMut(&str)) {
        if !text.is_empty() {
            self.answer.push_str(text);
            send(text);
        }
    }

    fn end_line(&mut self, send: &mut dyn FnMut(&str)) {
        let line = std::mem::take(&mut self.line);
        // A warning of the program, a line cut by its end, an event of another version…
        let Ok(line) = serde_json::from_slice::<Value>(&line) else {
            return;
        };
        match self.format {
            Format::Claude => self.claude(line, send),
            Format::Codex => self.codex(line, send),
            Format::Antigravity => self.antigravity(line, send),
            Format::Text => {}
        }
    }

    fn claude(&mut self, line: Value, send: &mut dyn FnMut(&str)) {
        #[derive(Deserialize)]
        #[serde(tag = "type", rename_all = "snake_case")]
        enum Line {
            StreamEvent {
                event: Event,
            },
            Result {
                subtype: String,
                #[serde(default)]
                is_error: bool,
                result: Option<String>,
                #[serde(default)]
                errors: Vec<Value>,
                stop_reason: Option<String>,
            },
        }
        #[derive(Deserialize)]
        #[serde(tag = "type", rename_all = "snake_case")]
        enum Event {
            ContentBlockDelta { delta: Delta },
            MessageDelta { delta: Stop },
        }
        #[derive(Deserialize)]
        #[serde(tag = "type", rename_all = "snake_case")]
        enum Delta {
            TextDelta { text: String },
        }
        #[derive(Deserialize)]
        struct Stop {
            stop_reason: Option<String>,
        }

        match Line::deserialize(line) {
            Ok(Line::StreamEvent {
                event:
                    Event::ContentBlockDelta {
                        delta: Delta::TextDelta { text },
                    },
            }) => self.add(&text, send),
            Ok(Line::StreamEvent {
                event: Event::MessageDelta { delta },
            }) => {
                self.is_cut |= delta.stop_reason.as_deref() == Some("max_tokens");
            }
            Ok(Line::Result {
                subtype,
                is_error,
                result,
                errors,
                stop_reason,
            }) => {
                let error = errors.first().and_then(Value::as_str).map(str::to_owned);
                self.result = Some(match (subtype.as_str(), result) {
                    ("success", Some(result)) if is_error => Err(result),
                    ("success", _) if stop_reason.as_deref() == Some("refusal") => Err(REFUSED.into()),
                    ("success", _) if self.is_cut || stop_reason.as_deref() == Some("max_tokens") => Err(CUT.into()),
                    ("success", Some(result)) => {
                        self.answer = result;
                        Ok(())
                    }
                    (_, result) => Err(error.or(result).unwrap_or(subtype)),
                });
            }
            Err(_) => {}
        }
    }

    fn codex(&mut self, line: Value, send: &mut dyn FnMut(&str)) {
        #[derive(Deserialize)]
        #[serde(tag = "type")]
        enum Line {
            #[serde(rename = "item.completed")]
            Item { item: Item },
            #[serde(rename = "turn.completed")]
            Completed,
            #[serde(rename = "turn.failed")]
            Failed { error: Message },
            #[serde(rename = "error")]
            Error { message: String },
        }
        #[derive(Deserialize)]
        #[serde(tag = "type", rename_all = "snake_case")]
        enum Item {
            AgentMessage { text: String, phase: Option<String> },
        }
        #[derive(Deserialize)]
        struct Message {
            message: String,
        }

        match Line::deserialize(line) {
            Ok(Line::Item {
                item: Item::AgentMessage { text, phase },
            }) => {
                // The last message is the answer, unless one says that it is.
                let is_final = phase.as_deref() == Some("final_answer");
                if phase.as_deref() != Some("commentary") && (is_final || !self.has_final_answer) {
                    self.has_final_answer = is_final;
                    self.answer.clear();
                    self.add(&text, send);
                }
            }
            Ok(Line::Completed) => self.result = Some(Ok(())),
            Ok(Line::Failed { error }) => self.result = Some(Err(error.message)),
            Ok(Line::Error { message }) => self.error = Some(message),
            Err(_) => {}
        }
    }

    fn antigravity(&mut self, line: Value, send: &mut dyn FnMut(&str)) {
        #[derive(Deserialize)]
        #[serde(tag = "event", rename_all = "snake_case")]
        enum Line {
            StepUpdate { step_update: Step },
            Result { result: End },
        }
        #[derive(Deserialize)]
        struct Step {
            step_type: String,
            text_delta: String,
        }
        #[derive(Deserialize)]
        struct End {
            status: String,
            #[serde(default)]
            response: String,
            error: Option<String>,
            /// Only when the answer is not whole.
            finished_reason: Option<String>,
        }

        match Line::deserialize(line) {
            Ok(Line::StepUpdate { step_update }) if step_update.step_type == "agent_response" => {
                self.add(&step_update.text_delta, send)
            }
            Ok(Line::Result { result }) => {
                self.result = Some(match (result.status.as_str(), result.error, result.finished_reason) {
                    ("SUCCESS", _, None) => {
                        self.answer = result.response;
                        Ok(())
                    }
                    ("SUCCESS", error, Some(_)) => Err(error.unwrap_or_else(|| INCOMPLETE.into())),
                    (_, error, _) => Err(error.unwrap_or(result.status)),
                });
            }
            Ok(_) | Err(_) => {}
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    /// Reads an output cut in pieces of several sizes: the pieces of the answer, and its end.
    fn read(format: Format, output: &str) -> (Vec<String>, Result<String, Option<String>>) {
        let results = [1, 7, 4096].map(|size| {
            let mut pieces = Vec::new();
            let mut reader = Reader::new(format);
            for bytes in output.as_bytes().chunks(size) {
                if reader
                    .read(bytes, &mut |piece| pieces.push(piece.to_owned()))
                    .is_break()
                {
                    break;
                }
            }
            let end = reader.end(true, &mut |piece| pieces.push(piece.to_owned()));
            (pieces, end)
        });
        assert!(results.iter().all(|result| result == &results[0]), "{results:?}");
        let [result, ..] = results;
        result
    }

    fn failure(format: Format, output: &str) -> String {
        read(format, output).1.expect_err("a failure").expect("a message")
    }

    #[test]
    fn llm_2_reads_the_events_of_claude_code() {
        let (pieces, end) = read(Format::Claude, include_str!("samples/claude.jsonl"));
        assert_eq!(pieces, ["Il était", " une fois", " « un roi »."]);
        assert_eq!(end, Ok("Il était une fois « un roi ».".into()));
    }

    #[test]
    fn llm_2_reads_the_events_of_codex() {
        let (pieces, end) = read(Format::Codex, include_str!("samples/codex.jsonl"));
        assert_eq!(pieces, ["Il était une fois « un roi »."]);
        assert_eq!(end, Ok("Il était une fois « un roi ».".into()));
    }

    #[test]
    fn llm_2_reads_the_events_of_antigravity() {
        let (pieces, end) = read(Format::Antigravity, include_str!("samples/antigravity.jsonl"));
        assert_eq!(pieces, ["Il était une", " fois « un roi ».\n"]);
        assert_eq!(end, Ok("Il était une fois « un roi ».\n".into()));
    }

    #[test]
    fn llm_5_tells_why_claude_code_failed() {
        let result = |fields: &str| failure(Format::Claude, &format!("{{\"type\":\"result\",{fields}}}\n"));
        assert_eq!(
            result(r#""subtype":"success","is_error":true,"result":"Not logged in · Please run /login""#),
            "Not logged in · Please run /login"
        );
        assert_eq!(
            result(r#""subtype":"error_during_execution","is_error":true,"errors":["Network"]"#),
            "Network"
        );
        assert_eq!(
            result(r#""subtype":"error_max_turns","is_error":true"#),
            "error_max_turns"
        );
        assert_eq!(
            result(r#""subtype":"success","is_error":false,"result":"","stop_reason":"refusal""#),
            REFUSED
        );

        let cut = r#"{"type":"stream_event","event":{"type":"message_delta","delta":{"stop_reason":"max_tokens"}}}"#;
        let end =
            r#"{"type":"result","subtype":"success","is_error":false,"result":"la fin","stop_reason":"end_turn"}"#;
        assert_eq!(failure(Format::Claude, &format!("{cut}\n{end}\n")), CUT);
    }

    #[test]
    fn llm_5_tells_why_codex_failed() {
        let reconnects = r#"{"type":"error","message":"Reconnecting... 1/5"}"#;
        let failed = r#"{"type":"turn.failed","error":{"message":"You've hit your usage limit."}}"#;
        assert_eq!(
            failure(Format::Codex, &format!("{reconnects}\n{failed}\n")),
            "You've hit your usage limit."
        );
        assert_eq!(failure(Format::Codex, reconnects), "Reconnecting... 1/5");

        let message = r#"{"type":"item.completed","item":{"id":"0","type":"agent_message","text":"Un."}}"#;
        let completed = r#"{"type":"turn.completed","usage":{}}"#;
        let (_, end) = read(Format::Codex, &format!("{reconnects}\n{message}\n{completed}\n"));
        assert_eq!(end, Ok("Un.".into()));
    }

    #[test]
    fn llm_5_tells_why_antigravity_failed() {
        let result = |fields: &str| {
            let end = format!("{{\"event\":\"result\",\"result\":{{{fields}}}}}\n");
            failure(Format::Antigravity, &end)
        };
        assert_eq!(
            result(r#""status":"ERROR","response":"","error":"Quota exceeded""#),
            "Quota exceeded"
        );
        assert_eq!(result(r#""status":"CANCELED","response":"Un""#), "CANCELED");
        // It says that it succeeded, with the beginning of an answer.
        assert_eq!(
            result(r#""status":"SUCCESS","response":"Un","finished_reason":"interrupted""#),
            INCOMPLETE
        );
    }

    /// The events of an answer in Antigravity.
    fn answer(text: &str) -> String {
        let step =
            json!({ "event": "step_update", "step_update": { "step_type": "agent_response", "text_delta": text } });
        let end = json!({ "event": "result", "result": { "status": "SUCCESS", "response": text } });
        format!("{step}\n{end}\n")
    }

    #[test]
    fn llm_2_ignores_what_it_does_not_know() {
        let output = format!(
            "Warning: beta\n\n[1]\n{{\"event\":\"later\"}}\n{{\"event\":\"step_update\"}}\n\
             {{\"event\":\"step_update\",\"step_update\":{{\"step_type\":\"tool\",\"text_delta\":\"x\"}}}}\n{}{{\"event\"",
            answer("Un")
        );
        assert_eq!(read(Format::Antigravity, &output), (vec!["Un".into()], Ok("Un".into())));
        assert_eq!(
            read(Format::Antigravity, "{\"event\":\"init\"}\n{\"event\":\"res").1,
            Err(None)
        );
    }

    #[test]
    fn llm_2_reads_a_very_long_line() {
        let text = "é".repeat(3 << 20);
        let output = answer(&text);
        let mut reader = Reader::new(Format::Antigravity);
        for bytes in output.as_bytes().chunks(8191) {
            let _ = reader.read(bytes, &mut |_| {});
        }
        assert_eq!(reader.end(true, &mut |_| {}).map(|answer| answer.len()), Ok(text.len()));
    }

    #[test]
    fn llm_5_stops_an_answer_that_never_ends() {
        let piece = [b'a'; 1 << 16];
        for format in [Format::Text, Format::Claude] {
            let mut reader = Reader::new(format);
            let count = (0..100_000)
                .take_while(|_| reader.read(&piece, &mut |_| {}).is_continue())
                .count();
            assert!(count < 2000, "{count}");
            assert_eq!(reader.end(true, &mut |_| {}), Err(Some(TOO_LONG.into())));
        }
    }
}
