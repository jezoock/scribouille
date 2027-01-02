//! The keys of the services, in the keychain of the system and nowhere else.

use std::fmt;
use std::io;

use crate::llm::ProviderId;

/// A key of a service: nothing writes it but the keychain and the header of a request.
#[derive(Clone, PartialEq)]
pub struct ApiKey(String);

impl ApiKey {
    /// A key as the user pastes it. None when it cannot be one: it has to fit in a header, and in the keychain of Windows.
    pub fn parse(text: &str) -> Option<Self> {
        let key = text.trim();
        let is_key = (8..=1000).contains(&key.len()) && key.bytes().all(|byte| byte.is_ascii_graphic());
        is_key.then(|| Self(key.into()))
    }

    pub fn secret(&self) -> &str {
        &self.0
    }
}

impl fmt::Debug for ApiKey {
    fn fmt(&self, formatter: &mut fmt::Formatter<'_>) -> fmt::Result {
        formatter.write_str("ApiKey(…)")
    }
}

pub trait Keychain: Send + Sync {
    fn read(&self, service: ProviderId) -> io::Result<Option<ApiKey>>;
    fn write(&self, service: ProviderId, key: &ApiKey) -> io::Result<()>;
    /// Nothing happens when there is no key.
    fn remove(&self, service: ProviderId) -> io::Result<()>;
}

/// The Credential Manager of Windows, where the user can see the name of each key, and remove it.
#[cfg(windows)]
pub struct CredentialManager {
    /// What comes before the name of a service.
    pub prefix: &'static str,
}

#[cfg(windows)]
impl CredentialManager {
    fn target(&self, service: ProviderId) -> Vec<u16> {
        wide(&format!("{}{}", self.prefix, super::name(service)))
    }
}

#[cfg(windows)]
fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain([0]).collect()
}

/// The result of a call, where a credential that does not exist is no error.
#[cfg(windows)]
fn found(result: i32) -> io::Result<bool> {
    use windows_sys::Win32::Foundation::ERROR_NOT_FOUND;
    if result != 0 {
        return Ok(true);
    }
    match io::Error::last_os_error() {
        error if error.raw_os_error() == Some(ERROR_NOT_FOUND as i32) => Ok(false),
        error => Err(error),
    }
}

#[cfg(windows)]
impl Keychain for CredentialManager {
    fn read(&self, service: ProviderId) -> io::Result<Option<ApiKey>> {
        use windows_sys::Win32::Security::Credentials::{CredFree, CredReadW, CREDENTIALW, CRED_TYPE_GENERIC};
        let target = self.target(service);
        let mut credential: *mut CREDENTIALW = std::ptr::null_mut();
        // SAFETY: the name ends with a zero, and the pointer is one of ours.
        if !found(unsafe { CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut credential) })? {
            return Ok(None);
        }
        // SAFETY: after a success, the pointer is a credential, whose blob has this size, until it is freed.
        let text = unsafe {
            let CREDENTIALW {
                CredentialBlob: blob,
                CredentialBlobSize: size,
                ..
            } = *credential;
            let bytes = if blob.is_null() {
                &[]
            } else {
                std::slice::from_raw_parts(blob, size as usize)
            };
            let units: Vec<u16> = bytes
                .as_chunks()
                .0
                .iter()
                .map(|unit| u16::from_le_bytes(*unit))
                .collect();
            CredFree(credential.cast());
            String::from_utf16_lossy(&units)
        };
        Ok(ApiKey::parse(&text))
    }

    fn write(&self, service: ProviderId, key: &ApiKey) -> io::Result<()> {
        use windows_sys::Win32::Security::Credentials::{
            CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
        };
        let (mut target, mut user) = (self.target(service), wide("scribouille"));
        // In UTF-16, as the other programs write a password.
        let mut blob: Vec<u8> = key.secret().encode_utf16().flat_map(u16::to_le_bytes).collect();
        let credential = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: target.as_mut_ptr(),
            UserName: user.as_mut_ptr(),
            CredentialBlob: blob.as_mut_ptr(),
            CredentialBlobSize: blob.len() as u32,
            // For this user, on this computer only.
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            ..Default::default()
        };
        // SAFETY: what the credential points to lives until the end of the call, which copies it.
        found(unsafe { CredWriteW(&credential, 0) }).map(|_| ())
    }

    fn remove(&self, service: ProviderId) -> io::Result<()> {
        use windows_sys::Win32::Security::Credentials::{CredDeleteW, CRED_TYPE_GENERIC};
        // SAFETY: the name ends with a zero.
        found(unsafe { CredDeleteW(self.target(service).as_ptr(), CRED_TYPE_GENERIC, 0) }).map(|_| ())
    }
}

