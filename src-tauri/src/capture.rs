//! Linux (and the BSDs): let the page watch another window with `getDisplayMedia`, for
//! the Window view panel and `api.capture` (see src/capture/capture.ts).
//!
//! WebKitGTK leaves media streams off and refuses every request for them, so both have
//! to be changed. Only screen sharing is allowed, and the desktop's own picker still
//! decides what is shared; the camera and microphone stay refused. WebView2 (Windows)
//! and WKWebView (macOS) are left as they are.

use tauri::{Manager, Runtime, plugin};
use webkit2gtk::glib::prelude::*;
use webkit2gtk::{PermissionRequestExt, SettingsExt, UserMediaPermissionRequest, UserMediaPermissionRequestExt, WebViewExt};

/// A Tauri plugin, because its `on_webview_ready` runs before the page has loaded: the
/// setting has to be on by then for the page to get `navigator.mediaDevices`.
pub fn init<R: Runtime>() -> plugin::TauriPlugin<R> {
    plugin::Builder::new("capture")
        .on_webview_ready(|webview| {
            // The Browser panel's view isn't a Tauri webview, so this is only Tinkr's page.
            if webview.window().get_webview_window("main").is_none() {
                return;
            }
            // `with_webview` hands the closure the native view, on the UI thread.
            let result = webview.with_webview(|platform| {
                let view = platform.inner();
                if let Some(settings) = WebViewExt::settings(&view) {
                    settings.set_enable_media_stream(true);
                }
                // Returning true means "handled here"; false leaves other kinds of
                // request to WebKit's default, which refuses them.
                view.connect_permission_request(|_, request| {
                    // `downcast_ref` is None for requests that aren't about media.
                    let Some(media) = request.downcast_ref::<UserMediaPermissionRequest>() else {
                        return false;
                    };
                    // Screen sharing is the kind that asks for neither device.
                    if media.is_for_audio_device() || media.is_for_video_device() {
                        media.deny();
                    } else {
                        media.allow();
                    }
                    true
                });
            });
            // Without it Tinkr still runs; the panel says watching isn't supported.
            if let Err(e) = result {
                eprintln!("[tinkr] couldn't allow screen sharing: {e}");
            }
        })
        .build()
}
