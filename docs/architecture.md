# Tinkr architecture

A map of the source for someone new to it. [CLAUDE.md](../CLAUDE.md) holds the working rules and a longer file-by-file index, [design/](design) the design notes, [plugins.md](plugins.md) the plugin API, and [features.md](features.md) what the app does.

## What it is

Tinkr is a desktop app that puts a Claude chat (and other agents) beside a small code editor. The chat is the main window. The editor, file tree, terminal, browser and review views are plugins that use the same public API as plugins you write.

The window is **Electron** (`electron/`). Tinkr was first built on Tauri, so older notes and comments may still say "Rust core"; the main process is JavaScript now.

## The three processes

```
Webview (Vue 3 UI + plugins)  <-- host bridge (preload) -->  Electron main process  <-- stdio JSON lines -->  Agent sidecar (Bun + SDK)
```

| Part | Where | Job |
|---|---|---|
| UI | `src/` | Vue 3, Pinia, TypeScript. All app logic that can live here does. |
| Main process | `electron/` | Window and config (`window.cjs`, `config.cjs`), the sidecar manager (`sidecar.cjs`), shells (`pty.cjs`), files and watching (`files.cjs`, `fsHost.cjs`), the plugin scheme and folder (`pluginScheme.cjs`), programs run for plugins (`programs.cjs`, `programJobs.cjs`), the mouse pointer (`pointer.cjs`), the browser view (`browser.cjs`), dialogs. `preload.cjs` puts the bridge on `window.tinkrHost`. |
| Host bridge | `src/host/`, `shared/host.ts` | The UI's only way to the main process: `import { host } from '../host'`, then `await host.fs.readText({ path })`. `shared/host.ts` lists every command, event and stream. |
| Sidecar | `sidecar/src/` | A Bun program compiled with `bun build --compile`. Runs the Claude Agent SDK (or an ACP agent such as Codex, Gemini, Grok, OpenCode), Tinkr's own tools for agents, history, memory and permissions. |
| Protocol | `shared/protocol.ts` | The only definition of the messages between UI and sidecar, one JSON object per line. Bump `PROTOCOL_VERSION` on breaking changes. |

Tinkr has no sign-in of its own: the sidecar uses the installed Claude Code login or `ANTHROPIC_API_KEY`.

## Source map (`src/`)

| Folder | What is there |
|---|---|
| `agent/` | `AgentProvider` (the interface UI code uses) and `claudeSidecar.ts`, which turns host events into protocol messages. UI never calls the SDK directly. |
| `stores/` | Pinia stores: `chat.ts` (all conversations; events are routed by `turnId`), `layout.ts`, `plugins.ts` (registry of panels, commands, actions), `settings.ts`, `editor.ts`, `workspace.ts`, `terminal.ts`, `keybindings.ts`, and others. |
| `layout/` | Tinkr's own dock, as plain TypeScript: `tree.ts` (rows and columns of cards), `geometry.ts`, `dock.ts` (`Dock`: presets, show/hide/close/move), `saved.ts`, `floats.ts`. Tested without a page. |
| `components/` | Vue components. `DockLayout.vue` draws cards, tabs and sashes and handles pointer dragging; `PanelTab.vue` is one tab; `PanelHost.vue` holds a panel's persistent element; `ChatView.vue` is the chat. |
| `host/` | The typed bridge to the main process (see above). |
| `plugins/` | `api.ts` (the public `TinkrApi`, no imports), `host.ts` (builds each plugin's API and checks permissions), `loader.ts` (built-ins and disk, approval, hot reload), `installer.ts`, `authoring/` (the kit written for Claude when it writes plugins). |
| `builtins/` | The built-in panels and commands, registered through the public plugin API. |
| `chat/` | Chat logic without the DOM: slash commands, attachments, rewind, reply blocks (`blocks/`), markdown. |
| `ui/` | Named parts (`parts.ts`, the `data-tk-part` contract), overlays, restyling, `inspect.ts`. |
| `theme/`, `styles/` | Themes and CSS-variable tokens. No hard-coded colors in components. |
| `kit/` | Skins: templates and code that redraw controls and parts of the window (3.1.0). |
| `app/` | Cross-cutting app code: commands, settings catalog, help articles for agents (`help.ts`), schedules, screenshots. |
| `data/` | Loading CSV, JSON and database results for chart and table cards. |
| `editor/`, `terminal/`, `browser/`, `git/`, `markup/`, `sound/`, `tour/`, `pointer/`, `workspace/` | One feature each. |

## The dock and panel tabs

The dock is `Dock` in `layout/dock.ts`: a tree of cards, each with a list of tabs and a front tab. `stores/layout.ts` wraps it and also holds floating panels. `DockLayout.vue` draws the cards. A press on a tab runs `pressTab`, which shows the panel (`layout.show`) and starts a drag if the pointer moves 5px. A panel's content is a persistent element that `PanelHost` moves in and out, so switching tabs never rebuilds it.

`PanelTab.vue` draws the tab itself. With Tinkr's own look it is a plain `div`; with a skin that redraws `tk-dock-tab` it is the kit's element, and the dock's listeners are forwarded to it by hand. Because of that, `PanelTab.vue` sets `inheritAttrs: false`, so **the plain `div` must bind `v-bind="attrs"` itself** or the dock's `@pointerdown` never reaches it.

## Plugins

Everything past the core is a plugin: a folder in the config directory's `plugins/` (or a built-in in `src/builtins/`) with a `plugin.json` and a script. A panel is `mount(el, ctx) => cleanup`, so it works in any framework. Plugins can add panels, commands, shortcuts, buttons, themes, layouts and skins, draw over the window, run programs (with a permission), call Claude's tools and be called by them. Every new permission is asked about again.

When you add interface, open it to plugins in the same change: a part name in `src/ui/parts.ts`, and a `TinkrApi` member where a plugin could reasonably use one.

## Agents and permissions

`sidecar/src/tools.ts` holds Tinkr's rules (`decide`); the `PreToolUse` hook in `agent.ts` enforces them in every mode. Edits show as diffs the user accepts or rejects (`stores/review.ts`). Edits to plugins, outside the project, or that change guarded settings are always asked about. Memory, past-chat search and database queries have their own gates (`dataGate.ts`, `tinkrGate.ts`).

## Running, testing, releasing

| Command | What |
|---|---|
| `bun install` | Install the UI and sidecar workspaces |
| `bun run app` | Tinkr in dev mode with hot reload (needs `npm ci --prefix electron` once) |
| `bun test` | Unit tests in `test/`, `sidecar/test/`, `vite/` |
| `bun run typecheck` | `vue-tsc` and `tsc` |
| `bun e2e/*.e2e.ts` | Checks against the running app over CDP; several use a real Claude login and cost money (see `CLAUDE.md`) |

Versions are published GitHub releases; [releasing.md](releasing.md) has the steps. The number lives in `package.json` (the installers take it from there). What each release added and checked is in `RELEASES.md`.
