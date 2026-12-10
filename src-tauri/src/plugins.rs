//! Plugin files (SPEC.md Rust core module 3, with the file watcher): the plugins
//! folder, and serving plugin modules to the webview.
//!
//! Plugins live in `~/.config/tinkr/plugins/<name>/`, and the ones that are themes in
//! `~/.config/tinkr/themes/<name>/`. The webview reads their `plugin.json`, watches both
//! folders and writes the plugin authoring files through the fs plugin, so `setup` adds
//! `~/.config/tinkr` (plugins, themes and Tinkr's `settings.json`) to the fs scope.
//!
//! A plugin's code is an ES module, which the webview loads with `import(url)`. It
//! can't import from disk directly, so this module serves the files over a custom URI
//! scheme:
//!
//!   tinkr-plugin://localhost/<plugin>/<version>/<path inside the plugin>
//!   (on Windows: http://tinkr-plugin.localhost/<plugin>/<version>/<path>)
//!
//! `<version>` is ignored when reading the file. The webview bumps it on every hot
//! reload, so the browser treats every file of the plugin as new; that also covers
//! files the entry imports with relative paths, which a query string on the entry
//! alone wouldn't.

use std::fs;
use std::path::{Component, Path, PathBuf};

use tauri::http::{Request, Response, StatusCode};
use tauri::{AppHandle, Manager, Runtime, UriSchemeContext};
use tauri_plugin_fs::FsExt;

/// `~/.config/tinkr`: plugins and settings. The same path on every OS (SPEC.md).
///
/// A debug build can be pointed somewhere else with `TINKR_CONFIG_DIR`, so that a second
/// development copy doesn't share (and overwrite) the settings of the one in use. The
/// sidecar reads the same variable (sidecar/src/artifactStore.ts).
fn tinkr_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    // `cfg!` is true or false at compile time, so release builds never look. `var_os`
    // gives an `Option`: `Some` only if the variable is set.
    if cfg!(debug_assertions)
        && let Some(dir) = std::env::var_os("TINKR_CONFIG_DIR")
    {
        return Ok(PathBuf::from(dir));
    }
    let home = app.path().home_dir().map_err(|e| e.to_string())?;
    Ok(home.join(".config").join("tinkr"))
}

fn plugins_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(tinkr_dir(app)?.join("plugins"))
}

fn themes_dir<R: Runtime>(app: &AppHandle<R>) -> Result<PathBuf, String> {
    Ok(tinkr_dir(app)?.join("themes"))
}

/// Called once at startup: make sure the plugins and themes folders exist and let the webview
/// read and watch it (and write Tinkr's settings file next to it).
pub fn setup<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let plugins = plugins_dir(app)?;
    // `[a, b]` is an array; the loop runs once for each folder, and `?` stops at the first failure.
    for folder in [plugins.clone(), themes_dir(app)?] {
        fs::create_dir_all(&folder).map_err(|e| format!("couldn't create {}: {e}", folder.display()))?;
    }
    let dir = tinkr_dir(app)?;
    // One closure for both calls. `Fn(&PathBuf) -> ...` borrows the path, so the caller keeps it.
    let allow = |path: &PathBuf| {
        app.fs_scope()
            .allow_directory(path, true)
            .map_err(|e| format!("couldn't allow access to {}: {e}", path.display()))
    };
    allow(&dir)?;
    // The webview writes a Claude Code skill into `plugins/.claude`. On Linux and macOS
    // the scope's wildcards skip names that start with a dot, so name this folder.
    allow(&plugins.join(".claude"))
}

/// What `open_document` may hand to the system: documents only, nothing that runs. The same
/// list as `OPENABLE` in src/chat/filePreview.ts.
const DOCUMENTS: [&str; 11] = ["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "odt", "ods", "odp", "rtf"];

/// JS: `invoke('open_document', { path, folder })`. Opens a chat project's file in the
/// system's program for it. Only a document, and only from the projects' files folder, or
/// from `folder`, a project's own folder that the webview was already given.
#[tauri::command]
pub fn open_document(app: AppHandle, path: String, folder: Option<String>) -> Result<(), String> {
    // Chats can write in a project folder, and these old formats can be written as plain text.
    let in_folder = folder.is_some();
    let old_format = Path::new(&path)
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| ["doc", "xls", "ppt", "rtf"].contains(&e.to_ascii_lowercase().as_str()));
    if in_folder && old_format {
        return Err("open that one from the file manager".into());
    }
    // `Option` is "a value or nothing"; `match` handles both.
    let root = match folder {
        Some(folder) if app.fs_scope().is_allowed(&folder) => PathBuf::from(folder),
        Some(_) => return Err("that folder isn't open".into()),
        None => tinkr_dir(&app)?.join("chat-projects"),
    };
    check_document(Path::new(&path), &root)?;
    // `None::<&str>`: no particular program, so the system picks.
    tauri_plugin_opener::open_path(&path, None::<&str>).map_err(|e| e.to_string())
}

