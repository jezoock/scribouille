/// The names of the commands of `src/commands.rs`, to give each one a permission: see `src/ipc.rs`.
macro_rules! commands {
    ($($(#[$doc:meta])* $module:ident::$function:ident as $name:ident $arguments:tt -> $result:ty;)*) => {
        const COMMANDS: &[&str] = &[$(stringify!($name)),*];
    };
}

include!("src/commands.rs");

fn main() {
    println!("cargo:rerun-if-changed=src/commands.rs");
    let manifest = tauri_build::AppManifest::new().commands(COMMANDS);
    tauri_build::try_build(tauri_build::Attributes::new().app_manifest(manifest))
        .expect("the application is configured");
}
