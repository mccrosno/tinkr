//! The Browser panel's native view (SPEC.md "Browser panel"): a second webview, drawn on
//! top of Tinkr's own page, that shows web sites. The page (`src/browser/`) decides where
//! it goes and when it shows; this file creates it, locks it down and reports what it does.
//!
//! It is made with `wry`, the library Tauri itself uses, so Tauri doesn't know it exists.
//! That matters: **a web page in this view must never be able to call into Tinkr.** So
//! never give it an IPC handler, a custom protocol or a script that comes from the page.
//!
//! Windows has everything (`windows_extras`, through WebView2's own calls). Linux has it
//! too (`gtk_extras`, through WebKitGTK's): there the view sits in a GTK layer over the
//! page instead of a child window. macOS shows pages and follows their address, but can't
//! take pictures of them, read the console, cut holes for menus or keep Tinkr's shortcuts.
//!
//! **Threads.** A webview may only be touched from the main thread, and `wry::WebView`
//! can't be sent to another one. So it lives in a `thread_local` (one value per thread,
//! and only the main thread's is ever filled). Commands that only poke the view are plain
//! `fn`s, which Tauri runs on the main thread in the order the page sent them. Commands
//! that have to wait for an answer are `async` (they run elsewhere) and hand their work
//! to the main thread with `on_main`.

use serde::{Deserialize, Serialize};
use tauri::Url;

/// A rectangle in physical pixels: where the view goes (from the top left of Tinkr's
/// page), or a hole in it (from the top left of the view).
#[derive(Deserialize, Clone, Copy)]
pub struct Bounds {
    x: i32,
    y: i32,
    width: u32,
    height: u32,
}

/// A shortcut Tinkr keeps while the page has focus, as a Windows virtual key code.
#[derive(Deserialize, Clone, Copy)]
pub struct Chord {
    key: u32,
    ctrl: bool,
    shift: bool,
    alt: bool,
}

/// What the view tells the page. `#[serde(tag = "type")]` makes each variant a JSON
/// object with a `type` field, such as `{"type":"title","title":"Docs"}`.
#[derive(Serialize, Clone)]
#[serde(tag = "type", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[cfg_attr(not(windows), allow(dead_code))]
pub enum BrowserEvent {
    Url { url: String },
    Title { title: String },
    Loading { loading: bool },
    History { can_back: bool, can_forward: bool },
    Focus { focused: bool },
    Key { key: u32, ctrl: bool, shift: bool, alt: bool },
    /// A download that was cancelled.
    Download { url: String },
    /// An address that isn't a web page (`mailto:` and the like), which was not loaded.
    External { url: String },
    /// A console or network message from the DevTools protocol, as its JSON text.
    Devtools { method: String, params: String },
    /// The page's process died.
    Crashed,
}

/// The only addresses the view may load. Everything else (`file:`, `data:`, another
/// program's scheme) is refused, however it was asked for.
fn allowed(url: &str) -> bool {
    if url == "about:blank" {
        return true;
    }
    matches!(Url::parse(url), Ok(parsed) if matches!(parsed.scheme(), "http" | "https"))
}

#[tauri::command]
pub fn browser_supported() -> bool {
    true
}

pub use supported::*;

mod supported {
    use std::cell::RefCell;
    use std::rc::Rc;
    use std::sync::mpsc;
    use std::time::Duration;

    use tauri::{AppHandle, Emitter, Manager};
    use wry::dpi::{PhysicalPosition, PhysicalSize};
    use wry::{NewWindowResponse, PageLoadEvent, PermissionResponse, Rect, WebContext, WebViewBuilder};

    use super::{Bounds, BrowserEvent, Chord, allowed};

    pub(super) struct Browser {
        // Fields are dropped in this order: the view first, then the context it was made with.
        pub(super) view: wry::WebView,
        _context: WebContext,
    }

    /// `Creating` matters because making a webview runs the window's message loop while
    /// it waits, so another command can arrive in the middle of it.
    enum Slot {
        Empty,
        Creating,
        Open(Rc<Browser>),
    }

    thread_local! {
        // `RefCell` allows changing a value reached through a shared reference, checking at
        // run time that nobody else is using it. A release build aborts if that check
        // fails, so every borrow below ends before anything that could run other code.
        static SLOT: RefCell<Slot> = const { RefCell::new(Slot::Empty) };
        static KEYS: RefCell<Vec<Chord>> = const { RefCell::new(Vec::new()) };
    }

    /// The open view, if any. `Rc` is a counted pointer: cloning it is cheap and lets the
    /// borrow of `SLOT` end before the view is used.
    pub(super) fn current() -> Option<Rc<Browser>> {
        SLOT.with(|slot| match &*slot.borrow() {
            Slot::Open(browser) => Some(browser.clone()),
            _ => None,
        })
    }

    fn require() -> Result<Rc<Browser>, String> {
        current().ok_or_else(|| "The browser isn't open.".to_string())
    }

    pub(super) fn emit(app: &AppHandle, event: BrowserEvent) {
        // Only to Tinkr's own page. A failure means the window is closing.
        let _ = app.emit_to("main", "browser://event", event);
    }

    /// `to_string` for any error, to use with `map_err`.
    fn text(error: impl std::fmt::Display) -> String {
        error.to_string()
    }

    fn rect(bounds: Bounds) -> Rect {
        Rect {
            position: PhysicalPosition::new(bounds.x, bounds.y).into(),
            size: PhysicalSize::new(bounds.width.max(1), bounds.height.max(1)).into(),
        }
    }

