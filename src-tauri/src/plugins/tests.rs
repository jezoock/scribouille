use base64::prelude::{Engine, BASE64_STANDARD};
use minisign::{sign, KeyPair};
use serde_json::{json, Value};
use std::fs;
use std::path::PathBuf;

use super::*;
use crate::testing::{link, write, TemporaryFolder};

/// A key of an owner, as `tauri signer` writes it and signs with it.
pub struct Key(KeyPair);

impl Key {
    pub fn new() -> Self {
        Self(KeyPair::generate_unencrypted_keypair().expect("a key"))
    }

    pub fn public(&self) -> String {
        BASE64_STANDARD.encode(self.0.pk.to_box().expect("a public key").into_string())
    }

    pub fn sign(&self, content: &[u8]) -> String {
        let signature = sign(None, &self.0.sk, content, None, None).expect("a signature");
        BASE64_STANDARD.encode(signature.into_string())
    }
}

pub const MAIN: &str = "export const activate = () => {};";
pub const STYLE: &str = ".card { margin: 0; }";

/// The folder of the plugins, and the key of the application.
pub struct Disk {
    folder: TemporaryFolder,
    key: Key,
    installed: Value,
}

impl Disk {
    fn new() -> Self {
        let installed = json!({ "version": 1, "plugins": {} });
        Self {
            folder: TemporaryFolder::new(),
            key: Key::new(),
            installed,
        }
    }

    /// A manifest that keeps the rules, with these fields in the place of its own.
    pub fn manifest(id: &str, changes: Value) -> Value {
        let mut manifest = json!({
            "id": id,
            "version": "1.0.0",
            "api": 1,
            "app": "0.1.0",
            "name": "Colonnes",
            "description": "Les documents, côte à côte",
            "main": "main.js",
            "styles": ["styles/style.css"],
            "files": { "main.js": sha256(MAIN.as_bytes()), "styles/style.css": sha256(STYLE.as_bytes()) },
            "fromLater": true,
        });
        for (field, value) in changes.as_object().expect("fields") {
            manifest[field] = value.clone();
        }
        manifest
    }

    /// Installs a plugin, on.
    fn install(&mut self, id: &str, changes: Value) -> PathBuf {
        let manifest = Self::manifest(id, changes).to_string();
        self.install_as(id, "1.0.0", &manifest, &self.key.sign(manifest.as_bytes()));
        self.at(id)
    }

    fn install_as(&mut self, id: &str, version: &str, manifest: &str, signature: &str) {
        let folder = self.folder.path().join(id).join(version);
        for (path, content) in [
            ("main.js", MAIN),
            ("styles/style.css", STYLE),
            (MANIFEST, manifest),
            (SIGNATURE, signature),
        ] {
            write(&folder, path, content.as_bytes());
        }
        self.installed["plugins"][id] = json!({ "version": version, "on": true });
    }

    fn at(&self, id: &str) -> PathBuf {
        self.folder.path().join(id).join("1.0.0")
    }

    fn read(&self) -> Installed {
        write(self.folder.path(), INSTALLED, self.installed.to_string().as_bytes());
        read_folder(self.folder.path(), &[&Key::new().public(), &self.key.public()])
    }

    /// Why each plugin is refused, by id. Null: it is ready.
    fn refusals(&self) -> Value {
        let refusal = |plugin: &Plugin| match &plugin.state {
            PluginState::Refused { reason } => (plugin.id.clone(), json!(reason)),
            _ => (plugin.id.clone(), Value::Null),
        };
        self.read()
            .plugins
            .iter()
            .map(refusal)
            .collect::<serde_json::Map<_, _>>()
            .into()
    }
}

fn read_folder(folder: &Path, keys: &[&str]) -> Installed {
    let file = InstalledFile::load(folder).expect("the list");
    Installed::read(folder, &file.unwrap_or_default(), keys)
}

/// The plugins of this folder, in an application that uses these domains by itself.
fn plugins(folder: &Path, key: &Key, always_awake: &'static [Need]) -> Plugins {
    Plugins {
        always_awake,
        ..Plugins::new(folder.into(), vec![key.public().leak()], Source::on_this_computer(1))
    }
}

