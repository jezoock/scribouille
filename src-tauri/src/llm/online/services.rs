//! The services, and how each one differs: a later one is one more entry of the table, and its name in `ProviderId`. `docs/llm.md` says
//! what their documentation guarantees, and when it was read.

use std::cmp::Reverse;
use std::collections::HashSet;

use serde_json::{json, Value};

use super::ServiceModel;
use crate::llm::{prompt, ProviderId};

pub struct Service {
    pub id: ProviderId,
    /// For the questions of the system.
    pub name: &'static str,
    /// Where the key and the texts go: never what the page says.
    pub host: &'static str,
    /// The header that has the key, and what comes before it.
    pub key: (&'static str, &'static str),
    pub headers: &'static [(&'static str, &'static str)],
    /// The path that lists the models, and the one that answers.
    pub models: &'static str,
    pub answer: &'static str,
    /// A model of the list, with the date that sorts it, when it writes a text.
    model: fn(&Value) -> Option<(i64, ServiceModel)>,
    /// What is asked. Nothing in it says who the user is.
    pub body: fn(&Question) -> Value,
    /// What an event of the answer says. One that is not known says nothing.
    pub read: fn(&Value) -> Event,
}

pub struct Question<'a> {
    pub model: &'a str,
    pub prompt: &'a str,
    /// The longest answer to ask for, in tokens.
    pub limit: u32,
}

#[derive(Debug, Default, PartialEq)]
pub struct Event {
    /// The next piece of the answer.
    pub text: String,
    pub end: Option<End>,
}

#[derive(Debug, PartialEq)]
pub enum End {
    /// The pieces are the whole answer.
    Whole,
    /// The whole answer, in the place of the pieces.
    Answer(String),
    Cut,
    Refused,
    Filtered,
    /// The error, as the service describes it.
    Failed(Value),
    /// A reason that is not known: the answer may not be whole.
    Unknown(String),
}

pub static SERVICES: [Service; 3] = [
    Service {
        id: ProviderId::Anthropic,
        name: "Anthropic",
        host: "https://api.anthropic.com/",
        key: ("x-api-key", ""),
        headers: &[("anthropic-version", "2026-10-21")],
        models: "v1/models?limit=1000",
        answer: "v1/messages",
        model: |model| {
            let id = model["id"].as_str()?;
            let name = model["display_name"].as_str().unwrap_or(id);
            // The last one comes first.
            Some((0, ServiceModel::new(id, name, model["max_tokens"].as_u64())))
        },
        body: |question| {
            json!({
                "model": question.model,
                "max_tokens": question.limit,
                "system": prompt::SYSTEM,
                "messages": [{ "role": "user", "content": question.prompt }],
                "stream": true,
            })
        },
        read: |event| match event["type"].as_str() {
            Some("content_block_delta") => Event::text(&event["delta"]["text"]),
            Some("message_delta") => Event::end(event["delta"]["stop_reason"].as_str().map(|reason| match reason {
                "end_turn" | "stop_sequence" => End::Whole,
                "max_tokens" | "model_context_window_exceeded" => End::Cut,
                "refusal" => End::Refused,
                reason => End::Unknown(reason.into()),
            })),
            Some("error") => Event::failed(&event["error"]),
            _ => Event::default(),
        },
    },
    Service {
        id: ProviderId::OpenAi,
        name: "OpenAI",
        host: "https://api.openai.com/",
        key: ("authorization", "Bearer "),
        headers: &[],
        models: "v1/models",
        answer: "v1/responses",
        model: |model| {
            let id = model["id"].as_str()?;
            // The list does not say what a model is for, nor the length of its answers.
            let writes = !OTHER_KINDS.iter().any(|kind| id.contains(kind));
            writes.then(|| (model["created"].as_i64().unwrap_or(0), ServiceModel::new(id, id, None)))
        },
        body: |question| {
            // Without a limit, it is the one of the model.
            json!({
                "model": question.model,
                "instructions": prompt::SYSTEM,
                "input": question.prompt,
                "stream": true,
                "store": false,
            })
        },
        read: |event| match event["type"].as_str() {
            Some("response.output_text.delta") => Event::text(&event["delta"]),
            Some("response.completed") => Event::end(Some(openai_answer(&event["response"]["output"]))),
            Some("response.incomplete") => {
                let reason = event["response"]["incomplete_details"]["reason"].as_str();
                Event::end(Some(match reason.unwrap_or("incomplete") {
                    "max_output_tokens" => End::Cut,
                    "content_filter" => End::Filtered,
                    reason => End::Unknown(reason.into()),
                }))
            }
            Some("response.failed") => Event::failed(&event["response"]["error"]),
            Some("error") => Event::failed(event.get("error").unwrap_or(event)),
            _ => Event::default(),
        },
    },
    Service {
        id: ProviderId::Mistral,
        name: "Mistral",
        host: "https://api.mistral.ai/",
        key: ("authorization", "Bearer "),
        headers: &[],
        models: "v1/models",
        answer: "v1/chat/completions",
        model: |model| {
            let id = model["id"].as_str()?;
            let writes = model["capabilities"]["completion_chat"] == true;
            // The question and the answer, which is about as long, share the context.
            let limit = model["max_context_length"].as_u64().map(|length| length / 2);
            writes.then(|| (model["created"].as_i64().unwrap_or(0), ServiceModel::new(id, id, limit)))
        },
        body: |question| {
            json!({
                "model": question.model,
                "max_tokens": question.limit,
                "messages": [
                    { "role": "system", "content": prompt::SYSTEM },
                    { "role": "user", "content": question.prompt },
                ],
                "stream": true,
            })
        },
        read: |event| {
            if event["object"] == "error" {
                return Event::failed(event);
            }
            if event["error"].is_object() {
                return Event::failed(&event["error"]);
            }
            let choice = &event["choices"][0];
            let content = &choice["delta"]["content"];
            let pieces = content.as_array().into_iter().flatten();
            let text = pieces
                .filter(|piece| piece["type"] == "text")
                .map(|piece| &piece["text"]);
            Event {
                text: text.chain([content]).filter_map(Value::as_str).collect(),
                end: choice["finish_reason"].as_str().map(|reason| match reason {
                    "stop" => End::Whole,
                    "length" | "model_length" => End::Cut,
                    reason => End::Unknown(reason.into()),
                }),
            }
        },
    },
];

