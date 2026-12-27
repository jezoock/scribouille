//! Plays an LLM program in the tests, which compile this file alone. What it does is in the file `script` next to it, one
//! action per line, or in `script-list` when its first argument is `list`. What it was given goes to other files there.

use std::io::{Read, Write};
use std::path::Path;
use std::process::{Command, Stdio};
use std::time::Duration;
use std::{env, fs, io, process, thread};

fn main() {
    let program = env::current_exe().expect("a program");
    let folder = program.parent().expect("a folder").to_owned();
    let arguments: Vec<String> = env::args().skip(1).collect();
    let command = arguments.first().cloned().unwrap_or_default();
    if command == "beat" {
        beat(&folder);
    }

    let own_script = folder.join(format!("script-{command}"));
    let is_own = own_script.exists();
    let script = fs::read_to_string(if is_own { own_script } else { folder.join("script") }).expect("a script");
    if !is_own {
        let variables: Vec<String> = env::vars().map(|(name, value)| format!("{name}={value}")).collect();
        let files = files(Path::new("."));
        fs::write(folder.join("arguments"), arguments.join("\n")).expect("a file");
        fs::write(folder.join("variables"), variables.join("\n")).expect("a file");
        fs::write(folder.join("files"), files.join("\n")).expect("a file");
        fs::write(
            folder.join("folder"),
            env::current_dir().expect("a folder").display().to_string(),
        )
        .expect("a file");
    }

    let (mut output, mut errors) = (io::stdout(), io::stderr());
    for line in script.lines() {
        let (action, value) = line.split_once(' ').unwrap_or((line, ""));
        match action {
            "read" => {
                let mut input = Vec::new();
                io::stdin().read_to_end(&mut input).expect("an input");
                fs::write(folder.join("input"), input).expect("a file");
            }
            // The pieces of a file, cut anywhere.
            "print" => {
                for bytes in fs::read(folder.join(value)).expect("a file").chunks(33) {
                    let _ = output.write_all(bytes).and_then(|()| output.flush());
                    thread::sleep(Duration::from_millis(1));
                }
            }
            "say" => {
                let _ = output.write_all(value.as_bytes()).and_then(|()| output.flush());
            }
            "complain" => {
                let _ = errors.write_all(format!("{value}\n").as_bytes());
            }
            "sleep" => thread::sleep(Duration::from_millis(value.parse().expect("a time"))),
            // Another program, that keeps the output open and lives after this one.
            "start" => {
                Command::new(&program)
                    .arg("beat")
                    .stdin(Stdio::null())
                    .spawn()
                    .expect("a program");
                while !folder.join("beats").exists() {
                    thread::sleep(Duration::from_millis(5));
                }
            }
            "flood" => loop {
                if output.write_all(&[b'a'; 1 << 16]).is_err() {
                    process::exit(1);
                }
            },
            "flood-errors" => {
                for _ in 0..200 {
                    let _ = errors.write_all(format!("{}\n", "e".repeat(1 << 14)).as_bytes());
                }
            }
            "crash" => process::abort(),
            "exit" => process::exit(value.parse().expect("a status")),
            _ => panic!("{line}"),
        }
    }
}

/// Shows that it is alive, until it is killed.
fn beat(folder: &Path) -> ! {
    for count in 0..6000 {
        fs::write(folder.join("beats"), count.to_string()).expect("a file");
        thread::sleep(Duration::from_millis(10));
    }
    process::exit(0);
}

fn files(folder: &Path) -> Vec<String> {
    let entries = fs::read_dir(folder).expect("a folder").flatten();
    let mut names: Vec<_> = entries
        .map(|entry| entry.file_name().to_string_lossy().into_owned())
        .collect();
    names.sort();
    names
}