fn check_document(path: &Path, files: &Path) -> Result<(), String> {
    // `canonicalize` follows links and `..`, so the check is about where the file really is.
    let real = path.canonicalize().map_err(|e| format!("couldn't find {}: {e}", path.display()))?;
    let root = files.canonicalize().map_err(|e| e.to_string())?;
    let document = real
        .extension()
        .and_then(|e| e.to_str())
        .is_some_and(|e| DOCUMENTS.contains(&e.to_ascii_lowercase().as_str()));
    if !real.starts_with(root) || !real.is_file() || !document {
        return Err(format!("not a project document: {}", path.display()));
    }
    Ok(())
}

#[cfg(test)]
mod document_tests {
    use super::check_document;

    #[test]
    fn opens_only_documents_inside_the_projects_folder() {
        let dir = std::env::temp_dir().join(format!("tinkr-document-{}", std::process::id()));
        let files = dir.join("chat-projects");
        std::fs::create_dir_all(files.join("p")).unwrap();
        for name in ["chat-projects/p/a.PDF", "chat-projects/p/run.exe", "outside.pdf"] {
            std::fs::write(dir.join(name), "x").unwrap();
        }
        assert!(check_document(&files.join("p").join("a.PDF"), &files).is_ok());
        assert!(check_document(&files.join("p").join("run.exe"), &files).is_err());
        assert!(check_document(&dir.join("outside.pdf"), &files).is_err());
        assert!(check_document(&files.join("p").join("..").join("..").join("outside.pdf"), &files).is_err());
        assert!(check_document(&files.join("p").join("missing.pdf"), &files).is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}

/// JS: `invoke('plugins_dir')`. Where plugins are installed.
#[tauri::command]
pub fn plugins_dir_path(app: AppHandle) -> Result<String, String> {
    Ok(plugins_dir(&app)?.to_string_lossy().into_owned())
}

/// Undo URL escaping (`%20` -> space) in one path segment. Returns None for invalid
/// escapes or text that isn't UTF-8. Written out by hand to avoid a dependency.
fn percent_decode(segment: &str) -> Option<String> {
    let bytes = segment.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' {
            // `get` returns None instead of panicking if the escape is cut short.
            let hex = std::str::from_utf8(bytes.get(i + 1..i + 3)?).ok()?;
            out.push(u8::from_str_radix(hex, 16).ok()?);
            i += 3;
        } else {
            out.push(bytes[i]);
            i += 1;
        }
    }
    String::from_utf8(out).ok()
}

/// The file a request asks for, or None if the path is malformed or would leave the
/// plugins folder. Only plain names are accepted as segments: no `..`, no `.`, no
/// drive letters or roots, so the result is always under `root`.
fn resolve(root: &Path, url_path: &str) -> Option<PathBuf> {
    // "/<plugin>/<version>/<rest...>": skip the empty piece before the first slash.
    let mut segments = url_path.split('/').skip(1);
    let plugin = percent_decode(segments.next()?)?;
    let _version = segments.next()?; // only there to make the URL new on each reload
    let mut path = root.join(plugin_name(&plugin)?);
    let mut any = false;
    for raw in segments {
        let segment = percent_decode(raw)?;
        // `Path::components` classifies a segment; only `Normal` (a plain name) is safe.
        let mut parts = Path::new(&segment).components();
        match (parts.next(), parts.next()) {
            (Some(Component::Normal(name)), None) => path.push(name),
            _ => return None,
        }
        any = true;
    }
    if any { Some(path) } else { None }
}

/// `resolve` in whichever folder holds the plugin: `plugins`, or `themes` if there's no
/// folder of that name in `plugins`. The `'a` says the result borrows nothing from the
/// arguments but lives as its own `PathBuf`.
fn resolve_in(plugins: &Path, themes: &Path, url_path: &str) -> Option<PathBuf> {
    // The name is checked by `resolve` before anything is returned, so a bad one that
    // slips into `is_dir` here only chooses which root gets refused.
    let name = percent_decode(url_path.split('/').nth(1)?)?;
    let name = plugin_name(&name)?;
    let root = if !plugins.join(name).is_dir() && themes.join(name).is_dir() { themes } else { plugins };
    resolve(root, url_path)
}

/// Plugin folder names: letters, digits, `-`, `_`, `.` (not starting with a dot).
fn plugin_name(name: &str) -> Option<&str> {
    let ok = !name.is_empty()
        && !name.starts_with('.')
        && name.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'));
    if ok { Some(name) } else { None }
}

