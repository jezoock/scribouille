//! The rules LLM-9 to LLM-11 of `docs/contracts.md`, with a small server in the place of the services.

use std::io::{BufRead, BufReader, Read, Write};
use std::net::{TcpListener, TcpStream};
use std::sync::mpsc::{channel, Receiver};
use std::sync::{Arc, Mutex};
use std::thread;
use std::time::{Duration, Instant};

use serde_json::{json, Value};
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::test::MockRuntime;
use tauri::AppHandle;

use super::keychain::Memory;
use super::*;
use crate::documents::DocumentType;
use crate::llm::{choice, install, providers, run, Action, Options, RunId, RunRequest, ServiceRefusal};
use crate::machine::Machine;
use crate::testing::Computer;
use crate::watch::lock;

const KEY: &str = "sk-a-Secret-Key-1234";
const TEXT: &str = "Il etait une fois \"un roi\".\n";
const DONE: &str = "Il était une fois « un roi ».\n";
const LONG: Duration = Duration::from_secs(20);
const SHORT: Duration = Duration::from_millis(300);

const SAMPLES: [(ProviderId, &str); 3] = [
    (ProviderId::Anthropic, include_str!("../samples/anthropic.txt")),
    (ProviderId::OpenAi, include_str!("../samples/openai.txt")),
    (ProviderId::Mistral, include_str!("../samples/mistral.txt")),
];

/// The model of each list that the tests choose.
const MODEL: &str = "m-large";

fn list(service: ProviderId) -> Value {
    match service {
        ProviderId::Anthropic => json!({
            "data": [
                { "type": "model", "id": "m-large", "display_name": "Large", "created_at": "2026-09-01T00:00:00Z",
                  "lifecycle": "active", "max_input_tokens": 1_000_000, "max_tokens": 128_000 },
                { "type": "model", "id": "m-small", "display_name": "Small", "created_at": "2026-01-01T00:00:00Z",
                  "max_tokens": 1_000 },
            ],
            "has_more": false, "first_id": "m-large", "last_id": "m-small",
        }),
        ProviderId::OpenAi => json!({
            "object": "list",
            "data": [
                { "id": "m-small", "object": "model", "created": 1_700_000_000, "owned_by": "system" },
                { "id": "text-embedding-9", "object": "model", "created": 1_900_000_000, "owned_by": "system" },
                { "id": "m-realtime", "object": "model", "created": 1_900_000_000, "owned_by": "system" },
                { "id": "m-large", "object": "model", "created": 1_790_000_000, "owned_by": "system" },
            ],
        }),
        _ => json!({
            "object": "list",
            "data": [
                { "id": "m-small", "object": "model", "created": 1_790_000_000, "name": "m-small", "max_context_length": 2_000,
                  "capabilities": { "completion_chat": true, "fine_tuning": false } },
                { "id": "m-embed", "object": "model", "created": 1_790_000_000,
                  "capabilities": { "completion_chat": false } },
                { "id": "m-large", "object": "model", "created": 1_790_000_001, "name": "m-large", "max_context_length": 256_000,
                  "capabilities": { "completion_chat": true }, "aliases": ["m-large-latest"] },
                { "id": "m-large", "object": "model", "created": 1_790_000_001, "capabilities": { "completion_chat": true } },
            ],
        }),
    }
}

/// What the service does with a request.
#[derive(Clone)]
enum Answer {
    /// A status and a body, whose pieces come one after the other.
    Pieces(u16, Vec<Vec<u8>>),
    /// The same, then nothing more, and the connection stays.
    Silent(Vec<u8>),
    /// The same piece again and again.
    Endless(Vec<u8>),
    Redirect,
}

impl Answer {
    fn json(status: u16, value: Value) -> Self {
        Self::Pieces(status, vec![value.to_string().into()])
    }

    fn events(text: &str) -> Self {
        Self::Pieces(200, vec![text.into()])
    }
}

struct Asked {
    path: String,
    /// In lowercase names.
    headers: Vec<(String, String)>,
    body: String,
}

impl Asked {
    fn header(&self, name: &str) -> Option<&str> {
        let mut headers = self.headers.iter();
        headers
            .find(|(known, _)| known == name)
            .map(|(_, value)| value.as_str())
    }
}

#[derive(Clone, Default)]
struct Server {
    /// The last one stays.
    answers: Arc<Mutex<Vec<Answer>>>,
    asked: Arc<Mutex<Vec<Asked>>>,
    /// How many connections the application has closed while the service was not done.
    closed: Arc<Mutex<usize>>,
}

