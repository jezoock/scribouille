//! The online services that review a text with the key of the user: `docs/llm.md` describes them, and `docs/security.md` what protects
//! the key and the texts.

pub mod keychain;
pub mod request;
pub mod services;
#[cfg(test)]
mod tests;

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use tauri::{AppHandle, Runtime};

use self::keychain::{ApiKey, Keychain};
use self::request::Address;
use self::services::{Service, SERVICES};
use super::run::Failure;
use super::{state, ProviderId};
use crate::error::{Error, Result};
use crate::projects;
use crate::settings::{self, SettingsFile};

/// In the application of the end-to-end tests, the port of their services. `scripts/release-keys.mjs` checks that a release does not have
/// this name.
#[cfg(feature = "test-plugin-key")]
const OF_THE_TESTS: &str = "SCRIBOUILLE_TEST_SERVICES";

/// A model of a service, that writes a text.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct ServiceModel {
    pub id: String,
    /// What the user reads.
    pub name: String,
    /// Its longest answer, in tokens. Null when the service does not say it.
    pub limit: Option<u32>,
}

impl ServiceModel {
    fn new(id: &str, name: &str, limit: Option<u64>) -> Self {
        Self {
            id: id.into(),
            name: name.into(),
            limit: limit.and_then(|limit| limit.try_into().ok()),
        }
    }
}

/// What the page knows of a service.
#[derive(Clone, Debug, Default, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
#[serde(rename_all = "camelCase")]
pub struct ServiceState {
    /// This system can keep a key.
    pub supported: bool,
    /// The system has a key. It is never given back.
    pub has_key: bool,
    /// The id of the model that reviews. Null until the user chooses one.
    pub model: Option<String>,
    /// The models that the key can use, as the service gave them last.
    pub models: Vec<ServiceModel>,
}

/// What `settings.json` keeps of a service.
#[derive(Default, Serialize, Deserialize)]
struct Saved {
    model: Option<String>,
    models: Vec<ServiceModel>,
}

/// Where the keys and the services are.
pub struct Online {
    /// None when this system has no keychain that the application can use.
    pub keychain: Option<Box<dyn Keychain>>,
    /// The port of the services of the tests.
    pub test: Option<u16>,
}

impl Online {
    pub fn of_the_system() -> Self {
        #[cfg(feature = "test-plugin-key")]
        if let Some(port) = std::env::var(OF_THE_TESTS).ok().and_then(|port| port.parse().ok()) {
            return Self {
                // The keys of the user stay out of the tests.
                #[cfg(windows)]
                keychain: Some(Box::new(keychain::CredentialManager {
                    prefix: "scribouille-tests/",
                })),
                #[cfg(not(windows))]
                keychain: Some(Box::new(keychain::Memory::default())),
                test: Some(port),
            };
        }
        Self {
            #[cfg(windows)]
            keychain: Some(Box::new(keychain::CredentialManager { prefix: "scribouille/" })),
            #[cfg(not(windows))]
            keychain: None,
            test: None,
        }
    }

    fn key(&self, service: ProviderId) -> Option<ApiKey> {
        self.keychain.as_ref()?.read(service).ok().flatten()
    }
}

/// All that a run needs of a service.
#[derive(Clone)]
pub struct Access {
    pub service: &'static Service,
    pub address: Address,
    pub key: ApiKey,
    pub model: ServiceModel,
}

pub fn service(id: ProviderId) -> Option<&'static Service> {
    SERVICES.iter().find(|service| service.id == id)
}

/// The service of a command of the page.
fn service_of(provider: ProviderId) -> Result<&'static Service> {
    service(provider).ok_or_else(|| Error::InvalidArgument {
        name: "provider".into(),
    })
}

/// How a service is named in the settings and in the keychain.
fn name(id: ProviderId) -> String {
    serde_json::to_value(id)
        .ok()
        .and_then(|name| name.as_str().map(str::to_owned))
        .expect("an id is a text")
}

/// What the settings have for a service. Nothing when another version wrote it in another way.
fn saved(file: &SettingsFile, id: ProviderId) -> Saved {
    let saved = file.services.get(name(id));
    saved
        .and_then(|saved| Saved::deserialize(saved).ok())
        .unwrap_or_default()
}

fn save(file: &mut SettingsFile, id: ProviderId, saved: Option<Saved>) {
    let mut services = match file.services.take() {
        Value::Object(services) => services,
        _ => Map::new(),
    };
    match saved.and_then(|saved| serde_json::to_value(saved).ok()) {
        Some(saved) => _ = services.insert(name(id), saved),
        None => _ = services.remove(&name(id)),
    }
    if !services.is_empty() {
        file.services = services.into();
    }
}