fn content_type(path: &Path) -> &'static str {
    // `and_then` + `to_str` turn the OsStr extension into a &str (None if not UTF-8).
    match path.extension().and_then(|e| e.to_str()).map(|e| e.to_ascii_lowercase()).as_deref() {
        Some("js" | "mjs") => "text/javascript; charset=utf-8",
        Some("css") => "text/css; charset=utf-8",
        Some("json") => "application/json; charset=utf-8",
        Some("svg") => "image/svg+xml",
        Some("png") => "image/png",
        Some("jpg" | "jpeg") => "image/jpeg",
        Some("gif") => "image/gif",
        Some("webp") => "image/webp",
        Some("html") => "text/html; charset=utf-8",
        // Fonts a theme ships and names in its CSS. A `match` arm picks the value for one
        // pattern ("woff" here), and every value is a `&'static str`: text built into the
        // program, so returning it copies nothing and borrows nothing from `path`.
        Some("woff") => "font/woff",
        Some("woff2") => "font/woff2",
        Some("ttf") => "font/ttf",
        Some("otf") => "font/otf",
        _ => "application/octet-stream",
    }
}

/// The handler Tauri calls for each `tinkr-plugin` request. It returns the file's
/// bytes, or a 404/400. Never a panic: a bad request must not crash the app.
pub fn serve<R: Runtime>(ctx: UriSchemeContext<'_, R>, request: Request<Vec<u8>>) -> Response<Vec<u8>> {
    let respond = |status: StatusCode, mime: &str, body: Vec<u8>| {
        Response::builder()
            .status(status)
            .header("Content-Type", mime)
            // The app page and this scheme are different origins; module imports need CORS.
            .header("Access-Control-Allow-Origin", "*")
            // Hot reload relies on fresh files: never cache.
            .header("Cache-Control", "no-store")
            .body(body)
            // `builder().body()` only fails on invalid header values, which these aren't.
            .unwrap_or_default()
    };
    let not_found = || respond(StatusCode::NOT_FOUND, "text/plain", b"not found".to_vec());

    let (Ok(plugins), Ok(themes)) = (plugins_dir(ctx.app_handle()), themes_dir(ctx.app_handle())) else { return not_found() };
    let Some(path) = resolve_in(&plugins, &themes, request.uri().path()) else {
        return respond(StatusCode::BAD_REQUEST, "text/plain", b"bad plugin path".to_vec());
    };
    match fs::read(&path) {
        Ok(bytes) => respond(StatusCode::OK, content_type(&path), bytes),
        Err(_) => not_found(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn resolves_plain_paths_and_skips_the_version() {
        let root = Path::new("/plugins");
        assert_eq!(resolve(root, "/notes/3/index.js"), Some(root.join("notes").join("index.js")));
        assert_eq!(resolve(root, "/notes/3/lib/a%20b.js"), Some(root.join("notes").join("lib").join("a b.js")));
    }

    #[test]
    fn looks_in_themes_for_a_plugin_that_isnt_in_plugins() {
        let base = std::env::temp_dir().join(format!("tinkr-resolve-{}", std::process::id()));
        let (plugins, themes) = (base.join("plugins"), base.join("themes"));
        for folder in [plugins.join("notes"), plugins.join("both"), themes.join("both"), themes.join("dawn")] {
            fs::create_dir_all(folder).unwrap();
        }
        let find = |url: &str| resolve_in(&plugins, &themes, url);
        assert_eq!(find("/dawn/1/index.js"), Some(themes.join("dawn").join("index.js")));
        assert_eq!(find("/notes/1/index.js"), Some(plugins.join("notes").join("index.js")));
        assert_eq!(find("/both/1/index.js"), Some(plugins.join("both").join("index.js")));
        assert_eq!(find("/../1/x.js"), None);
        let _ = fs::remove_dir_all(base);
    }

    #[test]
    fn serves_fonts_with_their_types() {
        assert_eq!(content_type(Path::new("fonts/a.WOFF2")), "font/woff2");
        assert_eq!(content_type(Path::new("a.ttf")), "font/ttf");
    }

    #[test]
    fn refuses_anything_that_could_leave_the_folder() {
        let root = Path::new("/plugins");
        assert_eq!(resolve(root, "/notes/1/../secret.txt"), None);
        assert_eq!(resolve(root, "/notes/1/%2e%2e/secret.txt"), None);
        assert_eq!(resolve(root, "/../1/x.js"), None);
        assert_eq!(resolve(root, "/.hidden/1/x.js"), None);
        assert_eq!(resolve(root, "/notes/1/a%2F..%2F..%2Fx"), None); // an escaped slash is one bad segment
        // On Windows `C:\` is a drive (elsewhere it's an odd but harmless file name).
        #[cfg(windows)]
        assert_eq!(resolve(root, "/notes/1/C:%5Cwin.ini"), None);
        assert_eq!(resolve(root, "/notes/1/"), None);
        assert_eq!(resolve(root, "/notes"), None);
    }
}