    /// Run `work` on the main thread and wait for its answer. Only for `async` commands:
    /// calling this *from* the main thread would wait for itself forever.
    async fn on_main<T: Send + 'static>(
        app: &AppHandle,
        work: impl FnOnce(&AppHandle) -> Result<T, String> + Send + 'static,
    ) -> Result<T, String> {
        // A one-use pipe from the main thread back to this one.
        let (send, receive) = mpsc::channel();
        let handle = app.clone();
        // `move` hands `work`, `handle` and `send` over to the closure.
        app.run_on_main_thread(move || {
            let _ = send.send(work(&handle));
        })
        .map_err(text)?;
        wait(receive, Duration::from_secs(20)).await?
    }

    /// Wait for one value without blocking the threads other commands run on.
    async fn wait<T: Send + 'static>(receive: mpsc::Receiver<T>, limit: Duration) -> Result<T, String> {
        tauri::async_runtime::spawn_blocking(move || {
            receive.recv_timeout(limit).map_err(|_| "The browser didn't answer.".to_string())
        })
        .await
        .map_err(text)?
    }

    /// Create the view and load `url`, or just load it if the view exists.
    #[tauri::command]
    pub async fn browser_open(app: AppHandle, url: String, bounds: Bounds) -> Result<(), String> {
        if !allowed(&url) {
            return Err("Only web addresses can be opened.".into());
        }
        on_main(&app, move |app| open(app, &url, bounds)).await
    }

    fn open(app: &AppHandle, url: &str, bounds: Bounds) -> Result<(), String> {
        if let Some(browser) = current() {
            browser.view.set_bounds(rect(bounds)).map_err(text)?;
            return browser.view.load_url(url).map_err(text);
        }
        // Claim the slot, unless a creation is already under way.
        let busy = SLOT.with(|slot| {
            let mut slot = slot.borrow_mut();
            if matches!(*slot, Slot::Creating) {
                return true;
            }
            *slot = Slot::Creating;
            false
        });
        if busy {
            return Err("The browser is still starting.".into());
        }
        let built = build(app, url, bounds);
        SLOT.with(|slot| {
            let mut slot = slot.borrow_mut();
            // `browser_close` may have run while the view was being made. Then the new
            // view is dropped, which destroys it.
            let wanted = matches!(*slot, Slot::Creating);
            match built {
                Ok(browser) if wanted => {
                    *slot = Slot::Open(Rc::new(browser));
                    Ok(())
                }
                Ok(_) => Ok(()),
                Err(error) => {
                    *slot = Slot::Empty;
                    Err(error)
                }
            }
        })
    }

    fn build(app: &AppHandle, url: &str, bounds: Bounds) -> Result<Browser, String> {
        let window = app.get_webview_window("main").ok_or("Tinkr's window is gone.")?;

        // Cookies and cache of their own, apart from Tinkr's. Debug builds use another
        // folder: WebView2 won't share one between processes started differently.
        let folder = if cfg!(debug_assertions) { "browser-dev" } else { "browser" };
        let data = app.path().app_local_data_dir().map_err(text)?.join(folder);
        let mut context = WebContext::new(Some(data));

        // Each closure below keeps its own clone of the app handle (`move`).
        let on_navigation = app.clone();
        let on_new_window = app.clone();
        let on_title = app.clone();
        let on_load = app.clone();
        let on_download = app.clone();

        let builder = WebViewBuilder::new_with_web_context(&mut context)
            .with_url(url)
            .with_bounds(rect(bounds))
            .with_focused(false)
            .with_devtools(true)
            .with_general_autofill_enabled(false)
            .with_navigation_handler(move |url| {
                if allowed(&url) {
                    emit(&on_navigation, BrowserEvent::Loading { loading: true });
                    return true;
                }
                emit(&on_navigation, BrowserEvent::External { url });
                false
            })
            .with_new_window_req_handler(move |url, features| {
                if !allowed(&url) {
                    emit(&on_new_window, BrowserEvent::External { url });
                    return NewWindowResponse::Deny;
                }
                // A window with a size is a popup, such as a sign-in, which needs to stay
                // connected to the page that opened it.
                if features.size.is_some() {
                    return NewWindowResponse::Allow;
                }
                // Any other "new window" loads here, as there are no tabs yet.
                if let Some(browser) = current()
                    && let Err(error) = browser.view.load_url(&url)
                {
                    eprintln!("[tinkr] browser: {error}");
                }
                NewWindowResponse::Deny
            })
            .with_document_title_changed_handler(move |title| emit(&on_title, BrowserEvent::Title { title }))
            .with_on_page_load_handler(move |event, url| {
                // The address as each page starts and finishes loading: on macOS that's the
                // only way the address bar learns of a followed link (Windows and Linux are
                // also told of addresses changed by the page's script; see their extras).
                emit(&on_load, BrowserEvent::Url { url });
                if let PageLoadEvent::Finished = event {
                    emit(&on_load, BrowserEvent::Loading { loading: false });
                }
            })
            // Returning false cancels. Without a handler the file would be saved.
            .with_download_started_handler(move |url, _path| {
                emit(&on_download, BrowserEvent::Download { url });
                false
            })
            .with_permission_handler(|_kind| PermissionResponse::Deny);

        #[cfg(windows)]
        let builder = {
            use wry::WebViewBuilderExtWindows;
            // wry's own arguments also turn SmartScreen off; these leave it on.
            builder.with_additional_browser_args("--disable-features=msWebOOUI,msPdfOOUI")
        };

        #[cfg(any(windows, target_os = "macos"))]
        let view = builder.build_as_child(&window).map_err(|e| format!("couldn't start the browser: {e}"))?;
        // Linux: wry's child windows only work on X11, so the view goes into a GTK layer
        // over Tinkr's page instead (`gtk_extras::layer`), which works on Wayland too.
        #[cfg(not(any(windows, target_os = "macos")))]
        let view = {
            use wry::WebViewBuilderExtUnix;
            let layer = super::gtk_extras::layer(&window)?;
            let view = builder.build_gtk(&layer).map_err(|e| format!("couldn't start the browser: {e}"))?;
            super::gtk_extras::place(&view, bounds, true);
            view
        };

        #[cfg(windows)]
        super::windows_extras::attach(app, &view).map_err(|e| format!("couldn't set up the browser: {e}"))?;
        #[cfg(not(any(windows, target_os = "macos")))]
        super::gtk_extras::attach(app, &view);

        Ok(Browser { view, _context: context })
    }

    /// Move the view, cut `holes` out of it and show or hide it. Nothing happens when it
    /// isn't open.
    ///
    /// The view is always drawn above Tinkr's own page. The holes are how a menu or a
    /// dialog gets to be seen: where there's a hole, the view is neither drawn nor
    /// clickable, so what Tinkr drew there shows through.
    #[tauri::command]
    pub fn browser_place(bounds: Bounds, holes: Vec<Bounds>, visible: bool) -> Result<(), String> {
        let Some(browser) = current() else { return Ok(()) };
        #[cfg(any(windows, target_os = "macos"))]
        browser.view.set_bounds(rect(bounds)).map_err(text)?;
        #[cfg(windows)]
        super::windows_extras::clip(&browser.view, bounds, &holes).map_err(text)?;
        // Elsewhere there's no clipping, so anything in the way hides the whole view.
        let visible = visible && (cfg!(windows) || holes.is_empty());
        #[cfg(not(any(windows, target_os = "macos")))]
        super::gtk_extras::place(&browser.view, bounds, visible);
        browser.view.set_visible(visible).map_err(text)
    }

    #[tauri::command]
    pub fn browser_navigate(url: String) -> Result<(), String> {
        if !allowed(&url) {
            return Err("Only web addresses can be opened.".into());
        }
        require()?.view.load_url(&url).map_err(text)
    }

    /// `action` is "back", "forward", "reload", "stop", "focus", "devtools" or "clear".
    #[tauri::command]
    pub fn browser_action(app: AppHandle, action: String) -> Result<(), String> {
        // Giving the keyboard back to Tinkr works whether or not the view exists.
        if action == "unfocus" {
            let window = app.get_webview_window("main").ok_or("Tinkr's window is gone.")?;
            return window.as_ref().set_focus().map_err(text);
        }
        let browser = require()?;
        match action.as_str() {
            "back" => browser.view.go_back(),
            "forward" => browser.view.go_forward(),
            "reload" => browser.view.reload(),
            "focus" => browser.view.focus(),
            "clear" => browser.view.clear_all_browsing_data(),
            "stop" | "devtools" => {
                #[cfg(windows)]
                return super::windows_extras::action(&browser.view, &action).map_err(text);
                #[cfg(not(any(windows, target_os = "macos")))]
                return super::gtk_extras::action(&browser.view, &action);
                #[cfg(target_os = "macos")]
                return Err("Not supported on this system yet.".into());
            }
            _ => return Err(format!("unknown browser action: {action}")),
        }
        .map_err(text)
    }

    /// The shortcuts to take from the page.
    #[tauri::command]
    pub fn browser_keys(chords: Vec<Chord>) {
        KEYS.with(|keys| *keys.borrow_mut() = chords);
    }

    pub(super) fn claims(chord: Chord) -> bool {
        KEYS.with(|keys| {
            keys.borrow()
                .iter()
                .any(|k| k.key == chord.key && k.ctrl == chord.ctrl && k.shift == chord.shift && k.alt == chord.alt)
        })
    }

    #[tauri::command]
    pub fn browser_close() {
        // Take the view out first, so it's destroyed after the borrow has ended.
        let old = SLOT.with(|slot| std::mem::replace(&mut *slot.borrow_mut(), Slot::Empty));
        drop(old);
        #[cfg(not(any(windows, target_os = "macos")))]
        super::gtk_extras::hide();
    }

    /// The window moved: WebView2 needs telling, or its menus open in the wrong place.
    pub fn window_moved() {
        #[cfg(windows)]
        if let Some(browser) = current() {
            super::windows_extras::moved(&browser.view);
        }
    }

    /// The page's address, title and visible text, as JSON text. The script is fixed here:
    /// there is deliberately no command that runs a script from the page.
    const READ_PAGE: &str = r#"(() => {
        const text = (document.body && document.body.innerText) || '';
        return { url: location.href, title: document.title.slice(0, 500), text: text.slice(0, 60000), length: text.length };
    })()"#;

    #[tauri::command]
    pub async fn browser_text(app: AppHandle) -> Result<String, String> {
        let (send, receive) = mpsc::channel();
        on_main(&app, move |_| {
            require()?
                .view
                .evaluate_script_with_callback(READ_PAGE, move |json| {
                    let _ = send.send(json);
                })
                .map_err(text)
        })
        .await?;
        // A page stuck in a loop never answers.
        wait(receive, Duration::from_secs(10)).await
    }

    /// The few DevTools commands an agent's clicking, typing and scripts need
    /// (src/browser/control.ts), and the user's "pick an element" (src/browser/pick.ts).
    /// Windows only: WebKit has no such protocol for the app. Tinkr's sidecar asks the
    /// user before an agent does any of it.
    #[tauri::command]
    pub async fn browser_devtools(app: AppHandle, method: String, params: String) -> Result<String, String> {
        const ALLOWED: [&str; 11] = [
            "Runtime.evaluate",
            "Input.dispatchMouseEvent",
            "Input.dispatchKeyEvent",
            "Input.insertText",
            "Runtime.callFunctionOn",
            "DOM.enable",
            "DOM.disable",
            "DOM.resolveNode",
            "Overlay.enable",
            "Overlay.disable",
            "Overlay.setInspectMode",
        ];
        if !ALLOWED.contains(&method.as_str()) {
            return Err("That command isn't allowed.".into());
        }
        #[cfg(windows)]
        {
            let (send, receive) = mpsc::channel();
            on_main(&app, move |_| super::windows_extras::devtools(&require()?.view, &method, &params, send).map_err(text)).await?;
            // A click that opens an `alert()` is answered only once it is closed.
            wait(receive, Duration::from_secs(15)).await?
        }
        #[cfg(not(windows))]
        {
            let _ = (app, params);
            Err("Agents can only click and type in the browser on Windows so far.".into())
        }
    }

    /// A PNG of what the page shows, for Claude. It takes a second or two, and the view
    /// has to be showing: a hidden one never answers.
    #[tauri::command]
    pub async fn browser_snapshot(app: AppHandle) -> Result<tauri::ipc::Response, String> {
        #[cfg(windows)]
        {
            let (send, receive) = mpsc::channel();
            on_main(&app, move |_| super::windows_extras::capture(&require()?.view, send).map_err(text)).await?;
            let png = wait(receive, Duration::from_secs(5)).await??;
            Ok(tauri::ipc::Response::new(png))
        }
        // WebKitGTK draws the picture (the same code as the window's, in config.rs). The
        // pixels come back from the main thread and are encoded on a thread of their own.
        #[cfg(not(any(windows, target_os = "macos")))]
        {
            use wry::WebViewExtUnix;
            let (send, receive) = mpsc::channel();
            on_main(&app, move |_| {
                crate::config::webkit_snapshot(&require()?.view.webview(), send);
                Ok(())
            })
            .await?;
            let pixels = wait(receive, Duration::from_secs(5)).await??;
            let png = tauri::async_runtime::spawn_blocking(move || crate::config::cairo_png(&pixels)).await.map_err(text)??;
            Ok(tauri::ipc::Response::new(png))
        }
        #[cfg(target_os = "macos")]
        {
            let _ = app;
            Err("Taking a picture of the page isn't supported on this system yet.".into())
        }
    }

    /// Start or stop passing on the page's console and network errors.
    #[tauri::command]
    pub fn browser_console_capture(app: AppHandle, enabled: bool) -> Result<(), String> {
        #[cfg(windows)]
        {
            let _ = app;
            super::windows_extras::console(&require()?.view, enabled).map_err(text)
        }
        #[cfg(not(any(windows, target_os = "macos")))]
        return super::gtk_extras::console(&app, &require()?.view, enabled);
        #[cfg(target_os = "macos")]
        {
            let _ = (app, enabled);
            Err("Reading the console isn't supported on this system yet.".into())
        }
    }
}