/// The plugins of an application that has one, which needs this and nothing else.
pub fn plugins_that_need(need: &str) -> Plugins {
    let mut disk = Disk::new();
    disk.install("one", json!({ "needs": [need] }));
    disk.read();
    plugins(disk.folder.path(), &disk.key, &[])
}

/// Why a plugin that has these fields is refused. Null: it is ready.
fn refusal(changes: Value) -> Value {
    let mut disk = Disk::new();
    disk.install("columns", changes);
    disk.refusals()["columns"].clone()
}

fn text_type(name: &str, extensions: &[&str]) -> Value {
    json!({ "name": name, "extensions": extensions, "label": "Script", "newLabel": "Nouveau script", "icon": "doc" })
}

#[test]
fn plg_1_a_signed_plugin_is_ready_and_its_files_are_served() {
    let mut disk = Disk::new();
    disk.install("columns", json!({}));
    let installed = disk.read();
    assert_eq!(installed.plugins.len(), 1);
    assert_eq!(installed.plugins[0].name.as_deref(), Some("Colonnes"));
    assert!(matches!(&installed.plugins[0].state, PluginState::Ready { manifest } if manifest.id == "columns"));
    assert_eq!(installed.serve("/plugins/columns/1.0.0/main.js"), Some(MAIN.into()));
    assert_eq!(
        installed.serve("/plugins/columns/1.0.0/styles/style.css"),
        Some(STYLE.into())
    );
}

#[test]
fn plg_1_one_that_is_off_is_checked_and_gives_nothing() {
    let mut disk = Disk::new();
    disk.install(
        "columns",
        json!({ "textTypes": [text_type("script", &["script"])], "needs": ["llm"] }),
    );
    disk.installed["plugins"]["columns"]["on"] = json!(false);
    let installed = disk.read();
    assert!(matches!(installed.plugins[0].state, PluginState::Off { .. }));
    assert_eq!(installed.serve("/plugins/columns/1.0.0/main.js"), None);
    assert!(installed.document_types().is_empty() && !installed.needs(Need::Llm));
}

#[test]
fn without_a_folder_or_a_list_that_can_be_read_there_is_no_plugin() {
    let mut disk = Disk::new();
    assert!(read_folder(&disk.folder.path().join("missing"), &[]).plugins.is_empty());
    disk.install("columns", json!({}));
    assert!(read_folder(disk.folder.path(), &[]).plugins.is_empty());
    for (field, value) in [("version", json!(2)), ("plugins", json!([]))] {
        let before = disk.installed.clone();
        disk.installed[field] = value;
        assert!(disk.read().plugins.is_empty(), "{field}");
        disk.installed = before;
    }
    // An entry that is not one hides no other.
    for (id, entry) in [
        ("../columns", json!({ "version": "1.0.0", "on": true })),
        ("notes", json!("1.0.0")),
    ] {
        disk.installed["plugins"][id] = entry;
    }
    assert_eq!(disk.refusals(), json!({ "columns": null }));
}

#[test]
fn a_manifest_without_the_signature_of_a_key_of_the_application_is_refused() {
    let mut disk = Disk::new();
    let manifest = |id: &str| Disk::manifest(id, json!({})).to_string();
    let of_another = Key::new().sign(manifest("another-key").as_bytes());
    disk.install_as("another-key", "1.0.0", &manifest("another-key"), &of_another);
    let of_ours = disk.key.sign(manifest("changed").as_bytes());
    disk.install_as(
        "changed",
        "1.0.0",
        &manifest("changed").replace("Colonnes", "Colonne"),
        &of_ours,
    );
    disk.install_as("not-one", "1.0.0", &manifest("not-one"), "RW");
    let folder = disk.install("unsigned", json!({}));
    fs::remove_file(folder.join(SIGNATURE)).expect("the signature");
    disk.install("signed", json!({}));

    let refused = json!({ "code": "signature" });
    assert_eq!(
        disk.refusals(),
        json!({ "another-key": refused, "changed": refused, "not-one": refused, "signed": null, "unsigned": refused })
    );
    assert!(disk
        .read()
        .plugins
        .iter()
        .all(|plugin| plugin.name.is_some() == (plugin.id == "signed")));
    assert_eq!(disk.read().serve("/plugins/changed/1.0.0/main.js"), None);
}

