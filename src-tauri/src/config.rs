//! Window and config (SPEC.md Rust core module 1): Tinkr's settings file,
//! opening a project folder, and taking a picture of Tinkr's own window.
//!
//! The webview reads and writes files through Tauri's fs plugin, which only allows
//! paths inside its *scope*. Opening a project adds that folder to the scope, so the
//! UI can reach the folder the user chose and nothing else.

use std::fs;
use std::path::{Component, Path, PathBuf, Prefix};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};
use tauri_plugin_fs::FsExt;

const MAX_RECENT: usize = 10;
/// The app's identifier before 1.0. It names the config folder, so a config saved there
/// is still read until a new one is written.
const OLD_IDENTIFIER: &str = "dev.tinkr.app";

/// A folder path in one canonical spelling, to tell whether two are the same folder.
/// The same rules as `samePath` in `src/workspace/fs.ts`: a Windows path (a drive letter,
/// or any backslash) ignores case and which slash is used.
///
/// `&str` is borrowed text; the function returns a new, owned `String`.
fn path_key(p: &str) -> String {
    let drive = p.as_bytes();
    let windows = p.contains('\\') || (drive.len() > 1 && drive[0].is_ascii_alphabetic() && drive[1] == b':');
    let spelled = if windows { p.replace('/', "\\").to_lowercase() } else { p.to_string() };
    // The array is the set of characters to cut off the end.
    spelled.trim_end_matches(['\\', '/']).to_string()
}

/// Keep the first of every folder that is listed more than once under different spellings.
fn dedup_paths(paths: &mut Vec<String>) {
    let mut seen = std::collections::HashSet::new();
    // `insert` returns false when the set had the value already, which drops the entry.
    paths.retain(|p| seen.insert(path_key(p)));
}

/// Saved to `<app config dir>/config.json`.
///
/// `#[derive(...)]` asks the compiler to generate code: `Serialize`/`Deserialize`
/// (from serde) convert to and from JSON; `Default` gives an empty config.
/// `rename_all = "camelCase"` makes `last_project` appear as `lastProject` in JSON/JS.
#[derive(Serialize, Deserialize, Default, Clone, Debug)]
#[serde(rename_all = "camelCase", default)]
pub struct Config {
    pub last_project: Option<String>,
    pub recent_projects: Vec<String>,
}

fn config_path(app: &AppHandle) -> Result<PathBuf, String> {
    let dir = app.path().app_config_dir().map_err(|e| e.to_string())?;
    Ok(dir.join("config.json"))
}

/// The saved JSON, from the current folder or else the old identifier's beside it.
fn read_saved(path: &Path) -> Option<String> {
    fs::read_to_string(path).ok().or_else(|| {
        // The `?`s return None early if the path has no folder two levels up.
        let old = path.parent()?.parent()?.join(OLD_IDENTIFIER).join("config.json");
        fs::read_to_string(old).ok()
    })
}

/// Read the config, falling back to defaults if the file is missing or unreadable.
pub fn load(app: &AppHandle) -> Config {
    let mut config: Config = config_path(app)
        .ok()
        .and_then(|p| read_saved(&p)) // Option chain: any None -> default below
        .and_then(|text| serde_json::from_str(&text).ok())
        .unwrap_or_default();
    // Lists saved by earlier versions can name one folder twice.
    dedup_paths(&mut config.recent_projects);
    config
}

fn save(app: &AppHandle, config: &Config) -> Result<(), String> {
    let path = config_path(app)?;
    if let Some(dir) = path.parent() {
        fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    }
    let json = serde_json::to_string_pretty(config).map_err(|e| e.to_string())?;
    fs::write(path, json).map_err(|e| e.to_string())
}

/// JS: `invoke('get_config')`. Folders that no longer exist are left out.
#[tauri::command]
pub fn get_config(app: AppHandle) -> Config {
    let mut config = load(&app);
    // `retain` keeps only the items for which the closure returns true.
    config.recent_projects.retain(|p| Path::new(p).is_dir());
    // `take_if` empties the Option when the closure returns true (here: folder is gone).
    config.last_project.take_if(|p| !Path::new(p).is_dir());
    config
}

