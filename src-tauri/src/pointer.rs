//! Holding the mouse pointer in a rectangle, and moving it, for plugins and Claude
//! (SPEC.md "Pointer notes"). Part of the host API module. Windows only: elsewhere the
//! commands say it isn't supported.
//!
//! A *hold* only exists while the primary mouse button is down. The rules that end one
//! live here, not in the page, so they work when the page's JavaScript is stuck:
//! the button comes up, Tinkr loses focus, Escape is pressed, or the page stops saying
//! it is alive.

use serde::{Deserialize, Serialize};
use tauri::{WebviewWindow, ipc::Channel};

/// A rectangle in the page, in CSS pixels from the top left of the window's contents.
/// Only Windows reads its fields; elsewhere the commands refuse before looking.
#[derive(Deserialize, Clone, Copy)]
#[cfg_attr(not(windows), allow(dead_code))]
pub struct Area {
    x: f64,
    y: f64,
    width: f64,
    height: f64,
}

/// What a hold tells the page. `#[serde(tag = "type")]` makes each variant a JSON object
/// with a `type` field, such as `{"type":"push","dx":3,...}`.
#[derive(Serialize, Clone)]
#[serde(tag = "type", rename_all = "camelCase")]
#[cfg_attr(not(windows), allow(dead_code))]
pub enum PointerEvent {
    /// A movement the user tried to make, in CSS pixels, whether or not the pointer could.
    Push { dx: f64, dy: f64, time: u32 },
    /// Rust ended the hold by itself, and why.
    Released { reason: &'static str },
}

#[tauri::command]
pub fn pointer_supported() -> bool {
    cfg!(windows)
}

// The commands below are not `async`, so Tauri runs them on the main thread, one at a
// time and in the order the page sent them.

#[tauri::command]
pub fn pointer_hold(window: WebviewWindow, area: Area, scale: f64, on_event: Channel<PointerEvent>) -> Result<u32, String> {
    #[cfg(windows)]
    return win::hold(&window, area, scale, on_event);
    #[cfg(not(windows))]
    {
        let _ = (window, area, scale, on_event);
        Err("unsupported".into())
    }
}

#[tauri::command]
pub fn pointer_area(window: WebviewWindow, id: u32, area: Area, scale: f64) -> Result<(), String> {
    #[cfg(windows)]
    return win::set_area(&window, id, area, scale);
    #[cfg(not(windows))]
    {
        let _ = (window, id, area, scale);
        Err("unsupported".into())
    }
}

/// The page's heartbeat for a hold.
#[tauri::command]
pub fn pointer_alive(id: u32) {
    #[cfg(windows)]
    win::alive(id);
    #[cfg(not(windows))]
    let _ = id;
}

#[tauri::command]
pub fn pointer_release(id: u32) {
    #[cfg(windows)]
    win::release(Some(id), None);
    #[cfg(not(windows))]
    let _ = id;
}

#[tauri::command]
pub fn pointer_move(window: WebviewWindow, x: f64, y: f64, scale: f64, hold: Option<u32>) -> Result<(), String> {
    #[cfg(windows)]
    return win::move_to(&window, x, y, scale, hold);
    #[cfg(not(windows))]
    {
        let _ = (window, x, y, scale, hold);
        Err("unsupported".into())
    }
}

/// Free the pointer whatever holds it (the app is exiting).
pub fn release_all() {
    #[cfg(windows)]
    win::release(None, None);
}

/// The page sends a heartbeat every 100 ms; this long without one means it's stuck.
#[cfg(any(windows, test))]
const SILENCE: std::time::Duration = std::time::Duration::from_millis(600);
/// If the user moves the mouse away from where we put it, no more moves for this long.
#[cfg(any(windows, test))]
const USER_WINS: std::time::Duration = std::time::Duration::from_secs(3);

/// Why a hold must end now, if it must. Checked every 30 ms.
#[cfg(any(windows, test))]
fn why_end(focused: bool, escape: bool, button_down: bool, silent_for: std::time::Duration) -> Option<&'static str> {
    if !focused {
        Some("blur")
    } else if escape {
        Some("escape")
    } else if !button_down {
        Some("buttonUp")
    } else if silent_for > SILENCE {
        Some("noResponse")
    } else {
        None
    }
}