/// `cargo test` compiles the application as a release does, unless it is asked for the key of the tests.
#[test]
fn a_release_does_not_accept_the_key_of_the_tests() {
    assert_eq!(
        keys::accepted().contains(&keys::OF_THE_TESTS),
        cfg!(feature = "test-plugin-key")
    );
    // It is a real key: `accepted` would mean nothing else.
    let text = BASE64_STANDARD.decode(keys::OF_THE_TESTS.trim()).expect("base64");
    assert!(minisign_verify::PublicKey::decode(&String::from_utf8(text).expect("UTF-8")).is_ok());
}

#[test]
fn a_signed_plugin_is_not_another_one_nor_another_version() {
    let mut disk = Disk::new();
    let manifest = Disk::manifest("columns", json!({})).to_string();
    let signature = disk.key.sign(manifest.as_bytes());
    disk.install_as("columns", "2.0.0", &manifest, &signature);
    disk.install_as("music", "1.0.0", &manifest, &signature);
    disk.install_as("gone", "1.0.0", &manifest, &signature);
    disk.installed["plugins"]["gone"]["version"] = json!("1.0.1");
    disk.install_as("elsewhere", "1.0.0", &manifest, &signature);
    disk.installed["plugins"]["elsewhere"]["version"] = json!("../columns/2.0.0");
    let refusals = disk.refusals();
    assert_eq!(refusals["columns"]["code"], "manifest");
    assert_eq!(refusals["music"]["code"], "manifest");
    assert_eq!(refusals["gone"]["code"], "missing");
    assert_eq!(refusals["elsewhere"]["code"], "missing");
}

#[test]
fn a_file_that_is_missing_or_changed_is_refused() {
    let mut disk = Disk::new();
    let changed = disk.install("changed", json!({}));
    write(&changed, "main.js", b"export const activate = () => fetch('/');");
    let missing = disk.install("missing", json!({}));
    fs::remove_file(missing.join("styles/style.css")).expect("the file");
    let large = "a".repeat(LARGEST_FILE as usize + 1);
    let files = json!({ "main.js": sha256(MAIN.as_bytes()), "large.js": sha256(large.as_bytes()) });
    let folder = disk.install("large", json!({ "styles": [], "files": files }));
    write(&folder, "large.js", large.as_bytes());
    assert_eq!(
        disk.refusals(),
        json!({
            "changed": { "code": "file", "path": "main.js" },
            "large": { "code": "file", "path": "large.js" },
            "missing": { "code": "file", "path": "styles/style.css" },
        })
    );
}

#[test]
fn a_file_that_changes_after_the_start_is_no_longer_served() {
    let mut disk = Disk::new();
    let folder = disk.install("columns", json!({}));
    let installed = disk.read();
    write(&folder, "main.js", b"export const activate = () => fetch('/');");
    assert_eq!(installed.serve("/plugins/columns/1.0.0/main.js"), None);
    write(&folder, "main.js", MAIN.as_bytes());
    assert!(installed.serve("/plugins/columns/1.0.0/main.js").is_some());
}

/// Even to the right bytes: a file, a folder of the plugin, the one of its version.
#[test]
fn a_link_is_not_followed() {
    let elsewhere = TemporaryFolder::new();
    for (id, linked) in [("file", "main.js"), ("folder", "styles"), ("version", "")] {
        let mut disk = Disk::new();
        let folder = disk.install(id, json!({}));
        let installed = disk.read();
        let target = elsewhere.path().join(id);
        let at = if linked.is_empty() { folder } else { folder.join(linked) };
        fs::rename(&at, &target).expect("moved elsewhere");
        if !link(&target, &at) {
            return;
        }
        assert!(at.exists(), "{id}");
        assert!(!disk.refusals()[id].is_null(), "{id}");
        let served =
            ["main.js", "styles/style.css"].map(|file| installed.serve(&format!("/plugins/{id}/1.0.0/{file}")));
        assert!(served.contains(&None), "{id}");
    }
}

