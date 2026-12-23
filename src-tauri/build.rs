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
    let mut attributes = tauri_build::Attributes::new().app_manifest(manifest);
    let target = |part: &str| std::env::var(format!("CARGO_CFG_TARGET_{part}")).unwrap_or_default();
    if target("OS") == "windows" && target("ENV") == "msvc" {
        attributes = attributes.windows_attributes(tauri_build::WindowsAttributes::new_without_app_manifest());
        link_windows_manifest();
    }
    tauri_build::try_build(attributes).expect("the application is configured");
}

/// Without the version 6 of the common controls, which only a manifest gives, a program with the dialogs of Tauri does not start:
/// `STATUS_ENTRYPOINT_NOT_FOUND`. Tauri gives its manifest to the application alone, and not to the tests of the library. The linker
/// gives this one, the same, to every program of the package.
fn link_windows_manifest() {
    println!("cargo:rerun-if-changed=app.manifest");
    let folder = std::env::var("CARGO_MANIFEST_DIR").expect("set by Cargo");
    for argument in [
        "/MANIFEST:EMBED",
        &format!("/MANIFESTINPUT:{folder}\\app.manifest"),
        // Nothing more in it than what the file has.
        "/MANIFESTUAC:NO",
    ] {
        println!("cargo:rustc-link-arg={argument}");
    }
}
