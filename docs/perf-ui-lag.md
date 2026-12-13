# UI lag on Linux: findings so far (2026-12-12)

Work in progress on branch `perf/ui-lag`. Measured on the author's machine (Arch, Hyprland/Wayland, RTX 3090 Ti,
webkit2gtk-4.1 2.54.4) with a **dev build** (vite, debug Rust) run as a second copy on a copy of the author's
config and plugins. Tools: `e2e/perf/` (sampler, scenario runner) and `src/perf/probe.ts` (dev-only; loads only
when the dev server has `VITE_PERF_SINK` set). CPU is read from `/proc` once a second. No WebKit Timeline was
recorded (the inspector server speaks WebKit's own protocol, which wasn't scripted).

## Not measured
- Real hovering (needs a real pointer), streaming replies, the 240 Hz monitor (the one run on it had the window on
  a hidden workspace and is discarded), Chromium, Windows, macOS, the production (AppImage) build.
- Window sizes differ between rows (see notes); compare only within a block.

## Findings
| Hypothesis / option | Test | Result | Verdict |
|---|---|---|---|
| WebKitGTK runs rAF at 60 fps | rAF intervals, window visible on the 144 Hz monitor | p50 17 ms (60 fps) in every run | Real. Cause unverified (WebKit's own rate, GTK frame clock, or compositor) |
| Lutrosis costs idle CPU | system vs lutrosis theme, idle | web process 8-20% vs 17-28% of a core | Real, roughly 2x |
| Panel open/close hitches | toggle a panel every 400 ms | slowest frame 40-125 ms in both themes; p99 18-23 ms | Real; not theme-specific |
| Page watcher forces layout | count + time `getBoundingClientRect` | 960/s with Lutrosis but 1-7 ms/s total (under 1% of a core); 2-16 DOM mutations/s idle | Dropped as a cause at idle |
| Lutrosis redraw reads | callers of `getBoundingClientRect` | `overlay.rect` called about 3x per frame by the theme's scene (6 reads each) | Cheap but wasteful; plugin-side |
| Hyprland blur | `hyprctl eval` blur off vs on, 2 runs each | web CPU 28% vs 28%; frames identical | Not the cause for the web process (GPU cost not measured) |
| `WEBKIT_DISABLE_DMABUF_RENDERER=1` | idle + panels | web process 100% of a core, 48-51 fps | Worse. Drop |
| `WEBKIT_DISABLE_COMPOSITING_MODE=1` | idle + panels | web CPU 37-42% (vs 17-25%), one 330 ms frame | Worse. Drop |
| Chromium vs WebKitGTK frame rate | `e2e/perf/raf.html`, bare rAF and full-window canvas redraw, window visible on the 144 Hz monitor (workspace 4) | Chrome 147: 144 fps, p99 7.1 ms on Wayland and on XWayland. WebKitGTK MiniBrowser 2.54.4: 60-62 fps, p99 17-18 ms | WebKitGTK is capped at 60 fps; Chromium follows the monitor. Real Tinkr UI under Chromium not yet tested |
| `__GL_SYNC_TO_VBLANK=0` (control) | idle + panels | same as base (window possibly hidden) | No effect; rerun to be sure |
| `GDK_BACKEND=x11` | - | run failed (tooling); not measured | Open |
| Open-files limit | fd count of the web process over 15-20 s | 74-89 (dev copy), 393 (running app), flat; limit is 524288 now | No leak seen; the 1024 limit isn't present in this launch |
| Lutrosis `backdrop-filter: blur(6px)` on cards, title bar, rail | inject `backdrop-filter: none`, window 987x998 visible, control-A-control | idle web CPU 8.8% vs 13.2 / 11.3; panels 17.7% vs 19.2 / 19.2 | At most a small gain, near the noise. Inconclusive at this window size |

## Decision (provisional)
On a bare page, Chromium runs at the monitor's rate (144 fps) and WebKitGTK at 60. Whether the real UI is also smoother
under Chromium, and whether the hover and panel hitches go away, is not yet measured (needs the app served with Tauri
faked). A migration is not yet justified.
