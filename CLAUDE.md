# CLAUDE.md

Guidance for Claude Code when working in this repository.

## What this is

Tinkr is a modular agentic code editor: a Tauri 2 desktop app combining a Claude chat with a VSCode-style editor. The chat is the main focus (it's meant to replace Claude Desktop for the author); the editor is for viewing Claude's changes and small hand edits. The core ships minimal; everything else (including the built-in Editor, Chat, File Tree, Terminal, Diff Review) is a plugin, and Claude can write plugins live.

`SPEC.md` is the source of truth for design decisions. Read it before starting any milestone, and update it when a decision changes (don't let code and spec drift apart).

## Current status

Milestones 1 to 10 are done: 1 (chat), 2 (file tree + CodeMirror editor), 3 (terminal), 4 (Claude edits files with review, "Ask Claude" selection menu, chat-first layout), 5 (Desktop-style chat: history, chats without a folder, attachments, model/effort picker), 6 (docking with dockview, layout presets), 7 (plugin system; built-ins are plugins), 8 (themes and backgrounds), 9 (interface refresh) and 10 (in-app plugin authoring by Claude).

Chat modes (manual, plan, auto), a Settings panel and answerable question cards were added after Milestone 10 (see "Chat modes and settings notes" in `SPEC.md`). A plugin running a program has been checked: the author made a GitHub pull request plugin that uses the `gh` login, and has seen it work. Not yet checked in the running app: most of the working indicator's labels.

Milestone 11 (git install for plugins) is built, which completes the roadmap in `SPEC.md`; details and what's unchecked are in "Milestone 11 notes". After it, the Settings panel gained more options, remappable shortcuts and user theme files, and settings moved fully into the config folder ("Settings, shortcuts and theme files notes"). Work is merged through a GitHub pull request with a merge commit.

Version 0.4.0 (after Milestone 12) added plugin API for terminals, themes and listing plugins, and Claude tools that change settings and the theme and turn plugins on and off (protocol 9). Unit tests, the Rust build and clippy pass; none of it has been checked in the running app or with a real Claude turn (see "Plugin API 0.4.0 and settings tools notes" in `SPEC.md`).

On 2026-12-01 dockview was replaced by Tinkr's own dock (panels keep their proportions as others open and close), and copy buttons and "Open folder" for each plugin were added. Unit tests, the typecheck and checks of the real components in headless Edge pass; none of it has been tried in the running app, and the updated e2e scripts haven't been run (see "Own dock notes" and "Copy buttons and plugin folder notes" in `SPEC.md`).

On 2026-12-01 slash commands (with `api.slashCommands`), Claude's `screenshot` and `show` tools (a picture of Tinkr's window, saved or shown in the chat; Rust `capture_window`), a Tasks panel (background tasks and sub-agents, with a peek into a sub-agent's steps), step-by-step progress in the chat (setting `chat.progressDetail`) and queued messages were added (protocol 10). Unit tests and typechecks pass; none of it has been tried in the running app or against the real CLI (see "Slash commands, Tasks panel, step-by-step progress and queued messages notes" in `SPEC.md`).

Version 0.5.0 (2026-12-02, protocol 11): messages sent while Claude works are handed to the running turn, "Send now" interrupts, edits outside the project are asked about instead of refused, and plugins can read plan usage. Unit tests, the typecheck and `bun sidecar/scripts/steer-smoke.ts` pass; not tried in the running app (see "Steering, outside edits and plugin usage notes" in `SPEC.md`).

On 2026-12-02 Claude got `list_panels` and `change_layout` tools, to open, close, hide, resize and move panels and switch layouts (protocol 12; see "Claude arranges the panels" in `SPEC.md`). Unit tests and the typecheck pass; not tried in the running app or with a real Claude turn.

Version 0.6.0 (2026-12-02, protocol 13): plugins can hold the mouse pointer during a drag and move it (`pointer` permission), and Claude has `move_pointer` (see "Pointer notes" in `SPEC.md`). Windows only. Checked with unit tests and on real Windows in a throwaway window with the real code; not yet tried in Tinkr itself.

Version 0.7.0 (2026-12-02, protocol 14): plugins can offer Claude tools (`api.agent.registerTool`, `agent:tools` permission), reached through `list_plugin_tools` and `call_plugin_tool` (see "Plugin tools notes" in `SPEC.md`). Unit tests and `tools-smoke` pass; not yet tried in Tinkr itself.

Version 0.8.0 (2026-12-03, protocol 15): plugins can run light background Claude sessions (`api.agent.background`; see "Background tasks notes" in `SPEC.md`). It was rebuilt while an earlier version was on the author's other machine, so expect to merge the two. Unit tests, the typecheck and `background-smoke` pass; not yet tried in Tinkr itself.

Version 0.9.0 (2026-12-03): plugins can depend on other plugins, required or optional (see "Dependencies between plugins" in `SPEC.md`). The protocol is unchanged. Unit tests and the typecheck pass; not tried in the running app.

Version 0.10.0 (2026-12-03): plugins can play sounds (`api.sounds`) and do more with notifications, and hear when any chat needs the user (see "Sounds and notifications" in `SPEC.md`). The protocol is unchanged. Unit tests and the typecheck pass; not tried in the running app, and no sound has been listened to.

Version 0.11.0 (2026-12-03): `api.alerts` (dialogs and toasts with custom content, positions, sizes and timers), and toasts were redrawn (see "Alerts" in `SPEC.md`). Unit tests and the typecheck pass, and the real component was checked in headless Edge (including under Dusk); not tried in the running app.

Version 0.12.0 (2026-12-03): built-in sounds for a finished reply, an error and Claude waiting, which plugins can change or add to (see "Event sounds" in `SPEC.md`). The protocol is unchanged. Unit tests and the typecheck pass; not tried in the running app, and no new sound has been listened to.

On 2026-12-03 the user's messages got Copy, Fork and Rewind buttons on hover, and the queued messages' actions became icons (protocol 16; see "Forking, rewinding and icon buttons notes" in `SPEC.md`). Unit tests, the typecheck and `branch-smoke` pass; not tried in the running app.

Version 0.13.0 (2026-12-03): the interface redesign, themes picked in Appearance (theme plugins live in `~/.config/tinkr/themes/<name>/`), and a default model and effort for new chats (see "Theming" in `SPEC.md`). `dev-second.ps1` runs a second development copy. Unit tests, the typecheck and all eleven `e2e` scripts pass (run in a copy with its own `TINKR_CONFIG_DIR`, app identifier and a 1100x760 window).

On 2026-12-03 links to files outside the folder became something the user can allow, and new files with Save As were added (see "Links, drops and reload keys" and "New files" in `SPEC.md`). Unit tests, the typecheck and the Rust build pass; not tried in the running app.

Version 1.0.0 is the first public release.

Version 1.1.0 (2026-12-04, protocol 25) added: chats with Codex, Gemini, Grok and OpenCode (saved chats, model pickers, local models through OpenCode), an Account page and the `tinkr_help` tool ("Several agents" in `SPEC.md`); reply blocks and `api.chat.registerBlock` ("Reply blocks"); the Browser panel with tools for every agent, and `api.browser` ("Browser panel"); an icon that follows the theme ("App icon notes"); the version on the title bar's logo; questions one at a time; and opening sent pictures. Unit tests, the typecheck, clippy and the Rust tests pass on the merged code. The parts were tried separately or not at all (each SPEC section says which), and the merged build hasn't been tried in the running app.

Version 1.2.0 (2026-12-04) brought Linux up to Windows: window pictures and recordings, the Browser panel, programs started from an AppImage getting a clean environment, plugins' terminal startup scripts for other shells (`sh`), agents' install commands, and installers for Linux and macOS built by CI; macOS got the login shell's PATH. What was checked and what's left is in "Linux and macOS" in `SPEC.md`. The author uses Linux (Arch, Hyprland); the running app was checked under Xvfb, not on Wayland. macOS is built but untried.

Version 1.2.1 (2026-12-05) fixes the picture viewer: pictures can be zoomed and moved, and dragging one no longer starts a native drag that made the app lag (see "The viewer" in `SPEC.md`). Checked in a dev build under Xvfb with real wheel, drag, double-click and keys. It also lifts the 5 MB limit on attached pictures: one bigger than Claude takes is shrunk in the webview to what Claude sees (`src/chat/pictureSize.ts`, `pictureShrink.ts`), and pictures and PDFs together are held to what Claude Code passes on (see "Attachments" in `SPEC.md`).

Version 1.3.0 (2026-12-05) adds Window view, released as experimental: a panel and `api.capture` that show another window live, through the webview's screen sharing on Windows and macOS and natively on Linux (see "Window view notes" in `SPEC.md`). The author tried it in a dev build on Linux; the AppImage, Windows and macOS are untried.

Version 1.4.0 (protocol 27) adds picture markup (see "Picture markup" in `SPEC.md`), searching past chats and a memory shared by every agent, both on by default behind one permission gate that isn't a sandbox ("Past chats", "Shared memory", "Asking about shared data"), and usage credits and Codex's free limit resets ("Several agents notes"). CI also runs the unit tests on Windows and macOS. Unit tests and the typecheck pass. Markup, the memory page, and shared data with real Claude and Codex turns were checked on Linux under Xvfb (list in "Shared memory" notes in `SPEC.md`); no real Codex reset or credit purchase has been made.

Version 1.4.1 fixes a Windows bug where a quick flick on the title bar left the window unable to be dragged (see "Title bar" in `SPEC.md`). It also has agents save shared memories on their own (`memory.autoSave`, on by default) and read relevant ones before a task ("Shared memory"), and tells them they may help recreate characters in personal themes and plugins (`FAN_ART` in `pluginTools.ts`); neither has been tried with a real agent turn, and the setting hasn't been seen in the running app. Unit tests, the typecheck and the Rust tests pass; the drag has not been tried with a real mouse in the running app.

Version 1.4.2 shows long reply times in minutes and hours and times each turn from when it was sent (`formatDuration` and `formatTurnTime` in `src/chat/tasks.ts`); not seen in the running app. It is the first release published by the Release workflow.

Version 1.5.0: agents can spin off other chats and rename chats with `start_chat` and `rename_chat` (see "Chats starting chats" in `SPEC.md`). Unit tests and the typecheck pass; not tried in the running app or with a real agent turn.

Version 1.6.0 accepts any file as an attachment (saved to a temp folder, Claude told the path; "Attachments" in `SPEC.md`) and shows files in the file manager from Files, the editor and reply links (`src/app/fileManager.ts`). Agents can end a reply with buttons for the user's next message, the `next` block ("Suggested replies" in `SPEC.md`). Unit tests and the typecheck pass; not tried in the running app.

Version 1.6.1 lets panels be opened more than once (`PanelDefinition.multiple`; Window view is the first; see "Panels that can be opened more than once" in `SPEC.md`). Unit tests and the typecheck pass; not tried in the running app.

Version 1.6.2 shows Claude's to-do list as a live checklist while it works (`TodoCard.vue`; the sidecar sends a `todos` event from TodoWrite), makes the `next` block a card with an optional `>` summary and tolerates stray quotation marks (`parseNextBlock`), styles Markdown in the message box and carries lists on at a new line (`chat/composerMarkdown.ts`; a layer behind the textarea draws the styled text), and lets chats be pinned and dragged into order in the chat list (`chat/order.ts`, `app/pinnedChats.ts`, saved as `chat.pinned`). Unit tests and the typecheck pass; none of it has been seen in the running app.

Version 1.6.3 replaces the message box's textarea with a CodeMirror editor (`ComposerInput.vue`, `chat/composerEditor.ts`) so Markdown shows styled with its marks hidden until the caret is in them (`markdownSpans` in `chat/composerMarkdown.ts`); draws the user's own messages as Markdown, keeping their line breaks (`userMarkdown`, `MessageBody` `own`); lets pinned chats be dragged with the pointer instead of the browser's drag and drop, which did nothing (`ChatList.vue`); and no longer cuts a next-choice label at 60 characters (now 100, and Claude is asked for about 40). `e2e/composer.e2e.ts` checks the box and the chat list in a second copy (`dev-second.ps1`, then `bun e2e/composer.e2e.ts 9333`); it passed, with real mouse and key events. The unit tests and typecheck pass.

Version 1.6.4: Claude Code gives a headless session no to-do tool unless `CLAUDE_CODE_ENABLE_TODO_TOOLS=1` is set, so before this the checklist (`TodoCard.vue`) could never appear in Tinkr. The sidecar now sets it, which gives Claude `TaskCreate`/`TaskUpdate` (not `TodoWrite`), keeps the list per chat (`TaskList` in `sidecar/src/todos.ts`, read from the calls and from `TaskCreate`'s result "Task #N created"), sends the whole list as a `todos` event, and shows no tool line for these calls (`LIST_TOOLS`). A reply's text after one of them starts a new paragraph, since the line that used to separate them is gone. The Tinkr prompt asks Claude to make a task list for jobs of more than a couple of steps and to say in a sentence what it is about to do. The card stays on screen after the turn until the next message. Checked in a dev copy with real turns; unit tests and typecheck pass.

Milestone 12 (a UI API for plugins) is done, which again completes the roadmap: step 1 (named parts, the CSS layer, style APIs, safe mode), step 2 (`api.ui` overlays, `api.app` events, the `ui` permission, `minTinkr`, version 0.2.0) step 3 (the `inspect_ui` tool, and plugin reports listing what a plugin has on screen; protocol 8) and step 4 (`ui.modify` and `overlay.grab`, version 0.3.0); the design is in `SPEC.md` "UI API for plugins". All four were checked in headless Edge with Tauri faked; the author tried step 1 in the app, and has run the pet and ball from step 2 there without noticing lag. The author has also tried step 3 in the app with a real Claude turn, and it worked. The milestone's acceptance test, a real turn writing a restyle, a pet and a ball from the plugins folder alone, passed on 2026-12-01 and the author is happy with how they look; `ui.modify` hasn't been tried in the app.

Still open from Milestone 9 (details in "Milestone 9 notes"): the title bar's window behaviour and dragging a tab onto the rail need a check by hand, macOS and Linux are untested, and the paid chat, history and review checks haven't been run against the new interface.

The milestone order changed after Milestone 3, and the interface refresh was added after Milestone 8; see `SPEC.md`. All four "First things to verify" spikes are done (see "Spike findings" in `SPEC.md`); `spikes/` is throwaway reference code. Tinkr uses the user's installed Claude Code CLI; it doesn't bundle one.

WSL2: the author works on more than one Windows machine. Each one used so far has Ubuntu 24.04 (`wsl -d Ubuntu-24.04 -u root`) with Rust, Bun and the Tauri Linux prerequisites, run as root. A new machine may not: check `wsl -l` first. Build Linux copies in the WSL home folder (e.g. rsync to `~/tinkr`), not on `/mnt/c`.

Windows dev notes:
- Smart App Control is now off on the author's machine; Rust builds needed that. Never change security settings yourself.
- Test the running app over the DevTools port (see `spikes/shell/e2e/cdp-check.ts`), not with mouse/keyboard automation. The author may be using the machine. Avoid relaunching the app window unnecessarily, because it can steal focus (the spike window is configured with `"focus": false`).

The README is the public front page: no progress notes there. Keep its features, install steps and shortcuts true; plugin documentation is in `docs/plugins.md`.

Releasing: set the version in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `Cargo.lock`, merge, then run the Release workflow on `main` with the notes in a file (`gh workflow run release.yml --ref main -F notes=@notes.md`; add `-f dry_run=true` to publish nothing). It checks, builds the installers (Windows `.exe` and `.msi`, Linux `.AppImage`, `.deb` and `.rpm`, macOS `.dmg`), tags `v<version>` and publishes a full release (not a draft or pre-release, or the update check ignores it). A pull request builds installers only when it touches the Rust side, dependencies or the build's configuration (`scripts/ci/needsInstallers.ts`), so run the Build workflow on a branch by hand when packaging is in doubt.

## About the author (affects how to write code)

- Experienced in frontend (Vue/TS); **new to Rust**.
- Keep the Rust layer thin. Push logic into TypeScript where reasonable.
- When writing or changing Rust, explain it clearly: comment ownership/borrowing, `Result`/`?` error flow, async/threads, and Tauri macros where they're non-obvious. Prefer simple, explicit Rust over clever generics or macros.
- This is a public portfolio project (MIT): favor readable code, small focused commits, and good docs.

## Stack

| Layer | Choice |
|---|---|
| Shell | Tauri 2 (Rust) |
| UI | Vue 3 + Vite + TypeScript + Pinia |
| Docking | Tinkr's own (`src/layout/`, no library) |
| Editor | CodeMirror 6 |
| Terminal | xterm.js + Rust `portable-pty` |
| Agent | Claude Agent SDK (TS) in a Bun sidecar compiled with `bun build --compile` |
| Files | Rust `notify` for watching; `git` CLI via shell-out |
| Storage | JSON files in the config dir |

## Architecture rules

```
Webview (Vue core + plugins) <-- Tauri IPC/events --> Rust core <-- stdio JSON lines --> Agent sidecar (Bun + SDK)
```

- **Rust core is limited to six modules:** window/config (including `window_icon.rs`), sidecar manager, file watcher (also drives plugin hot reload), PTY, host API (permissions, `programs.rs`: running programs for plugins, and `pointer.rs`: holding and moving the mouse pointer), browser view (`browser.rs`), watching another window on Linux (`capture.rs`). Don't add new Rust modules without updating `SPEC.md` first.
- **Agent access goes through the `AgentProvider` interface** (start session, send message, stream events, abort, permission requests). One implementation, which talks to the sidecar; the sidecar picks Claude's SDK or an ACP agent. Never call the SDK directly from UI code.
- **No sign-in of Tinkr's own.** The sidecar uses the existing Claude Code login or `ANTHROPIC_API_KEY`. The Account page only runs the CLI's own `claude auth` commands. Do not build a claude.ai OAuth flow.
- **Built-ins use the public plugin API.** If a built-in needs something the API doesn't offer, extend `TinkrApi` rather than reaching into core internals.
- Panels are framework-agnostic: `mount(el, ctx) => cleanup`.
- Host APIs (fs, pty, agent, git, layout, settings, notifications) are Rust-backed and permission-gated via Tauri capabilities.
- Theming is CSS variables as tokens; no hard-coded colors in components.

## Conventions

- TypeScript strict mode. Vue SFCs with `<script setup lang="ts">`.
- Sidecar protocol: one JSON object per line on stdio. Keep message types defined in one shared TS file.
- Panels are any size: a card can be a narrow column, a wide short strip, or as small as 100px. Lay them out fluidly (wrap rows, `min-width: 0`, ellipsis for long text, one part that scrolls; `@container` rather than `@media`), and never float controls over text. Plugin authors get the same advice in `plugins/authoring/guide.md` ("Panels at any size").
- Cross-platform: the app targets Windows (WebView2), macOS (WKWebView), and Linux (WebKitGTK). The author develops on Windows; avoid POSIX-only assumptions in scripts and paths.

## Versions and releases

- A version number means a **published GitHub release**. The version being worked on is the one right after the latest release (`gh release list`): the next minor number if it adds features (1.0.0 → 1.1.0), the next patch number if it only fixes things (1.1.0 → 1.1.1).
- However many branches or sessions go into a release, they share that one number. Never raise it for a branch, a feature or a test build.
- The number changes once per release, in `package.json`, `src-tauri/tauri.conf.json`, `src-tauri/Cargo.toml` and `src-tauri/Cargo.lock` together. If a fixes-only release gains a feature before it is published, raise it then.
- "Since x.y.z" notes and `minTinkr` use the number being worked on. `test/version.test.ts` fails if the four files disagree or a note names a later version.
- A release is tagged `vx.y.z` and published with its installers by the Release workflow on `main` (`bun run release` builds the same for the machine it runs on). Publish only when the author says so.

## Commands

Run from the repo root:

| Command | What |
|---|---|
| `bun install` | Install all workspaces (root UI + `sidecar/`) |
| `bun run app` | `tauri dev`: UI with hot reload; debug builds run the sidecar from source with `bun` |
| `bun test` | Unit tests (`test/`, `sidecar/test/`, `vite/`) |
| `bun run typecheck` | `vue-tsc` for the UI, `tsc` for the build config and the sidecar |
| `bun run e2e` | Chat checks in the running app over CDP (see the header of `e2e/chat.e2e.ts` for how to launch it) |
| `bun e2e/editor.e2e.ts` | File tree/editor checks in the running app (makes and removes a temp project; one short Claude turn) |
| `bun e2e/terminal.e2e.ts` | Terminal checks in the running app (shell I/O, colors, resize, Ctrl+C, tabs, exit, kill) |
| `bun e2e/review.e2e.ts` | Review checks with real Claude turns (diffs, chunk accept/reject, permission card, selection menu); a few cents to $0.60 |
| `bun e2e/install.e2e.ts` | Installing a plugin from a temporary local repository through the Plugins panel, updating and removing it; free and offline |
| `bun e2e/appearance.e2e.ts` | Theme checks (panel, see-through + blur, reduce effects, blur check, a theme-only plugin on disk, fallback); free, restores the user's appearance settings |
| `bun e2e/plugins.e2e.ts` | Plugin checks with real plugins written to `~/.config/tinkr/plugins` (loading, slots, keybindings, hot reload, errors, permissions); free, removes them afterwards |
| `bun e2e/ui.e2e.ts` | Overlay and restyling checks with the pet and ball examples written to `~/.config/tinkr/plugins`; free; turns safe mode on and off, reloads the window, and removes what it added |
| `bun e2e/layout.e2e.ts` | Docking checks (presets, shortcuts, content surviving a switch, hide/show sizes, closing and reopening cards, the rail, the empty dock, save/reset/delete); free, saves and restores the user's layouts and pins |
| `bun e2e/history.e2e.ts` | Desktop-style chat checks with real Claude turns on Haiku (model/effort pickers, dropped and picked attachments, history list, reopen + continue, rename, delete, all folders); a few cents |
| `bun e2e/authoring.e2e.ts` | Claude writes a plugin in the running app (kit files, the permission card, `reload_plugin`, review and reject); one Haiku turn, a few cents |
| `bun sidecar/scripts/mode-smoke.ts` | Live check without the app: each permission mode against the real CLI, including that Tinkr's refusals hold in auto and plan mode and that questions can be answered; a few cents |
| `bun sidecar/scripts/steer-smoke.ts` | Live check without the app: messages sent into a running turn, and edits outside the project; a few cents |
| `bun sidecar/scripts/branch-smoke.ts` | Live check without the app: forking and rewinding a chat; under a few cents |
| `bun sidecar/scripts/background-smoke.ts` | Live check without the app: a plugin's background run reads, is held to its folder and can be stopped; under a cent |
| `bun sidecar/scripts/tools-smoke.ts` | Live check without the app: calls to plugins' tools in each mode, a very long result and a long call; a few cents to $0.30, over a minute |
| `bun sidecar/scripts/plugin-smoke.ts` | Live check without the app: Claude writes a plugin in temp folders; plugin edits are asked about even with allow rules; a few cents |
| `bun sidecar/scripts/smoke.ts [exe]` | Live stdio test of the sidecar (source, or a compiled exe) |
| `bun run build:sidecar` | Compile the sidecar to `src-tauri/binaries/` |
| `bun run release` | Compile the sidecar and build installers (adds `externalBin` via `tauri.release.conf.json`) |
| `bun run --cwd sidecar gen` | Regenerate `sdkVersion.generated.ts` after upgrading the Agent SDK (a test fails until you do) |

`e2e`, `editor.e2e.ts`, `review.e2e.ts`, `history.e2e.ts`, `authoring.e2e.ts`, `mode-smoke`, `plugin-smoke` and `smoke` use the real Claude Code login and cost money (cents, more for the review check). The e2e scripts drive the window the author may be using: ask before running them, and don't run them while the author is in the app. After changing sidecar code, restart the sidecar (the agent status dot's menu, or `chat.restart()` over CDP): Vite hot-reloads the UI, but the running sidecar keeps the old code. For Rust: `cargo build` / `cargo clippy` in `src-tauri/`.

## Layout

- `shared/protocol.ts`: the only definition of sidecar messages. Change both sides together and bump `PROTOCOL_VERSION` on breaking changes.
- Browser panel: `src-tauri/src/browser.rs` (the native view), `src/stores/browser.ts`, `src/browser/` (addresses, placement, console), `components/BrowserPanel.vue`. Agents' tools: `sidecar/src/browserTools.ts` (the question, for every agent) and `src/app/browserTool.ts`. See "Browser panel" in `SPEC.md`.
- `sidecar/src/`: `main.ts` (stdio loop), `agent.ts` (SDK turns, auth, model list), `cli.ts` (find `claude`, version check), `history.ts` (list/load/rename/delete stored chats, transcript -> chat rows), `attachments.ts` (files -> content blocks), `pluginTools.ts` (Tinkr's own tools: `reload_plugin` / `plugin_status` / `inspect_ui`, `list_plugins` / `list_settings` / `change_setting` / `set_plugin_enabled`, `list_panels` / `change_layout`, and their system prompt).
- Other agents (Codex, Gemini, Grok, OpenCode): `shared/agents.ts`, `sidecar/src/acp/`, `components/settings/AgentSettings.vue`; see "Several agents notes" in `SPEC.md`. An agent runs only if `asksBeforeChanging` has been seen to hold; recheck with `bun sidecar/scripts/acp-smoke.ts [agent]` (`CHECK=command` for a shell command) after updating one. Tests: `sidecar/test/acp.test.ts`.
- Chats: `src/stores/chat.ts` holds several conversations (`current` on screen, `parked` running behind it; see "Parallel chats notes" in `SPEC.md`). Its public members mean the chat on screen. Events are routed by `turnId` (`conversationOf`), so a handler must use the chat it finds, never `current`. `sidecar/src/turnEnd.ts` decides when a turn is over (background work keeps it open).
- `src/agent/`: `types.ts` (`AgentProvider`), `claudeSidecar.ts` (Tauri events ↔ protocol). UI code uses only the provider via the `chat` store.
- `src-tauri/src/sidecar.rs`: spawn/relay/restart. Rust never parses protocol lines.
- `src-tauri/src/config.rs`: `config.json` (last/recent projects), `open_project`, which adds the folder to the fs plugin scope, `folder_exists` (a yes or no, for Settings > Memory), and `capture_window` (a PNG of Tinkr's own window with the `xcap` crate; Windows and macOS only). The webview can only touch opened folders; grant new fs commands in `capabilities/default.json` deliberately.
- `src/workspace/fs.ts`: the `FileSystem` interface the stores use (Tauri fs plugin in the app, `test/fakeFs.ts` in tests). `src/stores/workspace.ts` = tree + watcher, `src/stores/editor.ts` = tabs/dirty/save/disk changes, `src/components/EditorPane.vue` = one CodeMirror view with a state per tab.
- Settings: `components/SettingsPanel.vue` (+ `components/settings/`), `src/app/preferences.ts` (each setting's key, default and check). Shortcuts: `src/stores/keybindings.ts` (user choices over command defaults) and `src/app/keys.ts`; show keys with `keys.label(id)` / `keys.hint(...)`, never as literal text. Config folder: `src/app/configFolder.ts` reads and watches `settings.json`, `layouts.json` (`layoutFile.ts`) and `themes/` (`src/theme/userThemes.ts`); `migrate.ts` moved old `localStorage` values once. Don't store settings in `localStorage`.
- Plugin settings: `src/plugins/settingsSchema.ts` (checking `settings` in plugin.json and saved values), `components/settings/PluginSettings.vue` (the list and screen) and `PluginSettingsForm.vue`, `src/stores/settingsView.ts` (which page is open).
- Picture markup: `src/markup/` (`model.ts` and `tools.ts` are DOM-free, `draw.ts` the canvas, `output.ts` where the result goes, `files.ts` which files are pictures), `components/MarkupEditor.vue`, `stores/markup.ts`; the viewer offers it for any item with a `picture`. Tests: `test/markup.test.ts`.
- Shared memory and past chats: `shared/memory.ts` (format and limits, used by both sides), `sidecar/src/memory/` and `sidecar/src/chats/` (store, search and the tools), `dataTools.ts` (which are offered, and what agents are told), `dataGate.ts` (what is asked), `outsideContent.ts` (has the chat read outside content), `components/settings/MemorySettings.vue`, `stores/memory.ts`, `MemoryLine.vue`. Anything unrecognized counts as outside; never loosen that or the gate without a test. Set an agent's `reportsAllTools` only after checking the real program. Tests: `sidecar/test/memory.test.ts`, `chatSearch.test.ts`, `dataGate.test.ts`, `outsideContent.test.ts`, `test/memory.test.ts`.
- `src-tauri/src/pty.rs`: shells in PTYs (`portable-pty`). Rust picks the shell; output streams as raw bytes over a per-terminal `Channel`. `src/terminal/pty.ts` = the `PtyHost` interface, `src/stores/terminal.ts` = tabs and shell lifecycle, `src/components/TerminalView.vue` = one xterm.js instance.
- Claude's edits and permissions: `sidecar/src/tools.ts` = Tinkr's rules (`decide`) and tool helpers; `sidecar/src/agent.ts` = turn options, permission mode, `canUseTool` (including the plan and question cards; picking answers is `src/chat/questions.ts` and `components/QuestionCard.vue`), the `PreToolUse` hook (refusals and baselines). Anything Tinkr must refuse goes in `decide`, so the hook enforces it in every mode. Modes in the UI: `CHAT_MODES` in `src/stores/chat.ts`; `src/stores/review.ts` = baselines and accept/reject; `EditorPane.vue` shows the diff (`@codemirror/merge`). `src/chat/refs.ts` = code references and the `<selection>` prompt format; `src/editor/askClaude.ts` = selection popup, Ctrl+L, right-click hook.
- Claude changing settings and plugins: `src/app/settingsCatalog.ts` (every setting Claude can reach, with what it accepts; a new setting goes here too), `src/app/manage.ts` (the tools' answers). Which changes are always asked about: `GUARDED_SETTINGS` in `shared/protocol.ts` and `describeChange` in `sidecar/src/tools.ts`. Tests: `test/manage.test.ts`, `sidecar/test/settings.test.ts`.
- Accounts: `sidecar/src/account.ts` (runs `claude auth ...`; Tinkr never touches credentials and builds no OAuth flow), `src/stores/account.ts`, `components/settings/AccountSettings.vue`. Tests: `sidecar/test/account.test.ts`, `test/account.test.ts`.
- Help for the agent: `src/app/help.ts` (the `tinkr_help` tool's articles). **When the interface changes, update the article about it in the same PR.** Tests: `test/help.test.ts`.
- Claude arranging panels: `src/app/panels.ts` (the tools' answers, and what it may not do to the chat), `Dock.resizePanel` in `layout/dock.ts`. Tests: `test/panels.test.ts`.
- Steering: `sidecar/src/steering.ts` (messages pushed into a running turn; it relies on parts of the SDK that aren't in its public types), `handOver` / `steered` in `stores/chat.ts`. Edits outside the project: `outsideEdit` and `isSensitivePath` in `sidecar/src/tools.ts`, `askOutside` in `agent.ts`.
- Fork and rewind: `branchAt` in `stores/chat.ts`; `branchPoint` / `branchChat` in `sidecar/src/history.ts`.
- Slash commands: `src/chat/slash.ts` (parsing, ranking), `slashOutput.ts` (text of `/usage`, `/help`...), `src/stores/slash.ts` (the registry and the merged list), `src/app/composer.ts` (what submitting does: command, panel, Claude Code skill or message; also queues), `src/builtins/slash.ts` (Tinkr's own, through `api.slashCommands`), `components/SlashMenu.vue`. Claude Code's list, `/usage` and `/btw` are answered by `sidecar/src/sessionInfo.ts`.
- Screenshots and shown things: `src/app/screenshot.ts` (`takeScreenshot`, `cropBox`), recordings in `src/app/recording.ts` (formats in `recordingFormats.ts` and `animatedWebp.ts`) (Rust `capture_frame`; the `record` tool), `sidecar/src/artifacts.ts` (which files may be shown or saved), the `screenshot` and `show` tools in `sidecar/src/pluginTools.ts`, `components/ArtifactCard.vue` (a picture, or a page in a sandboxed iframe), `stores/viewer.ts` + `components/ViewerOverlay.vue` (the floating viewer: a card opens it with a picture, plugins fill it with anything through `api.ui.showViewer`, or a picture with `showImage`). A picture is asked about in every mode (`askInAuto` in `describeChange`).
- Tasks and progress: `sidecar/src/tasks.ts` (`TaskTracker`), `src/chat/tasks.ts` (merging updates, numbers as text), `src/chat/progress.ts` (step labels, folding tool calls, the thinking line), `components/TasksPanel.vue`, `ToolLine.vue`, `WorkingIndicator.vue`. The queue lives in `stores/chat.ts` (`Conversation.queue`).
- Reply blocks: `src/chat/blocks/` (splitting, parsing, the built-ins and the registry), `components/ReplyBlock.vue`, `src/chat/markdown.ts` (the renderer), `sidecar/src/replyBlocks.ts` (what agents are told; a new built-in must be named there). Pictures other agents send: `sidecar/src/acp/pictures.ts`.
- App icon: `src/theme/mark.ts` (the drawing), `windowIcon.ts` and `src-tauri/src/window_icon.rs`.
- Copy buttons: `src/chat/copy.ts` (clipboard, which text is "a reply"), `MessageBody.vue` (code blocks, inside the rendered Markdown), `CopyButton.vue` (under replies). A plugin's folder in the file manager: `src/plugins/folder.ts`.
- Models: `sidecar/src/pinnedModels.ts` = the hand-kept list of versions added to Claude Code's own (update it when a model is released or retired); `src/chat/models.ts` = names, family grouping, a typed id, `/model` matching (see "Model versions notes" in `SPEC.md`).
- Search and replace: `src/app/searchPattern.ts` (options as JavaScript and as git arguments), `projectSearch.ts` (`git grep` through `api.programs.run`), `projectReplace.ts` (writing files; never loosen what it skips without a test), `components/SearchPanel.vue`. "@" suggestions: `src/chat/mention.ts`, `components/FileMenu.vue`. The update notice: `src/app/updates.ts`. Tests: `test/projectSearch.test.ts`, `projectReplace.test.ts`, `mention.test.ts`, `updates.test.ts`.
- Chat history and Desktop-style features: `src/components/ChatList.vue` (Chats tab: list, all folders, rename, delete), `src/chat/attachments.ts` (reading files in the webview, limits), `AttachmentChip.vue`; the mode/model/effort pickers (`PickerMenu.vue`, lists that open upwards) and paste/drop live in `ChatView.vue`. History requests (`listChats`, `loadChat`, ...) are answered by `requestId` (see `ask` in `claudeSidecar.ts`).
- Plugins: `src/plugins/api.ts` (the public `TinkrApi` contract, no imports), `host.ts` (builds each plugin's API: prefixes, tracking, permissions), `loader.ts` (built-ins + disk, approval, hot reload; disk access behind `PluginSource`), `diskSource.ts` (fs plugin + `tinkr-plugin` URLs), `boot.ts` (startup). `src/stores/plugins.ts` = registry (plugins, panels, commands, actions, presets, Console log), `src/stores/settings.ts` = `~/.config/tinkr/settings.json`. `src/plugins/icons.ts` + `components/AppIcon.vue` = panel and button icons. `src-tauri/src/plugins.rs` = the plugins folder + the `tinkr-plugin` URI scheme (core module 3). Built-ins: `src/builtins/` (`core.ts` = app commands, shortcuts, editor/terminal visibility sync; `index.ts` = the panels, via `vueMount`). Copies of a panel (`multiple`): `openInstance` / `removeInstance` in the registry, `src/app/panelInstances.ts`, and the layout store ending copies it no longer holds; tests `test/panelCopies.test.ts`. Example plugin: `examples/plugins/word-count`.
- Plugins depending on plugins: `src/plugins/dependencies.ts` (declarations, circles, load order); in `loader.ts`, `stopDependents` stops them before a dependency and `settle` starts them again. `settle` is never awaited inside `serial`. Tests: `test/dependencies.test.ts`.
- Sounds and notifications: `src/sound/player.ts` (checking and limits, behind `AudioOut`; `webAudio.ts` is the real one), `src/plugins/notifications.ts` (`api.notifications`), Tests: `test/sound.test.ts`.
- Closing and reply pictures: `src/app/closeGuard.ts` (what closing would lose; attached in `main.ts`) and `src/chat/images.ts` (only `data:` pictures are drawn in replies; never loosen that without a test). Tests: `test/closeGuard.test.ts`, `test/images.test.ts`.
- Event sounds: `src/sound/catalog.ts` (Tinkr's events and sound names), `events.ts` (when they play), `stores/sounds.ts` (what's registered and which sound an event plays), `components/settings/SoundSettings.vue`. A new built-in event or sound is a table entry plus its name in `api.ts`. Tests: `test/soundEvents.test.ts`.
- Alerts (toasts and dialogs): `src/stores/notifications.ts` (what's up, timers and holds), `components/Alerts.vue` (places, the dialog) + `AlertBox.vue` (one alert's content), `src/plugins/alerts.ts` (`api.alerts`). Tests: `test/alerts.test.ts`; looks and animation need a browser.
- Plugins and terminals: `src/stores/terminal.ts` (start events, text waiting for a shell, plugins' startups), `src/plugins/terminalStartup.ts` (checking a startup's script and variables), `add_startup_scripts` in `pty.rs`. `registerStartup` has its own permission, `pty:startup`.
- The mouse pointer: `src-tauri/src/pointer.rs` (the Win32 calls and the release rules that must work with a stuck page), `src/pointer/controller.ts` (who may hold or move it; tested with fakes in `test/pointer.test.ts`), `page.ts` (the real window), `native.ts` (the Tauri calls), `src/app/pointerTool.ts` (Claude's `move_pointer`). Never loosen a release rule without a test.
- Plugins' background sessions: `shared/background.ts` (path patterns both sides check), `src/plugins/backgroundTasks.ts` (declarations, asking, the runs), `sidecar/src/background.ts` (the sealed session and the file access). Tests: `test/backgroundTasks.test.ts`, `sidecar/test/background.test.ts`. Claude never writes in one.
- Plugins' tools for Claude: `src/plugins/toolSchema.ts` (what a plugin may declare, input and result checks, limits), `claudeTools.ts` (the registry and running a call), `describePluginCall` and `askPluginCall` in `sidecar/src/tools.ts` and `agent.ts` (asking; the one-time approval). Tests: `test/claudeTools.test.ts`, `sidecar/test/pluginCalls.test.ts`. A call must never run without an approval.
- Plugins running programs: `src-tauri/src/programs.rs` (start without a shell, time limit, output cap), `src/plugins/programs.ts` (`ProgramRunner`), permission check in `host.ts` (`run:<program>`), `approval.ts` (what the user is asked; asked again for any new permission).
- Installing plugins from git: `src/plugins/git.ts` (git commands, run through `ProgramRunner`), `installer.ts` (staging, checks, update, remove), `components/PluginInstall.vue` and `PluginFromGit.vue`.
- Claude writing plugins: `src/plugins/authoring/` (the files Tinkr puts in the plugins folder: `guide.md` becomes its `CLAUDE.md`, `skill.md`, and `api.ts`/`tokens.css` as they are), `report.ts` (what the plugin tools answer), `uncaught.ts` (later errors -> Console), `chatRequests.ts` ("New plugin with Claude", "Ask Claude to fix"). Edits in the plugins folder are asked about (`decide` and the `PreToolUse` hook); the only exception is the user's auto-mode setting (`isOrdinaryPluginFile` in `tools.ts`). When the plugin API changes, update the guide and skill too.
- Restyling by plugins: `src/ui/parts.ts` lists the named parts (`data-tk-part`), the public contract; add new ones there and to `PartName` in `api.ts`, and never rename one without keeping the old name for a release. `ui/styleSheets.ts` + `stores/pluginStyles.ts` = `api.styles` and token overrides. `vite/cssLayer.ts` puts all bundled CSS in `@layer tinkr` (its test is beside it). Safe mode: `src/plugins/safeMode.ts`, `startupGuard.ts`, `components/SafeModeBar.vue`.
- Overlays and positions (`api.ui`, `api.app`): `src/ui/overlays.ts` (the window's one `UiHost`: overlays, watchers, stacking and holes), `uiApi.ts` (the per-plugin API), `targets.ts`, `visible.ts`, `textRects.ts`, `frame.ts`, `changes.ts` (what counts as a change; plugins' own overlays and slots don't), `geometry.ts`; slots are `stores/uiSlots.ts` + `components/PluginSlot.vue`. Logic that can be tested without a page is kept out of the DOM files (`test/ui.test.ts`). The examples in `examples/plugins` are copied into the kit (`authoring/examples.ts`).
- Moving Tinkr's things: `ui/modify.ts` (inline styles in layers, so each can be undone; `offLimits` keeps plugins off cards where Claude asks the user) and `ui/grab.ts` (hiding a word with a CSS highlight and finding it again). Tests: `test/move.test.ts`; hiding and following words need a real browser.
- Claude seeing the window (`inspect_ui`, and what plugin reports say is on screen): `ui/inspect.ts` makes the text and holds the allowlists of attributes and styles. **No report may contain text from the screen:** never read `textContent`, `title`, `aria-label`, `value` and the like there or in `ui/inspectPage.ts` (the real page, behind `PageView`). `ui/selectors.ts` finds unknown part names and selectors that match nothing. Tests: `test/inspect.test.ts`.
- Themes: `src/theme/apply.ts` (`themeVars`/`applyTheme`), `transparency.ts` (theme + user choices -> how see-through), `backdrop.ts` (the native effect behind the window), `layout/panelColors.ts` (single panels), `components/TransparencySettings.vue`, `probe.ts` (blur frame check), `src/stores/appearance.ts` (chosen theme, reduce effects), `BackgroundLayer.vue`, `AppearancePanel.vue`, built-in themes in `src/builtins/themes.ts` (+ `src/assets/themes/*.svg`). Tokens: `src/styles/tokens.css` (dark/light sets, `data-tk-scheme`); menus/popups use `--tk-popup`, the window `--tk-window`. Theme example: `examples/plugins/harbor-theme`.
- App shell: `App.vue` (`TitleBar` with `WindowControls`, `PanelRail`, the dock, `CommandPalette`, `Alerts`); `stores/rail.ts` = pins and collapsed, `AgentButton.vue` = the agent status dot (beside it `VolumeButton.vue` and `SettingsButton.vue`), `PanelList.vue` = "All panels". Menus and popups use `PopupBox.vue` (`ContextMenu.vue` on top of it). `main.ts` wires stores, connects the agent and boots plugins. Shortcuts are command keybindings (changeable in Settings). Folder actions: `src/app/workspace.ts`.
- Layout: Tinkr's own dock. `src/layout/tree.ts` = the model (rows and columns of cards; a node has a fixed `px` length or a `weight` share, which is what keeps proportions) and its operations; `geometry.ts` = boxes, sashes, resizing and drop targets; `saved.ts` = the JSON format and its checks; `legacy.ts` = converts layouts saved by dockview; `dock.ts` (`Dock`: the built-in presets and show/hide/close/move rules, behind the `DockHost` interface). All of these are plain TypeScript, tested without a page (`test/dock.test.ts`, `test/dockGeometry.test.ts`); dragging and drawing need a real browser. `src/stores/layout.ts` (presets, saved arrangements, which panels are shown), `src/components/DockLayout.vue` (draws the cards and handles pointer dragging; one `PanelHost` per panel; cards are never moved in the DOM, which would reset scrolling), `LayoutMenu.vue`; each card's tabs are `PanelTab.vue`, its menu `PanelMenu.vue`, and `EmptyDock.vue` shows when nothing is open. A panel's content is a persistent element from the registry that `PanelHost` moves in and out, so it's never rebuilt by the dock. Default "Agent": Chats|Files (Ctrl+B) | chat | editor on demand (Ctrl+Shift+E), terminal at the bottom (Ctrl+`). Ctrl+N = new chat, Ctrl+, = Settings, Ctrl+Shift+B = the rail, Ctrl+Alt+1..9 = presets.
- Run e2e scripts one at a time. Ask before running any, and check the script itself before calling it free. The temporary folders they open stay in the user's recent-folders list and can push real ones out.
- e2e scripts read store objects as JSON (`JSON.stringify(...)` in the page): CDP returns a Vue reactive proxy as `{}`. They delete the chats they create (`deleteTestChats` in `e2e/cdp.ts`) and close their temporary folders.
- Dev-only window hooks for e2e: `window.__tinkr.pinia`, `window.__tinkrOpenFolder(path)`, `window.__tinkrDock` (the `Dock`: `view()`, `panelIds()`, `drop()`, `resizePanel()`).

Version 1.6.5: fewer prompts (memory changes free in bypass and after one "for this chat" yes; screenshots and recordings free in Auto; Tinkr's own status tools no longer count as outside content; file changes accepted without review in Auto and Bypass, `review.acceptChanges`), sounds on for all three events plus desktop notifications (`app/desktopNotify.ts`, `tauri-plugin-notification`), and web pictures in media blocks that zoom and can be allowed per site (`chat/blocks/sites.ts`, `chat.pictureSites`). Unit tests and typecheck pass. Not seen in the running app: auto-accepting file changes, and the desktop notification showing as Tinkr when installed (it shows as PowerShell in a dev build).

Version 1.6.6: `chat.autoCompactWindow` (Settings, Chat, "Autocompact size") sets the size at which Claude compacts a chat for every model and chat; the sidecar passes it as `CLAUDE_CODE_AUTO_COMPACT_WINDOW` and as the `settings` option's `autoCompactWindow` (0 = Claude Code's own). While a chat is compacted the working line says "Compacting…" (`compacting` event, `Conversation.compacting`), and a notice then says the tokens before, after and saved (`compacted` event, `formatCompaction` in `chat/tasks.ts`). Unit tests and typecheck pass; not tried in the running app or against the real CLI (whether the flag setting beats a per-model `/autocompact` entry is unchecked).