impl Server {
    fn start(&self) -> u16 {
        let listener = TcpListener::bind("127.0.0.1:0").expect("a port");
        let port = listener.local_addr().expect("an address").port();
        let server = self.clone();
        // It ends with the process.
        thread::spawn(move || {
            for stream in listener.incoming().flatten() {
                let server = server.clone();
                thread::spawn(move || server.answer(stream));
            }
        });
        port
    }

    fn answer(&self, mut stream: TcpStream) {
        let mut reader = BufReader::new(stream.try_clone().expect("the stream"));
        let mut line = || {
            let mut line = String::new();
            reader.read_line(&mut line).expect("a line");
            line.trim_end().to_owned()
        };
        let path = line().split(' ').nth(1).unwrap_or_default().to_owned();
        let mut headers = Vec::new();
        loop {
            let header = line();
            let Some((name, value)) = header.split_once(": ") else {
                break;
            };
            headers.push((name.to_lowercase(), value.to_owned()));
        }
        let mut asked = Asked {
            path,
            headers,
            body: String::new(),
        };
        let length = asked
            .header("content-length")
            .map_or(0, |length| length.parse().expect("a length"));
        let mut body = vec![0; length];
        reader.read_exact(&mut body).expect("the body");
        asked.body = String::from_utf8(body).expect("UTF-8");
        lock(&self.asked).push(asked);

        let answer = {
            let mut answers = lock(&self.answers);
            if answers.len() > 1 {
                answers.remove(0)
            } else {
                answers[0].clone()
            }
        };
        let head = |status: u16| format!("HTTP/1.1 {status} -\r\nConnection: close\r\n\r\n").into_bytes();
        match answer {
            Answer::Pieces(status, pieces) => {
                let _ = stream.write_all(&head(status));
                for piece in pieces {
                    let _ = stream.write_all(&piece).and_then(|()| stream.flush());
                    thread::sleep(Duration::from_millis(5));
                }
            }
            Answer::Silent(start) => {
                let _ = stream.write_all(&[head(200), start].concat());
                // Until the application closes the connection.
                let _ = stream.read(&mut [0]);
                *lock(&self.closed) += 1;
            }
            Answer::Endless(piece) => {
                let _ = stream.write_all(&head(200));
                while stream.write_all(&piece).is_ok() {}
                *lock(&self.closed) += 1;
            }
            Answer::Redirect => {
                let _ = stream.write_all(b"HTTP/1.1 302 -\r\nLocation: /elsewhere\r\nContent-Length: 0\r\n\r\n");
            }
        }
    }
}

/// An application whose services are on this computer.
struct Place {
    computer: Computer,
    server: Server,
}

impl Place {
    fn new() -> Self {
        Self::with_idle(LONG)
    }

    fn with_idle(idle: Duration) -> Self {
        let computer = Computer::new();
        let server = Server::default();
        let online = Online {
            keychain: Some(Box::new(Memory::default())),
            test: Some(server.start()),
        };
        let options = Options {
            folder: computer.projects().join("runs"),
            idle,
        };
        let machine = || Machine {
            folders: vec![],
            variables: vec![],
        };
        install(computer.app(), options, machine, online).expect("the state");
        Self { computer, server }
    }

    /// With a service that is ready to review.
    fn ready(service: ProviderId, idle: Duration) -> Self {
        let place = Self::with_idle(idle);
        place.will([Answer::json(200, list(service))]);
        assert_eq!(save_key(place.app(), service, KEY.into()), Ok(true));
        choose_model(place.app(), service, MODEL.into()).expect("a model");
        place.asked();
        place
    }

    fn app(&self) -> &AppHandle<MockRuntime> {
        self.computer.app()
    }

    fn keychain(&self) -> &dyn Keychain {
        let state = state(self.app()).expect("the state");
        let keychain: *const dyn Keychain = state.online.keychain.as_deref().expect("a keychain");
        // SAFETY: the state lives as long as the application.
        unsafe { &*keychain }
    }

    /// What the service answers, one request after the other.
    fn will<const N: usize>(&self, answers: [Answer; N]) {
        *lock(&self.server.answers) = answers.into();
    }

    /// What the service was asked since the last call.
    fn asked(&self) -> Vec<Asked> {
        std::mem::take(&mut *lock(&self.server.asked))
    }

