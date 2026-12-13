//! Running a program for a plugin (SPEC.md Rust core module 5, host API):
//! `api.programs.run('gh', ['api', 'user'])` waits for it and returns what it printed,
//! and since 3.0.0 `api.programs.spawn(...)` streams what it prints and can stop it along
//! with every program it started (see "Streaming programs" below, and in SPEC.md).
//!
//! Unlike the terminal (pty.rs), there's no shell and no screen: the program is started
//! directly with a list of arguments, so nothing in an argument is ever read as shell
//! syntax, and its output comes back as text. Which plugin may run which program is
//! decided in the webview (src/plugins/host.ts), like the other plugin permissions.

use std::collections::HashMap;
#[cfg(unix)]
use std::collections::HashSet;
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, ExitStatus, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::mpsc::RecvTimeoutError;
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
use tauri::ipc::{Channel, InvokeResponseBody};
use tauri::{AppHandle, Manager};

/// The most kept of each of stdout and stderr.
const MAX_OUTPUT: usize = 10 * 1024 * 1024;
const MAX_TIMEOUT: Duration = Duration::from_secs(10 * 60);

/// What `run_program` returns to JS.
#[derive(Serialize)]
pub struct Finished {
    /// The exit code. `None` (null in JS) if the system ended the program without one.
    code: Option<i32>,
    stdout: String,
    stderr: String,
    /// True if either output was longer than `MAX_OUTPUT` and got cut off.
    truncated: bool,
}

/// `async` keeps the window responsive: Tauri runs async commands off the main thread.
/// Waiting for a program still blocks whichever thread does it, so the work goes to
/// `spawn_blocking`, a pool of threads that are allowed to block.
#[tauri::command]
pub async fn run_program(
    app: AppHandle,
    program: String,
    args: Vec<String>,
    cwd: Option<String>,
    input: Option<String>,
    timeout_ms: u64,
    // Variables added to the environment the program inherits from Tinkr. Plugins can't
    // set these: Tinkr uses it for git (src/plugins/git.ts).
    env: Option<HashMap<String, String>>,
) -> Result<Finished, String> {
    let cwd = folder_or_home(&app, cwd)?;
    let timeout = Duration::from_millis(timeout_ms).min(MAX_TIMEOUT);
    // `move` hands the closure ownership of these values, because it outlives this function's frame.
    let env = env.unwrap_or_default(); // no variables given = an empty map
    tauri::async_runtime::spawn_blocking(move || run(&program, &args, &cwd, input, timeout, &env))
        .await
        // The outer error means the thread itself failed; `?` passes it on, and what's
        // left is `run`'s own Result.
        .map_err(|e| e.to_string())?
}

/// The folder a program runs in: the one the webview gave (it has already checked it's
/// the open folder or inside it), or the home folder.
fn folder_or_home(app: &AppHandle, cwd: Option<String>) -> Result<PathBuf, String> {
    match cwd {
        Some(dir) => Ok(PathBuf::from(dir)),
        // `map_err` turns the error into a String, the error type the commands return.
        None => app.path().home_dir().map_err(|e| e.to_string()),
    }
}

/// One change to the environment a program started by Tinkr inherits: set the variable
/// to the value, or remove it (`None`).
pub type EnvFix = (String, Option<String>);

/// What to change in the environment of the programs Tinkr starts: a terminal's shell
/// (pty.rs), a plugin's program (here) and the sidecar, and so everything Claude and the
/// other agents run. Empty on Windows.
///
/// - Linux, in an AppImage: Tinkr runs from a temporary mount (`$APPDIR`), and the
///   AppImage's start-up scripts point PATH, LD_LIBRARY_PATH, PYTHONHOME and a dozen more
///   at what's inside it. Tinkr and its webview need them; the user's own programs break
///   with them (the system's Python can't find its standard library, for one). They're
///   undone (`appimage_fixes`).
/// - macOS: an app opened from the Dock or Finder gets a short PATH, without Homebrew,
///   npm or bun folders, so `gh` or `node` aren't found. The login shell's PATH goes
///   first instead (`login_shell_path`).
///
/// It's worked out once and kept: `OnceLock` runs the closure the first time and hands
/// back the same list after that (a second caller meanwhile waits for it). `&'static`
/// means callers can borrow it for as long as they like, because it lives until Tinkr
/// exits. lib.rs starts it on a thread of its own at startup, since asking the shell
/// takes a moment.
pub fn host_env_fixes() -> &'static [EnvFix] {
    static FIXES: std::sync::OnceLock<Vec<EnvFix>> = std::sync::OnceLock::new();
    FIXES.get_or_init(|| {
        // `#[cfg]` on a block: only the block for the system being built is compiled.
        #[cfg(target_os = "linux")]
        {
            let Ok(appdir) = std::env::var("APPDIR") else { return Vec::new() };
            // `vars_os` + `into_string` skips a variable that isn't valid UTF-8 (which
            // `vars` would panic on); `.ok()?` drops it from the list.
            let vars = std::env::vars_os().filter_map(|(name, value)| Some((name.into_string().ok()?, value.into_string().ok()?)));
            appimage_fixes(&appdir, vars)
        }
        #[cfg(target_os = "macos")]
        {
            let shell = std::env::var("SHELL").unwrap_or_else(|_| "/bin/zsh".into());
            let current = std::env::var("PATH").unwrap_or_default();
            match login_shell_path(&shell) {
                Some(login) => vec![("PATH".to_string(), Some(merge_paths(&login, &current)))],
                None => Vec::new(),
            }
        }
        #[cfg(not(any(target_os = "linux", target_os = "macos")))]
        {
            Vec::new()
        }
    })
}

/// Marks either side of the PATH a login shell prints, because profile scripts may print
/// other things (a greeting, a warning) around it.
#[cfg(any(target_os = "macos", test))]
const PATH_MARK: &str = "__TINKR_PATH__";

/// The PATH `shell` sets up as a login, interactive shell (`-l -i`: the profile and rc
/// files, where Homebrew, nvm and the like add their folders), or None if it couldn't be
/// read within 5 seconds. `printenv` prints it with colons in every shell, fish included.
/// Compiled for tests everywhere: it only needs a shell, which every test machine but
/// Windows has.
#[cfg(any(target_os = "macos", test))]
fn login_shell_path(shell: &str) -> Option<String> {
    let line = format!("echo {PATH_MARK}; printenv PATH; echo {PATH_MARK}");
    let mut child = Command::new(shell)
        .args(["-l", "-i", "-c", &line])
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .spawn()
        .ok()?; // `.ok()?`: no shell means None, not an error
    // A profile that waits for something would hold Tinkr's programs up: stop it.
    let deadline = Instant::now() + Duration::from_secs(5);
    // `try_wait` asks "finished yet?" without waiting; Ok(None) means still running.
    while child.try_wait().ok()?.is_none() {
        if Instant::now() > deadline {
            let _ = child.kill();
            let _ = child.wait(); // reap it, so it doesn't linger
            return None;
        }
        thread::sleep(Duration::from_millis(20));
    }
    let mut output = String::new();
    // `take` moves the pipe out of `child`; `?` gives None if it isn't there.
    child.stdout.take()?.read_to_string(&mut output).ok()?;
    let inside = output.split_once(PATH_MARK)?.1.split_once(PATH_MARK)?.0.trim();
    (!inside.is_empty()).then(|| inside.to_string())
}

/// `first`'s folders, then those of `then` that aren't in it, as one PATH.
#[cfg(any(target_os = "macos", test))]
fn merge_paths(first: &str, then: &str) -> String {
    let mut kept: Vec<&str> = Vec::new();
    for entry in first.split(':').chain(then.split(':')) {
        if !entry.is_empty() && !kept.contains(&entry) {
            kept.push(entry);
        }
    }
    kept.join(":")
}

/// Apply `host_env_fixes` to a command before it starts.
pub fn apply_host_env(command: &mut Command) {
    for (name, value) in host_env_fixes() {
        // `env` and `env_remove` both return the command again, so each arm ends in `;`
        // to throw that away and give the `match` no value.
        match value {
            Some(value) => command.env(name, value),
            None => command.env_remove(name),
        };
    }
}