/// What only WebView2 offers, called through its COM interfaces. COM calls are `unsafe`
/// to Rust because it can't check what happens on the other side.
#[cfg(windows)]
mod windows_extras {
    use std::sync::mpsc::Sender;

    use tauri::{AppHandle, Manager};
    use webview2_com::Microsoft::Web::WebView2::Win32::*;
    use webview2_com::{
        AcceleratorKeyPressedEventHandler, CallDevToolsProtocolMethodCompletedHandler,
        CapturePreviewCompletedHandler, DevToolsProtocolEventReceivedEventHandler, FocusChangedEventHandler,
        HistoryChangedEventHandler, ProcessFailedEventHandler, SourceChangedEventHandler, take_pwstr,
    };
    use windows::Win32::Foundation::E_OUTOFMEMORY;
    use windows::Win32::Graphics::Gdi::{CombineRgn, CreateRectRgn, DeleteObject, RGN_DIFF, SetWindowRgn};
    use windows::Win32::System::Com::{IStream, STREAM_SEEK_SET};
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetKeyState, VK_CONTROL, VK_MENU, VK_SHIFT};
    use windows::Win32::UI::Shell::SHCreateMemStream;
    use windows::core::{BOOL, HSTRING, PWSTR, Result, w};
    use wry::WebViewExtWindows;

    use super::supported::{claims, emit};
    use super::{Bounds, BrowserEvent, Chord};

    /// DevTools events that carry console messages, uncaught errors and failed requests, and
    /// the two that end picking an element. The engine sends these; a page can't.
    const DEVTOOLS_EVENTS: [&str; 5] = [
        "Runtime.consoleAPICalled",
        "Runtime.exceptionThrown",
        "Log.entryAdded",
        "Overlay.inspectNodeRequested",
        "Overlay.inspectModeCanceled",
    ];

    /// A message longer than this is dropped rather than sent on.
    const LONGEST_MESSAGE: usize = 64 * 1024;

    pub fn attach(app: &AppHandle, view: &wry::WebView) -> Result<()> {
        let webview = view.webview();
        let controller = view.controller();
        // Event registration returns a token for removing the handler, which we never do.
        let mut token = 0i64;
        unsafe {
            let settings = webview.Settings()?;
            // No messages or objects between the page and this program.
            settings.SetIsWebMessageEnabled(false)?;
            settings.SetAreHostObjectsAllowed(false)?;

            let handle = app.clone();
            webview.add_SourceChanged(
                &SourceChangedEventHandler::create(Box::new(move |webview, _| {
                    if let Some(webview) = webview {
                        let mut url = PWSTR::null();
                        webview.Source(&mut url)?;
                        // `take_pwstr` copies the text and frees WebView2's copy.
                        emit(&handle, BrowserEvent::Url { url: take_pwstr(url) });
                    }
                    Ok(())
                })),
                &mut token,
            )?;

            let handle = app.clone();
            webview.add_HistoryChanged(
                &HistoryChangedEventHandler::create(Box::new(move |webview, _| {
                    if let Some(webview) = webview {
                        let (mut back, mut forward) = (BOOL::default(), BOOL::default());
                        webview.CanGoBack(&mut back)?;
                        webview.CanGoForward(&mut forward)?;
                        emit(
                            &handle,
                            BrowserEvent::History { can_back: back.as_bool(), can_forward: forward.as_bool() },
                        );
                    }
                    Ok(())
                })),
                &mut token,
            )?;

            let handle = app.clone();
            webview.add_ProcessFailed(
                &ProcessFailedEventHandler::create(Box::new(move |_, _| {
                    emit(&handle, BrowserEvent::Crashed);
                    Ok(())
                })),
                &mut token,
            )?;

            let handle = app.clone();
            controller.add_GotFocus(
                &FocusChangedEventHandler::create(Box::new(move |_, _| {
                    emit(&handle, BrowserEvent::Focus { focused: true });
                    Ok(())
                })),
                &mut token,
            )?;
            let handle = app.clone();
            controller.add_LostFocus(
                &FocusChangedEventHandler::create(Box::new(move |_, _| {
                    emit(&handle, BrowserEvent::Focus { focused: false });
                    Ok(())
                })),
                &mut token,
            )?;

            // Key presses WebView2 would act on itself (with Ctrl or Alt, F keys, Escape).
            // A page's scripts can't cause this event.
            let handle = app.clone();
            controller.add_AcceleratorKeyPressed(
                &AcceleratorKeyPressedEventHandler::create(Box::new(move |_, args| {
                    let Some(args) = args else { return Ok(()) };
                    let mut kind = COREWEBVIEW2_KEY_EVENT_KIND::default();
                    args.KeyEventKind(&mut kind)?;
                    if kind != COREWEBVIEW2_KEY_EVENT_KIND_KEY_DOWN && kind != COREWEBVIEW2_KEY_EVENT_KIND_SYSTEM_KEY_DOWN {
                        return Ok(());
                    }
                    let mut key = 0u32;
                    args.VirtualKey(&mut key)?;
                    // A negative state means the key is down.
                    let down = |vk: u16| GetKeyState(i32::from(vk)) < 0;
                    let chord = Chord {
                        key,
                        ctrl: down(VK_CONTROL.0),
                        shift: down(VK_SHIFT.0),
                        alt: down(VK_MENU.0),
                    };
                    if claims(chord) {
                        args.SetHandled(true)?;
                        // So that what the shortcut opens gets the keyboard.
                        if let Some(window) = handle.get_webview_window("main") {
                            let _ = window.as_ref().set_focus();
                        }
                        let Chord { key, ctrl, shift, alt } = chord;
                        emit(&handle, BrowserEvent::Key { key, ctrl, shift, alt });
                    }
                    Ok(())
                })),
                &mut token,
            )?;

            for method in DEVTOOLS_EVENTS {
                let handle = app.clone();
                let receiver = webview.GetDevToolsProtocolEventReceiver(&HSTRING::from(method))?;
                receiver.add_DevToolsProtocolEventReceived(
                    &DevToolsProtocolEventReceivedEventHandler::create(Box::new(move |_, args| {
                        let Some(args) = args else { return Ok(()) };
                        let mut json = PWSTR::null();
                        args.ParameterObjectAsJson(&mut json)?;
                        let params = take_pwstr(json);
                        if params.len() <= LONGEST_MESSAGE {
                            emit(&handle, BrowserEvent::Devtools { method: method.to_string(), params });
                        }
                        Ok(())
                    })),
                    &mut token,
                )?;
            }
        }
        Ok(())
    }

    pub fn console(view: &wry::WebView, enabled: bool) -> Result<()> {
        let methods = if enabled {
            [w!("Runtime.enable"), w!("Log.enable")]
        } else {
            [w!("Runtime.disable"), w!("Log.disable")]
        };
        let webview = view.webview();
        for method in methods {
            unsafe {
                webview.CallDevToolsProtocolMethod(
                    method,
                    w!("{}"),
                    &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(|_, _| Ok(()))),
                )?;
            }
        }
        Ok(())
    }

    /// One DevTools command; its answer (JSON text) goes down `send`.
    pub fn devtools(
        view: &wry::WebView,
        method: &str,
        params: &str,
        send: Sender<std::result::Result<String, String>>,
    ) -> Result<()> {
        unsafe {
            view.webview().CallDevToolsProtocolMethod(
                &HSTRING::from(method),
                &HSTRING::from(params),
                &CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |outcome, json| {
                    let _ = send.send(outcome.map(|()| json).map_err(|e| e.to_string()));
                    Ok(())
                })),
            )
        }
    }

    pub fn action(view: &wry::WebView, action: &str) -> Result<()> {
        let webview = view.webview();
        unsafe {
            if action == "stop" { webview.Stop() } else { webview.OpenDevToolsWindow() }
        }
    }

    /// Shape the view's window to its rectangle minus `holes`.
    pub fn clip(view: &wry::WebView, bounds: Bounds, holes: &[Bounds]) -> Result<()> {
        let window = view.hwnd();
        // A "region" is Windows' name for a shape made of rectangles.
        unsafe {
            if holes.is_empty() {
                SetWindowRgn(window, None, true);
                return Ok(());
            }
            let shape = CreateRectRgn(0, 0, bounds.width as i32, bounds.height as i32);
            for hole in holes {
                let cut = CreateRectRgn(
                    hole.x,
                    hole.y,
                    hole.x.saturating_add(hole.width as i32),
                    hole.y.saturating_add(hole.height as i32),
                );
                CombineRgn(Some(shape), Some(shape), Some(cut), RGN_DIFF);
                let _ = DeleteObject(cut.into());
            }
            // The window owns `shape` from here on, so it isn't deleted here.
            SetWindowRgn(window, Some(shape), true);
        }
        Ok(())
    }

    pub fn moved(view: &wry::WebView) {
        // A failure only means a menu may open in the wrong place.
        let _ = unsafe { view.controller().NotifyParentWindowPositionChanged() };
    }

    /// Ask for a picture of the page. The PNG (or why there isn't one) is sent later.
    pub fn capture(view: &wry::WebView, send: Sender<std::result::Result<Vec<u8>, String>>) -> Result<()> {
        unsafe {
            // A stream in memory for WebView2 to write the picture into.
            let stream = SHCreateMemStream(None).ok_or_else(|| windows::core::Error::from(E_OUTOFMEMORY))?;
            let filled = stream.clone();
            view.webview().CapturePreview(
                COREWEBVIEW2_CAPTURE_PREVIEW_IMAGE_FORMAT_PNG,
                &stream,
                &CapturePreviewCompletedHandler::create(Box::new(move |result| {
                    let png = result.and_then(|()| read_all(&filled)).map_err(|e| e.to_string());
                    let _ = send.send(png);
                    Ok(())
                })),
            )
        }
    }

    fn read_all(stream: &IStream) -> Result<Vec<u8>> {
        let mut bytes = Vec::new();
        let mut chunk = [0u8; 64 * 1024];
        unsafe {
            stream.Seek(0, STREAM_SEEK_SET, None)?;
            loop {
                let mut read = 0u32;
                stream.Read(chunk.as_mut_ptr().cast(), chunk.len() as u32, Some(&mut read)).ok()?;
                if read == 0 {
                    return Ok(bytes);
                }
                bytes.extend_from_slice(&chunk[..read as usize]);
            }
        }
    }
}

