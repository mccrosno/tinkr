# Moving Tinkr's shell from Tauri to Electron (decision memo and spike results, 2026-12-12)

Branch `perf/ui-lag`. Nothing here touches `main` or the shipped build. The spike is `electron/` (throwaway);
the measuring tools are `e2e/perf/engine.ts`, `startup.ts` and `place.sh`. Background and earlier numbers:
[perf-ui-lag.md](perf-ui-lag.md).

## Recommendation
**Go to Electron for 3.0, on all three platforms, in this order:** Linux first behind a flag, then Windows and macOS.
Do not take the Tauri 3 CEF path unless Electron fails a step below; CEF is alpha, and it would keep the Rust core and the
per-platform webview code that cost the most to maintain.

Why:
- **It fixes the problem.** Same page, same Lutrosis theme, same window size, same machine: Electron 45 (Chromium 156) ran at
  **144 fps, p99 7.1 ms, slowest frame 7-14 ms** while switching panels. WebKitGTK ran at 60 fps with a **slowest frame of 132-138 ms**.
- **The hard parts work.** The real, unmodified UI boots in the spike with plugins loaded from a custom protocol, a real PTY,
  the sidecar over stdio, a transparent frameless window and the fs scope. Only a small file (`preload.cjs`) sits between the UI and
  Electron, so `src/` changes almost nothing (see "Compatibility layer").
- **Memory is about the same** (PSS 705-717 MiB vs 660-770), bulk is about the same for Linux AppImage, and the Rust core, the three
  webview code paths in `browser.rs` and the Rust toolchain in CI all go away.
- **Costs that remain:** bigger Windows and macOS installers (about 2x, estimated), 8 processes instead of 3, higher CPU because it
  draws 2.4x more frames (per frame it is cheaper), and a rewrite of about 6,400 lines of Rust in Node (about a third of that size).

Not measured, so treat as open: the Tauri 3 CEF runtime (item 5; see "Not done"), Windows and macOS, the 240 Hz monitor, hover and
streaming. **Nothing that changes what ships has been done.** The next step needs the author's go-ahead (see "Plan").

## What the Rust core does, and what replaces it

| Rust file (lines) | What it does | Electron equivalent | Effort / risk |
|---|---|---|---|
| `sidecar.rs` (204) | Starts the Bun sidecar, forwards stdout lines as events, writes requests to stdin, kills it on exit (Windows job object) | `child_process.spawn` in the main process; `webContents.send`. **In the spike**, about 15 lines | Low. Windows kill-on-close needs `taskkill /T` or a job object through `koffi` |
| `pty.rs` (391) | `portable-pty`, one `Channel` of raw bytes per terminal, startup scripts for shells | `@lydell/node-pty` (prebuilt for Windows, macOS and Linux, no compile). **In the spike**, output and exit code arrive in order | Low. Keep the PowerShell/bash startup-script code (a port of `add_startup_scripts`) |
| `programs.rs` (538) | Run a program with no shell, a time limit, an output cap, an environment fix for AppImage | `child_process.spawn`. **In the spike** | Low. `host_env_fixes` (AppImage variables) still matters in an Electron AppImage |
| `config.rs` (725) | `config.json`, open/close project, fs scope grants, `path_info`, `read_data_file`, `new_export`, window drag, window capture | Plain Node `fs` plus a scope set. **In the spike**: scope, `open_project`, `allow_file/folder`, `get_config` | Low-medium. Window capture becomes `webContents.capturePage()` (replaces both `xcap` and the Linux GTK grab) |
| `plugins.rs` (303) | `tinkr-plugin://` scheme (`resolve_in`: no `..`, no dot-folders), plugins folder, themes folder, `open_document` | `protocol.handle` + `registerSchemesAsPrivileged`. **In the spike**, same rules. One scheme on every platform (no more `http://tinkr-plugin.localhost` on Windows) | Low. Port the unit tests |
| `browser.rs` (1,163) | The Browser panel: a second `wry` webview over the page (GTK layer on Linux, WebView2 child on Windows, little on macOS) | `WebContentsView` with its own session and **no preload** (so a site can never call Tinkr). `capturePage`, `sendInputEvent`, `executeJavaScript`, console events and DevTools are built in; the same behaviour on all three platforms | Medium; likely **easier** than today, and macOS gains pictures and the console. Holes for menus over the native view stay a problem (same as now) |
| `capture.rs` (245) | Watching another window on Linux: ScreenCast portal + GStreamer, because WebKitGTK's `getDisplayMedia` fails on NVIDIA | Chromium's own PipeWire support: `desktopCapturer` / `getDisplayMedia` | Low if it works on NVIDIA/Wayland (not tested; this is exactly the case WebKitGTK failed) |
| `pointer.rs` (489) | Windows only: hold the mouse in a rectangle, move it; releases even when the page is stuck | The main process, so a stuck page cannot block it. Win32 calls (`ClipCursor`, `SetCursorPos`, hooks) through `koffi` (prebuilt FFI) or a small native addon | **Highest risk of the Rust ports.** Not in the spike. Needs the release rules re-tested on Windows |
| `window_icon.rs` (98) | Small and big window icon from a PNG | `win.setIcon(nativeImage)` | Low |
| `map_tiles.rs` (548) | Fetches map tiles with a no-local-network rule | `net.fetch` with the same checks (DNS result checked, same-site https redirects only) | Low-medium; port the tests |
| `lib.rs` (183) | Plugins, single instance, window state, `WEBKIT_DISABLE_DMABUF_RENDERER` | see the plugin table below. The WebKit environment fix is no longer needed | Low |

