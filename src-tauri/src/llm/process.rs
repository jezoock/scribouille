//! Runs a program: without a shell nor a window, with the prompt on its standard input, and never leaves a process behind.

use std::ffi::OsString;
use std::io::{self, Read, Write};
use std::ops::ControlFlow;
use std::path::PathBuf;
use std::process::{ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{sync_channel, Receiver, RecvTimeoutError};
use std::thread;
use std::time::{Duration, Instant};

use process_wrap::std::{ChildWrapper, CommandWrap};

/// How often to look at the process and at the orders of the user when nothing comes.
const PACE: Duration = Duration::from_millis(50);
/// For a program that gave its whole answer to end by itself, and for a pipe to close after the end of its program.
const GRACE: Duration = Duration::from_secs(2);
/// What is kept of the standard error: its end.
const ERRORS_LIMIT: usize = 32 << 10;

pub struct Program {
    pub path: PathBuf,
    pub arguments: Vec<OsString>,
    /// The whole environment.
    pub variables: Vec<(OsString, OsString)>,
    pub folder: PathBuf,
    pub input: Vec<u8>,
}

/// Asks a run to end. Shared with the commands.
#[derive(Default)]
pub struct Stop(AtomicBool);

impl Stop {
    pub fn request(&self) {
        self.0.store(true, Ordering::SeqCst);
    }

    pub fn is_requested(&self) -> bool {
        self.0.load(Ordering::SeqCst)
    }
}

#[derive(Debug)]
pub enum End {
    /// The program ended, or gave its whole answer.
    Exited(Option<ExitStatus>),
    Stopped,
    /// Nothing on the standard output for too long.
    TimedOut,
}

/// Kills the process and those it started.
struct Tree(Box<dyn ChildWrapper>);

impl Tree {
    fn start(program: &Program) -> io::Result<Self> {
        let mut command = CommandWrap::with_new(&program.path, |command| {
            command
                .args(&program.arguments)
                .env_clear()
                .envs(program.variables.iter().map(|(name, value)| (name, value)))
                .current_dir(&program.folder)
                .stdin(Stdio::piped())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped());
        });
        #[cfg(unix)]
        command.wrap(process_wrap::std::ProcessGroup::leader());
        #[cfg(windows)]
        {
            use process_wrap::std::{CreationFlags, JobObject, KillOnDrop};
            /// `CREATE_NO_WINDOW`
            const NO_WINDOW: u32 = 0x0800_0000;
            command.wrap(CreationFlags(NO_WINDOW));
            command.wrap(JobObject);
            // The system then ends the processes with the application, even when it crashes.
            command.wrap(KillOnDrop);
        }
        command.spawn().map(Self)
    }

    /// The status of the program itself, without waiting for those it started.
    fn status(&mut self) -> Option<ExitStatus> {
        #[cfg(windows)]
        let status = self.0.inner_mut().inner_mut().try_wait();
        #[cfg(not(windows))]
        let status = self.0.try_wait();
        status.ok().flatten()
    }

    fn wait(&mut self, time: Duration) -> Option<ExitStatus> {
        let start = Instant::now();
        loop {
            let status = self.status();
            if status.is_some() || start.elapsed() >= time {
                return status;
            }
            thread::sleep(Duration::from_millis(5));
        }
    }
}

impl Drop for Tree {
    fn drop(&mut self) {
        // Those it started may be alive after its own end.
        let _ = self.0.start_kill();
        self.wait(GRACE);
    }
}

/// Runs a program until its end, and gives its output as it comes. Returns the end of its standard error too.
///
/// `read` breaks when it needs nothing more. When this returns, the program and those it started are dead.
pub fn run(
    program: Program,
    stop: &Stop,
    idle: Duration,
    read: &mut dyn FnMut(&[u8]) -> ControlFlow<()>,
) -> io::Result<(End, String)> {
    let mut tree = Tree::start(&program)?;

    // Each pipe has a thread, so that none of them can fill up and block the program. They end with the pipes.
    let input = tree.0.stdin().take();
    thread::Builder::new().spawn(move || {
        // It fails when the program ends without reading everything.
        input.map(|mut input| input.write_all(&program.input))
    })?;
    let output = forward(tree.0.stdout().take())?;
    let errors = forward(tree.0.stderr().take())?;

    let mut tail = Vec::new();
    let mut keep = |bytes: Vec<u8>| {
        tail.extend(bytes);
        if tail.len() > 2 * ERRORS_LIMIT {
            tail.drain(..tail.len() - ERRORS_LIMIT);
        }
    };
    let mut last_output = Instant::now();
    let mut exit: Option<(ExitStatus, Instant)> = None;
    let end = loop {
        errors.try_iter().take(32).for_each(&mut keep);
        if stop.is_requested() {
            break End::Stopped;
        }
        match output.recv_timeout(PACE) {
            Ok(bytes) => {
                last_output = Instant::now();
                if read(&bytes).is_break() {
                    break End::Exited(tree.wait(GRACE));
                }
            }
            Err(RecvTimeoutError::Disconnected) => match exit.map(|(status, _)| status).or_else(|| tree.wait(PACE)) {
                Some(status) => break End::Exited(Some(status)),
                // The program closed its output, and is still running.
                None if last_output.elapsed() > idle => break End::TimedOut,
                None => {}
            },
            Err(RecvTimeoutError::Timeout) => {
                exit = exit.or_else(|| tree.status().map(|status| (status, Instant::now())));
                match exit {
                    // Another process still has the output.
                    Some((status, since)) if since.elapsed() > GRACE => break End::Exited(Some(status)),
                    None if last_output.elapsed() > idle => break End::TimedOut,
                    _ => {}
                }
            }
        }
    };

    drop(tree);
    let deadline = Instant::now() + PACE;
    while let Ok(bytes) = errors.recv_timeout(deadline.saturating_duration_since(Instant::now())) {
        keep(bytes);
    }
    let start = tail.len().saturating_sub(ERRORS_LIMIT);
    Ok((end, String::from_utf8_lossy(&tail[start..]).into_owned()))
}

/// Reads a pipe on a thread. The channel holds a few pieces: a program that writes faster than it is read waits.
fn forward(pipe: Option<impl Read + Send + 'static>) -> io::Result<Receiver<Vec<u8>>> {
    let (sender, receiver) = sync_channel(16);
    thread::Builder::new().spawn(move || {
        let Some(mut pipe) = pipe else { return };
        let mut buffer = vec![0; 16 << 10];
        loop {
            match pipe.read(&mut buffer) {
                Ok(0) => return,
                Ok(count) => {
                    if sender.send(buffer[..count].to_vec()).is_err() {
                        return;
                    }
                }
                Err(error) if error.kind() == io::ErrorKind::Interrupted => {}
                Err(_) => return,
            }
        }
    })?;
    Ok(receiver)
}