/// The changes for an AppImage mounted at `appdir`, given the current variables. Kept
/// apart from `host_env_fixes` so the tests can hand it made-up variables.
#[cfg(any(target_os = "linux", test))]
fn appimage_fixes(appdir: &str, vars: impl Iterator<Item = (String, String)>) -> Vec<EnvFix> {
    let appdir = appdir.trim_end_matches('/');
    // An APPDIR of "/" (or a relative one) would match everything: change nothing then.
    if !appdir.starts_with('/') || appdir.len() < 2 {
        return Vec::new();
    }
    let inside = |entry: &str| entry == appdir || entry.starts_with(&format!("{appdir}/"));
    let mut fixes = Vec::new();
    for (name, value) in vars {
        // The AppImage runtime's own variables: nothing outside it needs them.
        if ["APPDIR", "APPIMAGE", "ARGV0", "OWD"].contains(&name.as_str()) {
            fixes.push((name, None));
            continue;
        }
        // linuxdeploy's GTK start-up script sets Adwaita, light or dark, whatever the
        // user's theme is (its own comment: "Custom themes are broken").
        if name == "GTK_THEME" && (value == "Adwaita:dark" || value == "Adwaita:light") {
            fixes.push((name, None));
            continue;
        }
        if !value.contains(appdir) {
            continue;
        }
        // A list of paths (PATH, LD_LIBRARY_PATH, XDG_DATA_DIRS...) or a single path: keep
        // what's outside the AppImage, each once and in order. The start-up scripts add
        // some folders twice, such as /usr/share in XDG_DATA_DIRS.
        let mut kept: Vec<&str> = Vec::new();
        for entry in value.split(':') {
            if !entry.is_empty() && !inside(entry) && !kept.contains(&entry) {
                kept.push(entry);
            }
        }
        let cleaned = kept.join(":");
        if cleaned != value {
            fixes.push((name, if cleaned.is_empty() { None } else { Some(cleaned) }));
        }
    }
    fixes
}

/// A bare program name, to be found on PATH: "gh", not "C:\tools\gh.exe" or "./gh".
/// The user approves names, so a name mustn't be able to mean "that file over there".
fn is_program_name(name: &str) -> bool {
    !name.is_empty()
        && !name.starts_with('.')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || "-_.".contains(c))
}

/// The command that starts `program`, checked and set up the same way for `run` and
/// `spawn`: a bare program name, a folder that exists, the environment fixes above with
/// `env` on top, piped output, and stdin piped only when there's input to give it.
fn command_for(
    program: &str,
    args: &[String],
    cwd: &Path,
    has_input: bool,
    env: &HashMap<String, String>,
) -> Result<Command, String> {
    if !is_program_name(program) {
        return Err(format!(
            "\"{program}\" isn't a program name (use a bare name such as \"gh\", not a path)"
        ));
    }
    if !cwd.is_dir() {
        return Err(format!("{} isn't a folder", cwd.display()));
    }

    let mut command = Command::new(program);
    apply_host_env(&mut command);
    command
        .args(args)
        .current_dir(cwd)
        .envs(env) // added on top of Tinkr's own environment
        // With no input, the program sees an empty stdin, so it can't sit waiting for typing.
        .stdin(if has_input {
            Stdio::piped()
        } else {
            Stdio::null()
        })
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    // Without CREATE_NO_WINDOW, Windows flashes a console window for each run.
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000);
    }
    Ok(command)
}

/// What to tell the plugin when `program` couldn't be started.
fn start_error(program: &str, e: std::io::Error) -> String {
    match e.kind() {
        ErrorKind::NotFound => {
            format!("couldn't find \"{program}\" (is it installed and on your PATH?)")
        }
        _ => format!("couldn't start {program}: {e}"),
    }
}

/// Give the program its input on a thread of its own, then close its stdin.
///
/// Input is written, and both outputs are read, on their own threads. A pipe only holds
/// so much: if we did these one after another, we could be stuck writing while the
/// program is stuck printing, each waiting for the other.
fn feed_input(child: &mut Child, input: Option<String>) {
    // `take` moves the pipe out of `child`, so the thread can own it.
    if let (Some(input), Some(mut stdin)) = (input, child.stdin.take()) {
        // Dropping `stdin` when the thread ends closes it, which tells the program "that's all".
        // A write error just means the program stopped reading, so it's ignored.
        thread::spawn(move || {
            let _ = stdin.write_all(input.as_bytes());
        });
    }
}

fn run(
    program: &str,
    args: &[String],
    cwd: &Path,
    input: Option<String>,
    timeout: Duration,
    env: &HashMap<String, String>,
) -> Result<Finished, String> {
    let mut command = command_for(program, args, cwd, input.is_some(), env)?;
    let mut child = command.spawn().map_err(|e| start_error(program, e))?;
    feed_input(&mut child, input);
    // `take` moves the pipe out of `child`, so the thread can own it.
    let stdout = Capture::start(child.stdout.take().expect("stdout is piped"));
    let stderr = Capture::start(child.stderr.take().expect("stderr is piped"));

    // The standard library can't "wait with a time limit", so check every few milliseconds.
    let deadline = Instant::now() + timeout;
    let status = loop {
        if let Some(status) = child
            .try_wait()
            .map_err(|e| format!("lost track of {program}: {e}"))?
        {
            break status;
        }
        if Instant::now() >= deadline {
            let _ = child.kill();
            let _ = child.wait(); // lets the system forget the ended process
            return Err(format!(
                "{program} didn't finish within {} ms and was stopped",
                timeout.as_millis()
            ));
        }
        thread::sleep(Duration::from_millis(20));
    };

    let (stdout, cut_out) = stdout.finish();
    let (stderr, cut_err) = stderr.finish();
    Ok(Finished {
        code: status.code(),
        stdout,
        stderr,
        truncated: cut_out || cut_err,
    })
}

/// One output pipe being read on its own thread.
struct Capture {
    /// The bytes so far, and whether some were dropped. `Arc` lets the reading thread and
    /// this one share it; `Mutex` lets only one of them touch it at a time.
    output: Arc<Mutex<(Vec<u8>, bool)>>,
    /// Receives a message when the pipe is closed.
    done: mpsc::Receiver<()>,
}

impl Capture {
    fn start(mut pipe: impl Read + Send + 'static) -> Self {
        let output = Arc::new(Mutex::new((Vec::new(), false)));
        let shared = Arc::clone(&output); // a second handle to the same data, not a copy
        let (finished, done) = mpsc::channel();
        thread::spawn(move || {
            let mut chunk = [0u8; 8192];
            loop {
                match pipe.read(&mut chunk) {
                    Ok(0) | Err(_) => break, // closed
                    Ok(n) => {
                        // `unwrap`: locking only fails if a thread panicked while holding it.
                        let mut guard = shared.lock().unwrap();
                        let keep = n.min(MAX_OUTPUT - guard.0.len());
                        guard.0.extend_from_slice(&chunk[..keep]);
                        // Past the limit, keep reading (and dropping) so the program can finish.
                        guard.1 |= keep < n;
                    }
                }
            }
            let _ = finished.send(());
        });
        Capture { output, done }
    }

    /// The text, once the program has ended. A program can leave a background process
    /// holding the pipe open, so don't wait for it to close for more than a second.
    fn finish(self) -> (String, bool) {
        let _ = self.done.recv_timeout(Duration::from_secs(1));
        let guard = self.output.lock().unwrap();
        // "Lossy": bytes that aren't valid UTF-8 become the � character instead of an error.
        (String::from_utf8_lossy(&guard.0).into_owned(), guard.1)
    }
}

// ---------------------------------------------------------------------------------------
// Streaming programs: `api.programs.spawn` (since 3.0.0)
//
// A spawned program runs in the background. What it prints goes to the webview in
// batches over a `Channel` (as a terminal's output does, see pty.rs), then one message
// with how it ended. It can be stopped together with every program it started. Each one
// has these threads, which all end with it, so nothing runs while no program does:
//   - two readers, one per output pipe, handing what they read to
//   - a forwarder, which batches it and sends it to the webview;
//   - a waiter, which owns the process, waits for it to end and sends the exit;
//   - a tracker, which keeps the job's list of processes up to date (Linux and macOS)
//     and stops it when its time is up.
//
// Stopping the whole tree is the hard part. A program can start others that leave its
// process group and session (`setsid`, as Godot's workers do) and whose parent then ends,
// so the system hands them to PID 1: neither killing the process group nor walking the
// children at the end finds them. So, without making Tinkr a "subreaper" (which would
// change how every child of the app is collected):
//   - Linux and macOS: the program starts in a session of its own, and while it runs the
//     tracker looks at the process list every half second and remembers each process
//     that is its child, grandchild... or in its session or process groups, with the
//     time it started (to tell it from a later process given the same pid). On Linux,
//     every process also inherits `JOB_VAR`, so stopping finds the ones the tracker
//     missed by reading /proc/<pid>/environ. Stopping sends SIGTERM to all of them and
//     their groups, waits up to `GRACE`, then sends SIGKILL to what's left.
//   - Windows: the program goes in a Job Object, which everything it starts joins, and
//     stopping closes it ("kill on job close"). Windows has no SIGTERM for this, so it's
//     immediate.
// ---------------------------------------------------------------------------------------