    fn known(&self, id: ProviderId) -> ServiceState {
        let provider = providers(self.app())
            .expect("a list")
            .into_iter()
            .find(|known| known.id == id);
        let provider = provider.expect("the service");
        let service = provider.service.expect("a service");
        assert_eq!(provider.available, service.model.is_some());
        service
    }

    fn start(&self, request: RunRequest) -> Result<(RunId, Receiver<Value>)> {
        let (sender, events) = channel();
        let sent = Channel::new(move |body| {
            let InvokeResponseBody::Json(event) = body else {
                panic!("JSON")
            };
            let _ = sender.send(serde_json::from_str(&event).expect("JSON"));
            Ok(())
        });
        Ok((run(self.app(), request, sent)?, events))
    }

    /// The pieces of a review, and its end.
    fn review(&self, service: ProviderId) -> (String, Value) {
        let (_, events) = self.start(request(service)).expect("a run");
        let mut pieces = String::new();
        loop {
            let event = events.recv_timeout(LONG).expect("an event");
            if event["kind"] != "output" {
                return (pieces, event);
            }
            pieces += event["text"].as_str().expect("a text");
        }
    }

    fn settings(&self) -> String {
        std::fs::read_to_string(self.computer.config().join("settings.json")).unwrap_or_default()
    }

    fn wait_for_closed(&self) {
        let start = Instant::now();
        while *lock(&self.server.closed) == 0 {
            assert!(start.elapsed() < Duration::from_secs(5), "the connection is still open");
            thread::sleep(Duration::from_millis(5));
        }
    }
}

fn request(provider: ProviderId) -> RunRequest {
    RunRequest {
        provider,
        action: Action::Clean,
        text: TEXT.into(),
        document_type: DocumentType::Markdown,
    }
}

fn refused(provider: ProviderId, reason: ServiceRefusal, detail: &str) -> Error {
    Error::LlmRefused {
        provider,
        reason,
        detail: detail.into(),
    }
}

#[test]
fn llm_9_a_key_is_kept_once_the_user_has_accepted_and_the_service_has_answered() {
    for (id, header, value) in [
        (ProviderId::Anthropic, "x-api-key", KEY.to_owned()),
        (ProviderId::OpenAi, "authorization", format!("Bearer {KEY}")),
        (ProviderId::Mistral, "authorization", format!("Bearer {KEY}")),
    ] {
        let place = Place::new();
        let app = place.app();
        place.will([Answer::json(200, list(id))]);
        let nothing = ServiceState {
            supported: true,
            ..ServiceState::default()
        };
        assert_eq!(place.known(id), nothing);

        place.computer.refuse();
        assert_eq!(save_key(app, id, KEY.into()), Ok(false));
        assert_eq!(
            (place.known(id), place.asked().len()),
            (nothing, 0),
            "no request without a yes"
        );
        let question = place.computer.questions().concat();
        assert!(
            question.contains(service(id).expect("a service").name) && !question.contains(KEY),
            "{question}"
        );

        // As it was copied.
        assert_eq!(save_key(app, id, format!(" {KEY}\r\n")), Ok(true));
        let asked = place.asked();
        assert_eq!(asked.len(), 1);
        assert_eq!(asked[0].header(header), Some(value.as_str()));
        let elsewhere = asked[0].headers.iter().filter(|(_, value)| value.contains(KEY)).count();
        assert!(elsewhere == 1 && !asked[0].path.contains(KEY));
        assert_eq!(asked[0].header("user-agent"), Some("scribouille"));

        // The models that write, and none is chosen.
        let known = place.known(id);
        let ids: Vec<_> = known.models.iter().map(|model| model.id.as_str()).collect();
        assert_eq!((known.has_key, &known.model), (true, &None));
        assert_eq!(ids, ["m-large", "m-small"], "{id:?}");
        assert_eq!(
            place.start(request(id)).expect_err("no model"),
            Error::LlmUnavailable { provider: id }
        );
        assert_eq!(choice(app).expect("the choice").provider, None);

        assert!(!place.settings().contains(KEY) && place.settings().contains("m-small"));
        assert!(!format!("{known:?}").contains(KEY));
        assert_eq!(place.asked().len(), 0, "the settings ask nothing");
    }
}