/// Linux and the BSDs: what WebKitGTK offers beyond wry, through the `webkit2gtk` and
/// `gtk` crates (the same ones wry and Tauri use). Everything here runs on the main thread.
#[cfg(not(any(windows, target_os = "macos")))]
mod gtk_extras {
    use std::cell::RefCell;
    use std::time::Duration;

    use gtk::glib::{ControlFlow, Propagation, SourceId};
    use gtk::prelude::*;
    use tauri::{AppHandle, Manager};
    use webkit2gtk::{
        LoadEvent, UserContentInjectedFrames, UserContentManagerExt, UserScript, UserScriptInjectionTime, WebInspectorExt,
        WebViewExt,
    };
    use wry::WebViewExtUnix;

    use super::supported::{claims, current, emit};
    use super::{Bounds, BrowserEvent, Chord, console_events, key_code};

    thread_local! {
        /// The box over Tinkr's page that holds the view, made the first time it opens.
        static LAYER: RefCell<Option<gtk::Box>> = const { RefCell::new(None) };
        /// While the console is being read: the recorder script and the timer reading it.
        static CONSOLE: RefCell<Option<(UserScript, SourceId)>> = const { RefCell::new(None) };
    }

    /// The box over Tinkr's page that the view goes in, made the first time.
    ///
    /// Tauri puts the page's webview in a `gtk::Box` that fills the window. It's moved into
    /// a `gtk::Overlay`, which draws more children on top of its main one. The child added
    /// is a box the view fills, kept to the view's rectangle (`place`) and hidden with it:
    /// the Overlay gives each such child a window of its own, and one over the whole page
    /// (the first version) left the page black where it hadn't been drawn again since.
    pub fn layer(window: &tauri::WebviewWindow) -> Result<gtk::Box, String> {
        if let Some(holder) = LAYER.with(|layer| layer.borrow().clone()) {
            return Ok(holder);
        }
        let vbox = window.default_vbox().map_err(|e| e.to_string())?;
        // GTK objects are counted references: `page` keeps the page's webview alive while
        // it is out of the box, between `remove` and `add`.
        let page = vbox
            .children()
            .into_iter()
            .find(|child| child.is::<webkit2gtk::WebView>())
            .ok_or("couldn't find Tinkr's page in its window")?;
        let had_focus = page.has_focus();
        vbox.remove(&page);
        let overlay = gtk::Overlay::new();
        overlay.add(&page);
        // Placed by its margins from the top left (`place`). The Overlay keeps margins
        // outside the child's window, so that window covers only the view.
        let holder = gtk::Box::new(gtk::Orientation::Vertical, 0);
        holder.set_halign(gtk::Align::Start);
        holder.set_valign(gtk::Align::Start);
        // Hidden until `place` shows it, even by `show_all` below.
        holder.set_no_show_all(true);
        overlay.add_overlay(&holder);
        vbox.pack_start(&overlay, true, true, 0);
        overlay.show_all();
        if had_focus {
            page.grab_focus();
        }
        LAYER.with(|layer| *layer.borrow_mut() = Some(holder.clone()));
        Ok(holder)
    }