### Tauri plugins in use
| Tauri plugin | Replacement |
|---|---|
| `fs` (with folder scope and `watch`) | Node `fs` behind a scope check in the main process (in the spike). Watching should use `@parcel/watcher` or `chokidar`, not `fs.watch` (the spike's `fs.watch` events are a rough stand-in for `notify`'s shape) |
| `dialog` (`open`, `save`, `ask`) | `dialog.showOpenDialog / showSaveDialog / showMessageBox` (in the spike) |
| `opener` (`openUrl`, `revealItemInDir`) | `shell.openExternal`, `shell.showItemInFolder` (in the spike) |
| `notification` | `Notification` (main) |
| `single-instance` | `app.requestSingleInstanceLock()` (not in debug builds, as today) |
| `window-state` | `electron-window-state` or 30 lines: size, position, maximized |
| `core:window:*`, `set-effects` | `BrowserWindow` methods; `setBackgroundMaterial('acrylic'/'mica')` on Windows 11, `setVibrancy` on macOS; on Linux the compositor blurs behind a transparent window (Hyprland does; seen in the spike) |
| `sandbox.js` in every frame | `session.registerPreloadScript` for frames, or the same file as a `webFrame` script. **Not in the spike**; must be checked |

## Compatibility layer (what keeps `src/` unchanged)
`src/` calls Tauri in about 60 places: 22 files import `@tauri-apps/api/core` (`invoke`, `Channel`), plus `plugin-fs` (13),
`plugin-dialog` (21), `plugin-opener` (16), `api/path` (5), `api/window` (4) and `api/event` (2). All of them end in one function,
`window.__TAURI_INTERNALS__.invoke(command, args)`, with callbacks through `transformCallback`. **So the layer is that object.**