#[test]
fn llm_9_what_cannot_be_a_key_is_refused_before_the_question() {
    let place = Place::new();
    let app = place.app();
    for key in ["", "  ", "two words here", "sk-aaaaaaaa\r\nx: y", "clé-de-Marie"] {
        let error = save_key(app, ProviderId::OpenAi, key.into());
        assert_eq!(error, Err(Error::InvalidArgument { name: "key".into() }), "{key}");
    }
    let program = Err(Error::InvalidArgument {
        name: "provider".into(),
    });
    assert_eq!(save_key(app, ProviderId::Claude, KEY.into()), program);
    assert_eq!(remove_key(app, ProviderId::Custom), program.clone().map(|_| ()));
    let store = settings::store(app).expect("the settings");
    let asking = lock(&store.asking);
    assert_eq!(save_key(app, ProviderId::OpenAi, KEY.into()), Ok(false));
    drop(asking);
    assert!(place.computer.questions().is_empty() && place.asked().is_empty());
}

#[test]
fn llm_9_a_key_that_is_refused_changes_nothing() {
    let id = ProviderId::OpenAi;
    let place = Place::ready(id, LONG);
    let before = (place.known(id), place.settings());
    let error = json!({ "error": {
        "message": "Incorrect API key provided: sk-anoth****5678.", "type": "invalid_request_error", "param": null, "code": "invalid_api_key",
    } });
    for (answer, error) in [
        // A part of the key is a part too much.
        (Answer::json(401, error), refused(id, ServiceRefusal::Key, "")),
        (
            Answer::json(200, json!({ "data": [] })),
            Error::LlmFailed {
                provider: id,
                detail: "le service ne propose aucun modèle qui écrit à cette clé.".into(),
            },
        ),
        (
            Answer::events("<html>"),
            Error::LlmFailed {
                provider: id,
                detail: "le service n’a pas donné la liste de ses modèles.".into(),
            },
        ),
        (
            Answer::Redirect,
            Error::LlmFailed {
                provider: id,
                detail: "réponse inattendue du service (302).".into(),
            },
        ),
    ] {
        place.will([answer]);
        assert_eq!(save_key(place.app(), id, "sk-another-key-5678".into()), Err(error));
        assert_eq!((place.known(id), place.settings()), before);
        let kept = place.keychain().read(id).expect("the keychain").expect("a key");
        assert_eq!(kept.secret(), KEY);
    }
}

#[test]
fn llm_9_without_a_keychain_nothing_can_be_saved() {
    let computer = Computer::new();
    let options = Options {
        folder: computer.projects().join("runs"),
        idle: LONG,
    };
    let online = Online {
        keychain: None,
        test: None,
    };
    install(computer.app(), options, Machine::current, online).expect("the state");
    let provider = ProviderId::Mistral;
    assert_eq!(
        save_key(computer.app(), provider, KEY.into()),
        Err(Error::LlmUnavailable { provider })
    );
    assert!(computer.questions().is_empty());
    let services = providers(computer.app()).expect("a list");
    let services: Vec<_> = services.into_iter().filter_map(|provider| provider.service).collect();
    assert_eq!(services, [const { None::<()> }; 3].map(|_| ServiceState::default()));
}

#[test]
fn llm_10_only_a_model_of_the_list_reviews_and_it_makes_its_service_the_one_to_use() {
    let id = ProviderId::Anthropic;
    let place = Place::ready(id, LONG);
    let app = place.app();
    assert_eq!(choice(app).expect("the choice").provider, Some(id));
    assert_eq!(place.known(id).model.as_deref(), Some(MODEL));
    assert_eq!(
        choose_model(app, id, "m-other".into()),
        Err(Error::InvalidArgument { name: "model".into() })
    );
    assert_eq!(
        choose_model(app, ProviderId::OpenAi, MODEL.into()),
        Err(Error::LlmUnavailable {
            provider: ProviderId::OpenAi
        })
    );

    // A new list, or a new key, keeps the model while it is there.
    read_models(app, id).expect("a list");
    assert_eq!(save_key(app, id, "sk-another-key-5678".into()), Ok(true));
    assert_eq!(place.known(id).model.as_deref(), Some(MODEL));
    let mut shorter = list(id);
    shorter["data"].as_array_mut().expect("a list").remove(0);
    for gone in [
        &(|| save_key(app, id, KEY.into()).map(|_| ())) as &dyn Fn() -> Result<()>,
        &|| read_models(app, id),
    ] {
        place.will([Answer::json(200, list(id)), Answer::json(200, shorter.clone())]);
        read_models(app, id).expect("a list");
        choose_model(app, id, MODEL.into()).expect("a model");
        gone().expect("a shorter list");
        let known = place.known(id);
        assert_eq!((known.has_key, known.model, known.models.len()), (true, None, 1));
        let unavailable = Error::LlmUnavailable { provider: id };
        assert_eq!(place.start(request(id)).expect_err("no model"), unavailable);
    }
}