/// The longest a spawned program may be given (`timeoutMs`): 24 hours.
const MAX_SPAWN_TIMEOUT: Duration = Duration::from_secs(24 * 60 * 60);
/// How long a stopped program and what it started get to end after SIGTERM, before SIGKILL.
pub const GRACE: Duration = Duration::from_secs(2);
/// How often the tracker looks for the programs a spawned one started.
#[cfg(unix)]
const TRACK_EVERY: Duration = Duration::from_millis(500);
/// Output is sent in batches: a batch goes once its oldest byte has waited `FLUSH_EVERY`,
/// or sooner once it holds `FLUSH_SIZE`, but never less than `MIN_GAP` after the last one.
/// While a batch holds `MAX_BATCH`, the forwarder stops taking output, the readers wait,
/// and the program's pipe fills up: a program printing more than about 12 MB a second is
/// slowed down rather than having its output dropped or flooding the webview.
const FLUSH_EVERY: Duration = Duration::from_millis(50);
const FLUSH_SIZE: usize = 64 * 1024;
const MIN_GAP: Duration = Duration::from_millis(20);
const MAX_BATCH: usize = 256 * 1024;
/// Which output a run of bytes in a batch came from (its first byte).
const STDOUT: u8 = 1;
const STDERR: u8 = 2;
/// The variable every process of a job inherits, with a value unique to the job.
const JOB_VAR: &str = "TINKR_PROGRAM_JOB";

/// Spawned programs still running, by id. Tauri keeps one and hands it to the commands.
/// `Arc` because the job's threads hold it too; it's freed when the last of them lets go.
#[derive(Default)]
pub struct ProgramJobs(Mutex<HashMap<u32, Arc<Job>>>);

/// Hands out job ids, from any thread without a lock (as pty.rs does for terminals).
static NEXT_JOB: AtomicU32 = AtomicU32::new(1);

/// What a job tells the webview (or a test).
enum Message {
    /// Batched output: runs of `[STDOUT or STDERR, length as 4 bytes little-endian, bytes]`.
    Output(Vec<u8>),
    /// How it ended. Always the last message.
    Exit(Exit),
}

/// Where a job's messages go. `Box<dyn Fn>` is "some function", decided at runtime: the
/// Tauri channel in the app, a plain list in the tests. `Send + Sync` lets any of the
/// job's threads call it.
type Sink = Box<dyn Fn(Message) + Send + Sync>;

/// How a spawned program ended, sent to JS as `{ code, signal, cancelled, timedOut }`.
#[derive(Serialize, Debug, Clone)]
#[serde(rename_all = "camelCase")]
struct Exit {
    /// The exit code; None (null) if a signal ended it.
    code: Option<i32>,
    /// Linux and macOS: the signal that ended it, e.g. "SIGTERM".
    signal: Option<String>,
    /// Stopped on purpose: `cancel`, its time running out, a page reload or Tinkr closing.
    cancelled: bool,
    timed_out: bool,
}

/// One spawned program. Shared (`Arc`) between the commands and the job's threads, so
/// everything that changes is behind a `Mutex` or is atomic.
struct Job {
    /// The process Tinkr started. Linux and macOS: also its session and process group id.
    pid: u32,
    /// `JOB_VAR`'s value for this job.
    #[cfg_attr(not(target_os = "linux"), allow(dead_code))]
    mark: String,
    /// Set before stopping it on purpose, so the exit message says so.
    cancelled: AtomicBool,
    timed_out: AtomicBool,
    /// The waiter has collected the process, so its pid may now be given to another one.
    #[cfg_attr(not(unix), allow(dead_code))]
    reaped: AtomicBool,
    /// Linux and macOS: every process found to belong to the job, by pid.
    #[cfg(unix)]
    known: Mutex<Known>,
    /// Windows: the Job Object holding it and everything it starts (None if making one failed).
    #[cfg(windows)]
    group: Mutex<Option<win32job::Job>>,
    /// Where messages go; None once the exit has been sent, so nothing comes after it.
    sink: Mutex<Option<Sink>>,
}

impl Job {
    /// Send a message, unless the exit has been sent already.
    fn send(&self, message: Message) {
        // `unwrap_or_else(into_inner)`: a lock is "poisoned" if a thread panicked while
        // holding it; what's inside is still usable, so use it rather than panic too.
        let sink = self.sink.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(sink) = sink.as_ref() {
            sink(message);
        }
    }

    /// Send the exit, the last message: `take` leaves None behind for anything later.
    fn finish(&self, exit: Exit) {
        let sink = self.sink.lock().unwrap_or_else(|e| e.into_inner()).take();
        if let Some(sink) = sink {
            sink(Message::Exit(exit));
        }
    }
}

/// What `program_spawn` returns to JS.
#[derive(Serialize)]
pub struct SpawnedProgram {
    id: u32,
    pid: u32,
}

/// JS: `invoke('program_spawn', { program, args, cwd, input, timeoutMs, env, onEvent })`.
/// Starts the program and returns at once; its output and then its exit arrive on
/// `on_event`. The webview has already checked the plugin may run it.
#[tauri::command]
#[allow(clippy::too_many_arguments)] // one per thing JS passes; a struct would only rename them
pub async fn program_spawn(
    app: AppHandle,
    program: String,
    args: Vec<String>,
    cwd: Option<String>,
    input: Option<String>,
    timeout_ms: Option<u64>,
    // Tinkr's own use, as for `run_program`; plugins can't set these.
    env: Option<HashMap<String, String>>,
    on_event: Channel<InvokeResponseBody>,
) -> Result<SpawnedProgram, String> {
    let request = SpawnRequest {
        program,
        args,
        cwd: folder_or_home(&app, cwd)?,
        input,
        timeout: timeout_ms.map(Duration::from_millis),
        env: env.unwrap_or_default(),
    };
    // Starting it is quick, but not instant (a first look at the process list), so it
    // goes to a thread that may block, as `run_program` does.
    tauri::async_runtime::spawn_blocking(move || {
        let id = NEXT_JOB.fetch_add(1, Ordering::Relaxed);
        let state = app.state::<ProgramJobs>();
        // Held until the job is in the list, so a program that ends at once can't be
        // taken out of the list (by `on_end` below) before it's in it.
        let mut jobs = state.0.lock().map_err(|e| e.to_string())?;
        let ending = app.clone(); // a second handle to the app, for the waiter thread to own
        let on_end = Box::new(move || {
            if let Ok(mut jobs) = ending.state::<ProgramJobs>().0.lock() {
                jobs.remove(&id);
            }
        });
        let job = spawn_job(id, request, channel_sink(on_event), on_end)?;
        let pid = job.pid;
        jobs.insert(id, job);
        Ok(SpawnedProgram { id, pid })
    })
    .await
    // The outer error means the thread itself failed; `?` passes it on, and what's left
    // is the closure's own Result.
    .map_err(|e| e.to_string())?
}

