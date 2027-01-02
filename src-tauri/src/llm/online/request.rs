//! What goes to a service and comes back: a request at a time, closed as soon as nobody waits for its answer.

use std::io::{self, Read};
use std::sync::mpsc::{sync_channel, RecvTimeoutError, SyncSender};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::Value;
use ureq::http::{header, HeaderValue, Method, Request};
use ureq::{Agent, Body};

use super::keychain::ApiKey;
use super::services::{End, Question, Service};
use super::{Access, ServiceModel};
use crate::llm::events::{ANSWER_LIMIT, CUT, OUTPUT_LIMIT, REFUSED, TOO_LONG};
use crate::llm::failure;
use crate::llm::run::Failure;
use crate::network;
use crate::process::Stop;

/// For the list of the models.
const TO_LIST: Duration = Duration::from_secs(30);
const LARGEST_LIST: u64 = 8 << 20;
const LARGEST_ERROR: u64 = 64 << 10;
/// An answer that goes on for longer does not end.
const TO_ANSWER: Duration = Duration::from_secs(60 * 60);
/// How often to look whether the user gave up.
const TICK: Duration = Duration::from_millis(50);

/// What a model may write besides the text, in tokens: its reasoning counts in the limit of the answer.
const MARGIN: u32 = 32_000;
/// A token is never so many bytes of a text, on average.
const LARGEST_TOKEN: usize = 6;

const FILTERED: &str = "le service a filtré la réponse.";
const DISCONNECTED: &str = "la connexion s’est arrêtée avant la fin de la réponse.";
const UNKNOWN_END: &str = "le service s’est arrêté avant la fin de la réponse";
const NO_MODEL: &str = "le service ne propose aucun modèle qui écrit à cette clé.";
const NOT_A_LIST: &str = "le service n’a pas donné la liste de ses modèles.";

/// Why a service gives no answer, when the user can do something about it.
#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub enum ServiceRefusal {
    /// The key is not valid, or no longer.
    Key,
    /// The key may not use this model, or this service.
    Access,
    /// The account has no credit left, or has reached its limit.
    Credit,
    /// Too many requests in a short time.
    Rate,
    /// The service has a problem, or too many users.
    Overloaded,
    /// The text is too long for the model.
    TooLong,
    /// The service no longer has this model.
    Model,
    /// The service cannot be reached.
    Offline,
}

/// Where a service is: the server of a test, or its host.
#[derive(Clone)]
pub struct Address {
    base: String,
    is_test: bool,
}

impl Address {
    pub fn of(service: &Service, test: Option<u16>) -> Self {
        match test {
            #[cfg(any(test, feature = "test-plugin-key"))]
            Some(port) => Self {
                base: format!("http://127.0.0.1:{port}/{}/", super::name(service.id)),
                is_test: true,
            },
            _ => Self {
                base: service.host.into(),
                is_test: false,
            },
        }
    }
}

/// Ends a request with its connection: a service may write, and bill, as long as it is there.
struct Connection(Agent);

impl Connection {
    fn new(address: &Address, limit: Option<Duration>) -> Self {
        let config = network::agent(address.is_test)
            .timeout_resolve(Some(network::TO_CONNECT))
            .timeout_global(limit);
        Self(config.build().into())
    }
}

impl Drop for Connection {
    fn drop(&mut self) {
        self.0.clone().shutdown();
    }
}

/// Sends a request, and gives the answer once its status is good.
fn send(
    agent: &Agent,
    address: &Address,
    service: &Service,
    key: &ApiKey,
    question: Option<&Value>,
) -> Result<Body, Failure> {
    let (name, start) = service.key;
    let mut secret = HeaderValue::try_from(format!("{start}{}", key.secret())).map_err(io::Error::other)?;
    secret.set_sensitive(true);
    let path = question.map_or(service.models, |_| service.answer);
    let mut request = Request::builder()
        .uri(format!("{}{path}", address.base))
        .header(name, secret);
    for (name, value) in service.headers {
        request = request.header(*name, *value);
    }
    let answer = match question {
        Some(question) => {
            let request = request
                .method(Method::POST)
                .header(header::CONTENT_TYPE, "application/json")
                .body(question.to_string());
            agent.run(request.map_err(io::Error::other)?)
        }
        None => agent.run(request.body(()).map_err(io::Error::other)?),
    };
    let answer = answer.map_err(|error| Failure::Refused(ServiceRefusal::Offline, error.to_string()))?;

    let status = answer.status().as_u16();
    let mut body = answer.into_body();
    if status == 200 {
        return Ok(body);
    }
    let mut error = Vec::new();
    // What came of it is enough.
    let _ = body.as_reader().take(LARGEST_ERROR).read_to_end(&mut error);
    let error = serde_json::from_slice(&error).unwrap_or_default();
    Err(refused(Some(status), &error))
}

