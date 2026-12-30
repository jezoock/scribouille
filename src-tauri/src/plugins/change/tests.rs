use serde_json::{json, Value};
use std::collections::BTreeMap;
use std::io::{BufRead, BufReader, Read};
use std::net::{TcpListener, TcpStream};
use std::sync::{Arc, Mutex, MutexGuard};
use std::thread;
use std::time::{Duration, Instant};
use tauri::test::{mock_app, MockRuntime};
use tauri::{App, Manager};

use super::super::tests::{Disk, Key, MAIN, STYLE};
use super::super::{list, Source, INSTALLED};
use super::*;
use crate::testing::{code, link, write as write_file, TemporaryFolder, DOCUMENT_TYPES};

/// What the server answers for a file.
#[derive(Clone)]
enum Answer {
    File(Vec<u8>),
    /// Sends the browser there.
    Redirect(&'static str),
    /// The connection ends in the middle of the content.
    Cut(Vec<u8>),
    /// The connection stays, and nothing comes.
    Silent,
    /// Something happens on the computer before the file.
    After(Arc<dyn Fn() + Send + Sync>, Vec<u8>),
    /// More and more, without a word on its size.
    Endless,
    Status(u16),
}

/// The catalogue of the test, on this computer.
#[derive(Clone, Default)]
struct Server {
    files: Arc<Mutex<BTreeMap<String, Answer>>>,
    asked: Arc<Mutex<Vec<String>>>,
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
        let mut lines = BufReader::new(stream.try_clone().expect("the stream")).lines();
        let first = lines.next().and_then(|line| line.ok()).unwrap_or_default();
        while lines.next().is_some_and(|line| line.is_ok_and(|line| !line.is_empty())) {}
        let path = first.split(' ').nth(1).unwrap_or_default().to_string();
        lock(&self.asked).push(path.clone());
        let mut answer = lock(&self.files).get(&path).cloned().unwrap_or(Answer::Status(404));
        if let Answer::After(act, content) = answer {
            act();
            answer = Answer::File(content);
        }
        let head = |status: u16, rest: &str| format!("HTTP/1.1 {status} -\r\nConnection: close\r\n{rest}\r\n");
        // It fails once the application has read enough.
        let _ = match answer {
            Answer::Silent => {
                let _ = stream.write_all(head(200, "Content-Length: 1\r\n").as_bytes());
                // Until the application gives up.
                stream.read(&mut [0]).map(|_| ())
            }
            Answer::File(content) => {
                let head = head(200, &format!("Content-Length: {}\r\n", content.len()));
                stream.write_all(&[head.into_bytes(), content].concat())
            }
            Answer::Cut(content) => {
                let head = head(200, &format!("Content-Length: {}\r\n", content.len()));
                stream.write_all(&[head.as_bytes(), &content[..content.len() / 2]].concat())
            }
            Answer::After(..) => unreachable!(),
            Answer::Redirect(to) => {
                stream.write_all(head(302, &format!("Location: {to}\r\nContent-Length: 0\r\n")).as_bytes())
            }
            Answer::Status(status) => stream.write_all(head(status, "Content-Length: 0\r\n").as_bytes()),
            Answer::Endless => stream
                .write_all(head(200, "").as_bytes())
                .and_then(|()| std::iter::repeat_with(|| stream.write_all(&[b'a'; 1 << 16])).collect()),
        };
    }
}

/// A computer, and the catalogue of the owner of the key.
struct World {
    app: App<MockRuntime>,
    disk: TemporaryFolder,
    key: Key,
    server: Server,
    port: u16,
    listed: Vec<Value>,
    number: u64,
    folder: PathBuf,
    _types: MutexGuard<'static, ()>,
}

impl World {
    fn new() -> Self {
        let types = lock(&DOCUMENT_TYPES);
        let server = Server::default();
        let disk = TemporaryFolder::new();
        let mut world = Self {
            app: mock_app(),
            folder: disk.path().join("plugins"),
            port: server.start(),
            disk,
            key: Key::new(),
            server,
            listed: Vec::new(),
            number: 1,
            _types: types,
        };
        world.start();
        world
    }

    /// Starts the application, or starts it again.
    fn start(&mut self) {
        self.start_with(vec![self.key.public().leak()]);
    }

    fn start_with(&mut self, keys: Vec<&'static str>) {
        let source = Source::on_this_computer(self.port);
        self.app = mock_app();
        self.app.manage(Plugins::new(self.folder.clone(), keys, source));
    }

