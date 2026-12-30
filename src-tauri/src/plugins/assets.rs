//! The files of the plugins, at `/plugins/<id>/<version>/<file>`: the origin of the page, so `'self'` in its policy covers them.

use std::borrow::Cow;
use std::sync::OnceLock;
use tauri::utils::assets::{AssetKey, AssetsIter, CspHash};
use tauri::{App, AppHandle, Assets, Context, Manager, Runtime};

use super::Plugins;

pub const FOLDER: &str = "/plugins/";

/// Gives the files of the plugins to the page, and leaves every other address to the assets of the application.
pub fn serve<R: Runtime>(mut context: Context<R>) -> Context<R> {
    let embedded = context.set_assets(Box::new(Nothing));
    context.set_assets(Box::new(WithPlugins {
        embedded,
        app: OnceLock::new(),
    }));
    context
}

struct WithPlugins<R: Runtime> {
    /// The page, in the binary.
    embedded: Box<dyn Assets<R>>,
    app: OnceLock<AppHandle<R>>,
}

impl<R: Runtime> Assets<R> for WithPlugins<R> {
    fn setup(&self, app: &App<R>) {
        self.embedded.setup(app);
        let _ = self.app.set(app.handle().clone());
    }

    fn get(&self, key: &AssetKey) -> Option<Cow<'_, [u8]>> {
        if !key.as_ref().starts_with(FOLDER) {
            return self.embedded.get(key);
        }
        let plugins = self.app.get()?.try_state::<Plugins>()?;
        plugins.with(|installed| installed.serve(key.as_ref())).map(Cow::Owned)
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        self.embedded.iter()
    }

    fn csp_hashes(&self, html_path: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        self.embedded.csp_hashes(html_path)
    }
}

/// In the place of the assets while they are moved.
struct Nothing;

impl<R: Runtime> Assets<R> for Nothing {
    fn get(&self, _: &AssetKey) -> Option<Cow<'_, [u8]>> {
        None
    }

    fn iter(&self) -> Box<AssetsIter<'_>> {
        Box::new(std::iter::empty())
    }

    fn csp_hashes(&self, _: &AssetKey) -> Box<dyn Iterator<Item = CspHash<'_>> + '_> {
        Box::new(std::iter::empty())
    }
}