#[test]
fn llm_10_without_its_key_a_service_has_nothing_left_of_what_was_chosen() {
    let id = ProviderId::Mistral;
    for removed_here in [true, false] {
        let place = Place::ready(id, LONG);
        let app = place.app();
        if removed_here {
            remove_key(app, id).expect("removed");
            assert!(!place.settings().contains(MODEL) && !place.settings().contains("services"));
            assert_eq!(choice(app).expect("the choice").provider, None);
            remove_key(app, id).expect("nothing to remove");
        } else {
            // By another hand, in the Credential Manager.
            place.keychain().remove(id).expect("removed");
        }
        let known = place.known(id);
        assert_eq!((known.has_key, known.model, known.models), (false, None, vec![]));
        let unavailable = Error::LlmUnavailable { provider: id };
        assert_eq!(place.start(request(id)).expect_err("no key"), unavailable.clone());
        assert_eq!(read_models(app, id), Err(unavailable));
        assert!(place.asked().is_empty());

        // The model was chosen with another key, that is gone.
        assert_eq!(save_key(app, id, KEY.into()), Ok(true));
        assert_eq!(place.known(id).model, None);
    }
}

#[test]
fn llm_10_the_settings_of_another_version_are_no_failure() {
    let place = Place::ready(ProviderId::OpenAi, LONG);
    let app = place.app();
    for services in [
        json!(3),
        json!({ "openai": 3, "later": { "model": "m" } }),
        json!({ "openai": { "models": {} } }),
    ] {
        settings::update(app, |file| file.services = services.clone()).expect("written");
        assert_eq!(place.known(ProviderId::OpenAi).model, None);
        read_models(app, ProviderId::OpenAi).expect("a list");
        choose_model(app, ProviderId::OpenAi, MODEL.into()).expect("a model");
        let file: Value = serde_json::from_str(&place.settings()).expect("JSON");
        assert_eq!(file["services"].get("later"), services.get("later"));
    }
}

#[test]
fn llm_11_every_service_gives_its_answer() {
    for (id, sample) in SAMPLES {
        let place = Place::ready(id, LONG);
        // Whole, then in pieces that cut the lines and the characters, with the other end of line.
        let pieces = sample.replace('\n', "\r\n").into_bytes();
        let pieces = pieces.chunks(7).map(<[u8]>::to_vec).collect();
        for answer in [Answer::events(sample), Answer::Pieces(200, pieces)] {
            place.will([answer]);
            let (pieces, end) = place.review(id);
            assert_eq!(end, json!({ "kind": "done", "text": DONE }), "{id:?}");
            assert_eq!(pieces, DONE.trim_end(), "{id:?}");
        }

        let asked = place.asked().remove(0);
        let path = match id {
            ProviderId::Anthropic => "/anthropic/v1/messages",
            ProviderId::OpenAi => "/openai/v1/responses",
            _ => "/mistral/v1/chat/completions",
        };
        assert_eq!(asked.path, path);
        assert_eq!(asked.header("content-type"), Some("application/json"));
        assert!(!asked.body.contains(KEY));
        let mut body: Value = serde_json::from_str(&asked.body).expect("JSON");
        let prompt = match id {
            ProviderId::Anthropic => {
                assert_eq!(asked.header("anthropic-version"), Some("2026-10-21"));
                body["messages"][0]["content"].take()
            }
            ProviderId::OpenAi => body["input"].take(),
            _ => body["messages"][1]["content"].take(),
        };
        let prompt = prompt.as_str().expect("the prompt");
        assert!(
            prompt.contains(&format!("\n<document>\n{TEXT}\n</document>\n")),
            "{prompt}"
        );
        let system = crate::llm::prompt::SYSTEM;
        let limit = 32_000 + prompt.len();
        let expected = match id {
            ProviderId::Anthropic => json!({
                "model": MODEL, "max_tokens": limit, "stream": true, "system": system,
                "messages": [{ "role": "user", "content": null }],
            }),
            ProviderId::OpenAi => json!({
                "model": MODEL, "stream": true, "store": false, "instructions": system, "input": null,
            }),
            _ => json!({
                "model": MODEL, "max_tokens": limit, "stream": true,
                "messages": [{ "role": "system", "content": system }, { "role": "user", "content": null }],
            }),
        };
        assert_eq!(body, expected);
    }
}