/// JS: `invoke('program_cancel', { id })`. Stops a spawned program and everything it
/// started, and returns once they've ended (or been killed after `GRACE`). The exit
/// message follows on its channel, with `cancelled: true`. An id that has already ended
/// is fine: there's nothing left to stop.
#[tauri::command]
pub async fn program_cancel(app: AppHandle, id: u32) -> Result<(), String> {
    // `cloned` copies the `Arc` (not the job), so the lock is let go at the end of this line.
    let job = app.state::<ProgramJobs>().0.lock().map_err(|e| e.to_string())?.get(&id).cloned();
    if let Some(job) = job {
        tauri::async_runtime::spawn_blocking(move || cancel(&job, GRACE))
            .await
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Stop every spawned program and what it started: when Tinkr closes, and when the
/// window starts loading a page (a reload), since nothing in a new page knows of them.
pub fn stop_all(app: &AppHandle, grace: Duration) {
    let jobs: Vec<Arc<Job>> = match app.state::<ProgramJobs>().0.lock() {
        Ok(jobs) => jobs.values().cloned().collect(),
        Err(_) => return,
    };
    // Each on a thread of its own, so their grace periods run at the same time.
    let stopping: Vec<_> = jobs.into_iter().map(|job| thread::spawn(move || cancel(&job, grace))).collect();
    for thread in stopping {
        let _ = thread.join();
    }
}

/// Messages for the webview: output as an `ArrayBuffer`, the exit as an object.
fn channel_sink(channel: Channel<InvokeResponseBody>) -> Sink {
    Box::new(move |message| {
        let body = match message {
            Message::Output(bytes) => InvokeResponseBody::Raw(bytes),
            Message::Exit(exit) => {
                InvokeResponseBody::Json(serde_json::to_string(&exit).unwrap_or_else(|_| "{}".into()))
            }
        };
        // An error means the page is gone; a reload stops the job anyway (`stop_all`).
        let _ = channel.send(body);
    })
}

/// What `spawn_job` starts.
struct SpawnRequest {
    program: String,
    args: Vec<String>,
    cwd: PathBuf,
    input: Option<String>,
    timeout: Option<Duration>,
    env: HashMap<String, String>,
}

/// Start a program as a job. `sink` gets its output and then its exit; `on_end` runs
/// once it has ended, just before the exit is sent.
fn spawn_job(
    id: u32,
    request: SpawnRequest,
    sink: Sink,
    on_end: Box<dyn FnOnce() + Send>,
) -> Result<Arc<Job>, String> {
    let mut command = command_for(&request.program, &request.args, &request.cwd, request.input.is_some(), &request.env)?;
    // Unique to this job, even across Tinkr restarts that reuse Tinkr's own pid.
    let started = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let mark = format!("{}.{started}.{id}", std::process::id());
    command.env(JOB_VAR, &mark);
    #[cfg(unix)]
    in_new_session(&mut command);

    let mut child = command.spawn().map_err(|e| start_error(&request.program, e))?;
    feed_input(&mut child, request.input);
    let job = Arc::new(Job {
        pid: child.id(),
        mark,
        cancelled: AtomicBool::new(false),
        timed_out: AtomicBool::new(false),
        reaped: AtomicBool::new(false),
        // Seen now, before anything can collect it, so its pid is certainly still its own.
        #[cfg(unix)]
        known: Mutex::new(first_known(child.id())),
        #[cfg(windows)]
        group: Mutex::new(job_object_for(&child)),
        sink: Mutex::new(Some(sink)),
    });

    // Readers -> forwarder. `sync_channel(8)` holds at most 8 reads: when the forwarder
    // stops taking them, the readers wait, and so does the program (see `MAX_BATCH`).
    let (pieces, from_readers) = mpsc::sync_channel::<Piece>(8);
    read_pipe(child.stdout.take().expect("stdout is piped"), STDOUT, pieces.clone());
    read_pipe(child.stderr.take().expect("stderr is piped"), STDERR, pieces);
    let (forwarded, all_forwarded) = mpsc::channel::<()>();
    // Each thread gets its own handle to the job (`Arc::clone` copies the pointer).
    let forwarder = Arc::clone(&job);
    thread::spawn(move || forward(&forwarder, from_readers, forwarded));

    let (exited, on_exit) = mpsc::channel::<()>();
    let deadline = request.timeout.map(|t| Instant::now() + t.min(MAX_SPAWN_TIMEOUT));
    let tracker = Arc::clone(&job);
    thread::spawn(move || track(&tracker, on_exit, deadline));

    let waiter = Arc::clone(&job);
    // `move`: the waiter owns `child`, so nothing else can wait for or collect it.
    thread::spawn(move || {
        let status = child.wait();
        waiter.reaped.store(true, Ordering::SeqCst);
        let _ = exited.send(()); // the tracker can stop
        // The rest of the output arrives when the pipes close. A process it left running
        // may hold them open, so don't wait more than a second for that.
        let _ = all_forwarded.recv_timeout(Duration::from_secs(1));
        on_end();
        #[cfg(windows)]
        let_go(&waiter);
        let (code, signal) = match &status {
            Ok(status) => (status.code(), signal_of(status)),
            Err(_) => (None, None),
        };
        waiter.finish(Exit {
            code,
            signal,
            cancelled: waiter.cancelled.load(Ordering::SeqCst),
            timed_out: waiter.timed_out.load(Ordering::SeqCst),
        });
    });
    Ok(job)
}

/// Stop a job on purpose.
fn cancel(job: &Job, grace: Duration) {
    job.cancelled.store(true, Ordering::SeqCst);
    stop_tree(job, grace);
}

/// The tracker thread: every `TRACK_EVERY` (Linux and macOS) bring the job's list of
/// processes up to date, and stop the job when its deadline passes. It returns as soon as
/// the waiter says the program ended. Windows has no list to keep, so there it only
/// waits for the deadline.
fn track(job: &Job, exited: mpsc::Receiver<()>, deadline: Option<Instant>) {
    loop {
        let left = deadline.map(|d| d.saturating_duration_since(Instant::now()));
        #[cfg(unix)]
        let wait = Some(left.map_or(TRACK_EVERY, |left| left.min(TRACK_EVERY)));
        #[cfg(not(unix))]
        let wait = left;
        // `recv_timeout` doubles as the sleep: a message (or the waiter being gone) means it ended.
        let woke = match wait {
            Some(wait) => exited.recv_timeout(wait),
            None => exited.recv().map_err(|_| RecvTimeoutError::Disconnected),
        };
        if !matches!(woke, Err(RecvTimeoutError::Timeout)) {
            return;
        }
        if deadline.is_some_and(|d| Instant::now() >= d) {
            job.timed_out.store(true, Ordering::SeqCst);
            cancel(job, GRACE);
            return;
        }
        #[cfg(unix)]
        refresh(job, false);
    }
}

/// What a reader hands the forwarder.
enum Piece {
    /// Bytes from `STDOUT` or `STDERR`.
    Out(u8, Vec<u8>),
    /// That pipe closed.
    Closed,
}

/// Read one output pipe on a thread of its own, handing what comes to the forwarder.
fn read_pipe(mut pipe: impl Read + Send + 'static, stream: u8, to: mpsc::SyncSender<Piece>) {
    thread::spawn(move || {
        let mut buffer = vec![0u8; 32 * 1024];
        let mut forwarding = true;
        loop {
            match pipe.read(&mut buffer) {
                Ok(0) => break, // closed
                Ok(n) => {
                    // Once nothing takes output (the job has ended and a process it left
                    // holds the pipe), keep reading, so that process isn't stuck writing.
                    if forwarding && to.send(Piece::Out(stream, buffer[..n].to_vec())).is_err() {
                        forwarding = false;
                    }
                }
                Err(e) if e.kind() == ErrorKind::Interrupted => continue, // try again
                Err(_) => break,
            }
        }
        let _ = to.send(Piece::Closed);
    });
}

/// The forwarder thread: batch what the readers hand over and send it (see `FLUSH_EVERY`).
/// Ends once both pipes have closed, after sending what's left; then tells the waiter.
fn forward(job: &Job, pieces: mpsc::Receiver<Piece>, finished: mpsc::Sender<()>) {
    let mut batch = Batch::default();
    let mut last_sent: Option<Instant> = None;
    let mut open = 2; // pipes not yet closed
    while open > 0 {
        let piece = match batch.due(last_sent) {
            // Nothing waiting: sleep until something comes. `ok()`: None if the readers are gone.
            None => pieces.recv().ok(),
            Some(due) => {
                let now = Instant::now();
                if now >= due || batch.len() >= MAX_BATCH {
                    // Time to send it; or it's full, and the readers wait until it's time.
                    if due > now {
                        thread::sleep(due - now);
                    }
                    job.send(Message::Output(batch.take()));
                    last_sent = Some(Instant::now());
                    continue;
                }
                match pieces.recv_timeout(due - now) {
                    Ok(piece) => Some(piece),
                    Err(RecvTimeoutError::Timeout) => continue, // sent at the top of the loop
                    Err(RecvTimeoutError::Disconnected) => None,
                }
            }
        };
        match piece {
            Some(Piece::Out(stream, bytes)) => batch.push(stream, &bytes, Instant::now()),
            Some(Piece::Closed) => open -= 1,
            None => break,
        }
    }
    if !batch.is_empty() {
        job.send(Message::Output(batch.take()));
    }
    let _ = finished.send(());
}

/// Output waiting to be sent: runs of `[stream, length (u32, little-endian), bytes]`.
/// Output from the same stream as the run before it makes that run longer, so a chatty
/// program's many small writes become one run.
#[derive(Default)]
struct Batch {
    bytes: Vec<u8>,
    /// The last run's stream, and where its first byte is in `bytes`.
    last: Option<(u8, usize)>,
    /// When the oldest byte waiting arrived.
    since: Option<Instant>,
}

impl Batch {
    fn push(&mut self, stream: u8, data: &[u8], now: Instant) {
        match self.last {
            Some((last, at)) if last == stream => {
                // The same stream: add the new length to the run's header.
                let header = at + 1..at + 5;
                let before = u32::from_le_bytes(self.bytes[header.clone()].try_into().expect("a header is 4 bytes"));
                let length = before + data.len() as u32;
                self.bytes[header].copy_from_slice(&length.to_le_bytes());
            }
            _ => {
                self.last = Some((stream, self.bytes.len()));
                self.bytes.push(stream);
                self.bytes.extend_from_slice(&(data.len() as u32).to_le_bytes());
            }
        }
        self.bytes.extend_from_slice(data);
        // `get_or_insert`: only the first push sets it.
        self.since.get_or_insert(now);
    }

    /// When the batch should be sent, given when the last one was; None if it's empty.
    fn due(&self, last_sent: Option<Instant>) -> Option<Instant> {
        let since = self.since?; // `?` on an Option: nothing waiting, return None
        let due = if self.bytes.len() >= FLUSH_SIZE { since } else { since + FLUSH_EVERY };
        Some(match last_sent {
            Some(last) => due.max(last + MIN_GAP),
            None => due,
        })
    }

    fn len(&self) -> usize {
        self.bytes.len()
    }

    fn is_empty(&self) -> bool {
        self.bytes.is_empty()
    }

    /// Hand over what's waiting and start again empty.
    fn take(&mut self) -> Vec<u8> {
        self.last = None;
        self.since = None;
        std::mem::take(&mut self.bytes)
    }
}

/// Linux and macOS: the signal that ended a program, by name.
#[cfg(unix)]
fn signal_of(status: &ExitStatus) -> Option<String> {
    use std::os::unix::process::ExitStatusExt;
    status.signal().map(signal_name)
}

#[cfg(not(unix))]
fn signal_of(_status: &ExitStatus) -> Option<String> {
    None
}

#[cfg(unix)]
fn signal_name(number: i32) -> String {
    let name = match number {
        libc::SIGHUP => "SIGHUP",
        libc::SIGINT => "SIGINT",
        libc::SIGQUIT => "SIGQUIT",
        libc::SIGILL => "SIGILL",
        libc::SIGABRT => "SIGABRT",
        libc::SIGBUS => "SIGBUS",
        libc::SIGFPE => "SIGFPE",
        libc::SIGKILL => "SIGKILL",
        libc::SIGSEGV => "SIGSEGV",
        libc::SIGPIPE => "SIGPIPE",
        libc::SIGALRM => "SIGALRM",
        libc::SIGTERM => "SIGTERM",
        _ => return format!("signal {number}"),
    };
    name.to_string()
}

// --- Linux and macOS: finding and stopping a job's processes ---------------------------

/// One process, as a look at the process list shows it.
#[cfg(unix)]
#[derive(Clone, Debug, PartialEq)]
struct Proc {
    pid: i32,
    /// Its parent's pid.
    ppid: i32,
    /// Its process group and session; 0 if not known (macOS doesn't say the session).
    pgid: i32,
    sid: i32,
    /// When it started, as the system says it. With the pid, this tells it apart from a
    /// later process that was given the same pid.
    start: String,
    /// It has ended but its parent hasn't collected it: it can't be signalled, and
    /// doesn't count as running.
    zombie: bool,
}

/// A job's processes, by pid.
#[cfg(unix)]
type Known = HashMap<i32, Proc>;

/// Tinkr's own ids, which a job must never be taken to include.
#[cfg(unix)]
#[derive(Clone, Copy)]
struct Own {
    pid: i32,
    pgid: i32,
    sid: i32,
}

#[cfg(unix)]
fn own_ids() -> Own {
    // SAFETY: these only read the calling process's own ids; they can't fail.
    unsafe { Own { pid: libc::getpid(), pgid: libc::getpgrp(), sid: libc::getsid(0) } }
}

/// Start the program in a session (and process group) of its own, whose ids are its pid.
#[cfg(unix)]
fn in_new_session(command: &mut Command) {
    use std::os::unix::process::CommandExt;
    // SAFETY: the closure runs in the new process between fork and exec, where only
    // "async-signal-safe" calls are allowed. setsid is one, and nothing here allocates.
    unsafe {
        command.pre_exec(|| {
            if libc::setsid() == -1 {
                return Err(std::io::Error::last_os_error());
            }
            Ok(())
        });
    }
}

/// The job's first process, as the process list shows it right after starting.
#[cfg(unix)]
fn first_known(pid: u32) -> Known {
    let pid = pid as i32;
    snapshot().into_iter().filter(|p| p.pid == pid).map(|p| (p.pid, p)).collect()
}

/// Bring `known` up to date with `now`, a fresh look at every process:
/// - forget the ones that have ended (their pid is gone, or belongs to a process that
///   started at another time);
/// - add each process that's a child of a known one, or in the same process group or
///   session as one, again and again until nothing new turns up (a grandchild whose
///   parent was only found this time).
///
/// Never Tinkr itself, PID 1, or Tinkr's own group or session.
#[cfg(unix)]
fn adopt(known: &mut Known, now: &[Proc], own: Own) {
    // `&Proc`: the map borrows from `now` rather than copying each process.
    let by_pid: HashMap<i32, &Proc> = now.iter().map(|p| (p.pid, p)).collect();
    known.retain(|pid, p| by_pid.get(pid).is_some_and(|q| q.start == p.start));
    // A process can change its group or session (setsid): keep what the system says now.
    for (pid, p) in known.iter_mut() {
        *p = by_pid[pid].clone();
    }
    loop {
        let groups: HashSet<i32> = known.values().map(|p| p.pgid).filter(|&g| g > 1 && g != own.pgid).collect();
        let sessions: HashSet<i32> = known.values().map(|p| p.sid).filter(|&s| s > 1 && s != own.sid).collect();
        let found: Vec<Proc> = now
            .iter()
            .filter(|p| p.pid > 1 && p.pid != own.pid && !known.contains_key(&p.pid))
            .filter(|p| known.contains_key(&p.ppid) || groups.contains(&p.pgid) || sessions.contains(&p.sid))
            .cloned()
            .collect();
        if found.is_empty() {
            break;
        }
        for p in found {
            known.insert(p.pid, p);
        }
    }
}

/// Look at the processes now and bring the job's list up to date (`adopt`). With
/// `by_mark`, also add the processes that inherited the job's `JOB_VAR` (Linux), which
/// finds those whose parent ended before a look saw them. Returns the job's processes
/// that are still running.
#[cfg(unix)]
fn refresh(job: &Job, by_mark: bool) -> Vec<Proc> {
    let now = snapshot();
    let own = own_ids();
    let mut known = job.known.lock().unwrap_or_else(|e| e.into_inner());
    if by_mark {
        for p in marked(&job.mark, &now) {
            if p.pid > 1 && p.pid != own.pid {
                // `entry().or_insert`: add it unless it's there already.
                known.entry(p.pid).or_insert(p);
            }
        }
    }
    adopt(&mut known, &now, own);
    known.values().filter(|p| !p.zombie).cloned().collect()
}

/// Stop the job's processes: SIGTERM to each and to their process groups, up to `grace`
/// for them to end, then SIGKILL to whatever is left (a few times, in case something
/// started a process meanwhile).
#[cfg(unix)]
fn stop_tree(job: &Job, grace: Duration) {
    let own = own_ids();
    let running = refresh(job, true);
    signal_all(job, &running, libc::SIGTERM, own);
    let deadline = Instant::now() + grace;
    loop {
        let reaped = job.reaped.load(Ordering::SeqCst);
        if Instant::now() >= deadline || (reaped && refresh(job, false).is_empty()) {
            break;
        }
        thread::sleep(Duration::from_millis(100));
    }
    for _ in 0..3 {
        let left = refresh(job, true);
        if left.is_empty() && job.reaped.load(Ordering::SeqCst) {
            break;
        }
        signal_all(job, &left, libc::SIGKILL, own);
        thread::sleep(Duration::from_millis(50));
    }
}

/// Send `signal` to each process in `procs` and to each of their process groups.
#[cfg(unix)]
fn signal_all(job: &Job, procs: &[Proc], signal: i32, own: Own) {
    let mut groups = HashSet::new();
    // The job's own group (its id is the first process's pid), even if the process list
    // couldn't be read. Only while the waiter hasn't collected that process: until then
    // its pid, and so the group's id, can't belong to anything else.
    let first = job.pid as i32;
    if !job.reaped.load(Ordering::SeqCst) && first > 1 && first != own.pgid {
        groups.insert(first);
    }
    for p in procs {
        if p.pid > 1 && p.pid != own.pid {
            send_signal(p.pid, signal);
        }
        if p.pgid > 1 && p.pgid != own.pgid {
            groups.insert(p.pgid);
        }
    }
    for group in groups {
        send_signal(-group, signal); // a negative pid means "every process in that group"
    }
}

#[cfg(unix)]
fn send_signal(target: i32, signal: i32) {
    // SAFETY: kill only sends a signal. A process that has already ended is an error
    // (ESRCH), which is fine to ignore.
    unsafe {
        libc::kill(target, signal);
    }
}

/// Every process, from /proc. Each /proc/<pid>/stat is one line (see `parse_stat`).
#[cfg(target_os = "linux")]
fn snapshot() -> Vec<Proc> {
    let Ok(entries) = std::fs::read_dir("/proc") else { return Vec::new() };
    entries
        .flatten() // skip entries that couldn't be read
        .filter_map(|entry| {
            // Only the numbered folders are processes. `?` skips the rest (None).
            let pid: i32 = entry.file_name().to_str()?.parse().ok()?;
            let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).ok()?;
            parse_stat(pid, &stat)
        })
        .collect()
}

/// One /proc/<pid>/stat line: "pid (name) state ppid pgrp session ... starttime ...".
/// The name can hold spaces and ")", so fields are counted from the last ")".
#[cfg(all(unix, any(target_os = "linux", test)))]
fn parse_stat(pid: i32, stat: &str) -> Option<Proc> {
    let rest = &stat[stat.rfind(')')? + 1..];
    let fields: Vec<&str> = rest.split_whitespace().collect();
    // fields[0] is field 3 of `man 5 proc` (state), so field n is fields[n - 3].
    Some(Proc {
        pid,
        ppid: fields.get(1)?.parse().ok()?,
        pgid: fields.get(2)?.parse().ok()?,
        sid: fields.get(3)?.parse().ok()?,
        start: fields.get(19)?.to_string(), // field 22, starttime
        zombie: *fields.first()? == "Z",
    })
}

/// The processes in `now` that inherited the job's `JOB_VAR`, read from
/// /proc/<pid>/environ (only another user's processes can't be read, and those can't be
/// the job's). The variables are separated by NUL bytes.
#[cfg(target_os = "linux")]
fn marked(mark: &str, now: &[Proc]) -> Vec<Proc> {
    let wanted = format!("{JOB_VAR}={mark}");
    now.iter()
        .filter(|p| !p.zombie)
        .filter(|p| {
            std::fs::read(format!("/proc/{}/environ", p.pid))
                .is_ok_and(|env| env.split(|&b| b == 0).any(|entry| entry == wanted.as_bytes()))
        })
        .cloned()
        .collect()
}

/// macOS has no /proc: `ps` lists the processes instead, and there's no reading another
/// process's variables, so a process whose parent ended before a look saw it, and that
/// left the job's session and groups, isn't found.
#[cfg(all(unix, not(target_os = "linux")))]
fn marked(_mark: &str, _now: &[Proc]) -> Vec<Proc> {
    Vec::new()
}

#[cfg(target_os = "macos")]
fn snapshot() -> Vec<Proc> {
    let output = Command::new("/bin/ps")
        .args(["-A", "-o", "pid=,ppid=,pgid=,stat=,lstart="])
        .env("LC_ALL", "C") // the same date format every time
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output();
    match output {
        Ok(output) => parse_ps(&String::from_utf8_lossy(&output.stdout)),
        Err(_) => Vec::new(),
    }
}

/// Other Unix systems (Tinkr isn't built for them): no list, so only the job's own
/// process group is signalled.
#[cfg(all(unix, not(any(target_os = "linux", target_os = "macos"))))]
fn snapshot() -> Vec<Proc> {
    Vec::new()
}

/// `ps -A -o pid=,ppid=,pgid=,stat=,lstart=` lines, e.g.
/// "  412     1   412 Ss   Sat Dec 12 14:53:40 2026": the start time is the rest of the line.
#[cfg(all(unix, any(target_os = "macos", test)))]
fn parse_ps(text: &str) -> Vec<Proc> {
    text.lines()
        .filter_map(|line| {
            let mut parts = line.split_whitespace();
            let pid = parts.next()?.parse().ok()?;
            let ppid = parts.next()?.parse().ok()?;
            let pgid = parts.next()?.parse().ok()?;
            let stat = parts.next()?;
            let start = parts.collect::<Vec<_>>().join(" ");
            (!start.is_empty()).then(|| Proc { pid, ppid, pgid, sid: 0, start, zombie: stat.starts_with('Z') })
        })
        .collect()
}

// --- Windows: a Job Object per spawned program -----------------------------------------

/// Put the program in a new Job Object that ends everything in it when its last handle
/// closes. What the program starts joins it automatically. (sidecar.rs does the same for
/// the sidecar, with one Job Object for the app's lifetime.) The program has already
/// started, so something it starts in the first instant could escape; in practice a
/// program needs longer than that to get going.
#[cfg(windows)]
fn job_object_for(child: &Child) -> Option<win32job::Job> {
    use std::os::windows::io::AsRawHandle;
    // Written out in full: `Job` alone is this file's own job type.
    let mut info = win32job::ExtendedLimitInfo::new();
    info.limit_kill_on_job_close();
    // `.ok()?` turns a failure into None (after logging it), and returns it.
    let group = win32job::Job::create_with_limit_info(&info)
        .map_err(|e| eprintln!("[tinkr] could not create a job object: {e:?}"))
        .ok()?;
    group
        .assign_process(child.as_raw_handle() as isize)
        .map_err(|e| eprintln!("[tinkr] could not add a program to its job object: {e:?}"))
        .ok()?;
    Some(group)
}

/// Windows: close the Job Object, which ends every process in it at once. Without one
/// (making it failed), `taskkill /T` ends the program and the children it can find by
/// parent, which misses those whose parent has already ended.
#[cfg(windows)]
fn stop_tree(job: &Job, _grace: Duration) {
    // `take` moves the Job Object out, leaving None; dropping it closes its handle.
    let group = job.group.lock().unwrap_or_else(|e| e.into_inner()).take();
    if group.is_some() {
        drop(group);
        return;
    }
    use std::os::windows::process::CommandExt;
    let _ = Command::new("taskkill")
        .args(["/T", "/F", "/PID", &job.pid.to_string()])
        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status();
}

/// Windows: the program ended by itself. Let what it left running carry on, as on Linux
/// and macOS: clear "kill on job close" before the handle closes.
#[cfg(windows)]
fn let_go(job: &Job) {
    if let Some(group) = job.group.lock().unwrap_or_else(|e| e.into_inner()).take() {
        let _ = group.set_extended_limit_info(&win32job::ExtendedLimitInfo::new());
    } // `group` is dropped here, closing the handle
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Run a line in the platform's shell, only to have a program every test machine has.
    fn shell(line: &str, input: Option<&str>, timeout: Duration) -> Result<Finished, String> {
        let (program, flag) = if cfg!(windows) {
            ("cmd", "/C")
        } else {
            ("sh", "-c")
        };
        let args = [flag.to_string(), line.to_string()];
        run(
            program,
            &args,
            &std::env::temp_dir(),
            input.map(String::from),
            timeout,
            &HashMap::new(),
        )
    }

    const LONG: Duration = Duration::from_secs(20);

    #[test]
    fn returns_output_and_exit_code() {
        let r = shell("echo out&& echo err 1>&2&& exit 3", None, LONG).unwrap();
        assert_eq!(r.code, Some(3));
        assert_eq!(r.stdout.trim(), "out");
        assert_eq!(r.stderr.trim(), "err");
        assert!(!r.truncated);
    }

    #[test]
    fn adds_environment_variables() {
        let (program, flag, line) = if cfg!(windows) {
            ("cmd", "/C", "echo %TINKR_TEST%")
        } else {
            ("sh", "-c", "echo $TINKR_TEST")
        };
        let args = [flag.to_string(), line.to_string()];
        let env = HashMap::from([("TINKR_TEST".to_string(), "set".to_string())]);
        let r = run(program, &args, &std::env::temp_dir(), None, LONG, &env).unwrap();
        assert_eq!(r.stdout.trim(), "set");
    }

    #[test]
    fn passes_input_to_the_program() {
        // `sort` reads all of stdin and prints it back (one line is already sorted).
        let r = shell("sort", Some("hello\n"), LONG).unwrap();
        assert_eq!(r.stdout.trim(), "hello");
    }

    #[test]
    fn stops_a_program_that_takes_too_long() {
        let sleep = if cfg!(windows) {
            "ping -n 6 127.0.0.1"
        } else {
            "sleep 5"
        };
        let started = Instant::now();
        let error = shell(sleep, None, Duration::from_millis(200))
            .err()
            .unwrap();
        assert!(error.contains("didn't finish"), "{error}");
        assert!(started.elapsed() < Duration::from_secs(4));
    }

    #[test]
    fn refuses_paths_and_reports_missing_programs() {
        let here = std::env::temp_dir();
        for name in ["", "./gh", "..", "C:\\gh.exe", "/bin/sh", "a b"] {
            let error = run(name, &[], &here, None, LONG, &HashMap::new())
                .err()
                .unwrap();
            assert!(error.contains("isn't a program name"), "{name}: {error}");
        }
        let none = HashMap::new();
        let error = run("tinkr-no-such-program", &[], &here, None, LONG, &none)
            .err()
            .unwrap();
        assert!(error.contains("couldn't find"), "{error}");
        let missing = here.join("tinkr-no-such-folder");
        let error = run("cargo", &[], &missing, None, LONG, &none)
            .err()
            .unwrap();
        assert!(error.contains("isn't a folder"), "{error}");
    }

    /// Made-up variables, as (name, value) pairs of owned Strings.
    fn vars(list: &[(&str, &str)]) -> impl Iterator<Item = (String, String)> {
        list.iter()
            .map(|(name, value)| (name.to_string(), value.to_string()))
            // `collect` then `into_iter`: the iterator owns its Strings and doesn't borrow `list`.
            .collect::<Vec<_>>()
            .into_iter()
    }

    /// What `appimage_fixes` says for one variable: None = unchanged, Some(None) = removed.
    fn fix_for<'a>(fixes: &'a [EnvFix], name: &str) -> Option<&'a Option<String>> {
        fixes.iter().find(|(n, _)| n == name).map(|(_, value)| value)
    }

    #[test]
    fn appimage_paths_are_taken_out_and_the_rest_kept() {
        let app = "/tmp/.mount_Tinkr_abc";
        let fixes = appimage_fixes(
            app,
            vars(&[
                ("PATH", "/tmp/.mount_Tinkr_abc/usr/bin/:/tmp/.mount_Tinkr_abc/bin/:/usr/local/bin:/usr/bin"),
                ("LD_LIBRARY_PATH", "/tmp/.mount_Tinkr_abc/usr/lib/:/opt/mine/lib"),
                ("PYTHONHOME", "/tmp/.mount_Tinkr_abc/usr/"),
                ("GTK_DATA_PREFIX", "/tmp/.mount_Tinkr_abc"),
                ("GSETTINGS_SCHEMA_DIR", "/tmp/.mount_Tinkr_abc//usr/share/glib-2.0/schemas"),
                ("XDG_DATA_DIRS", "/tmp/.mount_Tinkr_abc/usr/share:/usr/share:/usr/local/share:/usr/share"),
                ("HOME", "/home/me"),
            ]),
        );
        assert_eq!(fix_for(&fixes, "PATH"), Some(&Some("/usr/local/bin:/usr/bin".to_string())));
        assert_eq!(fix_for(&fixes, "LD_LIBRARY_PATH"), Some(&Some("/opt/mine/lib".to_string())));
        assert_eq!(fix_for(&fixes, "PYTHONHOME"), Some(&None));
        assert_eq!(fix_for(&fixes, "GTK_DATA_PREFIX"), Some(&None));
        assert_eq!(fix_for(&fixes, "GSETTINGS_SCHEMA_DIR"), Some(&None));
        assert_eq!(fix_for(&fixes, "XDG_DATA_DIRS"), Some(&Some("/usr/share:/usr/local/share".to_string())));
        assert_eq!(fix_for(&fixes, "HOME"), None);
    }

    #[test]
    fn appimage_runtime_variables_and_forced_theme_are_removed() {
        let fixes = appimage_fixes(
            "/tmp/.mount_x/",
            vars(&[
                ("APPDIR", "/tmp/.mount_x"),
                ("APPIMAGE", "/home/me/Tinkr.AppImage"),
                ("OWD", "/home/me"),
                ("GTK_THEME", "Adwaita:dark"),
            ]),
        );
        for name in ["APPDIR", "APPIMAGE", "OWD", "GTK_THEME"] {
            assert_eq!(fix_for(&fixes, name), Some(&None), "{name}");
        }
        // A theme the user chose isn't the start-up script's, so it stays.
        let mine = appimage_fixes("/tmp/.mount_x", vars(&[("GTK_THEME", "Breeze-Dark")]));
        assert!(mine.is_empty());
    }

    #[test]
    fn appimage_folder_must_match_whole_names() {
        // "/tmp/.mount_x2" only starts with the same letters as "/tmp/.mount_x": it stays.
        let fixes = appimage_fixes("/tmp/.mount_x", vars(&[("PATH", "/tmp/.mount_x2/bin:/tmp/.mount_x/bin")]));
        assert_eq!(fix_for(&fixes, "PATH"), Some(&Some("/tmp/.mount_x2/bin".to_string())));
        // An APPDIR that could match everything changes nothing.
        assert!(appimage_fixes("/", vars(&[("PATH", "/usr/bin")])).is_empty());
        assert!(appimage_fixes("relative", vars(&[("PATH", "relative/bin")])).is_empty());
    }

    #[test]
    fn login_path_goes_first_without_repeats() {
        assert_eq!(merge_paths("/opt/homebrew/bin:/usr/bin", "/usr/bin:/bin:"), "/opt/homebrew/bin:/usr/bin:/bin");
    }

    /// Runs the real shells this machine has (macOS has zsh; Linux machines have sh).
    #[cfg(unix)]
    #[test]
    fn a_login_shell_says_its_path() {
        for shell in ["/bin/sh", "/bin/zsh", "/usr/bin/zsh", "/usr/bin/fish"] {
            if !Path::new(shell).exists() {
                continue;
            }
            let path = login_shell_path(shell).unwrap_or_else(|| panic!("{shell} gave no PATH"));
            assert!(path.split(':').any(|p| p == "/usr/bin" || p == "/bin"), "{shell}: {path}");
            assert!(!path.contains(PATH_MARK), "{shell}: {path}");
        }
        assert_eq!(login_shell_path("/no/such/shell"), None);
    }

    // --- Streaming programs ----------------------------------------------------------

    /// A batch's runs as (stream, text) pairs, the way the webview reads them.
    fn runs(bytes: &[u8]) -> Vec<(u8, String)> {
        let mut out = Vec::new();
        let mut at = 0;
        while at + 5 <= bytes.len() {
            let length = u32::from_le_bytes(bytes[at + 1..at + 5].try_into().unwrap()) as usize;
            out.push((bytes[at], String::from_utf8_lossy(&bytes[at + 5..at + 5 + length]).into_owned()));
            at += 5 + length;
        }
        out
    }

    #[test]
    fn a_batch_joins_runs_from_the_same_stream_and_keeps_the_order() {
        let mut batch = Batch::default();
        let t = Instant::now();
        batch.push(STDOUT, b"ab", t);
        batch.push(STDOUT, b"cd", t);
        batch.push(STDERR, b"x", t);
        batch.push(STDOUT, b"e", t);
        assert_eq!(runs(&batch.take()), [(STDOUT, "abcd".into()), (STDERR, "x".into()), (STDOUT, "e".into())]);
        assert!(batch.is_empty());
        assert_eq!(batch.due(None), None);
    }

    #[test]
    fn a_batch_waits_a_little_unless_it_is_big_but_never_comes_too_soon_after_the_last() {
        let t = Instant::now();
        let mut small = Batch::default();
        small.push(STDOUT, b"line\n", t);
        assert_eq!(small.due(None), Some(t + FLUSH_EVERY));
        let mut big = Batch::default();
        big.push(STDOUT, &vec![b'x'; FLUSH_SIZE], t);
        assert_eq!(big.due(None), Some(t));
        // Just after one was sent, even a big one waits for MIN_GAP.
        assert_eq!(big.due(Some(t)), Some(t + MIN_GAP));
    }

    /// Start `line` in sh as a job; its messages arrive on the receiver.
    fn sh_job(line: &str, timeout: Option<Duration>) -> (Arc<Job>, mpsc::Receiver<Message>) {
        let (to_test, messages) = mpsc::channel();
        // A Sender is `Send` but may not be shared between threads, so the sink locks it.
        let to_test = Mutex::new(to_test);
        let sink: Sink = Box::new(move |message| {
            let _ = to_test.lock().unwrap().send(message);
        });
        let (program, flag) = if cfg!(windows) { ("cmd", "/C") } else { ("sh", "-c") };
        let request = SpawnRequest {
            program: program.into(),
            args: vec![flag.into(), line.into()],
            cwd: std::env::temp_dir(),
            input: None,
            timeout,
            env: HashMap::new(),
        };
        let job = spawn_job(NEXT_JOB.fetch_add(1, Ordering::Relaxed), request, sink, Box::new(|| {})).unwrap();
        (job, messages)
    }

    /// What a job printed, (stdout, stderr), and how it ended. Fails if the exit isn't last.
    fn until_exit(messages: &mpsc::Receiver<Message>) -> (String, String, Exit) {
        let (mut out, mut err) = (String::new(), String::new());
        loop {
            match messages.recv_timeout(LONG).expect("the job ends") {
                Message::Output(bytes) => {
                    for (stream, text) in runs(&bytes) {
                        if stream == STDOUT { out.push_str(&text) } else { err.push_str(&text) }
                    }
                }
                Message::Exit(exit) => {
                    assert!(messages.recv_timeout(Duration::from_millis(300)).is_err(), "nothing comes after the exit");
                    return (out, err, exit);
                }
            }
        }
    }

    #[test]
    fn a_spawned_program_streams_its_output_then_its_exit() {
        let (_job, messages) = sh_job("echo out&& echo err 1>&2&& exit 3", None);
        let (out, err, exit) = until_exit(&messages);
        assert_eq!((out.trim(), err.trim()), ("out", "err"));
        assert_eq!(exit.code, Some(3));
        assert!(!exit.cancelled && !exit.timed_out);
    }

    #[test]
    fn a_spawned_program_is_stopped_when_its_time_is_up() {
        let sleep = if cfg!(windows) { "ping -n 30 127.0.0.1" } else { "sleep 30" };
        let started = Instant::now();
        let (_job, messages) = sh_job(sleep, Some(Duration::from_millis(300)));
        let (_, _, exit) = until_exit(&messages);
        assert!(exit.timed_out && exit.cancelled, "{exit:?}");
        assert!(started.elapsed() < Duration::from_secs(10));
    }

    #[cfg(unix)]
    #[test]
    fn signals_have_names() {
        assert_eq!(signal_name(libc::SIGTERM), "SIGTERM");
        assert_eq!(signal_name(libc::SIGKILL), "SIGKILL");
        assert_eq!(signal_name(77), "signal 77");
    }

    #[cfg(unix)]
    fn proc(pid: i32, ppid: i32, pgid: i32, sid: i32) -> Proc {
        Proc { pid, ppid, pgid, sid, start: format!("t{pid}"), zombie: false }
    }

    #[cfg(unix)]
    #[test]
    fn a_job_takes_in_children_grandchildren_and_its_sessions_but_nothing_else() {
        let own = Own { pid: 50, pgid: 50, sid: 40 };
        let now = vec![
            proc(1, 0, 1, 1),
            proc(40, 1, 40, 40),     // the terminal Tinkr was started from
            proc(50, 40, 50, 40),    // Tinkr
            proc(51, 50, 50, 40),    // another of Tinkr's children, in Tinkr's group
            proc(100, 50, 100, 100), // the job's program, in its own session
            proc(101, 100, 100, 100),
            proc(102, 101, 102, 102), // left the session (setsid)
            proc(103, 1, 100, 100),   // its parent ended, but it's still in the job's session
            proc(105, 102, 102, 102), // a child of the one that left
            proc(104, 1, 104, 104),   // unrelated
        ];
        let mut known = Known::from([(100, proc(100, 50, 100, 100))]);
        adopt(&mut known, &now, own);
        let mut pids: Vec<i32> = known.keys().copied().collect();
        pids.sort();
        assert_eq!(pids, [100, 101, 102, 103, 105]);

        // 102 is still known after its parent ends; 101's pid now belongs to a newer
        // process, which isn't the job's.
        let later = vec![proc(1, 0, 1, 1), proc(50, 40, 50, 40), Proc { start: "later".into(), ..proc(101, 50, 50, 40) }, proc(102, 1, 102, 102)];
        adopt(&mut known, &later, own);
        let mut pids: Vec<i32> = known.keys().copied().collect();
        pids.sort();
        assert_eq!(pids, [102]);
    }

    #[cfg(unix)]
    #[test]
    fn stat_lines_are_read_from_the_last_parenthesis() {
        let line = "1234 (we) ird (name)) Z 1 1230 1229 0 -1 4194560 104 0 0 0 0 0 0 0 20 0 1 0 98765 4 5";
        assert_eq!(parse_stat(1234, line), Some(Proc { pid: 1234, ppid: 1, pgid: 1230, sid: 1229, start: "98765".into(), zombie: true }));
        assert_eq!(parse_stat(1, "1 (short) S 0"), None);
    }

    #[cfg(unix)]
    #[test]
    fn ps_lines_keep_the_whole_start_time() {
        let text = "  412     1   412 Ss   Sat Dec 12 14:53:40 2026\n  413   412   412 Z+   Sat Dec 12 14:53:41 2026\nnonsense\n";
        let procs = parse_ps(text);
        assert_eq!(procs.len(), 2);
        assert_eq!(procs[0], Proc { pid: 412, ppid: 1, pgid: 412, sid: 0, start: "Sat Dec 12 14:53:40 2026".into(), zombie: false });
        assert!(procs[1].zombie);
    }

    /// The same `ps` command macOS runs, here: it must find this test's own process.
    #[cfg(unix)]
    #[test]
    fn ps_output_from_this_machine_parses() {
        let output = Command::new("ps").args(["-A", "-o", "pid=,ppid=,pgid=,stat=,lstart="]).env("LC_ALL", "C").output().unwrap();
        let procs = parse_ps(&String::from_utf8_lossy(&output.stdout));
        assert!(procs.iter().any(|p| p.pid == std::process::id() as i32), "{} processes", procs.len());
    }

    /// Is `pid` a running process that started at `start`? (Ended, collected by its new
    /// parent, or a newer process with the same pid all count as no.)
    #[cfg(target_os = "linux")]
    fn running(pid: i32, start: &str) -> bool {
        std::fs::read_to_string(format!("/proc/{pid}/stat"))
            .ok()
            .and_then(|stat| parse_stat(pid, &stat))
            .is_some_and(|p| p.start == start && !p.zombie)
    }

    /// The pid a job's first line of output names, and when that process started.
    #[cfg(target_os = "linux")]
    fn printed_pid(messages: &mpsc::Receiver<Message>) -> (i32, String) {
        let deadline = Instant::now() + LONG;
        let mut out = String::new();
        while !out.contains('\n') {
            let wait = deadline.saturating_duration_since(Instant::now());
            match messages.recv_timeout(wait).expect("a pid is printed") {
                Message::Output(bytes) => out.extend(runs(&bytes).into_iter().map(|(_, text)| text)),
                Message::Exit(exit) => panic!("ended before printing a pid: {exit:?}"),
            }
        }
        let pid: i32 = out.lines().next().unwrap().trim().parse().unwrap();
        let stat = std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap();
        (pid, parse_stat(pid, &stat).unwrap().start)
    }

    /// The case Godot's workers made: a program left the job's session, so killing the
    /// job's process group misses it.
    #[cfg(target_os = "linux")]
    #[test]
    fn cancel_stops_a_grandchild_that_started_its_own_session() {
        // `setsid sleep` in the background: not a group leader, so setsid doesn't fork,
        // and `$!` is the sleep's own pid.
        let (job, messages) = sh_job("setsid sleep 300 & echo $!; wait", None);
        let (pid, start) = printed_pid(&messages);
        assert!(running(pid, &start));
        let stat = parse_stat(pid, &std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap()).unwrap();
        assert_eq!(stat.sid, pid, "the grandchild has a session of its own");
        assert_ne!(stat.pgid, job.pid as i32, "and isn't in the job's process group");
        // The tracker takes it in as the program's child within a look or two.
        let deadline = Instant::now() + TRACK_EVERY * 4;
        while !job.known.lock().unwrap().contains_key(&pid) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        assert!(job.known.lock().unwrap().contains_key(&pid), "the tracker found the grandchild");

        let started = Instant::now();
        cancel(&job, GRACE);
        let (_, _, exit) = until_exit(&messages);
        assert!(exit.cancelled, "{exit:?}");
        assert!(!running(pid, &start), "the grandchild was stopped");
        // sleep ends at SIGTERM, so the grace period isn't used up.
        assert!(started.elapsed() < GRACE, "{:?}", started.elapsed());
    }

    /// The harder case: the grandchild started its own session and its parent ended at
    /// once, so it was handed to PID 1 (or a subreaper) before the tracker could see it
    /// as anybody's child. It's found by the variable it inherited.
    #[cfg(target_os = "linux")]
    #[test]
    fn cancel_stops_a_grandchild_that_was_handed_to_pid_1() {
        let (job, messages) = sh_job(r#"setsid -f sh -c 'echo $$; exec sleep 300'; exec sleep 300"#, None);
        let (pid, start) = printed_pid(&messages);
        let stat = parse_stat(pid, &std::fs::read_to_string(format!("/proc/{pid}/stat")).unwrap()).unwrap();
        assert_ne!(stat.ppid, job.pid as i32, "its parent has ended");
        assert_eq!(stat.sid, pid, "it has a session of its own");
        // Forget anything the tracker may have seen, as if it never looked in time.
        job.known.lock().unwrap().retain(|&p, _| p == job.pid as i32);
        assert!(marked(&job.mark, &snapshot()).iter().any(|p| p.pid == pid), "found by its variable");

        cancel(&job, GRACE);
        let (_, _, exit) = until_exit(&messages);
        assert!(exit.cancelled, "{exit:?}");
        // Its new parent collects it; give that a moment.
        let deadline = Instant::now() + Duration::from_secs(2);
        while running(pid, &start) && Instant::now() < deadline {
            thread::sleep(Duration::from_millis(20));
        }
        assert!(!running(pid, &start), "the re-parented grandchild was stopped");
    }

    /// A program that ignores SIGTERM is killed after the grace period.
    #[cfg(target_os = "linux")]
    #[test]
    fn cancel_kills_what_ignores_sigterm() {
        let (job, messages) = sh_job("trap '' TERM; echo $$; while :; do sleep 0.05; done", None);
        let (pid, start) = printed_pid(&messages);
        let started = Instant::now();
        cancel(&job, Duration::from_millis(300));
        let (_, _, exit) = until_exit(&messages);
        assert_eq!(exit.signal.as_deref(), Some("SIGKILL"), "{exit:?}");
        assert!(!running(pid, &start));
        assert!(started.elapsed() >= Duration::from_millis(300));
    }
}
