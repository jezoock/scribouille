//! `catalogue.json`: the plugins that can be installed, signed by the owner. One file has the list and its signature: GitHub may give two
//! files of two different moments.

use serde::{Deserialize, Serialize};
use serde_json::Value;

use super::keys;
use super::manifest::{is_name, is_presentation, Version, API};
use super::{Need, Refusal};
use crate::error::{Error, Result};

pub const CATALOGUE: &str = "catalogue.json";
pub const LARGEST_CATALOGUE: u64 = 1 << 20;
const FORMAT: u64 = 1;

/// A plugin that can be installed.
#[derive(Clone, Debug, PartialEq, Serialize)]
#[cfg_attr(test, derive(ts_rs::TS))]
pub struct AvailablePlugin {
    pub id: String,
    pub version: String,
    pub name: String,
    pub description: String,
    /// What is to download, in bytes: the manifest and its files.
    pub size: u32,
    /// The native code that it wakes up.
    pub needs: Vec<Need>,
    /// Why this version of the application cannot have it.
    pub refusal: Option<Refusal>,
}

#[derive(Debug, PartialEq)]
pub struct Catalogue {
    /// Each new one has a greater number.
    pub number: u64,
    pub plugins: Vec<AvailablePlugin>,
}

/// The file: `signed` is the text of the list, to the byte.
#[derive(Deserialize)]
struct SignedText {
    signed: String,
    signature: String,
}

#[derive(Deserialize)]
struct Listed {
    id: String,
    version: String,
    api: u32,
    app: String,
    name: String,
    description: String,
    size: u32,
    needs: Vec<Value>,
}

impl Catalogue {
    pub fn read(file: &[u8], keys: &[&str]) -> Result<Self> {
        let invalid = |_| Error::CatalogueInvalid;
        let SignedText { signed, signature } = serde_json::from_slice(file).map_err(invalid)?;
        if !keys::is_signed(signed.as_bytes(), signature.as_bytes(), keys) {
            return Err(Error::CatalogueInvalid);
        }
        let list: Value = serde_json::from_str(&signed).map_err(invalid)?;
        // A manifest has no number.
        let (Some(format), Some(number), Some(plugins)) = (
            list["version"].as_u64(),
            list["number"].as_u64(),
            list["plugins"].as_array(),
        ) else {
            return Err(Error::CatalogueInvalid);
        };
        if format > FORMAT {
            return Err(Error::CatalogueTooRecent);
        }
        // One that is not understood hides no other.
        let plugins = plugins.iter().filter_map(AvailablePlugin::read).collect();
        Ok(Self { number, plugins })
    }
}

impl AvailablePlugin {
    fn read(listed: &Value) -> Option<Self> {
        let listed = Listed::deserialize(listed).ok()?;
        Version::parse(&listed.version)?;
        let app = Version::parse(&listed.app)?;
        if !is_name(&listed.id) || !is_presentation(&listed.name, &listed.description) {
            return None;
        }
        let refusal = if listed.api != API {
            Some(Refusal::Api { api: listed.api })
        } else if app > Version::of_the_application() {
            Some(Refusal::Application { version: listed.app })
        } else {
            None
        };
        let known: Vec<_> = listed
            .needs
            .iter()
            .filter_map(|need| Need::deserialize(need).ok())
            .collect();
        // One for a later application may ask for what this one does not know.
        if refusal.is_none() && known.len() != listed.needs.len() {
            return None;
        }
        Some(Self {
            id: listed.id,
            version: listed.version,
            name: listed.name,
            description: listed.description,
            size: listed.size,
            needs: known,
            refusal,
        })
    }
}