/// JS: `invoke('open_project', { path })`. Lets the webview access `path` (recursively)
/// and remembers it as the last and most recent project. Returns the path.
#[tauri::command]
pub fn open_project(app: AppHandle, path: String) -> Result<String, String> {
    if !Path::new(&path).is_dir() {
        return Err(format!("not a folder: {path}"));
    }
    // `true` = recursive: every file and subfolder becomes accessible.
    app.fs_scope()
        .allow_directory(&path, true)
        .map_err(|e| format!("couldn't allow access to {path}: {e}"))?;

    let mut config = load(&app);
    config.last_project = Some(path.clone());
    // Move this project to the front of the recent list, without duplicates.
    let key = path_key(&path);
    config.recent_projects.retain(|p| path_key(p) != key);
    config.recent_projects.insert(0, path.clone());
    config.recent_projects.truncate(MAX_RECENT);
    save(&app, &config)?;
    Ok(path)
}

/// JS: `invoke('allow_file', { path })`. Lets the webview read and write this one file,
/// for a link to a file outside the open folder. The UI asks the user before calling it.
/// Nothing is saved, so the access ends when Tinkr is closed.
///
/// `Result<(), String>`: `()` means there is nothing to return on success.
#[tauri::command]
pub fn allow_file(app: AppHandle, path: String) -> Result<(), String> {
    // A folder is refused: this is only ever for the one file the user was shown.
    if !Path::new(&path).is_file() {
        return Err(format!("not a file: {path}"));
    }
    // `map_err` turns Tauri's error into text. With no `;` at the end, this is what's returned.
    app.fs_scope()
        .allow_file(&path)
        .map_err(|e| format!("couldn't allow access to {path}: {e}"))
}

/// JS: `invoke('allow_folder', { path, create })`. Lets the webview access a chat project's
/// own folder, which the user chose, without making it the open folder as `open_project`
/// does. With `create` the folder is made first, along with any missing above it.
/// Nothing is saved: the UI asks again each time it runs.
#[tauri::command]
pub fn allow_folder(app: AppHandle, path: String, create: bool) -> Result<(), String> {
    // Just reaching for a network path can send the Windows sign-in to that server.
    // On Windows a path starts with a "prefix". Only a drive letter is accepted, which
    // refuses network paths however they're spelled (`\\server`, `/\server`, ...).
    let network = matches!(
        Path::new(&path).components().next(),
        Some(Component::Prefix(p)) if !matches!(p.kind(), Prefix::Disk(_) | Prefix::VerbatimDisk(_))
    );
    if network || path.starts_with("//") || !Path::new(&path).is_absolute() {
        return Err(format!("not a folder on this computer: {path}"));
    }
    if create {
        fs::create_dir_all(&path).map_err(|e| format!("couldn't make {path}: {e}"))?;
    }
    if !Path::new(&path).is_dir() {
        return Err(format!("not a folder: {path}"));
    }
    app.fs_scope()
        .allow_directory(&path, true)
        .map_err(|e| format!("couldn't allow access to {path}: {e}"))
}

/// What `path_info` answers. `Serialize` turns it into a JS object, and `rename_all` gives the
/// fields their JS spelling (`isDirectory`).
#[derive(serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PathInfo {
    is_directory: bool,
    is_file: bool,
    size: u64,
}

/// JS: `invoke('path_info', { path })`. What is at `path`, or null if nothing is. The agent's
/// project tools look before the user is asked, at paths the webview may not read yet. Like
/// `folder_exists`, it grants no access.
#[tauri::command]
pub fn path_info(path: String) -> Option<PathInfo> {
    // `.ok()?` gives up with `None` when there is nothing there to look at.
    let meta = std::fs::metadata(path).ok()?;
    Some(PathInfo { is_directory: meta.is_dir(), is_file: meta.is_file(), size: meta.len() })
}

/// The file types a data card may read. The same list as `formatOf` in shared/data/read.ts.
const DATA_FILES: [&str; 5] = ["csv", "tsv", "json", "jsonl", "ndjson"];
/// The same limit as `DATA_LIMITS.fileBytes` in shared/data/table.ts.
const MAX_DATA_BYTES: u64 = 20 * 1024 * 1024;

