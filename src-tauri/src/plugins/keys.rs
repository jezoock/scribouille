//! The signatures of the plugins, made and checked as those of the updates of Tauri: minisign, in base64.

use base64::prelude::{Engine, BASE64_STANDARD};
use minisign_verify::{PublicKey, Signature};

/// The public halves of the keys of the owner, as `tauri signer generate` writes them in its `.pub` file: the one in use, and the one
/// kept aside for the day the first is lost. There is none yet, so a release starts no plugin: see docs/plugins.md.
pub const OWNER: &[&str] = &[];

/// Protects nothing: its private half is beside it in the repository. Only for the application of the end-to-end tests.
#[cfg(any(test, feature = "test-plugin-key"))]
pub const OF_THE_TESTS: &str = include_str!("../../../test/plugins/protects-nothing.key.pub");

/// The keys this application accepts, chosen when it is compiled.
pub fn accepted() -> Vec<&'static str> {
    let keys = OWNER.iter().copied();
    #[cfg(feature = "test-plugin-key")]
    let keys = keys.chain([OF_THE_TESTS]);
    keys.collect()
}

/// Whether a content was signed with one of these keys.
pub fn is_signed(content: &[u8], signature: &[u8], keys: &[&str]) -> bool {
    let Some(signature) = decoded(signature).and_then(|text| Signature::decode(&text).ok()) else {
        return false;
    };
    let keys = keys.iter().filter_map(|key| decoded(key.as_bytes()));
    keys.filter_map(|key| PublicKey::decode(&key).ok())
        .any(|key| key.verify(content, &signature, false).is_ok())
}

fn decoded(text: &[u8]) -> Option<String> {
    String::from_utf8(BASE64_STANDARD.decode(text.trim_ascii()).ok()?).ok()
}
