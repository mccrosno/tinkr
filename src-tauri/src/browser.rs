//! The Browser panel's native view (SPEC.md "Browser panel"): a second webview, drawn on
//! top of Tinkr's own page, that shows web sites. The page (`src/browser/`) decides where
//! it goes and when it shows; this file creates it, locks it down and reports what it does.
//!
//! It is made with `wry`, the library Tauri itself uses, so Tauri doesn't know it exists.
//! That matters: **a web page in this view must never be able to call into Tinkr.** So
//! never give it an IPC handler, a custom protocol or a script that comes from the page.
//!
//! Windows has everything. macOS shows pages but can't take pictures of them or read the
//! console, and Linux isn't supported (see `unsupported` at the bottom).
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
    cfg!(any(windows, target_os = "macos"))
}

#[cfg(any(windows, target_os = "macos"))]
pub use supported::*;

#[cfg(any(windows, target_os = "macos"))]
mod supported {
    use std::cell::RefCell;
    use std::rc::Rc;
    use std::sync::mpsc;
    use std::time::Duration;

    use tauri::{AppHandle, Emitter, Manager};
    use wry::dpi::{PhysicalPosition, PhysicalSize};
    use wry::{NewWindowResponse, PageLoadEvent, PermissionResponse, Rect, WebContext, WebViewBuilder};

    use super::{Bounds, BrowserEvent, Chord, allowed};

    struct Browser {
        // Fields are dropped in this order: the view first, then the context it was made with.
        view: wry::WebView,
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
    fn current() -> Option<Rc<Browser>> {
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
            .with_on_page_load_handler(move |event, _url| {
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

        let view = builder.build_as_child(&window).map_err(|e| format!("couldn't start the browser: {e}"))?;

        #[cfg(windows)]
        super::windows_extras::attach(app, &view).map_err(|e| format!("couldn't set up the browser: {e}"))?;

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
        browser.view.set_bounds(rect(bounds)).map_err(text)?;
        #[cfg(windows)]
        super::windows_extras::clip(&browser.view, bounds, &holes).map_err(text)?;
        // Elsewhere there's no clipping, so anything in the way hides the whole view.
        let visible = visible && (cfg!(windows) || holes.is_empty());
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
                #[cfg(not(windows))]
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
        #[cfg(not(windows))]
        {
            let _ = app;
            Err("Taking a picture of the page isn't supported on this system yet.".into())
        }
    }

    /// Start or stop passing on the page's console and network errors.
    #[tauri::command]
    pub fn browser_console_capture(enabled: bool) -> Result<(), String> {
        #[cfg(windows)]
        return super::windows_extras::console(&require()?.view, enabled).map_err(text);
        #[cfg(not(windows))]
        {
            let _ = enabled;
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

    /// DevTools events that carry console messages, uncaught errors and failed requests.
    const DEVTOOLS_EVENTS: [&str; 3] = ["Runtime.consoleAPICalled", "Runtime.exceptionThrown", "Log.entryAdded"];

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

/// Linux: the same commands, each saying it isn't supported.
#[cfg(not(any(windows, target_os = "macos")))]
pub use unsupported::*;

#[cfg(not(any(windows, target_os = "macos")))]
mod unsupported {
    use tauri::AppHandle;

    use super::{Bounds, Chord};

    fn no<T>() -> Result<T, String> {
        Err("The browser isn't supported on this system yet.".into())
    }

    #[tauri::command]
    pub async fn browser_open(url: String, bounds: Bounds) -> Result<(), String> {
        let _ = (super::allowed(&url), bounds.x, bounds.y, bounds.width, bounds.height);
        no()
    }

    #[tauri::command]
    pub fn browser_place(_bounds: Bounds, _holes: Vec<Bounds>, _visible: bool) -> Result<(), String> {
        Ok(())
    }

    #[tauri::command]
    pub fn browser_navigate(_url: String) -> Result<(), String> {
        no()
    }

    #[tauri::command]
    pub fn browser_action(_app: AppHandle, _action: String) -> Result<(), String> {
        no()
    }

    #[tauri::command]
    pub fn browser_keys(chords: Vec<Chord>) {
        let _ = chords.iter().map(|c| (c.key, c.ctrl, c.shift, c.alt)).count();
    }

    #[tauri::command]
    pub fn browser_close() {}

    pub fn window_moved() {}

    #[tauri::command]
    pub async fn browser_text() -> Result<String, String> {
        no()
    }

    #[tauri::command]
    pub async fn browser_snapshot() -> Result<(), String> {
        no()
    }

    #[tauri::command]
    pub fn browser_console_capture(_enabled: bool) -> Result<(), String> {
        no()
    }
}

#[cfg(test)]
mod tests {
    use super::allowed;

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
}