`electron/preload.cjs` defines it (about 60 lines; the same idea `src/perf/fakeTauriBoot.ts` used in Chrome):
- `invoke` goes to the main process over `ipcRenderer.invoke`; the main process is one `switch` on the command name (`handle()` in `main.cjs`).
- A `Channel` becomes the string `__CHANNEL__:<id>` (Tauri's own `toJSON`), and the main process pushes `{ index, message }` to it.
  Output bytes come back as `ArrayBuffer`, and the PTY's final `{ exitCode }` arrives after all output, as the UI expects.
- Events (`listen`) are kept in the page; the main process pushes `sidecar://line` and the like.
- It runs with `contextIsolation` and `sandbox` on. The page-side half is injected with `webFrame.executeJavaScript`, so no Node reaches the page.

Result: **zero changes in `src/`** for the spike (the dist is the same build the Tauri app ships). Later we can replace
`@tauri-apps/*` imports with our own small `host` module, one file at a time, but nothing forces it. What the shim does not yet do:
the real `notify` event shape, error text (Tauri rejects with a plain string; Electron prefixes "Error invoking remote method"),
window events (`resize`, `moved`, focus), and the rest of `plugin:window|*`.

## What it costs
**Installers** (Linux measured with electron-builder 26 on this machine; the rest estimated from Electron's known size):

| | Tauri 2.6.0 (released) | Electron |
|---|---|---|
| Linux AppImage | 171 MB (includes WebKitGTK and the 110 MB sidecar) | 126 MB measured **without** the sidecar, so about 175 MB with it: no change |
| Linux .deb / .rpm | 56 MB each | Not built (`fpm` failed in this environment). Expect about 135-150 MB: **~2.5x** |
| Windows .exe / .msi | 43 / 57 MB | about 100-110 MB (estimate) |
| macOS .dmg | 42 MB (aarch64) | about 110-130 MB (estimate) |
| Unpacked on disk | binary 12.5 MB + system WebKitGTK | 272 MB (Chromium itself is about 250 MB) |

**CI and releases**
- Replace `tauri build` with `electron-builder` (AppImage, deb, rpm, nsis, msi, dmg). No Rust toolchain, no GTK/WebKit packages, no
  cargo cache: a Tauri release build took 3 minutes here from a warm cache, and CI cold builds are much longer.
- `scripts/ci/needsInstallers.ts` changes: the rule "touches the Rust side" goes away, and a main-process change takes its place.
- Per-OS jobs stay. The sidecar is still compiled with `bun build --compile` and shipped as an `extraResource`.

**Updates and signing**
- Today the app only notifies about a new release (`src/app/updates.ts`), so nothing changes unless we want auto-update.
  If we do: `electron-updater` reads GitHub releases and works with AppImage, NSIS and macOS (needs signed builds); deb and rpm
  stay manual.
- macOS needs a Developer ID certificate, hardened runtime and notarization (Electron needs the JIT entitlement); Windows should be
  Authenticode-signed. I don't know what the project signs with now.

**Linux specifics**
- **Wayland and NVIDIA work.** Electron 45 chose native Wayland by itself (Hyprland shows `xwayland: false`), frameless and
  transparent, with the compositor's blur behind it. Its log prints "ozone wayland is not compatible with Vulkan"; it falls back to GL
  and does not matter.
- **Ubuntu 24.04 restricts user namespaces**, so Chromium's sandbox fails to start from an AppImage unless the user runs it with
  `--no-sandbox` or installs an AppArmor profile; the `.deb` can install the profile (electron-builder ships one, seen in the
  spike's `resources/apparmor-profile`). The author's WSL2 machines run Ubuntu 24.04, so test there.
- Frameless dragging uses CSS (`-webkit-app-region`), not a JS call; the spike maps `[data-tauri-drag-region]` to it and it needs
  a real mouse check (not tested).

**Windows and macOS.** Windows already runs Chromium (WebView2), so the page behaves the same and gets a pinned engine version.
Differences: pointer code moves to `koffi`, `set_effects` maps to `setBackgroundMaterial`, installers grow. macOS leaves
WKWebView for Chromium; the Browser panel gains the abilities it lacks today. Neither was run in this spike.

## The spike
`electron/` (`main.cjs`, `preload.cjs`, `cdp.ts`, `electron-builder.yml`). Start it with:
```
cd electron && npm install
TINKR_CONFIG_DIR=/some/copy/of/.config/tinkr TINKR_UI=../../dist ./node_modules/.bin/electron .
```
(`TINKR_DEV_URL=http://localhost:1420` loads a vite dev server instead; `TINKR_NO_FOCUS=1` shows the window without focusing it.)
It uses a separate config folder and its own Chromium profile inside it, so the author's `~/.config/tinkr` is never touched.

Checked in the running spike (over the DevTools port):
| Requirement | Result |
|---|---|
| Real UI boots, Lutrosis theme, 6 canvases, plugins from the config folder | Yes (screenshot compared with the Tauri build) |
| Plugins through a custom protocol | Yes: `tinkr-plugin://localhost/<plugin>/<version>/<file>`, same path rules as `plugins.rs`, CORS for module imports |
| One real PTY | Yes: `echo $((6*7))` printed `PTY_42`; exit code delivered after the output |
| Sidecar over stdio | Yes: a `listAgents` request got an `agents` reply (and the UI's own agent connection works) |
| Transparent frameless window | Yes: the desktop shows through; the compositor blur works |
| fs scope | Yes: reading `/etc/passwd` is refused; opened folders and the config folder are allowed |

## Measurements
Machine: Arch, Hyprland 0.57.2 (Wayland), RTX 3090 Ti, window on workspace 4 (DP-5, 144 Hz), floating 1000x700. Same scratch copy of the
author's plugins and settings (Lutrosis, "reduce effects" off). Tauri = debug build with webkit2gtk 2.54.4 (the same dev setup as
the earlier runs, so the page probe `src/perf/probe.ts` works); Electron = 45.7.0, Chromium 156. Two runs of each, 20 s per case.
Memory is **PSS summed over all web-engine processes** (the sidecar is excluded from both), CPU is percent of one core summed over the
same processes, from `/proc` each second.

| Case | | fps | p99 frame | slowest frame | CPU % | Memory (PSS MiB) | Processes |
|---|---|---|---|---|---|---|
| idle | Tauri/WebKitGTK | 60 / 60 | 18 / 18 ms | 32 / 20 ms | 28.4 / 18.4 | 660 / 669 | 3 |
| idle | Electron | 143.9 / 144 | 7.1 / 7.1 ms | 14 / 7.2 ms | 34.5 / 32.3 | 715 / 705 | 8 |
| panel switching | Tauri/WebKitGTK | 57.9 / 59 | 37 / 24 ms | 138 / 132 ms | 36.6 / 37.9 | 773 / 694 | 3-4 |
| panel switching | Electron | 143.9 / 144 | 7.1 / 7.1 ms | 13.8 / 7.2 ms | 45.7 / 42.5 | 718 / 708 | 8 |

Production builds (no probe, so no frame times from the page; 30 s idle, same theme): Tauri release (12.5 MB binary, own D-Bus session
so single-instance does not hand over to the installed copy, `HOME` pointed at the scratch config): CPU 18.1%, PSS 691 MiB, RSS 1,302 MiB.
Electron from `dist`: CPU 30.6%, PSS 647 MiB, RSS 1,450 MiB, and a rAF count over 20 s through the DevTools port gave 143.9 fps, p99 7.1 ms.

Startup (window on screen / CPU back to its idle level; one run each, the second figure is noisy because Lutrosis animates):
Tauri release 207 ms / 10-14 s, Electron 494 ms / 4.0 s.

GPU (nvidia-smi): the card was shared with the author's other windows, so whole-card load (58-94%) says nothing about Tinkr. Per-process
load from `nvidia-smi pmon`, summed over the app's tree: idle Tauri 30-32%, Electron 2-3%; panel switching Tauri 0.5-2%, Electron 17-25%.
This is probably a sampling effect (it is one sample a second of a short burst) and I would not rely on it. Video memory used by the whole system stayed within
6.0-7.9 GB in every run.

How to read the CPU rows: Electron draws 2.4x as many frames, so the same page costs more CPU per second but less per frame
(idle: 0.22 vs 0.31 core-percent per frame). Lutrosis draws every frame; a frame cap for plugins' own canvases would take that back.
Earlier runs on the author's other settings (`reduce effects` on) are in `perf-ui-lag.md`.

Caveats: two runs, one machine, other applications running, dev build for Tauri's frame numbers.

## What would break (list to work from)
1. **Pointer hold/move** (`pointer.rs`): no Electron equivalent. Port with `koffi`, re-verify "releases when the page is stuck, the button comes up, focus is lost, Escape".
2. **Browser panel**: all of `browser.rs` is rewritten on `WebContentsView`; the front end (`src/browser/`) keeps its placement and hole logic. Keep "no bridge for pages".
3. **Native watching of another window** (`capture.rs`): replaced by `getDisplayMedia`/`desktopCapturer`; needs a test on NVIDIA + Wayland.
4. **File watching events** (`notify` shape): `@parcel/watcher` mapped to the same event kinds; watch for large folders.
5. **Windows effects** (`set_effects`: Mica, acrylic): mapped to `setBackgroundMaterial`; transparent windows on Windows 10 and with GPU-less setups need a check; `backdrop.ts` and `probe.ts` (blur check) assume WebView2.
6. **Error strings**: UI code that looks at a rejected `invoke` message may see Electron's prefix (the shim must strip it).
7. **Window controls**: drag region, `onCloseRequested`, resize and move events, window state; maximize behaviour on Wayland/Hyprland.
8. **The sandbox script in every frame** (`sandbox.js`): needs a preload for subframes.
9. **Permissions**: Tauri's capability file (`capabilities/default.json`) is replaced by checks in `handle()`; each command must validate its own arguments (the spike only checks fs paths). This is where a security review belongs.
10. **Process tree and kill-on-exit** (sidecar, PTYs, Claude CLI): job objects on Windows, process groups elsewhere; check that closing the window leaves nothing running.
11. **AppImage** environment fixes and the Ubuntu 24.04 sandbox restriction; WSL2 behaviour.
12. **Docs and rules**: `SPEC.md` ("Rust core is limited to six modules"), `CLAUDE.md`, `RELEASES.md`, the plugin guide text that says WebKitGTK/WebView2/WKWebView, tour pictures; `tauri.conf.json`, `capabilities/`, `Cargo.*` go away. Plugin authors lose nothing: `TinkrApi` does not change.
13. **Bulk**: about 2x on Windows and macOS installers, 8 processes.

## Not done
- **Tauri 3 CEF (item 5)**: not measured. It needs porting the app to a 3.0 alpha, then building and caching CEF (hundreds of MB, long
  compiles) and rewriting `browser.rs` and `capture.rs` against it, which is most of the work of this spike done twice. Chromium
  is the engine in both, so I expect the same frame rate; the open questions are maturity and size, not speed. I'd rather
  you decide whether it is worth a spike of its own.
- Windows, macOS, WSL2, a 240 Hz run, hovering, streaming replies, `.deb`/`.rpm` builds, signing.
- A frame-time probe on the production Tauri build (the page probe loads only in a dev server).

## Plan (needs a go-ahead before anything ships)
1. Keep `main` on Tauri. On a branch `electron/3.0`, turn the spike into `electron/` (main process split into modules mirroring the
   Rust files; shim in TypeScript; tests ported from `plugins.rs`, `programs.rs`, `config.rs`).
2. Port in this order: window and config, fs and watching, PTY, programs, sidecar, plugin scheme, Browser panel, capture, pointer.
3. Package Linux AppImage/deb/rpm with electron-builder, add the CI job beside the Tauri one, run both for a release.
4. Decide on Windows and macOS after a pre-release; delete the Rust core only when all three have run on Electron.

## Port status (branch `electron/3.0`, started after the author's go-ahead)
The spike became `electron/`, with `main.cjs` only wiring modules in `electron/src/` (plain CommonJS, so Bun can test them).
Nothing is packaged, signed or shipped, and `src-tauri/` is untouched; the Tauri app still builds as before.

| Rust file | Electron module | State |
|---|---|---|
| `plugins.rs` (scheme) | `src/pluginScheme.cjs` | Ported with its rules and tests |
| `programs.rs` | `src/programs.cjs`, `src/hostEnv.cjs` | Ported: bare names only, folder check, timeout error, output cap, stdin, AppImage variable fixes; tests ported |
| `pty.rs` | `src/pty.cjs` | Ported: shell choice, plugins' `.sh` / `.ps1` startup scripts, ordered output then exit; tests for the shell and scripts (a live shell is checked by hand) |
| `sidecar.rs` | `src/sidecar.cjs` | Ported (spawn, line relay, restart); Windows kill-on-close **not yet** |
| `config.rs` (config.json, scope) | `src/config.cjs`, `src/scope.cjs`, `src/fsHost.cjs` | Ported: last/recent projects, fs scope, errors as plain strings. File watching still uses `fs.watch` (to replace with `@parcel/watcher`) |
| `lib.rs` (window state, single instance) | `src/window.cjs`, `main.cjs` | Ported; window state keeps a position only while a display still shows it |
| `browser.rs`, `capture.rs`, `pointer.rs`, `window_icon.rs`, `map_tiles.rs`, `config.rs` (`read_data_file`, `new_export`, window capture) | - | Not started; the commands answer "not available" |

`bun test electron` runs 22 tests (one `todo`: whether a symlink inside an opened folder may point outside it; Tauri follows it today).
Checked in the running app: the UI boots with Lutrosis (6 canvases), the PTY echoes, `run_program` and the sidecar answer, and an
outside path is refused with the same plain-string error the Tauri build gave.