#[test]
fn a_manifest_for_another_version_of_the_application_says_so_first() {
    assert_eq!(
        refusal(json!({ "api": 2, "files": 1 })),
        json!({ "code": "api", "api": 2 })
    );
    assert_eq!(
        refusal(json!({ "app": "99.0.0", "files": 1 })),
        json!({ "code": "application", "version": "99.0.0" })
    );
    assert_eq!(
        refusal(json!({ "app": Version::of_the_application().to_string() })),
        Value::Null
    );
}

#[test]
fn a_manifest_that_breaks_a_rule_is_refused() {
    let hash = sha256(MAIN.as_bytes());
    let view = |changes: Value| {
        let mut view = json!({ "id": "columns", "label": "Colonnes", "icon": "list", "shortcut": "Mod-Shift-l" });
        for (field, value) in changes.as_object().expect("fields") {
            view[field] = value.clone();
        }
        view
    };
    assert_eq!(
        refusal(json!({ "views": [view(json!({ "shortcut": null }))] })),
        Value::Null
    );
    let panel = |keys: &str| {
        json!({ "panels": [{ "id": "music", "label": "Musique", "icon": "music", "side": "right",
            "shortcuts": [{ "id": "play", "label": "Lire", "keys": keys }] }] })
    };
    // Where nothing is typed, a letter alone is a shortcut.
    for keys in ["c", "Space", "ArrowRight", "Shift-Tab", "Mod-l"] {
        assert_eq!(refusal(panel(keys)), Value::Null, "{keys}");
    }
    let with_keys = |keys: &str| {
        let mut script = text_type("script", &["script"]);
        script["shortcuts"] = json!([{ "id": "next", "label": "Suite", "keys": keys }]);
        json!({ "textTypes": [script] })
    };
    // Only listed: in a text, a key alone does something.
    for keys in ["Tab", "Shift-Enter", "Mod-1"] {
        assert_eq!(refusal(with_keys(keys)), Value::Null, "{keys}");
    }
    let files = |path: &str| json!({ "main.js": hash, "styles/style.css": sha256(STYLE.as_bytes()), path: hash });
    for changes in [
        json!({ "api": "1" }),
        json!({ "api": null }),
        json!({ "app": null }),
        json!({ "app": "1.0" }),
        json!({ "name": "" }),
        json!({ "name": "a\nb" }),
        json!({ "description": "a".repeat(301) }),
        // Rust does not know them.
        json!({ "needs": ["shell"] }),
        json!({ "needs": ["llm", "Git"] }),
        // The files.
        json!({ "main": "missing.js" }),
        json!({ "main": "styles/style.css" }),
        json!({ "main": "../columns/main.js" }),
        json!({ "styles": ["main.js"] }),
        json!({ "files": files("image.svg") }),
        json!({ "files": files("page.html") }),
        json!({ "files": files("plugin.json") }),
        json!({ "files": files("main.JS") }),
        json!({ "files": files("../other.js") }),
        json!({ "files": files("/other.js") }),
        json!({ "files": files("a\\b.js") }),
        json!({ "files": files("%2e%2e/b.js") }),
        json!({ "files": files(".hidden/b.js") }),
        json!({ "files": files("nul.js") }),
        json!({ "files": { "main.js": hash.to_uppercase(), "styles/style.css": sha256(STYLE.as_bytes()) } }),
        json!({ "files": (0..=100).map(|at| (format!("{at}.js"), json!(hash))).collect::<serde_json::Map<_, _>>() }),
        // The points.
        json!({ "views": [view(json!({})), view(json!({}))] }),
        json!({ "views": (0..=20).map(|at| view(json!({ "id": format!("view-{at}") }))).collect::<Vec<_>>() }),
        json!({ "views": [view(json!({ "id": "Columns" }))] }),
        json!({ "views": [view(json!({ "label": " " }))] }),
        json!({ "views": [view(json!({ "icon": "a b" }))] }),
        json!({ "views": [view(json!({ "shortcut": "l" }))] }),
        json!({ "views": [view(json!({ "shortcut": "Shift-l" }))] }),
        json!({ "views": [view(json!({ "shortcut": "Meta-l" }))] }),
        json!({ "panels": [{ "id": "music", "label": "Musique", "icon": "music", "side": "top" }] }),
        panel(""),
        panel("Meta-l"),
        panel("a b"),
        json!({ "bar": [{ "id": "music" }] }),
        with_keys(""),
        with_keys("Meta-1"),
        json!({ "textTypes": [text_type("Script", &["script"])] }),
        json!({ "textTypes": [text_type("script", &[])] }),
        json!({ "textTypes": [text_type("script", &[".script"])] }),
        json!({ "textTypes": [text_type("script", &["Script"])] }),
        json!({ "textTypes": [text_type("script", &["abcdefghijklmnopq"])] }),
        json!({ "textTypes": [text_type("script", &["exe"])] }),
        json!({ "textTypes": [text_type("script", &["script", "html"])] }),
    ] {
        assert_eq!(refusal(changes.clone())["code"], "manifest", "{changes}");
    }
}