/// What an error of a service means. The services do not agree on its form, nor always with their own documentation: the words of its
/// codes say more than its status, which says more than its message.
fn refused(status: Option<u16>, error: &Value) -> Failure {
    let about = error.get("error").filter(|error| error.is_object()).unwrap_or(error);
    let codes = ["/type", "/code", "/details/error_code"]
        .iter()
        .filter_map(|path| about.pointer(path)?.as_str())
        .collect::<Vec<_>>()
        .join(" ")
        .to_lowercase();
    let message = if error.is_null() {
        String::new()
    } else {
        failure::tidy(&error.to_string(), &[])
    };
    let words = message.to_lowercase();
    let has = |text: &str, words: &[&str]| words.iter().any(|word| text.contains(word));

    let reason = if has(&codes, &["quota", "billing", "spend"]) {
        Some(ServiceRefusal::Credit)
    } else if about["param"] == "model" || has(&codes, &["model_not_found", "unknown_model", "invalid_model"]) {
        Some(ServiceRefusal::Model)
    } else if has(&codes, &["context_length", "too_large"]) {
        Some(ServiceRefusal::TooLong)
    } else if has(&codes, &["authentication", "api_key"]) {
        Some(ServiceRefusal::Key)
    } else if has(&codes, &["permission"]) {
        Some(ServiceRefusal::Access)
    } else if has(&codes, &["rate_limit"]) {
        Some(ServiceRefusal::Rate)
    } else if has(
        &codes,
        &["overloaded", "capacity", "server_error", "api_error", "timeout"],
    ) {
        Some(ServiceRefusal::Overloaded)
    } else {
        match status {
            Some(401) => Some(ServiceRefusal::Key),
            Some(402) => Some(ServiceRefusal::Credit),
            Some(403) => Some(ServiceRefusal::Access),
            Some(404) => Some(ServiceRefusal::Model),
            Some(413) => Some(ServiceRefusal::TooLong),
            Some(429) => Some(ServiceRefusal::Rate),
            Some(500..) => Some(ServiceRefusal::Overloaded),
            _ if has(&words, &["too long", "context length", "context window", "too large"]) => {
                Some(ServiceRefusal::TooLong)
            }
            _ if has(&words, &["credit", "spend limit"]) => Some(ServiceRefusal::Credit),
            _ => None,
        }
    };
    match (reason, status) {
        // Some services repeat a part of the key.
        (Some(ServiceRefusal::Key), _) => Failure::Refused(ServiceRefusal::Key, String::new()),
        (Some(reason), _) => Failure::Refused(reason, message),
        (None, Some(status)) if message.is_empty() => {
            Failure::Failed(format!("réponse inattendue du service ({status})."))
        }
        (None, _) => Failure::Failed(message),
    }
}

/// The models that a key can use, which says whether it is valid.
pub fn models(address: &Address, service: &Service, key: &ApiKey) -> Result<Vec<ServiceModel>, Failure> {
    let list = || {
        let connection = Connection::new(address, Some(TO_LIST));
        let mut body = send(&connection.0, address, service, key, None)?;
        let mut list = Vec::new();
        body.as_reader()
            .take(LARGEST_LIST)
            .read_to_end(&mut list)
            .map_err(|_| Failure::Failed(DISCONNECTED.into()))?;
        let list: Value = serde_json::from_slice(&list).map_err(|_| Failure::Failed(NOT_A_LIST.into()))?;
        match service.models(&list) {
            models if models.is_empty() => Err(Failure::Failed(NO_MODEL.into())),
            models => Ok(models),
        }
    };
    list().map_err(|failure| without(key, failure))
}

/// The same failure, whose message does not have the key.
fn without(key: &ApiKey, failure: Failure) -> Failure {
    let tidy = |message: String| message.replace(key.secret(), "…");
    match failure {
        Failure::Refused(reason, message) => Failure::Refused(reason, tidy(message)),
        Failure::Failed(message) => Failure::Failed(tidy(message)),
        failure => failure,
    }
}