/// JS: `invoke('read_data_file', { folder, file })`. The bytes of a data file in a chat's
/// folder, for data cards and the agent's `query_data`. The webview can't follow links
/// itself, so the check that the file really is inside the folder is made here.
///
/// `async` makes Tauri run it off the main thread, so a big file doesn't stall the window.
/// `tauri::ipc::Response` sends the bytes as they are instead of as a JSON list of numbers.
#[tauri::command]
pub async fn read_data_file(app: AppHandle, folder: String, file: String) -> Result<tauri::ipc::Response, String> {
    // Only a folder the user has opened.
    if !app.fs_scope().is_allowed(&folder) {
        return Err("that folder isn't open".into());
    }
    // `?` returns the error to the caller at once; otherwise `real` is the path.
    let real = data_file(Path::new(&folder), &file)?;
    let bytes = std::fs::read(&real).map_err(|e| format!("couldn't read {file}: {e}"))?;
    Ok(tauri::ipc::Response::new(bytes))
}

/// Where `file` (relative to `folder`, or a full path) really is, if it may be read.
fn data_file(folder: &Path, file: &str) -> Result<PathBuf, String> {
    // Just reaching for a network path can send the Windows sign-in to that server.
    if file.starts_with("\\\\") || file.starts_with("//") {
        return Err("network files aren't read".into());
    }
    // `join` with a full path gives that path, which the check below still has to pass.
    // `canonicalize` follows links and `..`, and fails if there is nothing there.
    let real = folder.join(file).canonicalize().map_err(|_| format!("there is no file {file}"))?;
    let root = folder.canonicalize().map_err(|e| e.to_string())?;
    if !real.starts_with(&root) {
        return Err(format!("{file} is outside the chat's folder"));
    }
    // The type of the file it leads to, so a link named .csv can't open something else.
    let data = real
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| DATA_FILES.contains(&e.to_ascii_lowercase().as_str()));
    if !data {
        return Err(format!("{file} isn't a CSV, TSV, JSON or JSON Lines file"));
    }
    let meta = real.metadata().map_err(|e| e.to_string())?;
    if !meta.is_file() {
        return Err(format!("{file} isn't a file"));
    }
    if meta.len() > MAX_DATA_BYTES {
        return Err(format!("{file} is larger than 20 MB"));
    }
    Ok(real)
}

#[cfg(test)]
mod data_file_tests {
    use super::data_file;