    /// Put the view at `bounds` (physical pixels from the page's top left) and show or
    /// hide it. GTK counts in logical pixels, so they're divided by the screen's scale (2
    /// on a "200%" screen).
    pub fn place(view: &wry::WebView, bounds: Bounds, visible: bool) {
        let Some(holder) = LAYER.with(|layer| layer.borrow().clone()) else { return };
        let scale = f64::from(view.webview().scale_factor().max(1));
        let logical = |n: f64| (n / scale).round() as i32;
        // Shown first: a size given while hidden was ignored when it came back.
        holder.set_visible(visible);
        holder.set_margin_start(logical(f64::from(bounds.x)).max(0));
        holder.set_margin_top(logical(f64::from(bounds.y)).max(0));
        holder.set_size_request(logical(f64::from(bounds.width)).max(1), logical(f64::from(bounds.height)).max(1));
    }

    /// The view is gone: hide its box, so nothing is left over the page.
    pub fn hide() {
        if let Some(holder) = LAYER.with(|layer| layer.borrow().clone()) {
            holder.set_visible(false);
        }
    }

    /// Report what the view does that wry doesn't pass on, and keep Tinkr's shortcuts.
    /// Each closure keeps its own clone of the app handle (`move`).
    pub fn attach(app: &AppHandle, view: &wry::WebView) {
        let webview = view.webview();

        // The address, also when the page's script changes it (`history.pushState`).
        let handle = app.clone();
        webview.connect_uri_notify(move |webview| {
            if let Some(url) = webview.uri() {
                emit(&handle, BrowserEvent::Url { url: url.to_string() });
            }
            history(&handle, webview);
        });
        let handle = app.clone();
        webview.connect_load_changed(move |webview, event| {
            if event == LoadEvent::Committed {
                history(&handle, webview);
            }
        });

        let handle = app.clone();
        webview.connect_web_process_terminated(move |_, _| emit(&handle, BrowserEvent::Crashed));

        let handle = app.clone();
        webview.connect_focus_in_event(move |_, _| {
            emit(&handle, BrowserEvent::Focus { focused: true });
            Propagation::Proceed
        });
        let handle = app.clone();
        webview.connect_focus_out_event(move |_, _| {
            emit(&handle, BrowserEvent::Focus { focused: false });
            Propagation::Proceed
        });

        // A page's scripts can't cause this signal: it's the real keyboard.
        let handle = app.clone();
        webview.connect_key_press_event(move |_, event| {
            let Some(chord) = chord_of(event) else { return Propagation::Proceed };
            if !claims(chord) {
                return Propagation::Proceed;
            }
            // So that what the shortcut opens gets the keyboard.
            if let Some(window) = handle.get_webview_window("main") {
                let _ = window.as_ref().set_focus();
            }
            let Chord { key, ctrl, shift, alt } = chord;
            emit(&handle, BrowserEvent::Key { key, ctrl, shift, alt });
            Propagation::Stop
        });
    }

