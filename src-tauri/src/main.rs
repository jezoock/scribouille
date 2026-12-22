// No console window next to the application on Windows, in release.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    scribouille_lib::run();
}