/// The answer to a prompt, whose pieces go to `send`. `text` is the length of what the answer replaces, when it is about as long.
pub fn answer(
    access: &Access,
    prompt: &str,
    text: Option<usize>,
    stop: &Stop,
    idle: Duration,
    send: &mut dyn FnMut(&str),
) -> Result<String, Failure> {
    let largest = access.model.limit;
    if text
        .zip(largest)
        .is_some_and(|(text, largest)| text / LARGEST_TOKEN > largest as usize)
    {
        return Err(Failure::Refused(ServiceRefusal::TooLong, String::new()));
    }
    let wanted = MARGIN.saturating_add(u32::try_from(prompt.len()).unwrap_or(u32::MAX));
    let body = (access.service.body)(&Question {
        model: &access.model.id,
        prompt,
        limit: largest.map_or(wanted, |largest| wanted.min(largest)),
    });
    follow(access, body, stop, idle, send).map_err(|failure| without(&access.key, failure))
}

/// Asks, and reads the events until the one that ends the answer.
fn follow(
    access: &Access,
    question: Value,
    stop: &Stop,
    idle: Duration,
    send: &mut dyn FnMut(&str),
) -> Result<String, Failure> {
    let connection = Connection::new(&access.address, None);
    let (pieces, received) = sync_channel(16);
    // Nothing else can wait for the service and for the user. It ends with the connection.
    let (agent, asked) = (connection.0.clone(), access.clone());
    thread::Builder::new().name("llm-service".into()).spawn(move || {
        if let Err(failure) = read(&agent, &asked, &question, &pieces) {
            let _ = pieces.send(Err(failure));
        }
    })?;

    let start = Instant::now();
    let mut last = start;
    let mut events = Events::default();
    let mut answer = String::new();
    loop {
        if stop.is_requested() {
            return Err(Failure::Stopped);
        }
        let bytes = match received.recv_timeout(TICK) {
            Ok(bytes) => bytes?,
            Err(RecvTimeoutError::Timeout) if last.elapsed() < idle && start.elapsed() < TO_ANSWER => continue,
            Err(RecvTimeoutError::Timeout) => return Err(Failure::TimedOut),
            Err(RecvTimeoutError::Disconnected) => return Err(Failure::Failed(DISCONNECTED.into())),
        };
        last = Instant::now();
        for event in events.push(&bytes) {
            let event = (access.service.read)(&event);
            if !event.text.is_empty() {
                answer += &event.text;
                send(&event.text);
            }
            let failure = match event.end {
                None => continue,
                Some(End::Whole) => return Ok(answer),
                Some(End::Answer(answer)) => return Ok(answer),
                Some(End::Cut) => CUT.into(),
                Some(End::Refused) => REFUSED.into(),
                Some(End::Filtered) => FILTERED.into(),
                Some(End::Unknown(reason)) => format!("{UNKNOWN_END} ({reason})."),
                Some(End::Failed(error)) => return Err(refused(None, &error)),
            };
            return Err(Failure::Failed(failure));
        }
        if events.size > OUTPUT_LIMIT || events.line.len() > 4 * ANSWER_LIMIT || answer.len() > ANSWER_LIMIT {
            return Err(Failure::Failed(TOO_LONG.into()));
        }
    }
}

/// Gives what the service sends, until nobody wants it or the connection ends.
fn read(
    agent: &Agent,
    access: &Access,
    question: &Value,
    pieces: &SyncSender<Result<Vec<u8>, Failure>>,
) -> Result<(), Failure> {
    let mut body = send(agent, &access.address, access.service, &access.key, Some(question))?;
    let mut reader = body.as_reader();
    let mut buffer = [0; 16 << 10];
    loop {
        // Without an end, an answer is not whole, whatever closed the connection.
        let size = reader.read(&mut buffer).unwrap_or(0);
        if size == 0 || pieces.send(Ok(buffer[..size].into())).is_err() {
            return Ok(());
        }
    }
}

/// The events of an answer (`text/event-stream`), that come in pieces cut anywhere. Only their data counts: it has their type too.
#[derive(Default)]
struct Events {
    line: Vec<u8>,
    data: Vec<u8>,
    size: usize,
}

impl Events {
    fn push(&mut self, bytes: &[u8]) -> Vec<Value> {
        self.size = self.size.saturating_add(bytes.len());
        let mut events = Vec::new();
        for byte in bytes {
            if *byte != b'\n' {
                self.line.push(*byte);
                continue;
            }
            let line = std::mem::take(&mut self.line);
            let line = line.strip_suffix(b"\r").unwrap_or(&line);
            if let Some(data) = line.strip_prefix(b"data:") {
                self.data.extend_from_slice(data);
                self.data.push(b'\n');
            } else if line.is_empty() {
                // What is not JSON says nothing, as the `[DONE]` of some services.
                events.extend(serde_json::from_slice::<Value>(&std::mem::take(&mut self.data)));
            }
        }
        events
    }
}