#[test]
fn an_id_and_a_version_are_written_in_one_way() {
    for id in ["a", "columns", "llm-api", "a1", "abcdefghijklmnopqrstuvwxyzabcdef"] {
        assert!(is_name(id), "{id}");
    }
    for id in [
        "",
        "1a",
        "-a",
        "a-",
        "a--b",
        "Columns",
        "a_b",
        "a.b",
        "a/b",
        "é",
        "con",
        "nul",
        "abcdefghijklmnopqrstuvwxyzabcdefg",
    ] {
        assert!(!is_name(id), "{id}");
    }
    for version in ["0.0.0", "1.10.2"] {
        assert_eq!(
            Version::parse(version).map(|version| version.to_string()).as_deref(),
            Some(version)
        );
    }
    for version in [
        "",
        "1",
        "1.0",
        "1.0.0.0",
        "01.0.0",
        "+1.0.0",
        "1.0.0-beta",
        "1.0.-1",
        "4294967296.0.0",
    ] {
        assert_eq!(Version::parse(version), None, "{version}");
    }
    assert!(Version::parse("1.10.0") > Version::parse("1.9.9"));
}

#[test]
fn plg_2_two_plugins_do_not_have_the_same_type_nor_the_same_extension() {
    let mut disk = Disk::new();
    disk.install("application", json!({ "textTypes": [text_type("markdown", &["mdx"])] }));
    disk.install(
        "extension",
        json!({ "textTypes": [text_type("script", &["script", "md"])] }),
    );
    // It is refused: what it names stays free.
    disk.install(
        "first",
        json!({ "textTypes": [text_type("script", &["script", "play"])], "views": [] }),
    );
    disk.install(
        "second",
        json!({ "textTypes": [text_type("other", &["other", "play"])] }),
    );
    disk.install("third", json!({ "textTypes": [text_type("script", &["third"])] }));
    disk.install(
        "twice",
        json!({ "textTypes": [text_type("twice", &["twice", "twice"])] }),
    );
    assert_eq!(
        disk.refusals(),
        json!({
            "application": { "code": "taken", "name": "markdown", "by": null },
            "extension": { "code": "taken", "name": ".md", "by": null },
            "first": null,
            "second": { "code": "taken", "name": ".play", "by": "first" },
            "third": { "code": "taken", "name": "script", "by": "first" },
            "twice": { "code": "taken", "name": ".twice", "by": "twice" },
        })
    );
    let types = disk.read().document_types();
    let types: Vec<_> = types
        .iter()
        .map(|(extension, name)| (extension.as_str(), name.as_str()))
        .collect();
    assert_eq!(types, [("script", "script"), ("play", "script")]);
}

