mod browser;
mod capture;
mod config;
mod map_tiles;
mod plugins;
mod pointer;
mod programs;
mod pty;
mod sidecar;
mod window_icon;

use tauri::{Manager, RunEvent};
use tauri_plugin_window_state::StateFlags;

/// Linux only: avoid WebKitGTK's slow path for themes with blur (SPEC.md "Spike findings",
/// spike 4). Where WebKitGTK can't use DMA-BUF for drawing (no GPU render device, or
/// WSL), blur fell to ~25 fps; `WEBKIT_DISABLE_DMABUF_RENDERER=1` brought it back to 60.
/// It must be set before the webview starts. A value the user set is left alone.
#[cfg(target_os = "linux")]
fn prefer_working_webkit_renderer() {
    const VAR: &str = "WEBKIT_DISABLE_DMABUF_RENDERER";
    if std::env::var_os(VAR).is_some() {
        return;
    }
    // A render node is how a GPU is offered to programs; none means software drawing.
    let has_render_node = std::fs::read_dir("/dev/dri")
        .map(|entries| {
            // `flatten` skips entries that couldn't be read; `any` stops at the first match.
            entries.flatten().any(|e| e.file_name().to_string_lossy().starts_with("renderD"))
        })
        .unwrap_or(false);
    // WSL's kernel says "microsoft" in its version string.
    let wsl = std::fs::read_to_string("/proc/version")
        .map(|v| v.to_lowercase().contains("microsoft"))
        .unwrap_or(false);
    if !has_render_node || wsl {
        // SAFETY: called first thing in `run`, before any other thread exists, so nothing
        // can be reading the environment at the same time (Rust 2024 marks this unsafe).
        unsafe { std::env::set_var(VAR, "1") };
    }
}

/// Puts sandbox.js in every frame of Tinkr's window, which only a plugin can do for a
/// window made from tauri.conf.json. The Browser panel isn't Tauri's, so websites there
/// aren't affected.
fn sandbox_plugin<R: tauri::Runtime>() -> tauri::plugin::TauriPlugin<R> {
    tauri::plugin::Builder::new("tinkr-sandbox")
        .js_init_script_on_all_frames(include_str!("sandbox.js"))
        .build()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(target_os = "linux")]
    prefer_working_webkit_renderer();

    // Work out what programs Tinkr starts should inherit (on macOS that means asking the
    // login shell, which takes a moment) while the window opens. Whoever needs it first
    // waits for this to finish. After the line above: that one changes the environment,
    // which mustn't happen while another thread could be reading it.
    std::thread::spawn(|| {
        programs::host_env_fixes();
    });

    // Each `.plugin(...)` takes the builder and hands back a new one, so it's declared
    // `mut` and assigned again to add one conditionally.
    let mut builder = tauri::Builder::default();

    // One running copy, since two would overwrite each other's settings. Starting Tinkr
    // again brings the open window forward instead. It has to be the first plugin. Not
    // in debug builds, so an installed Tinkr doesn't stop `bun run app` from starting.
    if !cfg!(debug_assertions) {
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                // `let _ =` ignores a failure: there's nothing useful to do about one here.
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }));
    }

    builder
        // Reopen the window where it was. Only these three: the rest (decorations,
        // visibility, fullscreen) belong to tauri.conf.json. `|` combines the flags.
        .plugin(
            tauri_plugin_window_state::Builder::default()
                .with_state_flags(StateFlags::SIZE | StateFlags::POSITION | StateFlags::MAXIMIZED)
                .build(),
        )
        .plugin(sandbox_plugin())
        .plugin(tauri_plugin_opener::init())
        // File access for the webview, limited to folders opened with `open_project`
        // (see capabilities/default.json for which fs commands are allowed). The
        // "watch" feature lets the UI notice changes on disk.
        .plugin(tauri_plugin_fs::init())
        // Native "Open folder" dialog.
        .plugin(tauri_plugin_dialog::init())
        // Desktop notifications: Claude finished, or needs you, while Tinkr isn't in front.
        .plugin(tauri_plugin_notification::init())
        // Plugin code, served to the webview from ~/.config/tinkr/plugins (see plugins.rs).
        .register_uri_scheme_protocol("tinkr-plugin", plugins::serve)
        // Register the shared state before anything can use it.
        .manage(sidecar::SidecarState::default())
        .manage(pty::PtyState::default())
        .manage(capture::CaptureState::default())
        .manage(programs::ProgramJobs::default())
        // A page that starts loading (a reload) knows nothing of the programs plugins in
        // the last one spawned, so nothing could stop them later: stop them now. On a
        // thread of its own, since stopping waits up to a couple of seconds.
        .on_page_load(|webview, payload| {
            if webview.label() == "main" && payload.event() == tauri::webview::PageLoadEvent::Started {
                let app = webview.app_handle().clone();
                std::thread::spawn(move || programs::stop_all(&app, programs::GRACE));
            }
        })
        .setup(|app| {
            // Start the sidecar when the app launches. A failure is logged rather than
            // fatal, so the UI can still open and offer a restart.
            if let Err(e) = sidecar::start(app.handle()) {
                eprintln!("[tinkr] {e}");
            }
            // The plugins folder, and access to it for the webview. Without it Tinkr
            // still runs, with only its built-in panels.
            if let Err(e) = plugins::setup(app.handle()) {
                eprintln!("[tinkr] {e}");
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            sidecar::sidecar_send,
            sidecar::sidecar_pid,
            sidecar::sidecar_restart,
            config::get_config,
            config::open_project,
            config::close_project,
            config::allow_file,
            config::allow_folder,
            config::path_info,
            config::read_data_file,
            config::new_export,
            plugins::open_document,
            config::folder_exists,
            config::start_window_drag,
            config::capture_window,
            config::capture_frame,
            map_tiles::map_tile,
            capture::capture_native,
            capture::capture_start,
            capture::capture_ack,
            capture::capture_stop,
            plugins::plugins_dir_path,
            programs::run_program,
            programs::program_spawn,
            programs::program_cancel,
            pointer::pointer_supported,
            pointer::pointer_hold,
            pointer::pointer_area,
            pointer::pointer_alive,
            pointer::pointer_release,
            pointer::pointer_move,
            pty::pty_spawn,
            pty::pty_write,
            pty::pty_resize,
            pty::pty_kill,
            browser::browser_supported,
            browser::browser_open,
            browser::browser_place,
            browser::browser_navigate,
            browser::browser_action,
            browser::browser_keys,
            browser::browser_close,
            browser::browser_text,
            browser::browser_snapshot,
            browser::browser_devtools,
            browser::browser_console_capture,
            window_icon::set_window_icon
        ])
        // The browser panel's view is told when the window moves.
        .on_window_event(|_window, event| {
            if let tauri::WindowEvent::Moved(_) = event {
                browser::window_moved();
            }
        })
        .build(tauri::generate_context!())
        .expect("error while building tauri application")
        // `run` takes a callback for app lifecycle events. On exit, kill the sidecar,
        // any terminal shells and plugins' spawned programs so they don't outlive the
        // window (the programs get half a second to end on their own first).
        .run(|app, event| {
            if let RunEvent::Exit = event {
                sidecar::stop(app);
                pty::stop_all(app);
                programs::stop_all(app, std::time::Duration::from_millis(500));
                pointer::release_all();
            }
        });
}
