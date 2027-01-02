//! How the application connects to a server by itself. See "Where it connects" in docs/security.md.

use std::time::Duration;

use ureq::config::ConfigBuilder;
use ureq::tls::{RootCerts, TlsConfig, TlsProvider};
use ureq::typestate::AgentScope;
use ureq::Agent;

pub const TO_CONNECT: Duration = Duration::from_secs(15);

/// An agent that only speaks HTTPS, and gives a redirect as it is. `is_test`: a server of the tests, on this computer.
pub fn agent(is_test: bool) -> ConfigBuilder<AgentScope> {
    let tls = TlsConfig::builder()
        .provider(TlsProvider::NativeTls)
        // The authorities of the system.
        .root_certs(RootCerts::PlatformVerifier)
        .build();
    let config = Agent::config_builder()
        .https_only(!is_test)
        .max_redirects(0)
        .http_status_as_error(false)
        .tls_config(tls)
        .user_agent("scribouille")
        .timeout_connect(Some(TO_CONNECT));
    if is_test {
        config.proxy(None)
    } else {
        config
    }
}
