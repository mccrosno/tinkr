//! Window and config (SPEC.md Rust core module 1): Tinkr's settings file,
//! opening a project folder, and taking a picture of Tinkr's own window.
//!
//! The webview reads and writes files through Tauri's fs plugin, which only allows
//! paths inside its *scope*. Opening a project adds that folder to the scope, so the
//! UI can reach the folder the user chose and nothing else.

use std::fs;
use std::path::{Path, PathBuf};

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
#[derive(Clone, Copy)]
struct ScreenRect {
    x: i32,
    y: i32,
    w: u32,
    h: u32,
}

/// Where the page is on the screen, or why there's nothing to capture.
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
/// chat's image cards. It captures the real pixels (blur, see-through panels and the
/// theme's background included), which the webview can't draw itself.
///
/// The `window` parameter is filled in by Tauri with the window that called the command
/// (no JavaScript argument). Its position is read here, on the command's own thread,
/// because the blocking thread below shouldn't talk to the window.
///
/// `async` + `spawn_blocking`: capturing takes a second or more, and a command that
/// blocks would freeze the window. `spawn_blocking` runs the closure on a thread meant
/// for slow work, and `.await` waits for it without holding up anything else.
///
/// `tauri::ipc::Response` sends the bytes to JavaScript as they are (an `ArrayBuffer`),
/// instead of as a JSON list of numbers, which would be several times bigger.
#[tauri::command]
pub async fn capture_window(window: tauri::WebviewWindow) -> Result<tauri::ipc::Response, String> {
    let rect = page_rect(&window)?;
    // The second `?` passes on an error from the capture itself; the first turns a failed
    // thread (`JoinError`) into our `String` error.
    let png = tauri::async_runtime::spawn_blocking(move || capture_screen_rect(rect))
        .await
        .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(png))
}

/// One frame of a recording (Claude's `record` tool): the same picture as `capture_window`,
/// but not compressed, because encoding a PNG takes far longer than the time between two
/// frames. The bytes are the width and height (4 bytes each, smallest first) and then the
/// pixels, 4 bytes each (red, green, blue, alpha). The webview makes the animation.
#[tauri::command]
pub async fn capture_frame(window: tauri::WebviewWindow) -> Result<tauri::ipc::Response, String> {
    let rect = page_rect(&window)?;
    let bytes = tauri::async_runtime::spawn_blocking(move || raw_screen_rect(rect))
        .await
        .map_err(|e| e.to_string())??;
    Ok(tauri::ipc::Response::new(bytes))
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
    let screen = monitor.capture_image().map_err(|e| format!("couldn't capture the screen: {e}"))?;

    // The picture is in physical pixels; if it isn't the monitor's size, scale the window's place to match.
    let scale = f64::from(screen.width()) / f64::from(monitor.width().unwrap_or(screen.width()).max(1));
    let left = ((f64::from(rect.x) - f64::from(monitor.x().unwrap_or(0))) * scale).round() as i64;
    let top = ((f64::from(rect.y) - f64::from(monitor.y().unwrap_or(0))) * scale).round() as i64;
    // Keep what is on this monitor (a window can reach over onto the next one).
    let x0 = left.max(0);
    let y0 = top.max(0);
    let x1 = (left + (f64::from(rect.w) * scale).round() as i64).min(i64::from(screen.width()));
    let y1 = (top + (f64::from(rect.h) * scale).round() as i64).min(i64::from(screen.height()));
    if x1 <= x0 || y1 <= y0 {
        return Err("Tinkr's window is outside the screen.".into());
    }
    Ok(xcap::image::imageops::crop_imm(&screen, x0 as u32, y0 as u32, (x1 - x0) as u32, (y1 - y0) as u32).to_image())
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

#[cfg(not(any(windows, target_os = "macos")))]
fn capture_screen_rect(_rect: ScreenRect) -> Result<Vec<u8>, String> {
    Err("Taking a picture of the window isn't supported on this system yet (Windows and macOS only).".into())
}

#[cfg(not(any(windows, target_os = "macos")))]
fn raw_screen_rect(rect: ScreenRect) -> Result<Vec<u8>, String> {
    capture_screen_rect(rect)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn one_folder_spelled_two_ways_is_listed_once() {
        let mut paths: Vec<String> = [r"C:\Code\Tinkr", "C:/code/tinkr/", "/home/me/App", "/home/me/app"]
            .map(String::from)
            .to_vec();
        dedup_paths(&mut paths);
        // Windows ignores case and slash style; other systems tell "App" from "app".
        assert_eq!(paths, [r"C:\Code\Tinkr", "/home/me/App", "/home/me/app"]);
    }
}