/// Words of the names of the models of OpenAI that do not answer a text by a text.
const OTHER_KINDS: [&str; 16] = [
    "audio",
    "babbage",
    "computer-use",
    "dall-e",
    "davinci",
    "deep-research",
    "embedding",
    "image",
    "instruct",
    "moderation",
    "realtime",
    "search",
    "sora",
    "transcribe",
    "tts",
    "whisper",
];

/// The messages of the answer, but for the comments of the model on its work.
fn openai_answer(output: &Value) -> End {
    if output.as_array().is_none_or(Vec::is_empty) {
        return End::Whole;
    }
    let messages = output.as_array().into_iter().flatten();
    let parts = messages
        .filter(|item| item["type"] == "message" && item["phase"] != "commentary")
        .filter_map(|item| item["content"].as_array())
        .flatten();
    let mut answer = String::new();
    for part in parts {
        match part["type"].as_str() {
            Some("output_text") => answer += part["text"].as_str().unwrap_or_default(),
            Some("refusal") => return End::Refused,
            _ => {}
        }
    }
    End::Answer(answer)
}

impl Event {
    fn text(text: &Value) -> Self {
        Self {
            text: text.as_str().unwrap_or_default().into(),
            end: None,
        }
    }

    fn end(end: Option<End>) -> Self {
        Self {
            text: String::new(),
            end,
        }
    }

    fn failed(error: &Value) -> Self {
        Self::end(Some(End::Failed(error.clone())))
    }
}

impl Service {
    /// The models that write a text, the last one first when the service says it.
    pub fn models(&self, list: &Value) -> Vec<ServiceModel> {
        let mut models: Vec<_> = list["data"]
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(self.model)
            .collect();
        models.sort_by_key(|(created, _)| Reverse(*created));
        let mut seen = HashSet::new();
        models
            .into_iter()
            .map(|(_, model)| model)
            .filter(|model| seen.insert(model.id.clone()))
            .collect()
    }
}