/// For the tests, where the system has no keychain that they can use.
#[cfg(any(test, all(feature = "test-plugin-key", not(windows))))]
#[derive(Default)]
pub struct Memory(std::sync::Mutex<std::collections::HashMap<ProviderId, ApiKey>>);

#[cfg(any(test, all(feature = "test-plugin-key", not(windows))))]
impl Keychain for Memory {
    fn read(&self, service: ProviderId) -> io::Result<Option<ApiKey>> {
        Ok(crate::watch::lock(&self.0).get(&service).cloned())
    }

    fn write(&self, service: ProviderId, key: &ApiKey) -> io::Result<()> {
        crate::watch::lock(&self.0).insert(service, key.clone());
        Ok(())
    }

    fn remove(&self, service: ProviderId) -> io::Result<()> {
        crate::watch::lock(&self.0).remove(&service);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn llm_9_a_key_is_what_a_header_can_have_without_the_spaces_around_it() {
        for (text, key) in [
            ("sk-abcdefgh", Some("sk-abcdefgh")),
            (" \r\n\tsk-abcdefgh\u{a0}\n", Some("sk-abcdefgh")),
            ("", None),
            ("   ", None),
            ("sk-abcd", None),
            ("sk-abcd efgh", None),
            ("sk-abcd\r\nx-other: 1", None),
            ("sk-abcdefgh\0", None),
            ("clé-abcdefgh", None),
            ("sk-\u{200b}abcdefgh", None),
        ] {
            assert_eq!(ApiKey::parse(text).as_ref().map(ApiKey::secret), key, "{text:?}");
        }
        assert_eq!(ApiKey::parse(&"a".repeat(1001)), None);
        assert_eq!(format!("{:?}", ApiKey::parse("sk-abcdefgh")), "Some(ApiKey(…))");
    }

    #[cfg(windows)]
    #[test]
    fn llm_9_the_credential_manager_keeps_replaces_and_removes_a_key() {
        let keychain = CredentialManager {
            prefix: "scribouille-unit-tests/",
        };
        struct Clean<'a>(&'a CredentialManager);
        impl Drop for Clean<'_> {
            fn drop(&mut self) {
                let _ = self.0.remove(ProviderId::OpenAi);
            }
        }
        let _clean = Clean(&keychain);
        keychain.remove(ProviderId::OpenAi).expect("nothing to remove");
        assert_eq!(keychain.read(ProviderId::OpenAi).expect("no key"), None);
        // The longest one fits too.
        for key in ["sk-first-key".to_owned(), "k".repeat(1000)] {
            let key = ApiKey::parse(&key).expect("a key");
            keychain.write(ProviderId::OpenAi, &key).expect("kept");
            assert_eq!(keychain.read(ProviderId::OpenAi).expect("a key"), Some(key));
        }
        assert_eq!(keychain.read(ProviderId::Mistral).expect("no key"), None);
        keychain.remove(ProviderId::OpenAi).expect("removed");
        assert_eq!(keychain.read(ProviderId::OpenAi).expect("no key"), None);
    }
}