fn failed(provider: ProviderId, detail: &str) -> Error {
    Error::LlmFailed {
        provider,
        detail: detail.into(),
    }
}

fn event(value: Value) -> String {
    format!("data: {value}\n\n")
}

#[test]
fn llm_11_a_part_of_an_answer_is_never_an_answer() {
    let cut = "la réponse a été coupée : le texte est trop long pour ce modèle.";
    let refusal = "le modèle a refusé de répondre.";
    let filtered = "le service a filtré la réponse.";
    let disconnected = "la connexion s’est arrêtée avant la fin de la réponse.";
    let unknown = |reason: &str| format!("le service s’est arrêté avant la fin de la réponse ({reason}).");

    let anthropic = |reason: &str| event(json!({ "type": "message_delta", "delta": { "stop_reason": reason } }));
    let openai = |reason: &str| {
        event(json!({ "type": "response.incomplete", "response": { "incomplete_details": { "reason": reason } } }))
    };
    let mistral = |reason: &str| event(json!({ "choices": [{ "delta": { "content": "" }, "finish_reason": reason }] }));
    let says_no = json!([{ "type": "message", "content": [{ "type": "refusal", "refusal": "Je ne peux pas." }] }]);
    let says_no = event(json!({ "type": "response.completed", "response": { "output": says_no } }));
    for (id, ends) in [
        (
            ProviderId::Anthropic,
            vec![
                (anthropic("max_tokens"), cut.to_owned()),
                (anthropic("model_context_window_exceeded"), cut.into()),
                (anthropic("refusal"), refusal.into()),
                (anthropic("pause_turn"), unknown("pause_turn")),
            ],
        ),
        (
            ProviderId::OpenAi,
            vec![
                (openai("max_output_tokens"), cut.into()),
                (openai("content_filter"), filtered.into()),
                (openai("another"), unknown("another")),
                (says_no, refusal.into()),
            ],
        ),
        (
            ProviderId::Mistral,
            vec![
                (mistral("length"), cut.into()),
                (mistral("model_length"), cut.into()),
                (mistral("error"), unknown("error")),
                (event(json!("x")) + "data: [DONE]\n\n", disconnected.into()),
            ],
        ),
    ] {
        let sample = SAMPLES.iter().find(|(known, _)| *known == id).expect("a sample").1;
        // Without its last words, and what comes after them.
        let start = &sample[..sample.find(" une fois").expect("the text")];
        let start = &start[..start.rfind("\n\n").expect("an event") + 2];
        let mut ends = ends;
        ends.push((String::new(), disconnected.into()));
        ends.push(("data: {\"type\":".into(), disconnected.into()));
        let place = Place::ready(id, LONG);
        for (end, detail) in ends {
            place.will([Answer::events(&format!("{start}{end}"))]);
            let (pieces, failure) = place.review(id);
            assert_eq!(pieces, "Il était", "{id:?}");
            let error = json!(failed(id, &detail));
            assert_eq!(failure, json!({ "kind": "failed", "error": error }), "{id:?}");
        }
    }
}

#[test]
fn llm_11_an_answer_without_a_comment_of_the_model_on_its_work() {
    let id = ProviderId::OpenAi;
    let place = Place::ready(id, LONG);
    let message = |phase: &str, text: &str| json!({ "type": "message", "phase": phase, "content": [{ "type": "output_text", "text": text }] });
    let output = [message("commentary", "Je regarde."), message("final_answer", "Oui.")];
    let delta = event(json!({ "type": "response.output_text.delta", "delta": "Je regarde." }));
    let end = event(json!({ "type": "response.completed", "response": { "output": output } }));
    place.will([Answer::events(&(delta + &end))]);
    assert_eq!(place.review(id).1, json!({ "kind": "done", "text": "Oui.\n" }));
}