    fn app(&self) -> AppHandle<MockRuntime> {
        self.app.handle().clone()
    }

    fn serve(&self, path: &str, answer: Answer) {
        lock(&self.server.files).insert(format!("/{path}"), answer);
    }

    /// Puts a plugin in the catalogue, with these fields in the place of its own.
    fn publish(&mut self, id: &str, version: &str, changes: Value) {
        let mut manifest = Disk::manifest(id, json!({ "version": version }));
        for (field, value) in changes.as_object().expect("fields") {
            manifest[field] = value.clone();
        }
        let text = manifest.to_string();
        let signature = self.key.sign(text.as_bytes());
        let size = text.len() + MAIN.len() + STYLE.len();
        for (path, content) in [
            ("main.js", MAIN),
            ("styles/style.css", STYLE),
            (MANIFEST, &text),
            (SIGNATURE, &signature),
        ] {
            self.serve(
                &format!("{id}/{version}/{path}"),
                Answer::File(content.as_bytes().into()),
            );
        }
        let mut listed = json!({ "size": size });
        for field in ["id", "version", "api", "app", "name", "description"] {
            listed[field] = manifest[field].clone();
        }
        listed["needs"] = manifest.get("needs").cloned().unwrap_or(json!([]));
        self.listed.retain(|other| other["id"] != id);
        self.listed.push(listed);
        self.publish_catalogue();
    }

    fn publish_catalogue(&self) {
        let list = json!({ "version": 1, "number": self.number, "plugins": self.listed }).to_string();
        self.serve(CATALOGUE, Answer::File(signed(&self.key, &list).into()));
    }

    fn catalogue(&self) -> Result<Vec<AvailablePlugin>> {
        catalogue(&self.app())
    }

    fn install(&self, id: &str, version: &str) -> Result<Vec<Plugin>> {
        self.catalogue()?;
        install(&self.app(), id.into(), version.into())
    }

    /// Why an installation of `columns` 1.0.0 is refused.
    fn refusal(&self) -> Value {
        let error = self.install("columns", "1.0.0").expect_err("it is refused");
        assert_eq!(self.state(), json!({}));
        json!(error)
    }

    /// The version of each plugin that is installed, and whether it runs.
    fn state(&self) -> Value {
        let plugins = list(&self.app()).expect("the plugins").into_iter();
        let state = |plugin: Plugin| {
            let state = json!(plugin.state)["kind"].as_str().expect("a state").to_string();
            (plugin.id, json!([plugin.version, state]))
        };
        plugins.map(state).collect::<serde_json::Map<_, _>>().into()
    }

    /// The folders and the files of this folder, but the list.
    fn files(&self, at: &str) -> Vec<String> {
        let mut names: Vec<_> = entries(&self.folder.join(at))
            .into_iter()
            .map(|(name, _)| name)
            .collect();
        names.retain(|name| name != INSTALLED);
        names.sort();
        names
    }

    fn list(&self) -> Value {
        serde_json::from_slice(&fs::read(self.folder.join(INSTALLED)).expect("the list")).expect("JSON")
    }
}

fn signed(key: &Key, text: &str) -> String {
    json!({ "signed": text, "signature": key.sign(text.as_bytes()) }).to_string()
}

fn serves(world: &World, version: &str) -> bool {
    let installed = world.app().state::<Plugins>().installed();
    installed.serve(&format!("/plugins/columns/{version}/main.js")) == Some(MAIN.into())
}

#[test]
fn plg_3_nothing_is_asked_before_the_user_opens_the_catalogue_nor_without_a_key() {
    let mut world = World::new();
    world.publish("columns", "1.0.0", json!({}));
    list(&world.app()).expect("the plugins");
    // Only what the user saw can be installed.
    assert_eq!(
        code(install(&world.app(), "columns".into(), "1.0.0".into())),
        "invalidArgument"
    );
    assert!(lock(&world.server.asked).is_empty());

    world.start_with(Vec::new());
    assert_eq!(world.catalogue(), Ok(Vec::new()));
    assert!(lock(&world.server.asked).is_empty());
}

