//! The window's icon, drawn by the page in the theme's colors (src/theme/windowIcon.ts).
//!
//! Tauri's own `set_icon` only sets Windows' *small* window icon, and the taskbar and
//! Alt+Tab use the *big* one, so both are set here. On Linux Tauri's `set_icon` is enough
//! (GTK's window icon, which X11 desktops show; Wayland ones mostly take the icon from the
//! app's .desktop file instead). macOS has no window icons, so there it does nothing.

use tauri::WebviewWindow;

/// The side of a square RGBA picture, if the bytes are one of a believable size.
fn side(rgba: &[u8]) -> Result<u32, String> {
    let pixels = rgba.len() / 4;
    // `isqrt` is the whole-number square root.
    let side = pixels.isqrt();
    if !rgba.len().is_multiple_of(4) || side * side != pixels || !(8..=256).contains(&side) {
        return Err("not a square RGBA icon".into());
    }
    Ok(side as u32)
}

// Not `async`, so Tauri runs it on the main thread, which owns the window.
#[tauri::command]
pub fn set_window_icon(window: WebviewWindow, small: Vec<u8>, big: Vec<u8>) -> Result<(), String> {
    let (small_side, big_side) = (side(&small)?, side(&big)?);
    #[cfg(windows)]
    win::set(&window, (small, small_side), (big, big_side))?;
    // `Image::new_owned` takes the bytes over (no copy); GTK scales the one size it's given.
    #[cfg(not(any(windows, target_os = "macos")))]
    {
        let _ = (small, small_side);
        window.set_icon(tauri::image::Image::new_owned(big, big_side, big_side)).map_err(|e| e.to_string())?;
    }
    #[cfg(target_os = "macos")]
    let _ = (window, small, small_side, big, big_side);
    Ok(())
}

#[cfg(windows)]
mod win {
    use std::ptr::null_mut;
    use std::sync::Mutex;
    use tauri::WebviewWindow;
    use windows_sys::Win32::Foundation::HWND;
    use windows_sys::Win32::UI::WindowsAndMessaging::{
        CreateIcon, DestroyIcon, HICON, ICON_BIG, ICON_SMALL, SendMessageW, WM_SETICON,
    };

    /// The two icons made last time, kept so they can be freed once replaced. Numbers,
    /// because raw pointers can't be shared between threads.
    static MADE: Mutex<[isize; 2]> = Mutex::new([0, 0]);

    /// A Windows icon from RGBA bytes. Windows wants the color bytes as BGRA.
    fn icon(mut pixels: Vec<u8>, side: u32) -> Result<HICON, String> {
        for pixel in pixels.as_chunks_mut::<4>().0 {
            pixel.swap(0, 2);
        }
        // The 1-bit "AND" mask, rows padded to 2 bytes. All zero: transparency comes
        // from the alpha channel.
        let mask = vec![0u8; (side.div_ceil(16) * 2 * side) as usize];
        // SAFETY: both buffers hold what the size says (`side` was checked against the
        // pixel count), and Windows copies them before returning.
        let made = unsafe { CreateIcon(null_mut(), side as i32, side as i32, 1, 32, mask.as_ptr(), pixels.as_ptr()) };
        if made.is_null() { Err("could not make the icon".into()) } else { Ok(made) }
    }

    pub fn set(window: &WebviewWindow, small: (Vec<u8>, u32), big: (Vec<u8>, u32)) -> Result<(), String> {
        let hwnd = window.hwnd().map_err(|e| e.to_string())?.0 as HWND;
        let icons = [(ICON_SMALL, icon(small.0, small.1)?), (ICON_BIG, icon(big.0, big.1)?)];
        // A poisoned lock only means another call panicked; the numbers are still good.
        let mut made = MADE.lock().unwrap_or_else(|e| e.into_inner());
        for ((kind, new), old) in icons.into_iter().zip(made.iter_mut()) {
            // SAFETY: `hwnd` is this live window, and `old` is only ever an icon made
            // here, which the window stops using as soon as it has the new one.
            unsafe {
                SendMessageW(hwnd, WM_SETICON, kind as usize, new as isize);
                if *old != 0 {
                    DestroyIcon(*old as HICON);
                }
            }
            *old = new as isize;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::side;

    #[test]
    fn only_square_icons_of_a_sensible_size() {
        assert_eq!(side(&[0; 16 * 16 * 4]), Ok(16));
        assert!(side(&[]).is_err());
        assert!(side(&[0; 16 * 15 * 4]).is_err());
        assert!(side(&[0; 16 * 16 * 4 + 1]).is_err());
        assert!(side(&vec![0; 512 * 512 * 4]).is_err());
    }
}
