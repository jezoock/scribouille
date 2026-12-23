//! Runs a program of the machine, an LLM or git: without a shell nor a window, and never waiting for it forever.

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
    /// For git, a tool that says how it goes on its standard error: this counts as a sign of life. What it leaves running when it
    /// ends by itself, such as a cache of passwords, is left alone. Asked to end, it first gets the time to clean up.
    pub is_tool: bool,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Pipe {
    Output,
    Errors,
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
    /// No sign of life for too long.
    TimedOut,
}

/// Kills the process and those it started.
struct Tree {
    child: Box<dyn ChildWrapper>,
    is_tool: bool,
}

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
            if !program.is_tool {
                command.wrap(KillOnDrop);
            }
        }
        let child = command.spawn()?;
        let is_tool = program.is_tool;
        Ok(Self { child, is_tool })
    }

    /// The status of the program itself, without waiting for those it started.
    fn status(&mut self) -> Option<ExitStatus> {
        #[cfg(windows)]
        let status = self.child.inner_mut().inner_mut().try_wait();
        #[cfg(not(windows))]
        let status = self.child.try_wait();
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
        if self.is_tool {
            if self.status().is_some() {
                return;
            }
            #[cfg(unix)]
            {
                /// `SIGTERM`: git removes its temporary files.
                const TERMINATE: i32 = 15;
                let _ = self.child.signal(TERMINATE);
                self.wait(GRACE);
            }
        }
        // Those it started may be alive after its own end.
        let _ = self.child.start_kill();
        self.wait(GRACE);
    }
}

/// Runs a program until its end, and gives what it writes as it comes. Returns the end of its standard error too.
///
/// `read` breaks when it needs nothing more. When this returns, the program is dead, and those it started too, but for a tool.
pub fn run(
    program: Program,
    is_stopped: &dyn Fn() -> bool,
    idle: Duration,
    read: &mut dyn FnMut(Pipe, &[u8]) -> ControlFlow<()>,
) -> io::Result<(End, String)> {
    let mut tree = Tree::start(&program)?;
    let is_tool = program.is_tool;

    // Each pipe has a thread, so that none of them can fill up and block the program. They end with the pipes.
    let input = tree.child.stdin().take();
    thread::Builder::new().spawn(move || {
        // It fails when the program ends without reading everything.
        input.map(|mut input| input.write_all(&program.input))
    })?;
    let output = forward(tree.child.stdout().take())?;
    let errors = forward(tree.child.stderr().take())?;

    let mut tail = Vec::new();
    let mut keep = |bytes: Vec<u8>| {
        tail.extend(bytes);
        if tail.len() > 2 * ERRORS_LIMIT {
            tail.drain(..tail.len() - ERRORS_LIMIT);
        }
    };
    let mut last_sign = Instant::now();
    let mut exit: Option<(ExitStatus, Instant)> = None;
    let end = loop {
        for bytes in errors.try_iter().take(32) {
            if is_tool {
                last_sign = Instant::now();
            }
            // Only the output says when nothing more is needed.
            let _ = read(Pipe::Errors, &bytes);
            keep(bytes);
        }
        if is_stopped() {
            break End::Stopped;
        }
        match output.recv_timeout(PACE) {
            Ok(bytes) => {
                last_sign = Instant::now();
                if read(Pipe::Output, &bytes).is_break() {
                    break End::Exited(tree.wait(GRACE));
                }
            }
            Err(RecvTimeoutError::Disconnected) => match exit.map(|(status, _)| status).or_else(|| tree.wait(PACE)) {
                Some(status) => break End::Exited(Some(status)),
                // The program closed its output, and is still running.
                None if last_sign.elapsed() > idle => break End::TimedOut,
                None => {}
            },
            Err(RecvTimeoutError::Timeout) => {
                exit = exit.or_else(|| tree.status().map(|status| (status, Instant::now())));
                match exit {
                    // Another process still has the output.
                    Some((status, since)) if since.elapsed() > GRACE => break End::Exited(Some(status)),
                    None if last_sign.elapsed() > idle => break End::TimedOut,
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