#[test]
fn plg_3_the_catalogue_says_what_can_be_installed() {
    let mut world = World::new();
    // Nothing is published yet.
    assert_eq!(world.catalogue(), Ok(Vec::new()));
    world.publish("columns", "1.0.0", json!({ "needs": ["llm"] }));
    world.publish(
        "later",
        "2.0.0",
        json!({ "app": "99.0.0", "needs": ["llm", "telepathy"] }),
    );
    world.publish("other-api", "1.0.0", json!({ "api": 2 }));
    world.publish("unknown", "1.0.0", json!({ "needs": ["telepathy"] }));
    world.publish("..", "1.0.0", json!({}));
    world.publish("version", "../1.0.0", json!({}));
    let available = world.catalogue().expect("the catalogue");
    let seen: Vec<_> = available
        .iter()
        .map(|plugin| json!([plugin.id, plugin.needs, plugin.refusal]))
        .collect();
    assert_eq!(
        json!(seen),
        json!([
            ["columns", ["llm"], null],
            ["later", ["llm"], { "code": "application", "version": "99.0.0" }],
            ["other-api", [], { "code": "api", "api": 2 }],
        ])
    );
    assert_eq!(available[0].description, "Les documents, côte à côte");
    let refused = install(&world.app(), "later".into(), "2.0.0".into());
    assert_eq!(code(refused), "pluginRefused");
}