/// Through Tauri, which decodes the address of the page. Only with the page embedded, as in a release.
#[cfg(not(dev))]
#[test]
fn nothing_else_of_the_disk_has_an_address() {
    let mut disk = Disk::new();
    let folder = disk.install("columns", json!({}));
    write(&folder, "unlisted.js", b"export default 1;");
    let mut app = tauri::test::mock_builder()
        .build(crate::context())
        .expect("the application builds");
    disk.read();
    app.manage(plugins(disk.folder.path(), &disk.key, &[]));
    // Its first event sets the assets up.
    #[allow(deprecated)]
    app.run_iteration(|_, _| {});
    let get = |address: &str| {
        let asset = app
            .asset_resolver()
            .get(address.into())
            .expect("the page takes the other addresses");
        (String::from_utf8(asset.bytes).expect("UTF-8"), asset.mime_type)
    };

    let served = |content: &str, mime_type: &str| (content.into(), mime_type.into());
    assert_eq!(get("/plugins/columns/1.0.0/main.js"), served(MAIN, "text/javascript"));
    assert_eq!(
        get("/plugins/columns/1.0.0/styles/style.css"),
        served(STYLE, "text/css")
    );
    for address in [
        "/plugins/columns/1.0.0/unlisted.js",
        "/plugins/columns/1.0.0/plugin.json",
        "/plugins/columns/1.0.0/plugin.json.sig",
        "/plugins/columns/1.0.0/",
        "/plugins/columns/1.0.1/main.js",
        "/plugins/installed.json",
        "/plugins/../installed.json",
        "/plugins/columns/1.0.0/../1.0.0/main.js",
        "/plugins/columns/1.0.0/%2e%2e/1.0.0/main.js",
        "/plugins/columns/1.0.0/..%2f1.0.0%2fmain.js",
        "/plugins/columns/1.0.0/..%5c1.0.0%5cmain.js",
        r"/plugins/columns/1.0.0/..\1.0.0\main.js",
        "/plugins/columns/1.0.0/MAIN.js",
        // Other names of the same file for Windows.
        "/plugins/columns/1.0.0/main.js.",
        "/plugins/columns/1.0.0/main.js::$DATA",
        "/C:/plugins/columns/1.0.0/main.js",
        "/C:plugins/columns/1.0.0/main.js",
    ] {
        assert!(get(address).0.starts_with("<!DOCTYPE html>"), "{address}");
    }
    // On Windows, Tauri writes an address again from the components of its path: these are then the one of the listed file, which is
    // checked as such.
    for address in [
        "/plugins//columns/1.0.0/main.js",
        "/plugins/columns/./1.0.0/main.js",
        "/plugins/columns/%2e/1.0.0/main.js",
        r"/plugins\columns\1.0.0\main.js",
        "/plugins/columns/1.0.0%5cmain.js",
    ] {
        let (content, mime_type) = get(address);
        if cfg!(windows) {
            assert_eq!((content, mime_type), served(MAIN, "text/javascript"), "{address}");
        } else {
            assert!(content.starts_with("<!DOCTYPE html>"), "{address}");
        }
    }
}

#[test]
fn a_domain_sleeps_until_a_plugin_that_is_on_asks_for_it() {
    let awake = |plugins: Plugins| {
        let app = tauri::test::mock_app();
        app.manage(plugins);
        ["llm", "git", "music", "documents"].map(|domain| match check_awake(app.handle(), domain) {
            Err(error) => {
                let need = Need::of_domain(domain).expect("a domain that sleeps");
                assert_eq!(error, Error::Asleep { need });
                false
            }
            Ok(()) => true,
        })
    };
    let mut disk = Disk::new();
    let nothing = disk.folder.path().join("nothing");
    assert_eq!(
        awake(plugins(&nothing, &disk.key, &[Need::Git])),
        [false, true, false, true]
    );
    disk.install("review", json!({ "needs": ["llm"] }));
    disk.read();
    assert_eq!(
        awake(plugins(disk.folder.path(), &disk.key, &[])),
        [true, false, false, true]
    );
    // What the application still uses by itself.
    assert_eq!(
        awake(plugins(&nothing, &disk.key, ALWAYS_AWAKE)),
        [false, true, false, true]
    );
}
