//! Running a program for a plugin and returning what it printed (SPEC.md Rust core
//! module 5, host API): `api.programs.run('gh', ['api', 'user'])` ends up here.
//!
//! Unlike the terminal (pty.rs), there's no shell and no screen: the program is started
//! directly with a list of arguments, so nothing in an argument is ever read as shell
//! syntax, and its output comes back as text. Which plugin may run which program is
//! decided in the webview (src/plugins/host.ts), like the other plugin permissions.

use std::collections::HashMap;
use std::io::{ErrorKind, Read, Write};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::{Arc, Mutex, mpsc};
use std::thread;
use std::time::{Duration, Instant};

use serde::Serialize;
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
    let cwd = match cwd {
        Some(dir) => PathBuf::from(dir),
        // `?` returns early with the error; `map_err` first turns it into a String.
        None => app.path().home_dir().map_err(|e| e.to_string())?,
    };
    let timeout = Duration::from_millis(timeout_ms).min(MAX_TIMEOUT);
    // `move` hands the closure ownership of these values, because it outlives this function's frame.
    let env = env.unwrap_or_default(); // no variables given = an empty map
    tauri::async_runtime::spawn_blocking(move || run(&program, &args, &cwd, input, timeout, &env))
        .await
        // The outer error means the thread itself failed; `?` passes it on, and what's
        // left is `run`'s own Result.
        .map_err(|e| e.to_string())?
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

fn run(
    program: &str,
    args: &[String],
    cwd: &Path,
    input: Option<String>,
    timeout: Duration,
    env: &HashMap<String, String>,
) -> Result<Finished, String> {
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
        .stdin(if input.is_some() {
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

    let mut child = command.spawn().map_err(|e| match e.kind() {
        ErrorKind::NotFound => {
            format!("couldn't find \"{program}\" (is it installed and on your PATH?)")
        }
        _ => format!("couldn't start {program}: {e}"),
    })?;

    // Input is written, and both outputs are read, on their own threads. A pipe only
    // holds so much: if we did these one after another, we could be stuck writing while
    // the program is stuck printing, each waiting for the other.
    if let (Some(input), Some(mut stdin)) = (input, child.stdin.take()) {
        // Dropping `stdin` when the thread ends closes it, which tells the program "that's all".
        // A write error just means the program stopped reading, so it's ignored.
        thread::spawn(move || {
            let _ = stdin.write_all(input.as_bytes());
        });
    }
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
}