#[test]
fn llm_11_every_refusal_says_what_to_do() {
    use ServiceRefusal::*;
    let anthropic = |status, kind: &str, message: &str| {
        let error = json!({ "type": "error", "error": { "type": kind, "message": message }, "request_id": "req_1" });
        (ProviderId::Anthropic, status, error)
    };
    let openai = |status, kind: &str, code: &str, message: &str| {
        let error = json!({ "error": { "message": message, "type": kind, "param": null, "code": code } });
        (ProviderId::OpenAi, status, error)
    };
    let mistral = |status, kind: &str, code: &str, message: &str| {
        let error = json!({ "object": "error", "message": message, "type": kind, "param": null, "code": code });
        (ProviderId::Mistral, status, error)
    };
    let mut spend = anthropic(429, "rate_limit_error", "Limit");
    spend.2["error"]["details"] = json!({ "error_code": "enforced_spend_limit_reached" });
    for ((id, status, error), reason, detail) in [
        (anthropic(401, "authentication_error", "invalid x-api-key"), Key, ""),
        (
            anthropic(400, "invalid_request_error", "Your credit balance is too low."),
            Credit,
            "Your credit balance is too low.",
        ),
        (anthropic(402, "billing_error", "Pay"), Credit, "Pay"),
        (spend, Credit, "Limit"),
        (anthropic(403, "permission_error", "Not yours"), Access, "Not yours"),
        (
            anthropic(404, "not_found_error", "model: m-large"),
            Model,
            "model: m-large",
        ),
        (anthropic(413, "request_too_large", "Too much"), TooLong, "Too much"),
        (
            anthropic(400, "invalid_request_error", "prompt is too long: 3 > 2"),
            TooLong,
            "prompt is too long: 3 > 2",
        ),
        (anthropic(429, "rate_limit_error", "Slow down"), Rate, "Slow down"),
        (anthropic(500, "api_error", "Oops"), Overloaded, "Oops"),
        (
            anthropic(529, "overloaded_error", "Overloaded"),
            Overloaded,
            "Overloaded",
        ),
        (
            openai(
                401,
                "invalid_request_error",
                "invalid_api_key",
                "Incorrect API key provided: sk-a***1234",
            ),
            Key,
            "",
        ),
        (
            openai(403, "invalid_request_error", "unsupported_country", "Not here"),
            Access,
            "Not here",
        ),
        (
            openai(429, "insufficient_quota", "insufficient_quota", "No more"),
            Credit,
            "No more",
        ),
        (
            openai(429, "tokens", "rate_limit_exceeded", "Slow down"),
            Rate,
            "Slow down",
        ),
        (
            openai(404, "invalid_request_error", "model_not_found", "No model"),
            Model,
            "No model",
        ),
        (
            openai(400, "invalid_request_error", "context_length_exceeded", "Too long"),
            TooLong,
            "Too long",
        ),
        (openai(503, "server_error", "", "Oops"), Overloaded, "Oops"),
        (
            (ProviderId::Mistral, 401, json!({ "detail": "Invalid API Key" })),
            Key,
            "",
        ),
        (
            mistral(429, "rate_limited", "1300", "Rate limit exceeded"),
            Rate,
            "Rate limit exceeded",
        ),
        (
            mistral(429, "service_tier_capacity_exceeded", "3505", "Full"),
            Overloaded,
            "Full",
        ),
        (mistral(402, "x", "0", "Pay"), Credit, "Pay"),
        (
            mistral(400, "invalid_model", "1500", "Invalid model: m-large"),
            Model,
            "Invalid model: m-large",
        ),
        ((ProviderId::Mistral, 502, Value::Null), Overloaded, ""),
    ] {
        let place = Place::ready(id, LONG);
        place.will([Answer::json(status, error.clone())]);
        let failure = json!(refused(id, reason, detail));
        assert_eq!(
            place.review(id).1,
            json!({ "kind": "failed", "error": failure }),
            "{error}"
        );
    }

    // The others, and the errors that come in the middle of an answer.
    let id = ProviderId::Anthropic;
    let overloaded = json!({ "type": "error", "error": { "type": "overloaded_error", "message": "Overloaded" } });
    let failed_answer = json!({ "type": "response.failed", "response": {
        "error": { "code": "rate_limit_exceeded", "message": "Slow down" },
    } });
    let error_event = json!({ "type": "error", "code": "server_error", "message": "Oops", "param": null });
    for (id, answer, error) in [
        (
            id,
            Answer::events(&event(overloaded)),
            refused(id, Overloaded, "Overloaded"),
        ),
        (
            ProviderId::OpenAi,
            Answer::events(&event(failed_answer)),
            refused(ProviderId::OpenAi, Rate, "Slow down"),
        ),
        (
            ProviderId::OpenAi,
            Answer::events(&event(error_event)),
            refused(ProviderId::OpenAi, Overloaded, "Oops"),
        ),
        (
            id,
            Answer::json(400, json!({ "error": { "message": format!("Who is {KEY}?") } })),
            failed(id, "Who is …?"),
        ),
        (id, Answer::Redirect, failed(id, "réponse inattendue du service (302).")),
        (
            id,
            Answer::events("<html>\n\n</html>"),
            failed(id, "la connexion s’est arrêtée avant la fin de la réponse."),
        ),
    ] {
        let place = Place::ready(id, LONG);
        place.will([answer]);
        assert_eq!(place.review(id).1, json!({ "kind": "failed", "error": error }));
        assert_eq!(place.asked().len(), 1, "nothing is asked twice, nor elsewhere");
    }
}

