// The real `win32` for pointer.cjs: Win32 calls through koffi (prebuilt FFI, nothing to compile). Loaded only on Windows.
// Each declaration is the C prototype from the Windows headers. Handles are passed as integers (`intptr_t`), the hook's LPARAM
// (a pointer to an MSLLHOOKSTRUCT) as `void *`, so it can be decoded and handed on to the next hook unchanged.
const koffi = require('koffi')

const user32 = koffi.load('user32.dll')
const kernel32 = koffi.load('kernel32.dll')

const RECT = koffi.struct('RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' })
const POINT = koffi.struct('POINT', { x: 'int32', y: 'int32' })
// https://learn.microsoft.com/windows/win32/api/winuser/ns-winuser-msllhookstruct
const MSLLHOOKSTRUCT = koffi.struct('MSLLHOOKSTRUCT', { pt: POINT, mouseData: 'uint32', flags: 'uint32', time: 'uint32', dwExtraInfo: 'uintptr_t' })
const HookProc = koffi.proto('intptr_t HookProc(int nCode, uintptr_t wParam, void *lParam)')

const GetClientRect = user32.func('int GetClientRect(intptr_t hWnd, _Out_ RECT *lpRect)')
const ClientToScreen = user32.func('int ClientToScreen(intptr_t hWnd, _Inout_ POINT *lpPoint)')
const GetCursorPos = user32.func('int GetCursorPos(_Out_ POINT *lpPoint)')
const SetCursorPos = user32.func('int SetCursorPos(int X, int Y)')
const ClipCursor = user32.func('int ClipCursor(RECT *lpRect)') // null removes the restriction
const GetClipCursor = user32.func('int GetClipCursor(_Out_ RECT *lpRect)')
const GetAsyncKeyState = user32.func('int16_t GetAsyncKeyState(int vKey)')
const GetSystemMetrics = user32.func('int GetSystemMetrics(int nIndex)')
const GetForegroundWindow = user32.func('intptr_t GetForegroundWindow()')
const SetWindowsHookExW = user32.func('intptr_t SetWindowsHookExW(int idHook, HookProc *lpfn, void *hmod, uint32_t dwThreadId)')
const UnhookWindowsHookEx = user32.func('int UnhookWindowsHookEx(intptr_t hhk)')
const CallNextHookEx = user32.func('intptr_t CallNextHookEx(intptr_t hhk, int nCode, uintptr_t wParam, void *lParam)')
const GetModuleHandleW = kernel32.func('void *GetModuleHandleW(const char16_t *lpModuleName)')

const WH_MOUSE_LL = 14
const WM_MOUSEMOVE = 0x0200, WM_LBUTTONUP = 0x0202, WM_RBUTTONUP = 0x0205
const SM_SWAPBUTTON = 23
const VK = { left: 0x01, right: 0x02, escape: 0x1b }

const swapped = () => GetSystemMetrics(SM_SWAPBUTTON) !== 0
const pair = (p) => [p.x, p.y]

module.exports = {
  /** The window's contents (where the webview draws) in screen pixels. */
  clientRect(hwnd) {
    const size = {}, origin = { x: 0, y: 0 }
    if (!GetClientRect(hwnd, size) || !ClientToScreen(hwnd, origin)) return null
    return [origin.x, origin.y, origin.x + size.right, origin.y + size.bottom]
  },
  cursor() { const p = {}; GetCursorPos(p); return pair(p) },
  clip(r) { return ClipCursor({ left: r[0], top: r[1], right: r[2], bottom: r[3] }) !== 0 },
  unclip() { ClipCursor(null) },
  clipNow() { const r = {}; GetClipCursor(r); return [r.left, r.top, r.right, r.bottom] },
  setCursor(x, y) { return SetCursorPos(x, y) !== 0 },
  swapped,
  /** `GetAsyncKeyState` reports the physical buttons, so "primary" follows a left-handed mouse's swap. A negative result means "down". */
  isDown(which) {
    const key = which === 'primary' ? (swapped() ? VK.right : VK.left) : VK[which]
    return GetAsyncKeyState(key) < 0
  },
  foreground() { return Number(GetForegroundWindow()) },
  /**
   * Installs the low-level mouse hook on this (the main) thread, whose message loop Electron already runs; returns a function that
   * removes it. `onMove(x, y, time)` and `onPrimaryUp()` must do very little: Windows waits for them.
   */
  hook(onMove, onPrimaryUp) {
    let inside = 0 // a callback must not be unregistered while it is running, which `onPrimaryUp` (ending the hold) would do
    const proc = koffi.register((code, wParam, lParam) => {
      inside++
      try {
        if (code >= 0) {
          const message = Number(wParam)
          if (message === (swapped() ? WM_RBUTTONUP : WM_LBUTTONUP)) onPrimaryUp()
          else if (message === WM_MOUSEMOVE) { const info = koffi.decode(lParam, MSLLHOOKSTRUCT); onMove(info.pt.x, info.pt.y, info.time) }
        }
      } catch { /* a hook must never throw into Windows */ } finally { inside-- }
      return CallNextHookEx(0, code, wParam, lParam) // hands the event on to other hooks, as every hook must
    }, koffi.pointer(HookProc))
    const handle = SetWindowsHookExW(WH_MOUSE_LL, proc, GetModuleHandleW(null), 0)
    if (!handle) { koffi.unregister(proc); return null }
    return () => {
      UnhookWindowsHookEx(handle) // stops new calls at once
      const free = () => koffi.unregister(proc)
      if (inside > 0) setImmediate(free); else free()
    }
  },
}