    fn history(app: &AppHandle, webview: &webkit2gtk::WebView) {
        emit(app, BrowserEvent::History { can_back: webview.can_go_back(), can_forward: webview.can_go_forward() });
    }

    /// The pressed key as a chord, with Windows' code for the key (what the page's list of
    /// shortcuts uses, see src/browser/chords.ts). The key's meaning without modifiers is
    /// used, so Ctrl+Shift+1 is "1" with Shift, not "!".
    fn chord_of(event: &gtk::gdk::EventKey) -> Option<Chord> {
        use gtk::gdk::ModifierType;
        let display = gtk::gdk::Display::default()?;
        let keymap = gtk::gdk::Keymap::for_display(&display)?;
        let (base, ..) = keymap.translate_keyboard_state(
            u32::from(event.hardware_keycode()),
            ModifierType::empty(),
            i32::from(event.group()),
        )?;
        let state = event.state();
        Some(Chord {
            key: key_code(&gtk::gdk::keys::Key::from(base).name()?)?,
            ctrl: state.contains(ModifierType::CONTROL_MASK),
            shift: state.contains(ModifierType::SHIFT_MASK),
            alt: state.contains(ModifierType::MOD1_MASK),
        })
    }

    /// "stop" or "devtools" (WebKit's own inspector, in a window of its own; wry turned it
    /// on with `with_devtools`).
    pub fn action(view: &wry::WebView, action: &str) -> Result<(), String> {
        let webview = view.webview();
        if action == "stop" {
            webview.stop_loading();
        } else {
            webview.inspector().ok_or("The page inspector isn't available.")?.show();
        }
        Ok(())
    }