#[test]
fn a_catalogue_that_is_not_the_one_of_the_owner_is_refused() {
    let world = World::new();
    let text = json!({ "version": 1, "number": 1, "plugins": [] }).to_string();
    let good = signed(&world.key, &text);
    let refusals = [
        (signed(&Key::new(), &text), "catalogueInvalid"),
        (good.replace("[]", "[ ]"), "catalogueInvalid"),
        (text, "catalogueInvalid"),
        ("<!DOCTYPE html>".into(), "catalogueInvalid"),
        // Another text of the owner: a manifest.
        (
            signed(&world.key, &Disk::manifest("columns", json!({})).to_string()),
            "catalogueInvalid",
        ),
        (
            signed(&world.key, r#"{ "version": 2, "number": 1, "plugins": [] }"#),
            "catalogueTooRecent",
        ),
    ];
    for (file, expected) in refusals {
        world.serve(CATALOGUE, Answer::File(file.clone().into()));
        assert_eq!(code(world.catalogue()), expected, "{file}");
    }
    world.serve(CATALOGUE, Answer::File(good.into()));
    assert_eq!(world.catalogue(), Ok(Vec::new()));
}

#[test]
fn a_catalogue_older_than_the_last_one_is_refused_even_after_a_restart() {
    let mut world = World::new();
    world.number = 7;
    world.publish("columns", "1.0.0", json!({}));
    world.install("columns", "1.0.0").expect("installed");
    world.start();
    world.number = 6;
    world.publish_catalogue();
    assert_eq!(code(world.catalogue()), "catalogueOutdated");
    world.number = 7;
    world.publish_catalogue();
    world.catalogue().expect("the same one");
    assert_eq!(world.list()["catalogue"], 7);
}

/// An address, a file that never ends, a connection that is cut: nothing of it is kept, for the catalogue as for a plugin.
#[test]
fn a_server_that_answers_something_else_changes_nothing() {
    let mut world = World::new();
    world.publish("elsewhere", "1.0.0", json!({}));
    for (answer, expected) in [
        (Answer::Redirect("/elsewhere/1.0.0/plugin.json"), "gitOffline"),
        (Answer::Cut(vec![b'a'; 1000]), "gitOffline"),
        (Answer::Status(500), "gitOffline"),
        (Answer::Endless, "catalogueInvalid"),
        (Answer::File(vec![b'a'; 2 << 20]), "catalogueInvalid"),
    ] {
        world.serve(CATALOGUE, answer);
        assert_eq!(code(world.catalogue()), expected);
    }
    lock(&world.server.asked).clear();

    let file = json!({ "code": "pluginRefused", "reason": { "code": "file", "path": "main.js" } });
    let offline = json!({ "code": "gitOffline" });
    for (answer, expected) in [
        (Answer::Redirect("/elsewhere/1.0.0/main.js"), &offline),
        (Answer::Cut(MAIN.into()), &offline),
        (Answer::Status(404), &file),
        (Answer::File(MAIN.replace("{}", "{ }").into()), &file),
        (Answer::File(vec![b'a'; 1 << 20]), &file),
        (Answer::Endless, &file),
    ] {
        world.publish("columns", "1.0.0", json!({}));
        world.serve("columns/1.0.0/main.js", answer);
        assert_eq!(world.refusal(), *expected);
        assert!(world.files("").is_empty(), "{:?}", world.files(""));
    }
    assert!(!lock(&world.server.asked).iter().any(|path| path.contains("elsewhere")));
    world.publish("columns", "1.0.0", json!({}));
    world.install("columns", "1.0.0").expect("installed");
}

#[test]
fn a_manifest_that_is_not_the_one_asked_for_is_refused() {
    let mut world = World::new();
    let refusal = |world: &World| world.refusal()["reason"].clone();
    world.publish("columns", "1.0.0", json!({}));
    let manifest = Disk::manifest("columns", json!({})).to_string();
    world.serve(
        "columns/1.0.0/plugin.json",
        Answer::File(manifest.replace("Colonnes", "Colonne").into()),
    );
    assert_eq!(refusal(&world), json!({ "code": "signature" }));
    world.serve("columns/1.0.0/plugin.json.sig", Answer::Status(404));
    assert_eq!(refusal(&world), json!({ "code": "signature" }));
    world.serve("columns/1.0.0/plugin.json", Answer::Status(404));
    assert_eq!(refusal(&world), json!({ "code": "missing" }));

    // Signed, but another one: an older version, or one that asks for more than the catalogue says.
    for changes in [
        json!({ "version": "0.9.0" }),
        json!({ "id": "other" }),
        json!({ "needs": ["llm"] }),
    ] {
        world.publish("columns", "1.0.0", json!({}));
        let manifest = Disk::manifest("columns", changes.clone()).to_string();
        world.listed[0]["size"] = json!(manifest.len() + MAIN.len() + STYLE.len());
        world.publish_catalogue();
        world.serve(
            "columns/1.0.0/plugin.json.sig",
            Answer::File(world.key.sign(manifest.as_bytes()).into()),
        );
        world.serve("columns/1.0.0/plugin.json", Answer::File(manifest.into()));
        assert_eq!(refusal(&world)["code"], "manifest", "{changes}");
    }
    // Smaller than what the user read.
    world.publish("columns", "1.0.0", json!({}));
    world.listed[0]["size"] = json!(1 << 20);
    world.publish_catalogue();
    assert_eq!(refusal(&world)["code"], "manifest");

    // Outside of the folder: no file is asked for.
    let files = json!({ "main.js": sha256(MAIN.as_bytes()), "../../main.js": sha256(MAIN.as_bytes()) });
    world.publish("columns", "1.0.0", json!({ "files": files, "styles": [] }));
    lock(&world.server.asked).clear();
    assert_eq!(refusal(&world)["code"], "manifest");
    assert_eq!(lock(&world.server.asked).len(), 3);
    assert!(!world.folder.with_file_name("main.js").exists());
}

#[test]
fn plg_4_a_plugin_is_installed_updated_and_the_old_version_goes_away_at_the_next_start() {
    let mut world = World::new();
    world.publish("columns", "1.0.0", json!({}));
    let plugins = world.install("columns", "1.0.0").expect("installed");
    assert_eq!(plugins, list(&world.app()).expect("the same list"));
    assert_eq!(world.state(), json!({ "columns": ["1.0.0", "ready"] }));
    assert!(serves(&world, "1.0.0"));
    assert_eq!(world.files(""), ["columns"]);

    world.publish("columns", "1.10.0", json!({ "needs": ["git"] }));
    world.install("columns", "1.10.0").expect("updated");
    assert_eq!(world.state(), json!({ "columns": ["1.10.0", "ready"] }));
    assert!(serves(&world, "1.10.0") && !serves(&world, "1.0.0"));
    // The page may still use it, until it loads again.
    assert_eq!(world.files("columns"), ["1.0.0", "1.10.0"]);
    world.start();
    assert_eq!(world.files("columns"), ["1.10.0"]);
    assert!(serves(&world, "1.10.0"));

    // The same once more does nothing, and an older one is refused.
    lock(&world.server.asked).clear();
    world.install("columns", "1.10.0").expect("nothing to do");
    assert_eq!(*lock(&world.server.asked), ["/catalogue.json"]);
    world.publish("columns", "1.9.0", json!({}));
    assert_eq!(code(world.install("columns", "1.9.0")), "invalidArgument");
}

#[test]
fn plg_4_an_update_that_fails_leaves_the_old_version_working() {
    let mut world = World::new();
    world.publish("columns", "1.0.0", json!({}));
    world.install("columns", "1.0.0").expect("installed");
    let before = world.list();
    world.publish("columns", "2.0.0", json!({}));
    world.serve("columns/2.0.0/styles/style.css", Answer::Cut(STYLE.into()));
    assert_eq!(code(world.install("columns", "2.0.0")), "gitOffline");
    let is_as_before = |world: &World| {
        assert_eq!(world.list(), before);
        assert_eq!(world.state(), json!({ "columns": ["1.0.0", "ready"] }));
        assert!(serves(world, "1.0.0"));
    };
    is_as_before(&world);
    assert_eq!(world.files("columns"), ["1.0.0"]);

    // The types of the new version are those of the application: known once it is on the disk.
    let markdown = json!([{ "name": "columns", "extensions": ["md"], "label": "a", "newLabel": "a", "icon": "doc" }]);
    world.publish("columns", "2.0.0", json!({ "textTypes": markdown }));
    assert_eq!(code(world.install("columns", "2.0.0")), "pluginRefused");
    is_as_before(&world);

    // The application ended in the middle of a download, and between the last rename and the list.
    write_file(&world.folder, ".scribouille-1/columns/3.0.0/main.js", b"");
    write_file(&world.folder, ".scribouille-2.tmp", b"{");
    write_file(&world.folder, "columns/3.0.0/main.js", b"");
    write_file(&world.folder, "music/1.0.0/main.js", b"");
    // What it cannot have made.
    write_file(&world.folder, "notes.txt", b"a");
    write_file(&world.folder, "columns/notes/a.txt", b"a");
    world.start();
    is_as_before(&world);
    assert_eq!(world.files(""), ["columns", "notes.txt"]);
    assert_eq!(world.files("columns"), ["1.0.0", "notes"]);
}

#[test]
fn a_connection_that_stalls_does_not_hold_the_settings() {
    let mut world = World::new();
    world.publish("columns", "1.0.0", json!({}));
    world.serve("columns/1.0.0/main.js", Answer::Silent);
    let start = Instant::now();
    assert_eq!(world.refusal()["code"], "gitOffline");
    assert!(start.elapsed() < Duration::from_secs(20));
}

#[test]
fn another_application_that_starts_only_stops_an_installation() {
    let mut world = World::new();
    world.publish("columns", "1.0.0", json!({}));
    world.install("columns", "1.0.0").expect("installed");
    world.publish("columns", "2.0.0", json!({}));
    let folder = world.folder.clone();
    let other = move || {
        clean(
            &folder,
            &InstalledFile::load(&folder).expect("the list").expect("valid"),
        )
    };
    let style = Answer::After(Arc::new(other), STYLE.into());
    world.serve("columns/2.0.0/styles/style.css", style);
    assert_eq!(code(world.install("columns", "2.0.0")), "pluginRefused");
    assert_eq!(world.state(), json!({ "columns": ["1.0.0", "ready"] }));
    assert!(serves(&world, "1.0.0"));
    world.publish("columns", "2.0.0", json!({}));
    world.install("columns", "2.0.0").expect("installed");
    assert!(serves(&world, "2.0.0"));
}

#[test]
fn a_list_that_cannot_be_read_now_removes_nothing() {
    let mut world = World::new();
    world.publish("columns", "1.0.0", json!({}));
    world.install("columns", "1.0.0").expect("installed");
    let (list, aside) = (world.folder.join(INSTALLED), world.folder.join("aside"));
    fs::rename(&list, &aside).expect("moved");
    // It is there, and reading it fails.
    fs::create_dir(&list).expect("a folder");
    world.start();
    assert_eq!(world.state(), json!({}));
    assert!(world.install("columns", "1.0.0").is_err());
    fs::remove_dir(&list).expect("removed");
    fs::rename(&aside, &list).expect("moved");
    world.start();
    assert_eq!(world.state(), json!({ "columns": ["1.0.0", "ready"] }));
}

#[test]
fn a_plugin_that_was_changed_on_the_disk_can_be_installed_again() {
    let mut world = World::new();
    world.publish("columns", "1.0.0", json!({}));
    world.install("columns", "1.0.0").expect("installed");
    write_file(&world.folder, "columns/1.0.0/main.js", b"changed");
    world.start();
    assert_eq!(world.state(), json!({ "columns": ["1.0.0", "refused"] }));
    world.install("columns", "1.0.0").expect("installed again");
    assert_eq!(world.state(), json!({ "columns": ["1.0.0", "ready"] }));
    assert!(serves(&world, "1.0.0"));
}

#[test]
fn plg_5_a_plugin_is_turned_off_and_on_and_an_update_leaves_it_so() {
    let mut world = World::new();
    let script = json!([{ "name": "script", "extensions": ["script"], "label": "a", "newLabel": "a", "icon": "doc" }]);
    world.publish("columns", "1.0.0", json!({ "textTypes": script }));
    world.install("columns", "1.0.0").expect("installed");
    let app = &world.app();
    let has_type = || serde_json::from_value::<crate::documents::DocumentType>("script".into()).is_ok();
    assert!(has_type());
    switch(app, "columns".into(), false).expect("off");
    assert!(!has_type() && !serves(&world, "1.0.0"));
    world.publish("columns", "1.1.0", json!({ "textTypes": script }));
    world.install("columns", "1.1.0").expect("updated");
    assert_eq!(world.state(), json!({ "columns": ["1.1.0", "off"] }));
    switch(app, "columns".into(), true).expect("on");
    assert!(has_type() && serves(&world, "1.1.0"));
    assert_eq!(code(switch(app, "other".into(), true)), "invalidArgument");
}

#[test]
fn plg_6_a_plugin_that_is_removed_leaves_nothing() {
    let mut world = World::new();
    for id in ["columns", "music"] {
        world.publish(id, "1.0.0", json!({}));
        world.install(id, "1.0.0").expect("installed");
    }
    let app = &world.app();
    remove(app, "columns".into()).expect("removed");
    assert_eq!(world.state(), json!({ "music": ["1.0.0", "ready"] }));
    assert_eq!(world.files(""), ["music"]);

    // The list is one that any program can write.
    let mut listed = world.list();
    listed["plugins"]["../Roman"] = json!({ "version": "1.0.0", "on": true });
    write_file(&world.folder, INSTALLED, listed.to_string().as_bytes());
    let project = world.disk.path().join("Roman");
    write_file(&project, "1.0.0/a.md", b"a");
    for id in ["../Roman", "..", ".", "", "columns"] {
        assert_eq!(code(remove(app, id.into())), "invalidArgument", "{id}");
    }
    // Nor is what is behind a link touched.
    if link(&project, &world.folder.join("linked")) {
        world.start();
    }
    assert!(project.join("1.0.0/a.md").exists());
}

#[test]
fn a_list_from_a_later_application_is_not_changed_by_a_look_at_the_catalogue() {
    let mut world = World::new();
    world.publish("columns", "1.0.0", json!({}));
    let later = json!({ "version": 2, "plugins": [] });
    write_file(&world.folder, INSTALLED, later.to_string().as_bytes());
    write_file(&world.folder, "columns/9.0.0/main.js", b"");
    world.start();
    world.catalogue().expect("the catalogue");
    assert_eq!(world.list(), later);
    assert_eq!(world.files("columns"), ["9.0.0"]);
}

/// The one of the repository, once something is published: whole, and signed by the owner.
#[test]
fn the_catalogue_of_the_repository_can_be_installed() {
    let folder = Path::new(env!("CARGO_MANIFEST_DIR")).join("../catalogue");
    if !folder.exists() {
        return;
    }
    let read = |path: &str| fs::read(folder.join(path)).expect(path);
    let keys = super::super::keys::OWNER;
    let catalogue = Catalogue::read(&read(CATALOGUE), keys).expect("signed by the owner");
    assert!(!catalogue.plugins.is_empty());
    for asked in &catalogue.plugins {
        let AvailablePlugin { id, version, .. } = asked;
        let of_version = |path: &str| read(&path_in(id, version, path));
        let manifest = of_version(MANIFEST);
        // One for a later application is only read by that one.
        if asked.refusal.is_some() {
            continue;
        }
        let checked = check_manifest(id, version, &manifest, &of_version(SIGNATURE), keys, &mut None);
        let checked = checked.unwrap_or_else(|refusal| panic!("{id} {version}: {refusal:?}"));
        assert_eq!((&checked.name, &checked.description), (&asked.name, &asked.description));
        assert_eq!(checked.needs, asked.needs);
        let mut size = manifest.len();
        for (path, expected) in &checked.files {
            let content = of_version(path);
            assert_eq!(sha256(&content), *expected, "{id} {version}: {path}");
            size += content.len();
        }
        assert_eq!(size, asked.size as usize, "{id} {version}");
    }
}