/// What the page knows of a service. Without a key, whoever removed it, nothing of the choices that were made with it is left.
pub fn read<R: Runtime>(app: &AppHandle<R>, service: &Service) -> Result<ServiceState> {
    let online = &state(app)?.online;
    let supported = online.keychain.is_some();
    if online.key(service.id).is_none() {
        return Ok(ServiceState {
            supported,
            ..ServiceState::default()
        });
    }
    let Saved { model, models } = saved(&settings::load(app)?, service.id);
    Ok(ServiceState {
        supported,
        has_key: true,
        model: model.filter(|model| models.iter().any(|known| known.id == *model)),
        models,
    })
}

/// What a run needs. None without a key, or a model that the user chose.
pub fn access<R: Runtime>(app: &AppHandle<R>, service: &'static Service) -> Option<Access> {
    let online = &state(app).ok()?.online;
    let key = online.key(service.id)?;
    let Saved { model, models } = saved(&settings::load(app).ok()?, service.id);
    let model = models.into_iter().find(|known| Some(&known.id) == model.as_ref())?;
    Some(Access {
        service,
        address: Address::of(service, online.test),
        key,
        model,
    })
}

pub fn save_key<R: Runtime>(app: &AppHandle<R>, provider: ProviderId, key: String) -> Result<bool> {
    let service = service_of(provider)?;
    let key = ApiKey::parse(&key).ok_or_else(|| Error::InvalidArgument { name: "key".into() })?;
    let state = state(app)?;
    let keychain = state
        .online
        .keychain
        .as_ref()
        .ok_or(Error::LlmUnavailable { provider })?;
    let store = settings::store(app)?;
    let Ok(_asking) = store.asking.try_lock() else {
        return Ok(false);
    };
    let question = format!(
        "Envoyer vos textes à {0} avec cette clé ?\n\nLes textes à relire iront à ce service, et le compte de la clé paiera leur \
         relecture. Ce compte peut voir ce qu’il reçoit.\n\nN’acceptez que si vous venez de donner vous-même votre clé à Scribouille.",
        service.name
    );
    if !projects::confirm(app, &format!("Clé pour {}", service.name), &question, "Utiliser")? {
        return Ok(false);
    }

    let address = Address::of(service, state.online.test);
    let models = request::models(&address, service, &key).map_err(|failure| failure.error(provider, &[]))?;
    // A model that was chosen with a key that is gone is no longer chosen.
    let had_key = state.online.key(provider).is_some();
    let kept = keychain.write(provider, &key);
    kept.map_err(|error| Failure::from(error).error(provider, &[]))?;
    settings::update(app, |file| keep(file, provider, models, had_key))?;
    Ok(true)
}

/// Keeps a new list, and the model that was chosen when it is still there.
fn keep(file: &mut SettingsFile, id: ProviderId, models: Vec<ServiceModel>, keeps_model: bool) {
    let model = saved(file, id).model;
    let model = model.filter(|model| keeps_model && models.iter().any(|known| known.id == *model));
    save(file, id, Some(Saved { model, models }));
}

pub fn remove_key<R: Runtime>(app: &AppHandle<R>, provider: ProviderId) -> Result<()> {
    service_of(provider)?;
    if let Some(keychain) = &state(app)?.online.keychain {
        let removed = keychain.remove(provider);
        removed.map_err(|error| Failure::from(error).error(provider, &[]))?;
    }
    settings::update(app, |file| {
        save(file, provider, None);
        if file.preferences.provider == Some(provider) {
            file.preferences.provider = None;
        }
    })
}

pub fn read_models<R: Runtime>(app: &AppHandle<R>, provider: ProviderId) -> Result<()> {
    let service = service_of(provider)?;
    let online = &state(app)?.online;
    let key = online.key(provider).ok_or(Error::LlmUnavailable { provider })?;
    let models = request::models(&Address::of(service, online.test), service, &key);
    let models = models.map_err(|failure| failure.error(provider, &[]))?;
    settings::update(app, |file| keep(file, provider, models, true))
}

pub fn choose_model<R: Runtime>(app: &AppHandle<R>, provider: ProviderId, model: String) -> Result<()> {
    let service = service_of(provider)?;
    let known = read(app, service)?;
    if !known.has_key {
        return Err(Error::LlmUnavailable { provider });
    }
    if !known.models.iter().any(|known| known.id == model) {
        return Err(Error::InvalidArgument { name: "model".into() });
    }
    settings::update(app, |file| {
        let saved = Saved {
            model: Some(model),
            ..saved(file, provider)
        };
        save(file, provider, Some(saved));
        file.preferences.provider = Some(provider);
    })
}