    /// Tinkr's console recorder, a fixed script (never one from the page). It keeps what
    /// the page logs, its uncaught errors and the files it failed to load, already shaped
    /// as the DevTools events Windows sends (src/browser/console.ts reads both), in a list
    /// that `READ_CONSOLE` empties. Nothing goes from the page to Tinkr by itself: Tinkr
    /// reads the list, as it reads the page's text. The page can see and change the list,
    /// but what's in it is the page's own text either way.
    const CONSOLE_HOOK: &str = r#"(() => {
        if (window.__tinkrConsole) return;
        const list = [];
        Object.defineProperty(window, '__tinkrConsole', { value: list });
        const add = (method, params) => { if (list.length < 500) list.push({ method, params }); };
        const show = (value) => {
            if (typeof value === 'string') return value;
            // WebKit's stack is only the places, without "Error: message" first.
            if (value instanceof Error) return value.stack ? String(value) + '\n' + value.stack : String(value);
            try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
        };
        for (const type of ['log', 'info', 'warn', 'error', 'debug']) {
            const original = console[type];
            console[type] = function (...args) {
                add('Runtime.consoleAPICalled', { type, args: args.map((a) => ({ type: 'string', value: show(a).slice(0, 2000) })) });
                return original.apply(this, args);
            };
        }
        addEventListener('error', (e) => {
            if (e.target && e.target !== window) {
                const url = String(e.target.src || e.target.href || '');
                add('Log.entryAdded', { entry: { level: 'error', text: 'Failed to load ' + url, url } });
            } else {
                const text = String(e.message || 'Error');
                add('Runtime.exceptionThrown', { exceptionDetails: { text, url: String(e.filename || ''), lineNumber: (e.lineno || 1) - 1, exception: { description: e.error ? show(e.error) : text } } });
            }
        }, true);
        addEventListener('unhandledrejection', (e) => {
            add('Runtime.exceptionThrown', { exceptionDetails: { text: 'Uncaught (in promise)', exception: { description: 'Uncaught (in promise) ' + show(e.reason) } } });
        });
    })()"#;

    const READ_CONSOLE: &str = "(window.__tinkrConsole || []).splice(0)";

    /// Start or stop reading the page's console: the recorder goes into every page loaded
    /// from now on and the one showing, and a timer reads its list twice a second.
    pub fn console(app: &AppHandle, view: &wry::WebView, enabled: bool) -> Result<(), String> {
        let manager = view.webview().user_content_manager().ok_or("The page's scripts can't be reached.")?;
        // Whatever was running stops first. `take` leaves None behind.
        if let Some((script, timer)) = CONSOLE.with(|console| console.borrow_mut().take()) {
            manager.remove_script(&script);
            timer.remove();
        }
        if !enabled {
            return Ok(());
        }
        let script = UserScript::new(CONSOLE_HOOK, UserContentInjectedFrames::TopFrame, UserScriptInjectionTime::Start, &[], &[]);
        manager.add_script(&script);
        view.evaluate_script(CONSOLE_HOOK).map_err(|e| e.to_string())?;
        let handle = app.clone();
        let timer = gtk::glib::timeout_add_local(Duration::from_millis(500), move || {
            if let Some(browser) = current() {
                let handle = handle.clone();
                // The callback gets the list as JSON text.
                let _ = browser.view.evaluate_script_with_callback(READ_CONSOLE, move |json| {
                    for (method, params) in console_events(&json) {
                        emit(&handle, BrowserEvent::Devtools { method, params });
                    }
                });
            }
            ControlFlow::Continue
        });
        CONSOLE.with(|console| *console.borrow_mut() = Some((script, timer)));
        Ok(())
    }
}