/// Remembers moves made outside a hold, so the user always wins: if they moved the mouse
/// away from where the last move put it, moves are refused for a while, and nothing can
/// keep dragging the pointer back.
#[cfg(any(windows, test))]
struct Moves {
    /// Where the last move left the pointer (screen pixels), and when.
    last: Option<((i32, i32), std::time::Instant)>,
    blocked_until: Option<std::time::Instant>,
}

#[cfg(any(windows, test))]
impl Moves {
    /// May the pointer, now at `at`, be moved? `&mut self` because a refusal is remembered.
    fn allow(&mut self, at: (i32, i32), now: std::time::Instant) -> bool {
        if self.blocked_until.is_some_and(|until| now < until) {
            return false;
        }
        let taken_back = self.last.is_some_and(|(to, when)| {
            now.duration_since(when) < USER_WINS && ((at.0 - to.0).abs() > 2 || (at.1 - to.1).abs() > 2)
        });
        if taken_back {
            self.last = None;
            self.blocked_until = Some(now + USER_WINS);
        }
        !taken_back
    }
}

#[cfg(windows)]
mod win {
    use super::{Area, Moves, PointerEvent, why_end};
    use std::cell::Cell;
    use std::ptr::{null, null_mut};
    use std::sync::{Mutex, MutexGuard};
    use std::time::Instant;
    use tauri::{WebviewWindow, ipc::Channel};
    use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, POINT, RECT, WPARAM};
    use windows_sys::Win32::Graphics::Gdi::ClientToScreen;
    use windows_sys::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows_sys::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_ESCAPE, VK_LBUTTON, VK_RBUTTON};
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, ClipCursor, DispatchMessageW, GetClientRect, GetClipCursor, GetCursorPos, GetForegroundWindow,
        GetMessageW, GetSystemMetrics, KillTimer, MSG, MSLLHOOKSTRUCT, SM_SWAPBUTTON, SetCursorPos, SetTimer,
        SetWindowsHookExW, UnhookWindowsHookEx, WH_MOUSE_LL, WM_LBUTTONUP, WM_MOUSEMOVE, WM_RBUTTONUP, WM_TIMER,
    };

    struct Hold {
        id: u32,
        /// Tinkr's window handle, kept as a number because raw pointers can't be shared
        /// between threads.
        window: isize,
        /// The held area in screen pixels: left, top, right, bottom (right and bottom
        /// are one past the last pixel).
        rect: (i32, i32, i32, i32),
        scale: f64,
        alive: Instant,
        events: Channel<PointerEvent>,
    }

    struct State {
        hold: Option<Hold>,
        last_id: u32,
        moves: Moves,
    }

    /// Shared by the commands (main thread) and the hold's own thread. A `Mutex` lets one
    /// of them at a time use what's inside.
    static STATE: Mutex<State> = Mutex::new(State { hold: None, last_id: 0, moves: Moves { last: None, blocked_until: None } });

    thread_local! {
        /// Which hold this thread watches. The mouse hook is a plain function with no way
        /// to be handed a value, so it reads this.
        static WATCHING: Cell<u32> = const { Cell::new(0) };
    }

    /// Lock the state. A "poisoned" lock (another thread panicked while holding it) is
    /// used anyway: freeing the pointer must still work then.
    fn state() -> MutexGuard<'static, State> {
        STATE.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }

    fn handle(window: &WebviewWindow) -> Result<isize, String> {
        // `?` returns early with the error; `map_err` first turns it into our String.
        Ok(window.hwnd().map_err(|e| e.to_string())?.0 as isize)
    }

    /// The window's contents (where the webview draws) in screen pixels.
    fn client_rect(window: isize) -> Option<(i32, i32, i32, i32)> {
        let hwnd = window as HWND;
        let mut size = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        let mut origin = POINT { x: 0, y: 0 };
        // SAFETY: plain Win32 calls that write into the two local structs we pass.
        let ok = unsafe { GetClientRect(hwnd, &mut size) != 0 && ClientToScreen(hwnd, &mut origin) != 0 };
        ok.then(|| (origin.x, origin.y, origin.x + size.right, origin.y + size.bottom))
    }

    /// The part of `area` that is inside the window, in screen pixels.
    fn to_screen(window: isize, area: Area, scale: f64) -> Result<(i32, i32, i32, i32), String> {
        let (left, top, right, bottom) = client_rect(window).ok_or("noWindow")?;
        if !usable(scale) {
            return Err("outside".into());
        }
        let px = |v: f64| (v * scale).round() as i32;
        let rect = (
            left.saturating_add(px(area.x)).max(left),
            top.saturating_add(px(area.y)).max(top),
            left.saturating_add(px(area.x + area.width)).min(right),
            top.saturating_add(px(area.y + area.height)).min(bottom),
        );
        if rect.2 <= rect.0 || rect.3 <= rect.1 {
            return Err("outside".into());
        }
        Ok(rect)
    }

    /// A display scale that can be multiplied by.
    fn usable(scale: f64) -> bool {
        scale.is_finite() && scale > 0.0
    }

    fn cursor() -> (i32, i32) {
        let mut at = POINT { x: 0, y: 0 };
        // SAFETY: writes into the local struct.
        unsafe { GetCursorPos(&mut at) };
        (at.x, at.y)
    }

    fn clip(rect: (i32, i32, i32, i32)) -> bool {
        let rect = RECT { left: rect.0, top: rect.1, right: rect.2, bottom: rect.3 };
        // SAFETY: Windows copies the rectangle before the call returns.
        unsafe { ClipCursor(&rect) != 0 }
    }

    fn clip_now() -> (i32, i32, i32, i32) {
        let mut r = RECT { left: 0, top: 0, right: 0, bottom: 0 };
        // SAFETY: writes into the local struct.
        unsafe { GetClipCursor(&mut r) };
        (r.left, r.top, r.right, r.bottom)
    }

    fn down(key: u16) -> bool {
        // SAFETY: only reads the key's state. A negative result means "down".
        unsafe { GetAsyncKeyState(key as i32) < 0 }
    }

    /// Left-handed mice swap the buttons; `GetAsyncKeyState` reports the physical ones.
    fn swapped() -> bool {
        // SAFETY: only reads a system setting.
        unsafe { GetSystemMetrics(SM_SWAPBUTTON) != 0 }
    }

    fn primary_button() -> u16 {
        if swapped() { VK_RBUTTON } else { VK_LBUTTON }
    }

    fn focused(window: isize) -> bool {
        // SAFETY: only reads which window is in front.
        unsafe { GetForegroundWindow() as isize == window }
    }

    pub fn hold(window: &WebviewWindow, area: Area, scale: f64, events: Channel<PointerEvent>) -> Result<u32, String> {
        let window = handle(window)?;
        if !focused(window) {
            return Err("blur".into());
        }
        if !down(primary_button()) {
            return Err("buttonUp".into());
        }
        let rect = to_screen(window, area, scale)?;
        release(None, Some("replaced"));
        let id = {
            let mut state = state();
            state.last_id += 1;
            let id = state.last_id;
            if !clip(rect) {
                return Err("failed".into());
            }
            state.hold = Some(Hold { id, window, rect, scale, alive: Instant::now(), events });
            id
        }; // the lock is let go here, at the end of the block
        // `move` gives the new thread its own copy of `id`.
        std::thread::spawn(move || watch(id));
        Ok(id)
    }

    pub fn set_area(window: &WebviewWindow, id: u32, area: Area, scale: f64) -> Result<(), String> {
        let window = handle(window)?;
        let rect = to_screen(window, area, scale)?;
        let mut state = state();
        // `as_mut` borrows the hold inside the Option so it can be changed in place.
        let hold = state.hold.as_mut().filter(|h| h.id == id).ok_or("released")?;
        hold.rect = rect;
        hold.scale = scale;
        clip(rect);
        Ok(())
    }

    pub fn alive(id: u32) {
        if let Some(hold) = state().hold.as_mut().filter(|h| h.id == id) {
            hold.alive = Instant::now();
        }
    }

    /// End the hold `id` (or whichever there is, for `None`) and free the pointer. With a
    /// `reason`, the page is told; without one, the page asked for it.
    pub fn release(id: Option<u32>, reason: Option<&'static str>) {
        let ended = {
            let mut state = state();
            if state.hold.as_ref().is_none_or(|h| id.is_some_and(|id| id != h.id)) {
                return;
            }
            // SAFETY: a null rectangle removes the restriction.
            unsafe { ClipCursor(null()) };
            // `take` moves the hold out, leaving `None` behind.
            state.hold.take()
        };
        if let (Some(hold), Some(reason)) = (ended, reason) {
            // If the page is gone there is nobody to tell.
            let _ = hold.events.send(PointerEvent::Released { reason });
        }
    }

    pub fn move_to(window: &WebviewWindow, x: f64, y: f64, scale: f64, hold: Option<u32>) -> Result<(), String> {
        let window = handle(window)?;
        if !focused(window) {
            return Err("blur".into());
        }
        let (left, top, right, bottom) = client_rect(window).ok_or("noWindow")?;
        let mut to = (left.saturating_add((x * scale).round() as i32), top.saturating_add((y * scale).round() as i32));
        if !x.is_finite() || !y.is_finite() || !usable(scale) {
            return Err("outside".into());
        }
        let mut state = state();
        if let Some(id) = hold {
            // The user is holding the button on the plugin's element: stay in the area.
            let held = state.hold.as_ref().filter(|h| h.id == id).ok_or("released")?;
            to = (to.0.clamp(held.rect.0, held.rect.2 - 1), to.1.clamp(held.rect.1, held.rect.3 - 1));
        } else {
            if to.0 < left || to.0 >= right || to.1 < top || to.1 >= bottom {
                return Err("outside".into());
            }
            if state.hold.is_some() {
                return Err("held".into());
            }
            // Never turn the user's click or drag into one somewhere else.
            if down(VK_LBUTTON) || down(VK_RBUTTON) {
                return Err("buttonDown".into());
            }
            if !state.moves.allow(cursor(), Instant::now()) {
                return Err("userMoved".into());
            }
        }
        // SAFETY: only moves the pointer.
        if unsafe { SetCursorPos(to.0, to.1) } == 0 {
            return Err("failed".into());
        }
        if hold.is_none() {
            // Read it back: Windows may have adjusted it.
            state.moves.last = Some((cursor(), Instant::now()));
        }
        Ok(())
    }

    /// Sees every mouse event on the computer while a hold lasts, and nothing otherwise.
    /// Windows waits for it to return before moving on, so it does very little.
    unsafe extern "system" fn mouse_hook(code: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        let id = WATCHING.get();
        if code >= 0 {
            let message = wparam as u32;
            if message == if swapped() { WM_RBUTTONUP } else { WM_LBUTTONUP } {
                release(Some(id), Some("buttonUp"));
            } else if message == WM_MOUSEMOVE {
                // SAFETY: for WH_MOUSE_LL, Windows passes a pointer to this struct.
                let info = unsafe { &*(lparam as *const MSLLHOOKSTRUCT) };
                // `info.pt` is where the movement would put the pointer; the pointer is
                // still at its old (held) place. The difference is what the user tried.
                let at = cursor();
                let to_tell = state().hold.as_ref().filter(|h| h.id == id).map(|h| (h.events.clone(), h.scale));
                if let Some((events, scale)) = to_tell {
                    let dx = f64::from(info.pt.x - at.0) / scale;
                    let dy = f64::from(info.pt.y - at.1) / scale;
                    let _ = events.send(PointerEvent::Push { dx, dy, time: info.time });
                }
            }
        }
        // SAFETY: hands the event on to other hooks, as every hook must.
        unsafe { CallNextHookEx(null_mut(), code, wparam, lparam) }
    }

    /// One hold's thread: install the hook, check the release rules every 30 ms, and
    /// remove the hook once the hold is over. A thread of its own, so a busy app never
    /// slows the mouse down.
    fn watch(id: u32) {
        WATCHING.set(id);
        // SAFETY: installs a hook whose function lives as long as the program.
        let hook = unsafe { SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook), GetModuleHandleW(null()), 0) };
        if hook.is_null() {
            release(Some(id), Some("failed"));
            return;
        }
        // SAFETY: a timer with no window posts WM_TIMER to this thread's queue.
        let timer = unsafe { SetTimer(null_mut(), 0, 30, None) };
        // SAFETY: MSG is plain data, for which all zeroes is a valid value.
        let mut message: MSG = unsafe { std::mem::zeroed() };
        // `GetMessageW` also delivers the hook's calls while it waits.
        // SAFETY: reads this thread's own message queue into the local struct.
        while timer != 0 && unsafe { GetMessageW(&mut message, null_mut(), 0, 0) } > 0 {
            if message.message == WM_TIMER {
                // Copy what's needed, so the lock isn't held during the checks.
                let held = state().hold.as_ref().filter(|h| h.id == id).map(|h| (h.window, h.rect, h.alive));
                let Some((window, rect, alive)) = held else { break };
                if let Some(reason) = why_end(focused(window), down(VK_ESCAPE), down(primary_button()), alive.elapsed()) {
                    release(Some(id), Some(reason));
                } else if clip_now() != rect {
                    // The windowing library removes restrictions it didn't set.
                    let state = state();
                    if let Some(h) = state.hold.as_ref().filter(|h| h.id == id) {
                        clip(h.rect);
                    }
                }
            }
            // SAFETY: passes the message on to its handler.
            unsafe { DispatchMessageW(&message) };
        }
        // Reached with the hold still on only if the timer or the queue failed.
        release(Some(id), Some("failed"));
        // SAFETY: the timer and hook were made above, by this thread.
        unsafe {
            KillTimer(null_mut(), timer);
            UnhookWindowsHookEx(hook);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::time::{Duration, Instant};

    #[test]
    fn each_release_condition_ends_a_hold() {
        let quiet = Duration::from_millis(100);
        assert_eq!(why_end(true, false, true, quiet), None);
        assert_eq!(why_end(false, false, true, quiet), Some("blur"));
        assert_eq!(why_end(true, true, true, quiet), Some("escape"));
        assert_eq!(why_end(true, false, false, quiet), Some("buttonUp"));
        assert_eq!(why_end(true, false, true, Duration::from_millis(601)), Some("noResponse"));
    }

    #[test]
    fn the_user_wins_over_repeated_moves() {
        let start = Instant::now();
        let after = |ms| start + Duration::from_millis(ms);
        let mut moves = Moves { last: None, blocked_until: None };
        // The first move, and more while the pointer stays where it was put.
        assert!(moves.allow((5, 5), start));
        moves.last = Some(((100, 100), start));
        assert!(moves.allow((101, 99), after(16)));
        // The user moved away: refused, and still refused for three seconds.
        assert!(!moves.allow((200, 100), after(32)));
        assert!(!moves.allow((200, 100), after(3000)));
        assert!(moves.allow((200, 100), after(3100)));
        // Long after a move, being somewhere else is just normal use.
        moves.last = Some(((100, 100), start));
        assert!(moves.allow((500, 500), after(10_000)));
    }
}
