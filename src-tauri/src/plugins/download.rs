//! What the application asks to the network by itself, and only when the user opens the catalogue, installs or updates: files of one folder
//! of the repository, at an address that Rust makes. See "Where it connects" in docs/security.md.

use std::io::Read;
use std::time::Duration;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
use ureq::Agent;

/// The folder `catalogue/` of the repository, as GitHub gives its files.
const GITHUB: &str = "https://raw.githubusercontent.com/jezoock/scribouille/main/catalogue/";

/// In the application of the end-to-end tests, the address of their catalogue. `scripts/release-keys.mjs` checks that a release does not
/// have this name.
#[cfg(feature = "test-plugin-key")]
const OF_THE_TESTS: &str = "SCRIBOUILLE_TEST_CATALOGUE";

const TO_CONNECT: Duration = Duration::from_secs(15);
/// For a small file. A larger one has what a slow connection takes, and no more: the settings stay locked until then.
const TO_ANSWER: Duration = Duration::from_secs(if cfg!(test) { 5 } else { 20 });
const BYTES_A_SECOND: u64 = 50_000;

#[derive(Debug, PartialEq)]
pub enum Failure {
    /// There is no such file.
    Missing,
    TooLarge,
    /// No answer, not the whole of it, or one that is not a file: a redirect is not followed.
    Unreachable,
}

/// Where the catalogue is.
pub struct Source(String);

impl Source {
    pub fn github() -> Self {
        #[cfg(feature = "test-plugin-key")]
        if let Some(port) = std::env::var(OF_THE_TESTS).ok().and_then(|port| port.parse().ok()) {
            return Self::on_this_computer(port);
        }
        Self(GITHUB.into())
    }

    /// A server of a test.
    #[cfg(any(test, feature = "test-plugin-key"))]
    pub fn on_this_computer(port: u16) -> Self {
        Self(format!("http://127.0.0.1:{port}/"))
    }

    pub fn connect(&self) -> Connection<'_> {
        let is_github = self.0 == GITHUB;
        let tls = TlsConfig::builder()
            .provider(TlsProvider::NativeTls)
            // The authorities of the system.
            .root_certs(RootCerts::PlatformVerifier)
            .build();
        let mut config = Agent::config_builder()
            .https_only(is_github)
            .max_redirects(0)
            .http_status_as_error(false)
            .tls_config(tls)
            .user_agent("scribouille")
            .timeout_connect(Some(TO_CONNECT));
        if !is_github {
            config = config.proxy(None);
        }
        Connection {
            source: &self.0,
            agent: config.build().into(),
        }
    }
}

pub struct Connection<'a> {
    source: &'a str,
    agent: Agent,
}

impl Connection<'_> {
    /// The content of a file. `path` is made of checked names: none of its characters means something in an address.
    pub fn get(&self, path: &str, largest: u64) -> Result<Vec<u8>, Failure> {
        let unreachable = |_| Failure::Unreachable;
        let mut answer = self
            .agent
            .get(format!("{}{path}", self.source))
            .config()
            .timeout_global(Some(TO_ANSWER + Duration::from_secs(largest / BYTES_A_SECOND)))
            .build()
            .call()
            .map_err(unreachable)?;
        match answer.status().as_u16() {
            200 => {}
            404 => return Err(Failure::Missing),
            _ => return Err(Failure::Unreachable),
        }
        let body = answer.body_mut();
        if body.content_length().is_some_and(|length| length > largest) {
            return Err(Failure::TooLarge);
        }
        let mut content = Vec::new();
        body.as_reader()
            .take(largest + 1)
            .read_to_end(&mut content)
            .map_err(|_| Failure::Unreachable)?;
        if content.len() as u64 > largest {
            return Err(Failure::TooLarge);
        }
        Ok(content)
    }
}