#[test]
fn llm_11_a_service_that_cannot_be_reached() {
    let id = ProviderId::Mistral;
    // A port that nobody listens to.
    let port = TcpListener::bind("127.0.0.1:0")
        .and_then(|listener| listener.local_addr())
        .expect("a port")
        .port();
    let service = service(id).expect("a service");
    let key = ApiKey::parse(KEY).expect("a key");
    let failure = request::models(&Address::of(service, Some(port)), service, &key).expect_err("nobody");
    assert!(
        matches!(failure, Failure::Refused(ServiceRefusal::Offline, _)),
        "{failure:?}"
    );
}

#[test]
fn llm_11_the_limit_fits_the_model_and_the_text() {
    let id = ProviderId::Anthropic;
    let place = Place::ready(id, LONG);
    choose_model(place.app(), id, "m-small".into()).expect("a model");
    place.will([Answer::events(SAMPLES[0].1)]);
    place.review(id);
    let body: Value = serde_json::from_str(&place.asked()[0].body).expect("JSON");
    assert_eq!(body["max_tokens"], 1_000);

    // No answer of this model can be as long: nothing is asked, unless the text may become shorter.
    let long = RunRequest {
        text: "a".repeat(7_000),
        ..request(id)
    };
    let (_, events) = place.start(long.clone()).expect("a run");
    let error = json!(refused(id, ServiceRefusal::TooLong, ""));
    let end = events.recv_timeout(LONG).expect("an end");
    assert_eq!(end, json!({ "kind": "failed", "error": error }));
    assert!(place.asked().is_empty());
    let action = Action::Modify {
        instruction: "Résume".into(),
    };
    let (_, events) = place.start(RunRequest { action, ..long }).expect("a run");
    while events.recv_timeout(LONG).expect("an event")["kind"] != "done" {}
}

#[test]
fn llm_11_a_cancel_closes_the_connection_of_a_silent_service() {
    let (id, sample) = SAMPLES[0];
    let place = Place::ready(id, LONG);
    place.will([Answer::Silent(
        sample[..sample.find("event: content_block_stop").expect("a stop")].into(),
    )]);
    let (run, events) = place.start(request(id)).expect("a run");
    thread::sleep(Duration::from_millis(100));
    assert!(crate::llm::is_busy(place.app()));
    let start = Instant::now();
    crate::llm::cancel(place.app(), run).expect("asked");
    assert_eq!(
        events.recv_timeout(LONG).expect("an end"),
        json!({ "kind": "cancelled" })
    );
    assert!(start.elapsed() < Duration::from_secs(2), "{:?}", start.elapsed());
    place.wait_for_closed();
    // The next one can start.
    place.will([Answer::events(sample)]);
    assert_eq!(place.review(id).1["kind"], "done");
}

#[test]
fn llm_11_a_service_that_says_nothing_or_too_much_is_left() {
    let (id, _) = SAMPLES[2];
    let place = Place::ready(id, SHORT);
    place.will([Answer::Silent(Vec::new())]);
    let error = json!(Error::LlmTimedOut { provider: id });
    assert_eq!(place.review(id).1, json!({ "kind": "failed", "error": error }));
    place.wait_for_closed();

    *lock(&place.server.closed) = 0;
    let piece = event(json!({ "choices": [{ "delta": { "content": "a".repeat(1 << 20) }, "finish_reason": null }] }));
    place.will([Answer::Endless(piece.into())]);
    let error = json!(failed(id, "la réponse ne s’arrête pas."));
    assert_eq!(place.review(id).1, json!({ "kind": "failed", "error": error }));
    place.wait_for_closed();
}