/// Linux: a key's GDK name (`gdk_keyval_name`) as Windows' key code, the way the page's
/// list of shortcuts names keys (src/browser/chords.ts), or None for a key it can't hold.
#[cfg(any(not(any(windows, target_os = "macos")), test))]
fn key_code(name: &str) -> Option<u32> {
    // A letter or a digit: its capital letter's character code ("a" and "A" are 0x41).
    if let [c] = name.as_bytes()
        && c.is_ascii_alphanumeric()
    {
        return Some(u32::from(c.to_ascii_uppercase()));
    }
    // F1 is 0x70, F24 is 0x87.
    if let Some(n) = name.strip_prefix('F').and_then(|n| n.parse::<u32>().ok())
        && (1..=24).contains(&n)
    {
        return Some(0x6f + n);
    }
    Some(match name {
        "BackSpace" => 0x08,
        "Tab" | "ISO_Left_Tab" => 0x09,
        "Return" | "KP_Enter" => 0x0d,
        "Escape" => 0x1b,
        "space" => 0x20,
        "Page_Up" | "Prior" => 0x21,
        "Page_Down" | "Next" => 0x22,
        "End" => 0x23,
        "Home" => 0x24,
        "Left" => 0x25,
        "Up" => 0x26,
        "Right" => 0x27,
        "Down" => 0x28,
        "Insert" => 0x2d,
        "Delete" => 0x2e,
        "semicolon" => 0xba,
        "equal" | "plus" => 0xbb,
        "comma" => 0xbc,
        "minus" => 0xbd,
        "period" => 0xbe,
        "slash" => 0xbf,
        "grave" => 0xc0,
        "bracketleft" => 0xdb,
        "backslash" => 0xdc,
        "bracketright" => 0xdd,
        "apostrophe" => 0xde,
        _ => return None,
    })
}

/// Linux: the entries the console recorder kept (see `gtk_extras::CONSOLE_HOOK`), as
/// (method, params as JSON text) for `BrowserEvent::Devtools`. The page can put anything
/// in the list, so only the three methods the page's reader knows are passed on, each no
/// longer than Windows allows.
#[cfg(any(not(any(windows, target_os = "macos")), test))]
fn console_events(json: &str) -> Vec<(String, String)> {
    const METHODS: [&str; 3] = ["Runtime.consoleAPICalled", "Runtime.exceptionThrown", "Log.entryAdded"];
    const LONGEST_MESSAGE: usize = 64 * 1024;
    let Ok(serde_json::Value::Array(items)) = serde_json::from_str(json) else { return Vec::new() };
    items
        .iter()
        .filter_map(|item| {
            let method = item.get("method")?.as_str()?;
            let params = item.get("params").filter(|p| p.is_object())?;
            let method = *METHODS.iter().find(|m| **m == method)?;
            let params = params.to_string();
            (params.len() <= LONGEST_MESSAGE).then(|| (method.to_string(), params))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::{allowed, console_events, key_code};

    #[test]
    fn web_addresses_are_allowed() {
        for url in ["http://localhost:3000/a", "https://example.com", "about:blank", "HTTPS://EXAMPLE.COM"] {
            assert!(allowed(url), "{url}");
        }
    }

    #[test]
    fn everything_else_is_refused() {
        for url in [
            "file:///C:/Windows/win.ini",
            "data:text/html,hi",
            "javascript:alert(1)",
            "blob:https://example.com/1",
            "mailto:a@b.c",
            "ms-settings:privacy",
            "ipc://localhost/pty_spawn",
            "tinkr-plugin://localhost/x",
            "about:config",
            "example.com",
            "",
        ] {
            assert!(!allowed(url), "{url}");
        }
    }

    #[test]
    fn gdk_key_names_become_the_codes_the_page_uses() {
        // The same codes as src/browser/chords.ts gives the shortcuts.
        assert_eq!(key_code("a"), Some(0x41));
        assert_eq!(key_code("P"), Some(0x50));
        assert_eq!(key_code("7"), Some(0x37));
        assert_eq!(key_code("F1"), Some(0x70));
        assert_eq!(key_code("F24"), Some(0x87));
        assert_eq!(key_code("Return"), Some(0x0d));
        assert_eq!(key_code("ISO_Left_Tab"), Some(0x09));
        assert_eq!(key_code("grave"), Some(0xc0));
        assert_eq!(key_code("bracketright"), Some(0xdd));
        for name in ["F0", "F25", "Shift_L", "dead_acute", "", "ab"] {
            assert_eq!(key_code(name), None, "{name}");
        }
    }

    #[test]
    fn only_the_console_messages_the_page_reads_are_passed_on() {
        let json = r#"[
            {"method":"Runtime.consoleAPICalled","params":{"type":"log","args":[]}},
            {"method":"Runtime.exceptionThrown","params":{"exceptionDetails":{}}},
            {"method":"Log.entryAdded","params":{"entry":{}}},
            {"method":"Page.navigate","params":{"url":"file:///etc/passwd"}},
            {"method":"Runtime.consoleAPICalled","params":"not an object"},
            {"method":42,"params":{}},
            "text"
        ]"#;
        let events = console_events(json);
        let methods: Vec<&str> = events.iter().map(|(m, _)| m.as_str()).collect();
        assert_eq!(methods, ["Runtime.consoleAPICalled", "Runtime.exceptionThrown", "Log.entryAdded"]);
        assert_eq!(events[0].1, r#"{"args":[],"type":"log"}"#);
        assert!(console_events("not json").is_empty());
        assert!(console_events(r#"{"method":"Log.entryAdded"}"#).is_empty());

        let long = format!(r#"[{{"method":"Log.entryAdded","params":{{"text":"{}"}}}}]"#, "x".repeat(70_000));
        assert!(console_events(&long).is_empty());
    }
}