    #[test]
    fn reads_only_data_files_inside_the_folder() {
        let dir = std::env::temp_dir().join(format!("tinkr-data-{}", std::process::id()));
        let project = dir.join("project");
        std::fs::create_dir_all(project.join("data")).unwrap();
        for name in ["project/data/a.CSV", "project/.env", "outside.csv"] {
            std::fs::write(dir.join(name), "x").unwrap();
        }
        assert!(data_file(&project, "data/a.CSV").is_ok());
        assert!(data_file(&project, "../outside.csv").is_err());
        assert!(data_file(&project, dir.join("outside.csv").to_str().unwrap()).is_err());
        assert!(data_file(&project, ".env").is_err());
        assert!(data_file(&project, "missing.csv").is_err());
        assert!(data_file(&project, "//server/share/a.csv").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

/// JS: `invoke('new_export', { path })`. Makes an empty zip at `path` and lets the webview
/// write it, for an export an agent asked for and the user approved. It never replaces a file.
#[tauri::command]
pub fn new_export(app: AppHandle, path: String) -> Result<(), String> {
    create_new_zip(Path::new(&path))?;
    app.fs_scope()
        .allow_file(&path)
        .map_err(|e| format!("couldn't allow access to {path}: {e}"))
}

fn create_new_zip(path: &Path) -> Result<(), String> {
    let zip = path.extension().is_some_and(|e| e.eq_ignore_ascii_case("zip"));
    if !path.is_absolute() || !zip {
        return Err(format!("not a full path to a .zip file: {}", path.display()));
    }
    // `create_new` fails if anything is already there, in one step.
    std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(path)
        .map(|_| ())
        .map_err(|e| format!("couldn't make {}: {e}", path.display()))
}

#[cfg(test)]
mod export_tests {
    use super::create_new_zip;

    #[test]
    fn makes_only_a_new_zip_at_a_full_path() {
        let dir = std::env::temp_dir().join(format!("tinkr-export-{}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let zip = dir.join("a.ZIP");
        assert!(create_new_zip(&zip).is_ok());
        assert!(create_new_zip(&zip).is_err(), "an existing file is left alone");
        assert!(create_new_zip(&dir.join("a.txt")).is_err());
        assert!(create_new_zip(std::path::Path::new("relative.zip")).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

/// JS: `invoke('folder_exists', { path })`. Is there a folder at `path`? Settings > Memory asks,
/// to say when a project's memories belong to a folder that has moved. Only a yes or no: it
/// grants no access to the folder. `path: String` is owned by the function (Tauri hands each
/// command its own copy), and `Path::new` just borrows it as a path.
#[tauri::command]
pub fn folder_exists(path: String) -> bool {
    Path::new(&path).is_dir()
}

/// Hands the window to Windows to be moved, as a press on a system title bar would. The
/// page calls it once the pointer has moved with the button held (`titleBarDrag.ts`).
///
/// Tauri's `start_dragging` isn't used on Windows: tao 0.37 marks a drag as going on and
/// ignores later requests until Windows reports that a move ended. If the button is let
/// go before the request arrives, Windows starts no move, so the mark is never cleared.
/// This keeps no mark, so a request that comes too late does nothing.
///
/// Not `async`, so Tauri runs it on the main thread, which owns the window: releasing
/// the mouse capture only works from there.
#[tauri::command]
pub fn start_window_drag(window: tauri::WebviewWindow) -> Result<(), String> {
    #[cfg(windows)]
    {
        use windows_sys::Win32::Foundation::{HWND, POINT};
        use windows_sys::Win32::UI::Input::KeyboardAndMouse::ReleaseCapture;
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetCursorPos, HTCAPTION, PostMessageW, WM_NCLBUTTONDOWN};

        // `?` returns early with the error if there's no window handle.
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as HWND;
        let mut at = POINT { x: 0, y: 0 };
        // SAFETY: `at` is ours to write to, `hwnd` is this live window, and the message
        // carries only numbers, so nothing has to stay alive until it is read.
        let posted = unsafe {
            GetCursorPos(&mut at);
            // The webview holds the mouse while the button is down; Windows needs it back.
            ReleaseCapture();
            // "The button went down on the title bar", queued rather than handled here so
            // this command returns before Windows' own move loop begins.
            PostMessageW(hwnd, WM_NCLBUTTONDOWN, HTCAPTION as usize, screen_point(at.x, at.y))
        };
        if posted == 0 {
            return Err("could not start moving the window".into());
        }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        // macOS and Linux drag with `data-tauri-drag-region` and never call this.
        window.start_dragging().map_err(|e| e.to_string())
    }
}

/// A screen position packed the way mouse messages carry it: x in the low 16 bits, y in
/// the next 16. Both may be negative on a monitor left of or above the main one.
#[cfg(any(windows, test))]
fn screen_point(x: i32, y: i32) -> isize {
    // `as u16` keeps the low 16 bits, sign included.
    (u32::from(x as u16) | (u32::from(y as u16) << 16)) as isize
}

/// JS: `invoke('close_project')`. Forgets the last project (it stays in the recent list).
#[tauri::command]
pub fn close_project(app: AppHandle) -> Result<(), String> {
    let mut config = load(&app);
    config.last_project = None;
    save(&app, &config)
}

/// Where the page (the window's inside, without the frame) is on the screen, in physical
/// pixels. The numbers can be negative: a monitor to the left of or above the main one
/// has an origin below zero.
#[cfg(any(windows, target_os = "macos"))]
#[derive(Clone, Copy)]
struct ScreenRect {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
}

/// Where the page is on the screen, or why there's nothing to capture.
#[cfg(any(windows, target_os = "macos"))]
fn page_rect(window: &tauri::WebviewWindow) -> Result<ScreenRect, String> {
    if window.is_minimized().map_err(|e| e.to_string())? || !window.is_visible().map_err(|e| e.to_string())? {
        return Err("Tinkr's window is minimized or hidden, so there is nothing to capture.".into());
    }
    // `inner_*` is the page itself, so the picture lines up with what the page measures.
    // `?` returns early with the error as text if Tauri can't say.
    let pos = window.inner_position().map_err(|e| e.to_string())?;
    let size = window.inner_size().map_err(|e| e.to_string())?;
    Ok(ScreenRect { x: pos.x, y: pos.y, w: size.width, h: size.height })
}

/// A picture of Tinkr's own window, as PNG bytes, for Claude's `screenshot` tool and the
/// chat's image cards. On Windows and macOS it captures the real pixels (blur, see-through
/// panels and the theme's background included), which the webview can't draw itself; on
/// Linux the webview draws it (see the WebKitGTK `grab` below for what that leaves out).
///
/// The `window` parameter is filled in by Tauri with the window that called the command
/// (no JavaScript argument).
///
/// `tauri::ipc::Response` sends the bytes to JavaScript as they are (an `ArrayBuffer`),
/// instead of as a JSON list of numbers, which would be several times bigger.
#[tauri::command]
pub async fn capture_window(window: tauri::WebviewWindow) -> Result<tauri::ipc::Response, String> {
    Ok(tauri::ipc::Response::new(grab(&window, Encoding::Png).await?))
}

/// One frame of a recording (Claude's `record` tool): the same picture as `capture_window`,
/// but not compressed, because encoding a PNG takes far longer than the time between two
/// frames. The bytes are the width and height (4 bytes each, smallest first) and then the
/// pixels, 4 bytes each (red, green, blue, alpha). The webview makes the animation.
#[tauri::command]
pub async fn capture_frame(window: tauri::WebviewWindow) -> Result<tauri::ipc::Response, String> {
    Ok(tauri::ipc::Response::new(grab(&window, Encoding::Raw).await?))
}

/// What `grab` hands back: a PNG file, or the raw frame described at `capture_frame`.
#[derive(Clone, Copy, PartialEq)]
enum Encoding {
    Png,
    Raw,
}

/// Windows and macOS: capture the screen where the page is.
///
/// The page's position is read here, on the command's own thread, because the blocking
/// thread below shouldn't talk to the window.
///
/// `spawn_blocking`: capturing takes a second or more, and blocking a command's thread
/// would freeze the window. It runs the closure on a thread meant for slow work, and
/// `.await` waits for it without holding up anything else.
#[cfg(any(windows, target_os = "macos"))]
async fn grab(window: &tauri::WebviewWindow, encoding: Encoding) -> Result<Vec<u8>, String> {
    let rect = page_rect(window)?;
    tauri::async_runtime::spawn_blocking(move || match encoding {
        Encoding::Png => capture_screen_rect(rect),
        Encoding::Raw => raw_screen_rect(rect),
    })
    .await
    // This turns a failed thread (`JoinError`) into our `String` error; what's left is
    // the capture's own Result, which is returned as it is.
    .map_err(|e| e.to_string())?
}

/// Linux and the BSDs (WebKitGTK): the webview draws the page into a picture itself.
///
/// The screen can't be used: on Wayland a program isn't told where its window is, and
/// reading the screen needs the desktop's permission each time. The cost is that what
/// shows behind a see-through window (the desktop, the compositor's blur) isn't in the
/// picture: see-through parts stay see-through in it (PNG keeps alpha).
#[cfg(not(any(windows, target_os = "macos")))]
async fn grab(window: &tauri::WebviewWindow, encoding: Encoding) -> Result<Vec<u8>, String> {
    use std::sync::mpsc;
    use std::time::Duration;

    if window.is_minimized().map_err(|e| e.to_string())? || !window.is_visible().map_err(|e| e.to_string())? {
        return Err("Tinkr's window is minimized or hidden, so there is nothing to capture.".into());
    }
    // A one-use pipe from the main thread back to this function.
    let (send, receive) = mpsc::channel();
    // `with_webview` runs the closure on the main thread (the only one GTK may be used
    // from) with the window's WebKitGTK view. `move` hands `send` over to the closure.
    window
        // `inner()` is the window's webkit2gtk::WebView.
        .with_webview(move |webview| webkit_snapshot(&webview.inner(), send))
        .map_err(|e| e.to_string())?;
    // Waiting blocks a thread, so it happens on one meant for that, as does the encoding.
    tauri::async_runtime::spawn_blocking(move || {
        // The first `?` is for a picture that never came, the second for WebKit's error.
        let pixels = receive
            .recv_timeout(Duration::from_secs(10))
            .map_err(|_| "The page didn't draw a picture in time.".to_string())??;
        match encoding {
            Encoding::Png => cairo_png(&pixels),
            Encoding::Raw => {
                let rgba = cairo_to_rgba(&pixels.data, pixels.width as usize, pixels.height as usize, pixels.stride, pixels.opaque);
                let mut bytes = Vec::with_capacity(8 + rgba.len());
                bytes.extend_from_slice(&pixels.width.to_le_bytes());
                bytes.extend_from_slice(&pixels.height.to_le_bytes());
                bytes.extend_from_slice(&rgba);
                Ok(bytes)
            }
        }
    })
    .await
    .map_err(|e| e.to_string())?
}

/// Ask WebKitGTK for a picture of what `view` shows, and send its pixels down `send`.
/// Main thread only. The callback runs later, also on the main thread, once WebKit has
/// drawn the picture; only the pixels are copied there, because encoding them takes long
/// enough to make the window stutter. Also used for the Browser panel's view (browser.rs).
#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) fn webkit_snapshot(view: &webkit2gtk::WebView, send: std::sync::mpsc::Sender<Result<CairoPixels, String>>) {
    use webkit2gtk::{SnapshotOptions, SnapshotRegion, WebViewExt};
    view.snapshot(SnapshotRegion::Visible, SnapshotOptions::NONE, None::<&webkit2gtk::gio::Cancellable>, move |result| {
        let _ = send.send(result.map_err(|e| e.to_string()).and_then(CairoPixels::copy));
    });
}

/// The pixels as a PNG file. Not on the main thread: it takes a while.
#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) fn cairo_png(pixels: &CairoPixels) -> Result<Vec<u8>, String> {
    let rgba = cairo_to_rgba(&pixels.data, pixels.width as usize, pixels.height as usize, pixels.stride, pixels.opaque);
    encode_rgba_png(&rgba, pixels.width, pixels.height)
}

/// A copy of a picture WebKitGTK drew, in cairo's own format: 4 bytes a pixel holding the
/// number 0xAARRGGBB in the machine's byte order, colors already multiplied by alpha, and
/// `stride` bytes from the start of one row to the next (it can be more than width × 4).
#[cfg(not(any(windows, target_os = "macos")))]
pub(crate) struct CairoPixels {
    width: u32,
    height: u32,
    stride: usize,
    /// Cairo's RGB24: the alpha byte is unused, and every pixel is solid.
    opaque: bool,
    data: Vec<u8>,
}

#[cfg(not(any(windows, target_os = "macos")))]
impl CairoPixels {
    /// Copy the pixels out of WebKit's picture. Takes the surface by value: it's dropped
    /// (and its memory given back) when this returns, on the main thread that owns it.
    fn copy(surface: cairo::Surface) -> Result<CairoPixels, String> {
        let image = cairo::ImageSurface::try_from(surface).map_err(|_| "WebKit's picture isn't an image.".to_string())?;
        let opaque = match image.format() {
            cairo::Format::ARgb32 => false,
            cairo::Format::Rgb24 => true,
            other => return Err(format!("WebKit's picture has a format Tinkr can't read ({other:?}).")),
        };
        let (width, height, stride) = (image.width(), image.height(), image.stride());
        // Cairo uses `i32` for sizes; anything negative or too small would be a broken picture.
        if width <= 0 || height <= 0 || stride < width * 4 {
            return Err("WebKit's picture is empty.".into());
        }
        let mut data = Vec::new();
        // `with_data` lends the pixels to the closure; `to_vec` copies them into `data`.
        image.with_data(|pixels| data = pixels.to_vec()).map_err(|e| e.to_string())?;
        Ok(CairoPixels { width: width as u32, height: height as u32, stride: stride as usize, opaque, data })
    }
}

/// Cairo's pixels (see `CairoPixels`) as plain RGBA: 4 bytes a pixel, no gap between rows,
/// and colors no longer multiplied by alpha, which is what PNG and the recorder want.
/// Compiled for tests everywhere, so the arithmetic is checked on every system.
#[cfg(any(not(any(windows, target_os = "macos")), test))]
fn cairo_to_rgba(data: &[u8], width: usize, height: usize, stride: usize, opaque: bool) -> Vec<u8> {
    let mut out = Vec::with_capacity(width * height * 4);
    // `chunks(stride)` steps through the rows; `take(height)` ignores anything after them.
    for row in data.chunks(stride).take(height) {
        // `as_chunks::<4>()` splits the row into arrays of exactly 4 bytes (`.0`; `.1` would
        // be a shorter leftover, and there's none here).
        for px in row[..width * 4].as_chunks::<4>().0 {
            // The four bytes as the number 0xAARRGGBB, in the machine's own byte order.
            let value = u32::from_ne_bytes(*px);
            let alpha = if opaque { 255 } else { (value >> 24) as u8 };
            // Undo "multiplied by alpha", rounding to the nearest value. A fully
            // see-through pixel has no color left to recover.
            let color = |shift: u32| {
                let c = (value >> shift) & 0xff;
                match alpha {
                    0 => 0,
                    255 => c as u8,
                    a => ((c * 255 + u32::from(a) / 2) / u32::from(a)).min(255) as u8,
                }
            };
            out.extend_from_slice(&[color(16), color(8), color(0), alpha]);
        }
    }
    out
}

/// RGBA pixels as a PNG file in memory.
#[cfg(not(any(windows, target_os = "macos")))]
fn encode_rgba_png(rgba: &[u8], width: u32, height: u32) -> Result<Vec<u8>, String> {
    let mut png = Vec::new();
    // The encoder borrows `png` (`&mut`) until `writer` is finished, at the end of this block.
    {
        let mut encoder = png::Encoder::new(&mut png, width, height);
        encoder.set_color(png::ColorType::Rgba);
        encoder.set_depth(png::BitDepth::Eight);
        let mut writer = encoder.write_header().map_err(|e| format!("couldn't encode the picture: {e}"))?;
        writer.write_image_data(rgba).map_err(|e| format!("couldn't encode the picture: {e}"))?;
        writer.finish().map_err(|e| format!("couldn't encode the picture: {e}"))?;
    }
    Ok(png)
}

#[cfg(any(windows, target_os = "macos"))]
fn raw_screen_rect(rect: ScreenRect) -> Result<Vec<u8>, String> {
    let image = grab_screen_rect(rect)?;
    // `with_capacity` makes room once, so adding the pixels doesn't reallocate.
    let mut bytes = Vec::with_capacity(8 + image.as_raw().len());
    bytes.extend_from_slice(&image.width().to_le_bytes());
    bytes.extend_from_slice(&image.height().to_le_bytes());
    // `as_raw` borrows the image's pixels; this copies them after the sizes.
    bytes.extend_from_slice(image.as_raw());
    Ok(bytes)
}

#[cfg(any(windows, target_os = "macos"))]
fn capture_screen_rect(rect: ScreenRect) -> Result<Vec<u8>, String> {
    // `&` lends the picture to the encoder instead of handing it over.
    encode_png(&grab_screen_rect(rect)?)
}

/// Encode a picture as PNG in memory. `Cursor` lets a `Vec<u8>` be written to like a file.
#[cfg(any(windows, target_os = "macos"))]
fn encode_png(image: &xcap::image::RgbaImage) -> Result<Vec<u8>, String> {
    use std::io::Cursor;
    let mut png = Vec::new();
    image
        .write_to(&mut Cursor::new(&mut png), xcap::image::ImageFormat::Png)
        .map_err(|e| format!("couldn't encode the picture: {e}"))?;
    Ok(png)
}

/// Windows: capture the monitor the page is on and cut the page out of it.
///
/// Not the window itself: xcap leaves out every window of the calling process on purpose
/// (reading titles of your own windows can deadlock), so inside Tinkr it never lists
/// Tinkr's window. Capturing the screen doesn't have that rule. The cost: a window that
/// covers part of Tinkr is in the picture too.
#[cfg(windows)]
fn grab_screen_rect(rect: ScreenRect) -> Result<xcap::image::RgbaImage, String> {
    let monitors = xcap::Monitor::all().map_err(|e| format!("couldn't list monitors: {e}"))?;
    // The monitor under the page's center. Monitor positions are in the same coordinates
    // as the window's (the virtual desktop, so the second monitor may start at a negative x or y).
    let (cx, cy) = (i64::from(rect.x) + i64::from(rect.w) / 2, i64::from(rect.y) + i64::from(rect.h) / 2);
    let monitor = monitors
        .iter()
        .find(|m| {
            let (x, y) = (i64::from(m.x().unwrap_or(0)), i64::from(m.y().unwrap_or(0)));
            let (w, h) = (i64::from(m.width().unwrap_or(0)), i64::from(m.height().unwrap_or(0)));
            cx >= x && cx < x + w && cy >= y && cy < y + h
        })
        .ok_or("couldn't tell which monitor Tinkr's window is on.")?;
    // The part of the page that is on this monitor (a window can reach over onto the next
    // one), counted from the monitor's own top left corner. Monitor sizes and window
    // positions are both in physical pixels.
    let left = i64::from(rect.x) - i64::from(monitor.x().unwrap_or(0));
    let top = i64::from(rect.y) - i64::from(monitor.y().unwrap_or(0));
    let x0 = left.max(0);
    let y0 = top.max(0);
    let x1 = (left + i64::from(rect.w)).min(i64::from(monitor.width().unwrap_or(0)));
    let y1 = (top + i64::from(rect.h)).min(i64::from(monitor.height().unwrap_or(0)));
    if x1 <= x0 || y1 <= y0 {
        return Err("Tinkr's window is outside the screen.".into());
    }
    // Only that region is copied from the screen, which is quicker than copying the whole
    // monitor and cutting it out afterwards (it matters when recording).
    monitor
        .capture_region(x0 as u32, y0 as u32, (x1 - x0) as u32, (y1 - y0) as u32)
        .map_err(|e| format!("couldn't capture the screen: {e}"))
}

/// macOS: find the window by process id and capture it (xcap lists a process's own windows there).
#[cfg(target_os = "macos")]
fn grab_screen_rect(_rect: ScreenRect) -> Result<xcap::image::RgbaImage, String> {
    let me = std::process::id();
    let windows = xcap::Window::all().map_err(|e| format!("couldn't list windows: {e}"))?;
    let window = windows
        .iter()
        .filter(|w| w.pid().ok() == Some(me) && !w.is_minimized().unwrap_or(true))
        .max_by_key(|w| u64::from(w.width().unwrap_or(0)) * u64::from(w.height().unwrap_or(0)))
        .ok_or("couldn't find Tinkr's window to capture.")?;
    window.capture_image().map_err(|e| format!("couldn't capture the window: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packs_screen_positions_for_mouse_messages() {
        let packed = super::screen_point(-5, 300) as u32;
        assert_eq!((packed as u16 as i16, (packed >> 16) as u16 as i16), (-5, 300));
    }

    #[test]
    fn one_folder_spelled_two_ways_is_listed_once() {
        let mut paths: Vec<String> = [r"C:\Code\Tinkr", "C:/code/tinkr/", "/home/me/App", "/home/me/app"]
            .map(String::from)
            .to_vec();
        dedup_paths(&mut paths);
        // Windows ignores case and slash style; other systems tell "App" from "app".
        assert_eq!(paths, [r"C:\Code\Tinkr", "/home/me/App", "/home/me/app"]);
    }

    /// One cairo pixel: the number 0xAARRGGBB as the machine stores it.
    fn cairo_pixel(a: u8, r: u8, g: u8, b: u8) -> [u8; 4] {
        u32::from_be_bytes([a, r, g, b]).to_ne_bytes()
    }

    #[test]
    fn cairo_pixels_become_plain_rgba() {
        // Two pixels a row, and a stride of 12 bytes: 4 bytes of padding after each row.
        let mut data = Vec::new();
        for row in [[cairo_pixel(255, 10, 20, 30), cairo_pixel(0, 0, 0, 0)], [cairo_pixel(128, 64, 32, 0), cairo_pixel(255, 255, 255, 255)]] {
            for px in row {
                data.extend_from_slice(&px);
            }
            data.extend_from_slice(&[9, 9, 9, 9]); // padding, to be skipped
        }
        let rgba = cairo_to_rgba(&data, 2, 2, 12, false);
        assert_eq!(
            rgba,
            [
                10, 20, 30, 255, // solid: unchanged
                0, 0, 0, 0, // see-through: no color left
                128, 64, 0, 128, // half see-through: colors were halved, so doubled back
                255, 255, 255, 255,
            ]
        );
    }

    #[test]
    fn opaque_cairo_pixels_ignore_the_alpha_byte() {
        let data = cairo_pixel(0, 1, 2, 3); // RGB24 leaves the top byte unused
        assert_eq!(cairo_to_rgba(&data, 1, 1, 4, true), [1, 2, 3, 255]);
    }
}
