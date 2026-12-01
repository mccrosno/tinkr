# Tinkr: Design Spec

Modular agentic code editor. Claude Desktop + VSCode in Tauri. Ships minimal; everything else is a plugin, and Claude can write plugins live.

**Chat first.** Tinkr is primarily the author's replacement for Claude Desktop. The chat is the main window. The editor is secondary: it's there to view Claude's changes and to make changes by hand where needed, not to be the main workspace.

Personal open-source project (MIT) for a portfolio. The author is experienced in frontend, new to Rust. Keep Rust thin and explain Rust code clearly.

## Goals
- A chat that can replace Claude Desktop day to day: conversation history, chats with or without a project folder, attachments, and a model/effort picker.
- Watch Claude edit code live; accept, reject, comment on, or hand-edit changes.
- Select code anywhere and ask Claude about it or request changes to it (selection menu).
- Everything is a component: dockable, resizable, replaceable. Claude can create new ones.
- Full theming: tokens, image/SVG backgrounds.
- Claude only for v1, behind an interface so other agents can be added.

## Stack
| Layer | Choice |
|---|---|
| Shell | Tauri 2 (Rust) |
| UI | Vue 3 + Vite + TypeScript + Pinia |
| Docking | dockview (verify Vue 3 support; fallback: golden-layout) |
| Editor | CodeMirror 6 |
| Terminal | xterm.js + Rust `portable-pty` |
| Agent | Claude Agent SDK (TS) in a Bun sidecar (`bun build --compile`; SDK `extractFromBunfs` helper) |
| Files | Rust `notify` (watch), `git` CLI via shell-out |
| Storage | JSON files in the config dir (Claude Code keeps its own sessions) |

## Architecture
```
Webview (Vue core + plugins) <-- Tauri IPC/events --> Rust core <-- stdio JSON lines --> Agent sidecar (Bun + SDK)
```
Rust core modules (keep to these):
1. Window and config
2. Sidecar manager (spawn, restart, relay messages)
3. File watcher and plugin files (watching drives plugin hot reload; `plugins.rs` serves plugin modules to the webview over a `tinkr-plugin` URI scheme and opens the plugins folder to the fs scope)
4. PTY
5. Host API: permissions (Tauri capabilities), and running programs for plugins (`programs.rs`)

## Agent layer
- `AgentProvider` interface (start session, send message, stream events, abort, permission requests). Claude is the only implementation in v1.
- Auth: Tinkr has NO login UI. The sidecar uses whatever Claude Code is already signed in with (subscription) or `ANTHROPIC_API_KEY` if set. Tinkr only shows which is active. Anthropic disallows third-party claude.ai login flows unless approved, so verify this approach first.
- Later: Agent Client Protocol (ACP) adapter for other agents.

## Review model (Antigravity-inspired)
- Each agent turn gets a baseline snapshot (SDK file checkpointing if available, otherwise git-based).
- Agent edits stream into the editor live as inline diffs.
- Per hunk: accept, reject, or comment. A comment goes to Claude with file + line range.
- Manual edits are allowed any time; Claude sees them next turn.
- Layouts are saved presets (e.g. "Editor", "Agent"), switchable by hotkey. The default is chat-first (see "Layout").

## Chat modes (added 2026-11-30)
Each chat has one of Claude Code's permission modes, picked in the message box. Tinkr passes it to Claude Code and doesn't reimplement it.

| Mode | SDK value | What Claude does without asking |
|---|---|---|
| Manual | `default` | Reads. It asks before edits, commands and network access. |
| Plan | `plan` | Looks around and proposes. Nothing changes until the plan is approved. |
| Auto | `auto` | Claude Code's classifier approves or blocks actions, and asks only when it can't decide. |

- New chats start in the default mode set in Settings, which is **Auto** unless changed (author's decision). A chat keeps its own mode (`chat.modes` in `settings.json`, by session id); changing the default doesn't change existing chats. A chat Tinkr hasn't run before (from the CLI or Desktop) uses the default.
- The mode can be changed while a turn runs, and it can change by itself (Claude enters plan mode, or a plan is approved). The picker follows.
- A plan is shown on a card as Markdown, with: approve and use auto mode, approve and ask before each edit, or keep planning. On a model without auto mode, the first is "approve and allow edits".
- If auto isn't available (the model, or the user's or organization's settings), the turn runs in manual and the chat says so.
- **Tinkr's own rules hold in every mode** (`decide`, applied in the `PreToolUse` hook, which runs before the mode or any allow rule can approve an edit): no edits outside the project and the plugins folder, no edits to Tinkr's `settings.json`, no edits while planning, and plugin edits are asked about (the one thing the user can turn off, for auto mode: see "Claude writes plugins"). The exception to all of them is what Claude Code writes for itself (plan files and memory notes).
- **Claude's questions** (`AskUserQuestion`) are a card in every mode: pick one option (or several, if the question allows), or type an answer; Send, or Skip. The answers go back to Claude in the tool's input. Skipping tells Claude there's no answer.
- **Only the edit tools are covered.** Changes made by shell commands aren't reviewed, and in auto mode commands can run unasked. The rules above don't apply to them either: a command that writes in Tinkr's config folder is stopped only if Claude Code's classifier or the user stops it.

## Settings (added 2026-11-30, extended the same day)
A built-in Settings panel (Ctrl+,), saved in `settings.json`. A setting left at its default isn't written, a value of the wrong kind falls back to the default, and each changed setting has a reset button.

| Section | Settings (key under `app`) |
|---|---|
| General | Reopen the last folder (`app.reopenLastFolder`), show the side bar (`rail.collapsed`), safe mode (`plugins.safeMode`) |
| Chat | Default mode (`chat.defaultMode`), model and effort (`chat.model`, `chat.effort`; the same choice as the message box), send with Enter or Ctrl+Enter (`chat.sendKey`; Ctrl+Enter always sends), text size (`chat.fontSize`), cost estimates (`chat.showCost`) |
| Editor | Open when Claude changes a file (`editor.openOnChange`: Always, Not for plugin files, Never; changed files are listed above the message box either way), font size, indent, wrap long lines (`editor.fontSize`, `editor.indentSize`, `editor.wordWrap`) |
| Terminal | Font size, scrollback, blinking cursor (`terminal.fontSize`, `terminal.scrollback`, `terminal.cursorBlink`) |
| Appearance | Theme and "Reduce effects" (previews stay in the Appearance panel) |
| Keyboard shortcuts | See below |
| Files | Open `settings.json` in the editor; show it or the themes folder |

### Plugin settings (added 2026-11-30)
The Settings panel has two pages, **Tinkr** (the sections above) and **Plugin settings**, kept apart like a game's mod menu.

- A plugin lists its settings in `plugin.json` (`settings`): a `key`, a `label`, an optional `description`, a `type` (`boolean`, `text`, `number` with optional `min`/`max`/`step`, or `select` with `options`) and a `default`. Declaring them in the manifest means they can be shown and changed while the plugin is off. An entry that can't be used is left out and explained in the Console (and in `reload_plugin`'s report).
- The page lists the plugins from disk, those with settings first, and shows the chosen one's settings on their own screen: side by side in a wide panel, list then screen in a narrow one. "Reset all to defaults" covers one plugin. The Plugins panel has a "Settings" button on each plugin that has some, and the command `view.pluginSettings` opens the page.
- Values stay under `plugin` in `settings.json`; a default isn't written. `api.settings.get` on a listed key returns the saved value if it fits the type, else the default. `onDidChange` hears changes from this page, `set` and hand edits.
- No secret type: values are plain text in the file.

### Keyboard shortcuts
- Every command can be given a shortcut, plugins' commands included, as can the editor's three (save, Ask Claude, request changes), which only work while the editor has the keyboard. A command's `keybinding` is its default.
- Only the user's changes are saved: `app.keybindings`, `{ "<command id>": "Ctrl+Shift+N" }`, or `null` for none. Choices for a plugin that's off are kept.
- A binding needs Ctrl or Alt, or a function key; the select, copy, paste and undo keys can't be taken. Picking a binding that's in use asks first, then takes it from the other command. If the file gives two the same one, the user's choice wins over a default.
- Hints around the app (tooltips, menus, the palette, the empty dock) show the current keys.
- In the terminal, the keys for "show or hide the terminal" and "open folder", function keys, and bindings with Shift or Alt reach Tinkr; other Ctrl+letter keys go to the shell.

### Files in `~/.config/tinkr`
- `settings.json`: settings, plugin approvals and plugins' own settings. Read at startup and **again whenever it changes**, so it can be edited by hand (also in Tinkr's editor). While it can't be parsed, the last good values stay in use and nothing is written over it. The `plugins` section (approvals, allowed programs, sources) is only read at startup: a write to the file while Tinkr runs can't turn a plugin on. Claude's edit tools still can't change it.
- `layouts.json`: layout presets and their arrangements (read at startup).
- `themes/`: the user's own themes (see "Theming").
- `startup.json`: how many starts in a row didn't finish (see "Safe mode"). Its own file because it has to be written before any plugin loads, even while `settings.json` can't be parsed.
- Layouts, model, effort and "All folders" were in the webview's `localStorage`; they're copied over once (`app.storage.movedFromBrowser`) and the old entries are left alone.

## Selection menu ("Ask Claude")
- Selecting text in the editor (and in diffs) offers, via right-click and a small popup next to the selection: **Ask Claude** (a question about it) and **Request changes** (an instruction to edit it). Room for more actions later; plugins can add their own (an `action` in a `selection` slot).
- Either one puts a reference into the chat composer: file path, line range and the selected text, shown as a removable chip above the message box. The user types the question or instruction and sends it as usual; the reference is sent along with the message.
- "Request changes" needs Claude's file tools and the review flow, so it ships together with them.

## Layout
- Default: chat in the center as the main area. The editor opens as a side panel on demand (when a file is opened, or when Claude changes one, unless Settings says otherwise) and can be closed again. File tree and terminal are collapsible.
- Docking keeps this as the default "Agent" preset, plus an "Editor" preset closer to a classic IDE.

## Interface (Milestone 9)
Decided 2026-11-27 from interactive mockups: floating panels with a pinned-panel rail. It replaces the text buttons in the titlebar and the status bar, which took up too much room, and makes a new panel (a plugin's included) look and behave like any built-in one.

### Window
- One combined title bar in place of the OS title bar plus Tinkr's own: logo, rail button, project menu (open and close folder, recent folders), command search (opens the palette), layout presets as an icon menu, window controls.
- Tinkr draws the window controls (`decorations: false` in `tauri.conf.json` plus the window permissions in capabilities; no new Rust module). macOS keeps its native traffic lights. Check dragging, double-click to maximize and Windows 11 snap layouts, which a custom title bar doesn't get for free.
- No status bar.

### Panels
- Every dock group is a rounded card with a small gap around it (the `--tk-gap` token, 3px; a theme can set `gap` from 0 to 24px, which also drives dockview's theme `gap`). A card's corner radius is the window's (8px) less the gap, at least 5px, so cards in the window's corners curve with it. Its tab bar is restyled as the card's header: tabs are pills, so a single tab reads as a title.
- Docking works as before: drag a tab to split a group (left, right, up, down), stack it as a tab, or drop it on an outer edge of the dock; drag the gaps to resize. A panel menu in the header splits and moves to an edge without dragging, and pins, unpins or closes the panel.
- Every panel can be closed from that menu, the chat included. Quicker (added 2026-11-30): a close button on its tab (always on the front tab, on the others under the pointer), or **Ctrl+W** (`panel.close`, changeable in Settings), which acts on the panel with the keyboard, else the card last worked in. In the editor Ctrl+W closes the file in front, asking about unsaved changes, and the panel goes with the last file; the tab's button closes the panel and keeps the files open. In the terminal Ctrl+W still goes to the shell (delete a word). Closing the chat panel doesn't end the conversation: the draft and a running reply are there when it comes back. "New chat" (Ctrl+N) and opening a chat from the list show the panel again.

### Empty dock
- When no panel is on screen (all closed or hidden), the dock shows a quiet, centered message: the logo, "Nothing open", "Open something to get started."
- Under it, a short list of shortcuts: **New chat** (Ctrl+N), **Resume last chat**, **Open folder…** (Ctrl+O) and **All panels** (the "+" list).
- "Resume last chat" shows that chat's title and how long ago it was used, so it's clear what will open. A long title is cut off with an ellipsis, with the full title on hover. It's the most recently used chat in the Chats list for the current folder (or among the chats without a folder), and the row is left out if there is none. Choosing it shows the chat panel with that chat.

### Rail
- A narrow strip left of the dock, not itself a dock panel, holding the pinned panels' icons. Any panel can be pinned: drag its tab onto the rail, or use the panel menu or the "+" list. A pin is a shortcut; the panel itself can be anywhere in the dock.
- Clicking an icon shows the panel where it is (a closed one comes back to its last place, or its default location). Clicking the icon of a panel already on screen hides its group and keeps its place. This replaces the Milestone 6 rules that kept the chat from being closed or hidden.
- Ctrl+Shift+E and Ctrl+` (and closing the last editor tab or terminal) hide the panel's group too, if the panel is the tab in front. A group shared with the chat stays, and only that panel is closed. A background tab is left alone. Ctrl+B hides the group of Chats and Files only if nothing else is on it; otherwise it closes just those two.
- "+" lists every registered panel with its state and a pin toggle. A newly registered plugin panel appears there and isn't pinned until the user pins it.
- Pinned by default: Chat, Chats, Files, Editor, Terminal, Console. Pins are saved in `settings.json` and are the same in every layout preset.
- Editor and Terminal icons are dimmed while there's nothing to show (no open file; no open folder). The Console icon gets a badge while there are errors.
- At the bottom: the agent status dot (green, amber or red). Its menu has the Claude Code version, the active login, the agent log and "Restart agent".

### Collapsing the rail
- The whole rail can be collapsed from a button on the rail, the title bar button, or Ctrl+Shift+B. The dock takes the freed width; panels don't move or close. The choice is saved in `settings.json`.
- While it's collapsed, the agent status dot and any `statusbar` actions move to the title bar. Panels are still reachable through the command palette and their shortcuts.
- Ctrl+B keeps showing or hiding Chats and Files.

### Chat
- The message box is one rounded card: attach (icon), compact model and effort pickers, a round Send / Stop button.
- While Claude's turn runs, a line under the newest message shows moving dots, what it's doing ("Thinking", "Running a command", ...) and how long the turn has taken. While a permission request waits, it says so and holds still. (Added 2026-11-27.)
- The chat list gets a "New chat" button at the top, date groups (Today, Yesterday, Earlier), a "This folder / All folders" switch, and rename and delete on hover.

### Plugin API
- Slot names stay, so existing plugins keep working: `titlebar` actions become icon buttons beside the layout menu, `statusbar` actions move to the bottom of the rail, `chat-toolbar` actions sit in the message box, `selection` is unchanged.
- `PanelDefinition` and `ActionDefinition` get an optional `icon`; without one, the first letter of the title is shown. Additive, so the API stays version 1.
- An icon is either SVG path data on a 24×24 grid (drawn as a line icon), or the path of an `.svg` file in the plugin's folder (used as a mask, so its own colors are ignored). Both are drawn in the theme's text color. Decided 2026-11-27.
- `PanelDefinition` also gets optional `isEnabled()` (false = the rail icon is dimmed because there's nothing to show) and `badge()` (true = a dot on the icon). The built-in Editor, Terminal, Console and Chat panels use them, the same way a plugin can.

## Plugin system (core of the project)
Location: `~/.config/tinkr/plugins/<name>/` with `plugin.json` and an ES module entry.

The manifest names the plugin and its entry module, and asks for permissions; contributions are registered in code (the manifest can list them for display). The full, documented API is `src/plugins/api.ts` (no imports, so it ships to plugin authors as-is).

```ts
export function activate(api: TinkrApi) {
  api.panels.register({ id: 'notes', title: 'Notes', location: 'right', mount(el, ctx) { /* any framework or vanilla */ return () => {} } })
  api.commands.register({ id: 'refresh', title: 'Notes: refresh', keybinding: 'Ctrl+Alt+R', run() {} })
  api.actions.register({ id: 'go', slot: 'titlebar', title: 'Notes', run: () => api.layout.show('notes.notes') })
}
```
- Panels use `mount(el, ctx) => cleanup`: framework-agnostic, no build step needed. `mount` runs once per registration; the dock moves the element, it never rebuilds it. Optional esbuild step for Vue/React plugins.
- Panels have a default `location` (left, right, bottom, center); the user can drag them anywhere. Action slots: titlebar, statusbar, chat toolbar, and the selection menu (where each one appears: see "Interface").
- Commands have optional keybindings and are listed in the command palette (Ctrl+Shift+P). A plugin's ids are prefixed with its name (`notes.refresh`); built-ins keep bare ids.
- Host API: workspace (files: permission `fs`), editor, agent (`agent`), terminal (`pty`), programs (`run:<program>`), the window (`api.ui`, permission `ui`), app events, layout (incl. presets), settings (per plugin, in `~/.config/tinkr/settings.json`), notifications, log. Permissions limit what each plugin is handed; they're not a security boundary (plugins are trusted code in the same webview). There's no separate git API: a plugin asks for `run:git`.
- Built-ins (Chat, Chats, Files, Editor with diff review, Terminal, Console, Plugins, and "core": the app's commands and shortcuts) are plugins using the same API.
- Hot reload on file change. Plugin load errors surface in the Console panel AND are fed to the agent ("Ask Claude to fix" puts the error and the plugin's folder in the message box).
- Plugins are trusted code. A plugin Tinkr hasn't seen before doesn't run until the user approves it in a dialog that says so; the answer is kept in settings.json, with the permissions agreed to. A plugin that asks for another one later is asked about again (since 0.2.0; before, only for another program).
- `minTinkr` in plugin.json names the oldest Tinkr a plugin works with; an older one that knows the field shows the plugin as failed, with the reason, without asking or running it.
- **Lifecycle** (tightened in Milestone 12): whatever a plugin adds through `api` after it's been unloaded (from a timer, or a slow `activate`) is ignored and logged once. Errors from a plugin's callbacks are logged under its name. An `activate` that hasn't finished after 10 s is logged and no longer holds up the other plugins or the dock; if it fails later, the plugin fails then.
- **Running programs** (added 2026-11-27, so a plugin can use a login the user already has, such as `gh`, instead of asking for a token): `api.programs.run(program, args, options)` starts a program without a shell and returns its exit code and output. plugin.json lists each program (`"permissions": ["run:gh"]`), by bare name. The approval dialog names them, and a plugin that's already on is asked about again before it may run one that isn't approved. Approval is per program, not per command: an approved program can be given any arguments. Output is capped at 10 MB, runs are stopped after 30 s by default (10 minutes at most), and the default folder is the home folder. Only the program Tinkr started is stopped on a timeout, not processes it started itself. On macOS, apps opened from the Dock get a short PATH, so programs from Homebrew may not be found (untested).

### Claude-authored plugins
The plugins folder ships with: `CLAUDE.md` (how to write plugins), `tinkr-api.d.ts` (typed API), and a skill describing the contribution types. A `reload_plugin` tool / error feedback loop lets Claude iterate on its own plugins.

- Every chat can write plugins, with or without a project folder: Claude is told where the plugins folder is, may read it, and gets the skill.
- Claude's edits there are reviewed as diffs like any other, **and asked about first, in every mode**: plugin code runs as soon as it's saved, before the diff is reviewed, so an unasked edit to a running plugin would get around the permission cards. "Allow for this chat" covers one plugin. This holds even when the project contains the plugins folder, or the user's Claude Code settings allow every edit. Claude can't edit Tinkr's `settings.json`, which records the approvals. (Decided 2026-11-27.)
- **Opt-out for auto mode** (decided 2026-11-30): Settings > Chat > "Let auto mode edit plugins without asking" (`chat.autoPluginEdits`, off by default) is sent with each message (`autoPluginEdits`), so it applies from the next one. With it on, the `PreToolUse` hook approves an edit instead of asking, only while both Tinkr and Claude Code say the turn is in auto mode, and only for a file inside a plugin's folder. Still asked about: the plugins folder's own `CLAUDE.md` and `.claude`, any `.claude` inside a plugin, and paths that go through a link out of the plugin. Unchanged: the refusals above, approving a new plugin before it runs, and approving a new program. What it gives up: a plugin that's already on runs Claude's change before the user has seen it.
- A new plugin still needs the user's OK in the approval dialog before it runs; the tools don't get around that, or turn on a plugin the user turned off.

### Distribution
- v1: local folder, and git URL (clone, pin commit/tag, update button).
- **From git** (Plugins panel): a URL (`https://`, `ssh://`, `git@host:path`, `file://` or a folder) and optionally a tag, branch or commit; without one, the repository's main branch. The repository's top folder is the plugin, and `plugin.json`'s name is the folder name. Tinkr runs the user's own `git`, so saved logins work for private repositories; a URL carrying a user name or token is refused, since it would be saved and shown.
- It's cloned into `~/.config/tinkr/staging`, checked, then moved into the plugins folder. An existing folder or a built-in of that name is never replaced, and an earlier plugin's approval and settings are dropped, so the new one is asked about. The question names the repository and version.
- A branch moves on with "Check for update"; a tag or commit stays until another version is chosen. The new commits, changed files and any new permissions are shown **before** anything changes, because the code runs as soon as it's there. Tracked files changed on this computer block an update.
- "Delete" removes the folder, approval and settings. It's offered for every plugin on disk (changed 2026-11-30; it used to be only for ones installed from git). It asks first, saying there's no undo, and for a folder made by hand or by Claude that it may be the only copy.
- Safety: no hooks, no `ext::` URLs, no file-system monitor, links checked out as plain files, no submodules, and Claude can't edit a plugin's `.git` folder. None of this makes a plugin safe to run: plugins are trusted code.
- Later: static `registry.json` in a GitHub repo, shown as a "Browse plugins" tab that reuses git install. No server.

## UI API for plugins (Milestone 12)
The goal (author, 2026-11-30): from a packaged build, with only what Tinkr writes into the plugins folder, Claude can write plugins that restyle the app, bounce a ball off the chat's text and knock words loose, or walk a pixel pet along the message box. Plugins could already change anything in the window; what they lacked was a contract that survives updates. All of it is additive (`api.version` stays 1). It's built in four steps.

**1. Restyling** (built; see "Milestone 12 notes")
- **Named parts.** The pieces of the interface carry `data-tk-part` (a space-separated list, selected with `~=`, so a renamed part can keep its old name for a release), some with `data-tk-state`, `data-tk-panel`, `data-tk-role` and `data-tk-key`. `<html data-tk-activity>` is `idle`, `thinking`, `replying`, `tool` or `waiting`. Part names are public; class names and `data-testid`s aren't. The list is `src/ui/parts.ts` (typed against `PartName` in `api.ts`), written into the plugins folder as `tinkr-parts.md`.
- **`api.styles.add(css)`** and **`api.themes.override(tokens)`** (laid over whatever theme is on), plus `api.themes.token(name)` for canvas colors and `api.themes.onDidChange`. A few component tokens (`--tk-send-bg`, `--tk-composer-border`, ...) restyle one piece without losing its hover and disabled looks.
- **Safe mode** (see below).

**2. Geometry, overlays and events** (built; see "Milestone 12 notes")
- A `"ui"` permission for `api.ui`, shown in the approval dialog and asked again when a plugin adds it (as is any new permission, not only a new program). **This is disclosure, not protection** (author's decision, 2026-11-30): a plugin can reach the same things through `document` without declaring it, and neither the dialog nor the guide may suggest otherwise. Styles and themes need no permission. A plugin approved before permissions were recorded keeps what it listed then; its programs stay as approved.
- `minTinkr` in plugin.json, with a clear error. Tinkr's version went to 0.2.0 so plugins can name it.
- `api.ui`: `findAll(target)`, `watch(target, fn)`, `overlay({ over?, clip? })` and `mount('chat.aboveComposer', fn)`. A target is a part name, a part with a panel or role, or an element; an unknown part name throws.
- All geometry comes from an overlay, in its own coordinates (CSS pixels from its top-left): the rectangles of parts, of visible text by line or word, and the pointer; a canvas; change and frame events.
- Overlays attach by themselves once their part is on screen, follow it, are clipped to it unless asked otherwise, pause when off screen, sit above the dock and below menus, the palette, toasts and the window buttons, pass clicks through, and never cover a pending permission, question or plan card.
- App events (`api.app`, no permission): Claude's activity, a finished turn, and the computer's "reduce motion" setting. No chat content.
- Overlays: one frame loop for all (`onFrame` gets at most 0.1 s, a listener that throws five times in a row is stopped); changes are noticed from the page's mutations, scrolling, resizing and input and reported at most once per frame, ignoring plugins' own overlays and slots; the stacking and the holes are set inline so a stylesheet doesn't change them.

**3. Letting Claude see the app** (built; see "Milestone 12 notes")
- An `inspect_ui` tool beside `reload_plugin`. With nothing set it gives the parts on screen with their states and rectangles; with `part` (and `panel`), what's inside one: tags, classes (marked as unstable) and the computed values that won; with `name`, that plugin's overlays, their children's rectangles, whether a canvas has drawn anything, frame errors and timing, its slots and its stylesheets. Like the other plugin tools it's there in every chat and runs without asking, since it only reads.
- **Redacted:** no text, and only an allowlist of attributes and of computed styles (`title` and `aria-label` hold paths and chat names; `content` holds text; addresses in `url()` are removed, and a code block's `language-…` class is cut). The lists are in `src/ui/inspect.ts`.
- `reload_plugin` and `plugin_status` also list the plugin's styles, overlays and slots. Unknown part names are errors; selectors that match nothing are notes. Pseudo-classes, pseudo-elements and the `data-tk-state` and `data-tk-activity` attributes are taken out before looking, since they're only sometimes true.
- Protocol: an `inspect` action on `pluginRequest` (`PluginAsk`; version 8).

**4. Moving Tinkr's things** (built; see "Milestone 12 notes". The author wanted plugins to push text and move elements, not only read them.) Tinkr's layout doesn't reflow. Both are undone by safe mode and unloading, and need `minTinkr` "0.3.0".
- `api.ui.modify(target, styles)` returns `{ set(styles), dispose() }`. It keeps inline styles (`translate`, `rotate`, `scale` or any other) on every match, applies them again when an element is recreated, and restores the old values. Shorthands are held as their parts, so one with `var()` is refused; a property or value the browser doesn't understand throws. Where two plugins set one property, the later name wins. A value Tinkr writes meanwhile is overridden, and is the one put back. A moved element is still clipped by its card.
- `overlay.grab(box)` takes a box from `textRects` by word and returns `{ el, home, onDidRelease, dispose }`, or null. The real word is hidden with the CSS Custom Highlight API, without touching the DOM; `el` is a copy in the overlay with the same font and color, kept on `home` as the word scrolls, which the plugin offsets with `translate`. A chat message that's redrawn is searched again (the message's key plus the offset in its text). Otherwise a changed or removed word is released, as is every word of an overlay that stops being visible, so nothing stays hidden with no copy. A word broken over two lines can't be grabbed. At most 100 per plugin. `textRects` leaves grabbed words out.
- **Permission, question and plan cards:** nothing inside one can be modified or grabbed. An element *holding* a card that's waiting (its message, the chat, the window) gets its own styles back until it's answered; added while building, since moving the message around a card moves the card.
- Reports list a plugin's modifications and how many words it holds. Custom properties' values and anything quoted are left out of them, since a plugin could put screen text there.
- Check: the ball knocks words loose and they drift back. The milestone's acceptance test (paid; passed 2026-12-01) is a fresh chat with no folder writing the restyle, pet and ball plugins from the plugins folder's files alone.

Deferred: drawing behind a panel's content, an element picker, more mount slots, floating panels.

### Safe mode
The way out when a plugin breaks the window.
- Ctrl+Alt+Shift+S (fixed, not remappable, and listened for before any plugin loads), the command "Plugins: turn safe mode on or off", or the setting.
- Unloads the plugins on disk without changing approvals, shows the System theme with no see-through (a user theme's CSS can hide the window too), and shows a bar to leave it. Turning one plugin on in the Plugins panel loads just that one, to find the culprit.
- Unloading can't undo what a plugin did outside `api`; closing and reopening Tinkr does. There's no restart button, since reloading the window would drop unsaved edits.
- **Crash loop:** each start is counted in `startup.json` before any plugin on disk loads, and the count is cleared after 10 s or a normal close. After two starts that didn't finish, Tinkr starts in safe mode and stays in it until the user leaves.

## Theming
- CSS variables as design tokens. A theme is JSON plus optional CSS: a `kind` (dark or light base set), token overrides, an optional background picture, how see-through the panels are over it (`translucency`) and the blur behind them. Plugins add themes from code (`api.themes.register`) or as JSON files listed in plugin.json (`themes`), with no code at all.
- **The user's own themes** (added 2026-11-30): each `.json` file in `~/.config/tinkr/themes` is a theme in the same format, with pictures and CSS files named relative to that folder (not outside it). No plugin and no approval, since it runs no code. The folder is watched. "Copy this theme to a file" in Appearance writes the current theme there, switches to it and opens it in the editor. The built-in themes stay compiled in, so there's always a working one to go back to. The "themes" built-in registers them through `api.themes.register`; pictures become data URLs (capability `fs:allow-read-file`).
- Background layer: image (PNG, JPG, WebP, GIF) and SVG (static or animated). Video and shaders are later plugins.
- Menus and popups stay opaque (`--tk-popup`), whatever the panels do.
- **Cascade layer** (Milestone 12): all of Tinkr's bundled CSS (its own, dockview's and xterm.js's) is wrapped in `@layer tinkr` at build time (`vite/cssLayer.ts`). Theme CSS and plugins' stylesheets are outside it, so a one-part selector beats Tinkr's styles. The order is Tinkr, the theme's CSS, then plugins' stylesheets sorted by plugin name. Still stronger: tokens a theme or panel color sets directly on an element, CodeMirror's injected theme, and `!important` inside the layer. **Behaviour changes:** theme CSS that used to lose to Tinkr's styles now wins, and a bare `button {}` in a theme or plugin restyles every button.
- **See-through window** (added 2026-11-30): the desktop can show behind Tinkr. A theme asks with `backdrop` (`clear`, `blur`, `acrylic`, `mica`) and sets amounts: `translucency` (panels and bars), `windowTranslucency` (the window's color behind them) and `panelTranslucency` (single panels by id). The user overrides any of these in Settings or Appearance (`appearance.backdrop`, `.translucency`, `.frameTranslucency`, `.panelTranslucency`); the user's "all panels" beats a theme's single panels, and their single panels beat both. Unset, the window's amount follows the theme, never the user's panel amount (changed 2026-11-30: one slider at 90% also faded the theme's picture to 10%, leaving nearly none of its color). The built-in "Glass" theme uses it. **The desktop is tinted by the theme** (changed 2026-11-30; the gaps used to be left open, which showed Windows' plain grey blur): the window's color is painted over it at `windowTranslucency`, and a theme's picture takes that place, at the same strength (a theme with both a picture and a `backdrop` keeps the picture's own opacity). Panels and bars are tinted on top of that, so what shows through a panel is its amount times the window's.
  - The window is always created `transparent`; a solid page background hides that. The effect is set from TypeScript with Tauri's window effects (no new Rust; capabilities `core:window:allow-set-effects` and `allow-set-theme`). The first change after the page loads always reaches the window, even "none", since an effect outlives a reload.
  - Windows: all four. Acrylic and mica add Windows' own grey, which theme colors fade into as see-through goes up (seen in the author's screenshot, 2026-11-30: acrylic over a near-black page was mid grey), and are solid while the window isn't active or "Transparency effects" are off. `blur` adds no color, but uses an undocumented call that window-vibrancy says lags on current Windows 11; it was briefly mapped to acrylic for that, then offered again, labelled, so the user chooses. Linux: clear only (untested). macOS: not offered, since it needs private APIs.
  - When anything is see-through (a picture too), a card is tinted once: the dock's background and the editor's and terminal's own are transparent.
- Blur is turned off by "Reduce effects", which a one-time ~1 s frame check sets when blur is slow (95th percentile over 25 ms).
- Test blur and background effects on all three webviews (WebKitGTK, WebView2, WKWebView); they differ.

## Milestones
1. Window, chat UI, sidecar streaming Claude responses. **Done** (see "Milestone 1 notes" below).
2. File tree + CodeMirror. **Done** (see "Milestone 2 notes" below).
3. Terminal. **Done** (see "Milestone 3 notes" below).
4. Claude edits files, with review: file tools and permission requests in `AgentProvider`, live diffs with accept/reject/comment, the selection menu ("Ask Claude" / "Request changes"), and the chat-first layout (editor opens on demand). **Done** (see "Milestone 4 notes" below).
5. Chat like Claude Desktop: conversation history (reopen and continue past chats), chats without a project folder, attachments (images and files), model and effort picker. **Done** (see "Milestone 5 notes" below).
6. Docking layout + saved layouts ("Agent" chat-first default, "Editor"). **Done** (see "Milestone 6 notes" below).
7. Plugin loader, slots, hot reload (move built-ins onto the plugin API). **Done** (see "Milestone 7 notes" below).
8. Themes and backgrounds. **Done** (see "Milestone 8 notes" below).
9. Interface refresh: combined title bar, floating panel cards, a collapsible pinned-panel rail (see "Interface"). **Built** (see "Milestone 9 notes" below); the title bar's window behaviour still needs checking by hand.
10. In-app plugin authoring by Claude. **Done** (see "Milestone 10 notes" below).
11. Git install for plugins. **Done** (see "Milestone 11 notes" below).
12. UI API for plugins (see "UI API for plugins"). **Done** (see "Milestone 12 notes" below).

Order changed after Milestone 3 (author's decision, 2026-11-25): Tinkr is meant to replace Claude Desktop first, so file editing with review and the Desktop chat features come before docking and plugins. Built-ins written before Milestone 7 move onto the plugin API then.

The interface refresh was added after Milestone 8 (author's decision, 2026-11-27), ahead of plugin authoring so that the guide Claude gets for writing plugins describes the final panel and button behaviour.

## First things to verify
1. SDK auth behavior with an existing Claude Code subscription login.
2. dockview + Vue 3 viability.
3. Bun-compiled sidecar bundling with the SDK's native binary under Tauri.
4. Background and blur performance on WebKitGTK.

## Spike findings
Code in `spikes/sidecar/` (Windows x64, Bun 1.4.5, `@anthropic-ai/claude-agent-sdk` 0.3.331, bundled CLI 2.1.331).

**Sidecar bundling (spike 3): works, but it's big.**
- The SDK depends on a per-platform package (`@anthropic-ai/claude-agent-sdk-win32-x64`) that ships the native `claude.exe`. Embed it with `import p from '.../claude.exe' with { type: 'file' }`, call `extractFromBunfs(p)` (from `@anthropic-ai/claude-agent-sdk/extract`), and pass the result as `pathToClaudeCodeExecutable`.
- On Windows the embedded path looks like `B:\~BUN\...`; it's extracted to `%TEMP%\claude-agent-sdk\<hash>\`. Running uncompiled (`bun index.ts`), the import gives a real path and needs no extraction.
- The compiled sidecar runs from any folder and speaks stdio JSON lines as planned.
- **Size: 498 MB exe, of which 387 MB is `claude.exe`.** Too big to ship as-is in an installer. See "Shipping the CLI" below for the decision.
- Gotcha: the stdin reader must wait for in-flight requests before exiting on stdin EOF.

- Slim build (`slim.ts`: no embedded CLI; uses `TINKR_CLAUDE_PATH` or `claude` on PATH) is **111 MB**, which is basically the Bun runtime. So the sidecar's size floor is ~110 MB plus however the CLI gets shipped.

**Windows Smart App Control (was a blocker; the author turned it off on 2026-11-24).**
- Smart App Control is on in enforce mode. It blocks unsigned binaries without reputation:
  - Bun-compiled exes (blocked the slim sidecar; the embedded one happened to get through once).
  - **Rust proc-macro DLLs that cargo builds**, e.g. `target\debug\build\tauri-macros\...\tauri_macros-*.dll`, so `cargo build` of any Tauri app fails with `E0463: can't find crate for tauri_macros`. A plain `cargo new` hello world (no proc macros) did build and run.
- The signed `bun.exe` is allowed, so in development the sidecar runs as `bun slim.ts` rather than a compiled exe.
- Release builds will need code signing either way (end users with Smart App Control would be blocked too).
- Options for development: turn Smart App Control off (Windows Security → App & browser control; historically it can't be turned back on without reinstalling Windows), develop Tinkr in WSL2 (Linux build, WebKitGTK via WSLg, which also covers spike 4), or use another machine or VM.

**Tauri + sidecar (spike 3, under Tauri): works.** Code in `spikes/shell/` (Tauri 2.12, Vue 3, Vite 8). Built after Smart App Control was turned off.
- Verified end to end with `spikes/shell/e2e/cdp-check.ts`, which drives the real Tauri window over the DevTools protocol (`WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9222`) without touching mouse or keyboard:
  - Rust starts the sidecar at launch; the auth label shows "Claude Pro (Claude Code login)".
  - A prompt streams back through Rust events into the chat panel (first token ~1.9 s, ~4.4 s total).
  - "Restart sidecar" kills and respawns it; exactly one `bun slim.ts` process stays alive, parented to the app, and none are left after the app stops.
- App crashes don't orphan the sidecar on Windows: each sidecar is put in a Job Object with kill-on-close (`win32job` crate). Tested by force-killing `shell.exe`; the sidecar died with it. On Linux/macOS, `prctl(PR_SET_PDEATHSIG)` (Linux) or the sidecar exiting on stdin EOF (already implemented) covers it; not yet tested there.
- The spike window uses `"focus": false` so launching it doesn't steal focus.
- The computer-use tool can't drive a dev build (it only knows installed apps), so CDP is the way to test the UI in development.
- `src-tauri/src/sidecar.rs` is the sidecar manager: spawns `bun spikes/sidecar/slim.ts` with `CREATE_NO_WINDOW`, relays stdout lines as `sidecar://line` events (unparsed), stderr as `sidecar://log`, emits `sidecar://exit` with the pid, and exposes `sidecar_send` / `sidecar_restart` commands. It kills the sidecar on app exit. Plain `std::process`; no shell plugin needed.
- The frontend parses the protocol (`src/agent.ts`), so Rust never knows the message types.

**Shipping the CLI: decided (author approved 2026-11-24). Implemented in Milestone 1.**
- Use the user's installed Claude Code CLI. Tinkr needs its login anyway, so the user already has it. Look for `claude` on PATH, then the installer's default location (`%USERPROFILE%\.local\bin`, `~/.local/bin`).
- Check `claude --version`. The SDK expects a CLI at least as new as the one it bundles (when you pass your own CLI path, it recommends updating it to "at least the bundled version" and setting `mcpServersDelivery: 'initialize'`). If it's older, show "update Claude Code" with the command, instead of failing in confusing ways.
- If no CLI is found, Tinkr can't work anyway (no login), so the onboarding screen explains how to install and sign in. No bundled CLI in v1.
- Result: installer = app + ~110 MB Bun sidecar instead of ~500 MB. If a fallback is ever needed: download the matching `@anthropic-ai/claude-agent-sdk-<platform>` package on first run and verify its npm `integrity` hash.
- The slim sidecar (`TINKR_CLAUDE_PATH` or PATH lookup) already implements the lookup half.

**Themes and backgrounds (spike 4): fine everywhere with a GPU; WebKitGTK needs a fallback.**
Benchmark: `spikes/shell/src/bench.ts`, run inside the page so every webview runs the same code (Windows: `bun e2e/blur-bench.ts` over CDP; Linux: `VITE_AUTOBENCH=1 bun run tauri dev`, results POSTed to a dev-only Vite endpoint). It animates a dockview split every frame over: no background, a 1920×1080 image, image + `backdrop-filter: blur(18px)` on translucent panels, an animated SMIL SVG, and SVG + blur. 1200×800 window.

| Webview | Setup | no bg | image | image+blur | SVG | SVG+blur |
|---|---|---|---|---|---|---|
| WebView2 (Edge 158) | Windows, 240 Hz monitor | 240 | 240 | 240 | 240 | 240 |
| WebKitGTK 2.52.6 | WSL2/WSLg, software rendering (default) | 62 | 60 | **34** (worst frame 248 ms) | 59 | **24** |
| WebKitGTK 2.52.6 | WSL2, `GALLIUM_DRIVER=d3d12` (GPU) | 61 | 61 | 61 | 60 | 61 |
| WebKitGTK 2.52.6 | WSL2, `WEBKIT_DISABLE_DMABUF_RENDERER=1` | 62 | 62 | 61 | 118* | 119* |

(fps; *rAF isn't vsync-locked in that path, so those numbers aren't real frames.)
- Backgrounds (image or animated SVG) are essentially free. **Blur is the only expensive effect, and only when WebKitGTK falls back to software rendering.** With either GPU setting it's smooth.
- `backdrop-filter` is supported in both webviews (WebKitGTK also accepts `-webkit-backdrop-filter`; set both).
- Plan: on Linux, set `WEBKIT_DISABLE_DMABUF_RENDERER=1` before the webview starts if DMA-BUF rendering is unavailable (a common Tauri-on-Linux fix). Add a "reduce effects" setting that turns blur off. Run a ~1 s frame-time probe on first launch and default blur off if the 95th-percentile frame time is over ~25 ms.
- Still untested: WKWebView (macOS; needs a Mac), and native Linux with real GPU drivers (WSL is a proxy).
- The WSL dev environment is set up: Ubuntu 24.04 with Rust, Bun and the Tauri prerequisites; the Linux build of the spike works (`~/tinkr-spikes` inside WSL).

**dockview + Vue 3 (spike 2): works.**
- `dockview-vue` 8.9.1 (official Vue 3 bindings). Panels are declared as scoped slots (`<template #panel-chat>`) and added with `api.addPanel({ component: 'chat' })`.
- Drag to stack/split worked, and `api.toJSON()` / `api.fromJSON()` round-tripped the layout through a reload. That covers saved layout presets.
- New splits come out with odd sizes; set them with `panel.api.setSize()` after adding.
- Hidden tabs (default `onlyWhenVisible` renderer): the panel's DOM is **detached but kept**. The same node comes back with its state intact (an unsent chat draft survived). The Vue component is not remounted. xterm.js will likely need a `fit()` when its tab becomes visible again; `renderer: 'always'` keeps it attached if that's a problem.
- Verified in both Chromium (Vite) and the real Tauri WebView2 window.

**Auth (spike 1): works with a subscription login, no extra config.**
- After `claude` → `/login` with a Claude Pro subscription (credentials saved to `~/.claude/.credentials.json`), both `bun index.ts` and the compiled exe authenticated on their own. `accountInfo()` returns `{ email, organization, subscriptionType: "Claude Pro", apiProvider: "firstParty" }`; the init message still says `apiKeySource: "none"` (that field only covers API keys). Tinkr's auth indicator should read `subscriptionType` first, then `apiKeySource`.
- Streaming with `includePartialMessages: true` delivered `text_delta` chunks; first token in about 1.7 to 4.2 s, a short reply in 4 to 7 s.
- `result.total_cost_usd` is filled in on a subscription too (about $0.007 per short prompt); it's an estimate, not a charge. Label it that way in the UI.
- Onboarding gotcha: on Windows the CLI installer put `claude.exe` in `%USERPROFILE%\.local\bin` but didn't add that folder to PATH. Tinkr's "not signed in" hint should give the full path or a fix.

Earlier, before signing in:
- With no login, `query().accountInfo()` returns `{ tokenSource: "none", apiProvider: "firstParty" }`, the init message has `apiKeySource: "none"`, and a prompt fails with `Not logged in · Please run /login`. That's enough to drive Tinkr's "which auth is active" indicator and a "sign in with Claude Code" hint.
- The Claude desktop app's sign-in is not shared with the CLI/SDK.

## Milestone 1 notes
What shipped, and decisions made along the way:
- **Layout:** Tauri app at the repo root (`src/`, `src-tauri/`), the sidecar as a Bun workspace (`sidecar/`), and `shared/protocol.ts` as the single definition of the JSON-lines protocol (`PROTOCOL_VERSION` 1).
- **Conversations:** each message is one SDK `query()`; follow-ups pass `resume: <sessionId>`, so Claude Code stores the history (nothing stored by Tinkr). Sessions are keyed by working directory, so all chats use the home folder until projects exist.
- **Chat only:** `tools: []` and `settingSources: []` (no file access, no user CLAUDE.md/settings) until the review model (Milestone 6) can show and approve changes. Permission requests are not yet part of `AgentProvider`. (Superseded by Milestone 4: Claude now has its tools, with review.)
- **Abort:** `interrupt()` first, then kill via `AbortController` after 3 s. The turn always ends with `turnFinished` (outcome `aborted`).
- **CLI:** found via `TINKR_CLAUDE_PATH`, PATH, then `~/.local/bin`. Minimum version = the SDK's bundled `claudeCodeVersion`, copied into `sidecar/src/sdkVersion.generated.ts` (a test fails if it goes stale). Uses `mcpServersDelivery: 'initialize'` as the SDK recommends for custom CLI paths.
- **Auth status:** read with a prompt stream that never yields, so checking login sends no message.
- **Sidecar launch:** debug builds run `bun sidecar/src/main.ts`; release builds run the compiled `tinkr-sidecar` (111 MB) placed next to the app by `externalBin` in `tauri.release.conf.json` (kept out of the base config so dev builds don't need the binary).
- **UI:** Markdown replies via markdown-it with raw HTML disabled; links open in the system browser. A setup panel covers a missing or outdated CLI, a failed CLI, being signed out, and a stopped agent. Styling uses only the CSS variables in `src/styles/tokens.css` (dark and light).
- **Tests:** unit tests for CLI lookup/version, auth mapping and the chat store; a live sidecar smoke test; and `e2e/chat.e2e.ts` covering status, streaming with Markdown, follow-up memory, Stop, New chat and Restart in the real window.

## Milestone 2 notes
- **Opening a project:** "Open folder" (Ctrl+O, native dialog) calls the Rust `open_project` command (`config.rs`, core module 1). It checks the folder, adds it to the fs plugin's scope (recursive), and saves it as `lastProject` + `recentProjects` in `<app config dir>/config.json`. The webview can only read and write inside opened folders. The last project reopens on launch; folders that no longer exist are dropped from the config when it's read.
- **File access:** the webview uses `tauri-plugin-fs` (readDir, readTextFile, writeTextFile, stat, watch) behind a small `FileSystem` interface (`src/workspace/fs.ts`) so the stores are testable. Capabilities grant only those commands, plus `dialog:allow-open`/`allow-ask`. Rust's `notify` arrives through the fs plugin's `watch` feature (SPEC module 3 for now; plugin hot reload will reuse it).
- **Tree:** folders load lazily when expanded; folders first, natural sort; `.git`, `node_modules`, `target` and similar are hidden. A recursive watcher (150 ms debounce) refreshes loaded folders.
- **Editor:** one CodeMirror 6 view with one `EditorState` per tab (undo history, cursor and scroll are kept per file). Grammars load on demand (TS/JS/JSX, JSON, CSS, HTML/Vue, Markdown, Python, Rust, YAML). Theme and syntax colors are CSS variables. Ctrl+S saves.
- **Changes on disk:** a clean tab reloads silently; a tab with unsaved edits shows a banner ("Use disk version" / "Keep mine") and is never overwritten. Our own saves are recognized and ignored. Files over 2 MB or containing NUL bytes open as a notice.
- **Unsaved changes:** closing a dirty tab, switching folders or closing the folder asks first (native dialog).
- **Chat per project:** turns run with `cwd` = the open folder (protocol: optional `cwd` on `send`). Claude Code keeps sessions per folder, so switching folders stops any running reply and starts a new chat; late events from the old turn are dropped. Claude still has no file tools (Milestone 6).
- **Layout:** fixed three columns (tree | editor | chat) with keyboard-accessible splitters; widths are remembered in localStorage. Real docking is Milestone 4.
- **Tests:** unit tests for path/tree helpers, language detection, the workspace store (lazy load, watcher, restore) and the editor store (dirty/save/reload/conflict/binary/close), using an in-memory fake fs. `e2e/editor.e2e.ts` drives the real window: tree, highlighting, typing + Ctrl+S to disk, external reload, conflict banner, new files appearing, and the chat's working directory.
- **Windows note:** freshly created files can stay locked by Search/Defender for minutes, so e2e cleanup of its temp folder is best-effort.

## Milestone 3 notes
- **Rust (`pty.rs`, core module 4):** `pty_spawn`, `pty_write`, `pty_resize`, `pty_kill`, using `portable-pty` 0.9 (ConPTY on Windows). Rust picks the shell and the webview only passes `cwd` and the size: `pwsh` if it's on PATH, otherwise Windows PowerShell (`-NoLogo`); `$SHELL` (or `/bin/sh`) on Linux/macOS, as a login shell (`-l`) on macOS so Dock-launched apps get the user's PATH. Sets `TERM=xterm-256color`, `COLORTERM=truecolor`, `TERM_PROGRAM=tinkr`.
- **Output:** each terminal gets its own Tauri `Channel`. Output goes as raw bytes (an `ArrayBuffer` in JS), not strings, because a read can end in the middle of a UTF-8 character; xterm.js decodes it. After the last output the same channel sends `{ exitCode }`. A channel is ordered, so the exit never overtakes output.
- **Threads:** a reader thread per terminal forwards output; a waiter thread owns the child process and blocks until it exits. Then it drops the session (on Windows, ConPTY keeps the output pipe open until the pseudo console is closed), waits for the reader, and sends the exit. Killing uses a separate `ChildKiller` handle, so it works while the waiter is blocked.
- **Lifetime:** closing a tab kills its shell; app exit kills all shells. Force-killing Tinkr on Windows also ended its shell (closing ConPTY ends the attached process), so terminals don't need the sidecar's Job Object. Not yet tested on Linux/macOS.
- **UI:** a bottom panel under the editor, toggled with Ctrl+` (or the titlebar "Terminal" button), height adjustable and remembered. Tabs per terminal (`pwsh`, `pwsh 2`, ...); all stay mounted (`v-show`), so hiding the panel or switching tabs keeps the screen and scrollback. A clean `exit` closes the tab (like VS Code); a non-zero exit keeps it with "[Process exited with code N]". Terminals belong to the open folder: switching or closing the folder closes them, after a confirmation if any are running.
- **Keys:** Ctrl+C copies when text is selected and otherwise interrupts; Ctrl+Shift+C copies; Ctrl+V / Ctrl+Shift+V paste through the browser's paste event. Ctrl+` and Ctrl+O pass through to the app. App shortcuts are now a `window` listener, so they work when nothing is focused. Ctrl/Cmd+click opens URLs in the system browser.
- **Colors:** xterm.js needs concrete color values, so `src/terminal/theme.ts` reads the CSS tokens (`--tk-bg`, `--tk-text`, the 16 `--tk-term-*` ANSI colors) and re-reads them when the system color scheme changes.
- **Focus fix:** the chat used to move focus to its input whenever a reply ended, even if the user had moved to the editor or terminal. It now does so only if focus was still in the chat.
- **Tests:** unit tests for the terminal store (spawn, I/O, resize, numbered titles, clean and failing exits, closing tabs and the closing-while-starting race, spawn failure) and the theme mapping, using a fake `PtyHost`. `e2e/terminal.e2e.ts` drives the real window: Ctrl+` opens a focused shell in the project folder, commands print, ANSI colors render, panel resize reaches the shell, Ctrl+C interrupts, hide/show keeps output, tabs have separate shells and closing one kills only it, `exit 3` keeps the tab, `exit` closes it, and closing all kills every shell (checked by process id).
- **Linux:** `cargo clippy --all-targets -D warnings` is clean in WSL Ubuntu 24.04, so the non-Windows shell code compiles, but terminals haven't been run there yet: the e2e drives the window over CDP, which WebKitGTK doesn't offer. macOS is untested.

## Milestone 12 notes
Step 4: moving Tinkr's things (version 0.3.0; no protocol, Rust or capability change).

- **Code:** `src/ui/modify.ts` and `grab.ts`; `overlays.ts` brings both up to date before overlays measure; `textRects.ts` skips grabbed words. The ball example now knocks words loose.
- **The approval dialog** says "ui" includes moving and restyling parts. A plugin approved before isn't asked again, as the permission is the same one.
- **Limits:** each change by `modify` is a change to the page, so a plugin that moves an element every frame makes all overlays measure every frame. A grab in a message survives a redraw only if the word is at the same offset, so text added or removed before it releases it.
- **Checked** with unit tests, and in headless Edge with Tauri's calls faked at 150% scale (2026-12-01): hidden words left no pixels (plain text, a link and its underline, inline code, bold and an emoji) and their copies sat exactly on them; copies followed scrolling; grabs survived a redraw, and were released for a changed word, a removed copy and a hidden panel; modifications reached new elements, survived a hidden panel, gave back a value written meanwhile, and left a waiting card and what held it alone; unloading and safe mode left nothing behind; the ball knocked words loose and they returned; reports held no screen text; and with 2000 messages, reading words took about 6 ms at most (median), following 81 grabs under 1 ms, and a modification of every message under 4 ms per change.
- **Acceptance test passed** (2026-12-01, a real turn in the app, in a chat with no folder): asked for the three plugins using only the plugins folder, Claude read nothing outside it, wrote a color fade, a pet and a ball that knocks words loose, and all three loaded with no errors first time. It checked them with `inspect_ui` and `plugin_status`, whose saved results held no text from the chat. The author checked by eye that the Send button fades, words return to their places (also after scrolling), the pet stands on the message box and the app stays smooth. All three requests are close to the kit's own examples, which Claude built on, so this shows the examples can be found and adapted, not that such plugins can be written from the API's documentation alone.
- **Found by that test and fixed:** a status report said an overlay holding only grabbed words had elements of its own.
- **Not checked:** `ui.modify` in the real Tauri window (none of the three plugins used it), safe mode with words grabbed there, the editor and terminal's text, and Linux and macOS (WebKitGTK and WKWebView need the Custom Highlight API; without it `grab` gives null).

Step 3: Claude can see the window (protocol 8; no Rust, capability, plugin API or version change).

- **Code:** `sidecar/src/pluginTools.ts` (the tool), `src/ui/inspect.ts` (what may be reported, and the text), `inspectPage.ts` (the real page), `selectors.ts` (checking stylesheets), `plugins/report.ts`. Overlays keep each `onFrame` listener's frame count, timing and failures.
- **Beyond the plan:** a drawn canvas is reported with the rectangle holding what's drawn, so Claude can check where something is and not only that it's there. The canvas is copied before it's read, so reading doesn't slow the plugin's own.
- **Limits:** a report shows one moment, so menus, hover looks and moving things may be missed. Of several elements that look alike, two are described and the rest counted. A canvas holding a picture from another address can't be read.
- **Checked** with unit tests (including the redaction and the protocol), the tool list and calls through the in-process MCP server, a production build, and in headless Edge with Tauri's calls faked at 150% scale (2026-12-01): with a marker word in messages, attachments, tool and permission cards, the message box, a notification, a file's name and text, the terminal and a test plugin's own overlay and slot, none of 56 reports contained it; the pet's drawn pixels were reported standing on the message box; an unknown part, selectors matching nothing (including inside `@media` and nested rules), a failing frame listener, a blank canvas and a slot were all reported; and with 2000 messages an overview or a part took about 20 ms at most.
- **Tried in the app** by the author (2026-12-01), with a real turn: asked for a dot on the message box and a dashed border, Claude looked at the box with `inspect_ui`, `reload_plugin` failed on a made-up part name and was clean once it was removed, the saved tool results held no text from the chat, and the dot was where it should be by eye. A canvas position worked out from the report was 1 px off, since the overlay's position and the drawing's are rounded separately.
- **Not checked:** a canvas with a picture from another address, and Linux and macOS.

Step 2: overlays, positions, slots and app events (version 0.2.0; no protocol, Rust or capability change).

- **Code:** `src/ui/` (`overlays.ts`, `targets.ts`, `visible.ts`, `textRects.ts`, `frame.ts`, `changes.ts`, `geometry.ts`, `uiApi.ts`), `stores/uiSlots.ts`, `components/PluginSlot.vue`, `plugins/version.ts`. The pet and ball are in `examples/plugins`, and reach plugin authors through `examples.md` in the kit, generated from those files.
- **Beyond the plan:** whatever a plugin measures is also watched for size changes, because the message box grows when text is put into it without anything on the page changing.
- **Checked** with unit tests, and in headless Edge with Tauri's calls faked (2026-12-01): the pet stood on the message box and followed it as it grew, as the window resized (also at 150% scale) and as the chat was hidden and shown; the ball bounced among 60 messages without entering a line of text; reading all visible text took at most 2.2 ms (95th percentile) with 60 messages, and a median of 2.9 ms with 600 and 6.4 ms with 2000, since the position of every message is still checked (over the 4 ms target in very long chats); a full-window clickable overlay left a pending card and the window buttons clickable; overlays sat below menus, and one attached to a menu sat above it; an idle animating overlay caused no repeated change events; unloading left nothing behind; and a production build succeeded.
- **Not checked:** the real Tauri window beyond the author running the pet and ball without noticing lag (`e2e/ui.e2e.ts` is written and hasn't been run), a see-through window, and Linux and macOS (`Element.checkVisibility` and `clip-path: path()` may differ in WebKitGTK).
- **If overlays ever feel slow** (none noticed so far): a change anywhere on the page makes every overlay's listeners measure again, each overlay reads text separately, and reading text still checks the position of every chat message. Collision itself costs next to nothing.

Step 1: restyling and safe mode (no protocol, Rust or capability change).

- **Spikes first**, in headless Edge 158 (2026-11-30). The layer: a production build merges into one `@layer tinkr` block, and scoped selectors, keyframes and `?raw` imports are unaffected. Reading visible text while a reply streams (for step 2): at most 2.1 ms at the 95th percentile with 2000 entries, line or word at a time. Hiding a word with `::highlight` (step 4) works on plain text, links, inline code, bold and emoji without changing the DOM, but the range is lost when a message re-renders, so it has to be found again. WebKitGTK is unchecked for all three.
- **Code:** `vite/cssLayer.ts`; `src/ui/parts.ts` and `styleSheets.ts`; `stores/pluginStyles.ts`; `theme/color.ts`; `plugins/safeMode.ts` and `startupGuard.ts`; `components/SafeModeBar.vue`. Cards and their headers are built by dockview, so `DockLayout.vue` names them (`layout/cardParts.ts`).
- **Token overrides** are merged in the appearance store's `apply`, not into the theme, so they stay out of the blur check and "Copy this theme to a file". Style changes apply at most once a frame.
- **Checked** with unit tests, and by running the UI served by Vite in headless Edge with Tauri's calls faked (2026-11-30): computed styles of all 408 elements, including the editor with a diff and a terminal with output, were identical with and without the layer, both at rest and with hover, focus and active forced on; the `examples/plugins/rgb-chat` plugin colored the message box and Send button, kept the disabled look, and left nothing behind when unloaded; and the safe mode shortcut showed and removed the bar.
- **Not checked** in the real app: any of this in the Tauri window (including a start in safe mode after a crash), the parts `chat.stop`, `chat.working` and `files.row` on screen, a production build's looks, and Linux and macOS.

## Milestone 11 notes
Installing plugins from git.

- **Code:** `src/plugins/git.ts` (the git commands, URL and version checks) and `installer.ts` (install, check, update, remove; disk access behind `InstallFs`); `PluginInstall.vue` and `PluginFromGit.vue` in the Plugins panel. Where a plugin came from is `plugins.sources` in `settings.json`. The loader ignores changes inside `.git`.
- **Rust:** no new module. `run_program` takes optional environment variables, used to set `GIT_TERMINAL_PROMPT=0` so git fails instead of waiting at a prompt nobody sees (plugins can't set them). The webview may now rename within its fs scope (`fs:allow-rename`).
- **Checked in the running app** on Windows (2026-11-30) with `e2e/install.e2e.ts`: refusal of a repository without `plugin.json`, installing a tag, the question naming it, changing version, local changes blocking an update, and removal (including git's read-only files). An HTTPS clone of a public repository also ran through the app.
- **Not checked:** the native approval dialog itself (the check answers the loader's question in the page), private repositories and SSH (a passphrase prompt with no terminal would run into the 5 minute limit), and Linux and macOS.
- **Not done:** repositories that keep the plugin in a subfolder; telling the user about updates unasked; the `registry.json` browser.
- **Tests:** `test/installer.test.ts` runs real git against temporary repositories (install, tags and commits, every refusal, updates, pins, going back, local changes, removal, accepted URLs); loader tests for the question, `.git` changes and removal; a policy test for `.git`; a Rust test for the environment variables.

## Chat modes and settings notes
Built between Milestones 10 and 11 (protocol v5).

- **Changed behaviour:** before this, every turn ran in `default` mode but Tinkr allowed project edits itself. Manual mode now asks about them, as Claude Code does; "allow for this chat" covers the folder's later edits without changing the mode. The old behaviour (edit, then review) is what auto mode does.
- **Sidecar:** `send` carries `mode`; `setMode` changes a running turn (`setPermissionMode`); `turnStarted.mode` is what Claude Code actually started in; `modeChanged` comes from its `status` messages, plan approval and `setMode`. Approving a plan returns a `setMode` permission update for the session. "Allow for this chat" suggestions that would change the mode are dropped.
- **Cards:** an edit card shows the lines it would remove and add (it isn't applied yet, so there's no diff).
- **Checked live** on Windows (2026-11-30, Haiku 5.5, SDK 0.3.331, CLI 2.1.332) with `sidecar/scripts/mode-smoke.ts`: manual asks about a project edit; auto doesn't, and still gets a baseline; in auto, writes outside the project and to `settings.json` are refused and a plugin edit is still asked about; plan mode changes nothing before approval, `ExitPlanMode` carries the plan text, approving into auto and keeping planning both work; switching during a turn works. `plugin-smoke.ts` passes again, with `reload_plugin` running unasked in auto.
- **Questions (added later the same day, protocol v6):** `permissionRequest` carries `questions` and `permissionResponse` carries `answers`. Checked live in manual, auto and plan mode with `mode-smoke.ts`: the question reaches `canUseTool`, and a typed answer that isn't one of the options reaches Claude.
- **Checked in the running app** on Windows (2026-11-30, Haiku, over CDP): the mode picker (including switching during a reply), the edit, plan and question cards, the default mode, and "open the editor" set to Always and Never.
- **Not checked:** "Not for plugin files" in the running app (unit-tested); the e2e scripts since these changes (`review.e2e.ts` was updated to set the mode it needs, and hasn't been run).
- **Not done:** Claude Code's other modes (accept edits, bypass) aren't offered. A chat reopened from history shows a question as a tool row, without the answers.

## Settings, shortcuts and theme files notes
Built after Milestone 11 (no protocol or Rust change; one new capability, `fs:allow-read-file`).

- **Code:** `src/app/preferences.ts` (typed settings), `src/app/keys.ts` and `src/stores/keybindings.ts`, `src/app/configFolder.ts` (startup and watcher), `layoutFile.ts`, `migrate.ts`, `src/theme/userThemes.ts`, `src/editor/settings.ts`, `components/SettingsPanel.vue` and `components/settings/`.
- **Checked** with unit tests (preferences, reloading, layouts file, the move, shortcuts, theme files), and by driving the UI served by Vite in headless Edge with Tauri's calls faked: the panel, recording and conflicts, the new keys in the app, editor and terminal, reloading, copying and editing a theme, and a narrow panel. On Windows the real app started with the new code and moved the old choices out of `localStorage`.
- **Not checked** in the real app: the panel and shortcuts by hand, editing `settings.json` and theme files there (the real file watcher and file permissions), `e2e/layout.e2e.ts` (changed to use `layouts.json`), whether a layout change made just before closing is saved, and Linux and macOS.

## Milestone 10 notes
Claude writes plugins. Checked without sending a prompt (SDK 0.3.331, CLI 2.1.332): a skill in `<folder>/.claude/skills` is offered when the folder is passed as `additionalDirectories`, and not otherwise; an in-process MCP server's tools connect.

- **Authoring kit** (`src/plugins/authoring/`): at startup the webview writes `CLAUDE.md` (source: `guide.md`), `.claude/skills/tinkr-plugin/SKILL.md`, `tinkr-api.d.ts` and `tinkr-tokens.css` into the plugins folder. The last two are `api.ts` and `tokens.css` themselves (`?raw` imports), so they can't drift. Only changed files are written, and a file without the "Written by Tinkr" marker is the user's and left alone. New capability: `fs:allow-mkdir`; Rust also puts `plugins/.claude` in the fs scope by name, because on Linux and macOS the scope's wildcards skip dot folders.
- **Turns** (protocol v4): `send` carries `pluginsDir`. With it the sidecar sets `additionalDirectories`, adds a paragraph to the system prompt, and offers two tools from an in-process MCP server named `tinkr` (`sidecar/src/pluginTools.ts`, needs `zod`): `reload_plugin` and `plugin_status`. The plugin's `CLAUDE.md` isn't loaded into every chat; the prompt tells Claude to read it when the task is about Tinkr.
- **Tools:** plugins run in the webview, so a tool call becomes a `pluginRequest` event, answered with `pluginResponse`. `src/plugins/report.ts` reloads (or not) and describes the plugin: state, error, what it registered, and what it logged during that load. It waits 500 ms for late errors. No time limit, since a new plugin waits for the approval dialog; stopping the turn answers the call.
- **Errors after loading:** `src/plugins/uncaught.ts` logs uncaught errors and rejected promises under the plugin whose file is in the stack, so they reach the Console and `plugin_status`.
- **Permissions** (`decide` in `sidecar/src/tools.ts`): edits in the plugins folder are asked about (the card names the plugin); `settings.json` is refused. Tinkr remembers "allow for this chat" itself, per session and plugin, instead of passing on Claude Code's suggestion (which could switch to accepting every edit). The `PreToolUse` hook answers "ask" for anything in `~/.config/tinkr`, so allow rules and accept-edits mode don't skip the check. Shell commands that write there are asked about like any command, but aren't reviewed.
- **Review:** plugin files are listed as `plugins/<name>/...`, and changes in the plugins folder now reach open editor tabs and the review store. Rejecting a new plugin's files unloads it (the loader now forgets a plugin whose `plugin.json` is gone). Its empty folder stays. As before, switching folders ends the review (changes stay on disk).
- **UI:** "New plugin with Claude" in the Plugins panel and the command palette starts the request in the message box.
- **Tests:** unit tests for the policy and a turn's options, grants and hook; the report, uncaught errors, the kit (writing it, `api.ts` staying declaration-only, the guide's example loading) and the chat store's side. Two live checks pass on Windows (2026-11-27, Haiku). `sidecar/scripts/plugin-smoke.ts` (no app): Claude writes a plugin, is asked once and calls `reload_plugin`; with accept-edits mode and allow rules for every edit, a plugin edit is still asked about; Tinkr refuses a write to `settings.json`. `e2e/authoring.e2e.ts` (in the window): the kit files, "New plugin with Claude", the whole loop to a visible panel, review and reject. `e2e/plugins.e2e.ts` passes again. A one-off control with the hook removed confirmed it's needed: both accept-edits mode and an allow rule (`allowedTools`) then let a plugin edit through unasked. (An allow rule in a temporary project's `.claude/settings.json` didn't take effect either way, so it can't be used to test this.)
- **Not checked:** the native approval dialog during a real turn (the check pre-approves its plugin), the paid editor, review, chat and history checks since these changes, and Linux and macOS.

## Milestone 9 notes
The interface refresh. Notes for earlier milestones describe the interface as it was then (titlebar buttons, status bar, fixed columns).

- **Removed:** the status bar, and the built-in title bar buttons (Open folder, Sidebar, Editor, Terminal, New chat, Plugins, Console, Theme). Each is still reachable by a shortcut, a rail icon, a menu or the command palette. `PanelDefinition.closable` is ignored: every panel can be closed.
- **Closed panels' places** (`src/layout/places.ts`): dockview forgets a closed panel, so the dock records its tab-mates and which side of which neighbor it was on, and saves that inside the layout (`tinkrPlaces`). Reopening tries a tab-mate, then the side, then the panel's default location.
- **Sizes with a gap** (`src/layout/gap.ts`): dockview-core 8.10 saves each card's size without its share of the gap but reads it back as if included, so panels moved by about a pixel on every restore. `snapshot()` adds the share back.
- **Saved layouts** are copied through JSON before dockview loads them, because the store hands over Vue's reactive objects (`structuredClone` refuses those). Layouts from before this milestone load; their `pinned` tab component is dropped.
- **Dragging a tab onto the rail** works through dockview's `getPanelData()`; the rail only accepts its panel drags.
- **Title bar:** everything that isn't a button drags the window, and a double-click there maximizes. macOS and Linux use `data-tauri-drag-region="deep"`. Windows uses our own handler (`src/app/titleBarDrag.ts`, changed 2026-11-30), which asks for a drag only after the pointer has moved with the button held: Tauri asks on the press, and tao 0.37 then ignores later requests until Windows reports a finished move, which a plain click may never produce. `tauri.macos.conf.json` keeps macOS's own window buttons (overlay title bar). Because Tauri merges config arrays by replacing them, that file and `tauri.unfocused.conf.json` repeat the whole window entry.
- **Themes:** `--tk-window` is now the darker color around the cards; a theme that sets only `bg` gets a window color derived from it. A theme's CSS that styled `.statusbar` no longer matches anything.
- **Tests:** unit tests for icons, closed panels' places, chat date groups, the rail, restoring and hiding in the dock, and the gap sizes. The e2e checks for layout, plugins, appearance, terminal and editor pass on Windows; `editor.e2e.ts` includes one short Claude turn, and it last ran before the final small interface fixes. A last change to how the layout and appearance scripts wait for settings is typechecked but not run.
- **Not checked yet:** dragging the window by the title bar, double-click to maximize and the three window buttons (the e2e can't use the real mouse); dragging a tab onto the rail with a real mouse (the check dispatches the drag events in the page); Windows 11's snap-layout flyout on the maximize button, which a custom button is not expected to get without native code; macOS and Linux; the paid chat, history and review checks.

## Milestone 8 notes
Themes and backgrounds.

- **Tokens:** `tokens.css` now has a dark set (default) and a light set, picked by the OS unless `<html data-tk-scheme="dark|light">` fixes one (themes of a fixed kind do). New tokens: `--tk-window` (the opaque color under everything, also under a picture) and `--tk-popup` (menus, the context menu, the command palette, toasts, tooltips: always opaque).
- **Applying a theme** (`src/theme/apply.ts`): `themeVars` (pure, unit-tested) turns a theme into CSS variables: short or full token names; values containing `;{}` are dropped; the window and popup colors follow the theme's bg/surface; with a picture and `translucency` > 0 the four panel tokens (bg, surface, surface-2, code-bg) become `color-mix(in srgb, <color> N%, transparent)` (max 0.9 see-through); blur sets `--tk-blur` and the `tk-glass` class, which puts `backdrop-filter` (both spellings) on dock groups, the titlebar and the status bar. `applyTheme` sets them on `<html>` (removing the previous theme's) and adds the theme's CSS in a `<style>`.
- **Picture:** `BackgroundLayer.vue`, a fixed layer at z-index −1 (over the window color, under everything else). `PanelHost` no longer paints a background: two see-through layers stacked (the dock group's and the host's) hid the picture.
- **Themes are plugins' business:** the registry keeps them; a disk plugin's picture path becomes a `tinkr-plugin` URL (new `api.plugin.url(path)`, also handy for panel images). A plugin with `themes` in plugin.json and no `main` runs no code (`ThemeFile` JSON, optional `cssFile`). The built-in "themes" plugin registers System (follows the OS), Tinkr Dark, Tinkr Light, Midnight (tokens only), Dusk (an animated SVG of drifting radial gradients, 50% see-through, 18px blur) and Paper (a tiled SVG, light, 20% see-through, no blur), and the Appearance panel (theme cards with previews, "Reduce effects"; status bar "Theme" button, "View: Appearance", "Theme: switch to the next one").
- **Settings:** `settings.json` got an `app` section: `appearance.theme`, `appearance.reduceEffects`, `appearance.blurProbe`. A chosen theme whose plugin is missing shows System and comes back with the plugin.
- **Blur check** (`src/theme/probe.ts`, the appearance store): the first time a theme with blur is on and "Reduce effects" is undecided, measure ~1 s of frames while nudging the picture by half a pixel each frame (without a change, nothing repaints and blur costs nothing); over 25 ms at the 95th percentile, effects are reduced and a toast says so. 16.8 ms on the author's Windows machine (240 Hz monitor).
- **Terminal:** xterm.js needs real colors, so `terminalTheme` resolves each token by painting one pixel with it on a canvas and reading it back (works for color-mix in every engine); `allowTransparency` is on; it recolors when the theme changes.
- **Linux (Rust, `lib.rs`):** before the webview starts, set `WEBKIT_DISABLE_DMABUF_RENDERER=1` when there's no GPU render node in `/dev/dri` or the kernel is WSL's, unless the user set it (spike 4). Clippy and the Rust tests pass on Linux (WSL Ubuntu 24.04).
- **Example:** `examples/plugins/harbor-theme` (JSON, CSS, a tiled SVG; no code).
- **Not done yet:** WKWebView (macOS) and native Linux with a GPU are still untested for blur; no theme editor in the app; video and shader backgrounds are later plugins.
- **Tests:** unit tests for `themeVars` (names, unsafe values, window/popup following, see-through only with a picture, reduce effects, System), the frame percentile, the appearance store (default, remembered choice, fallback and return), and themes from plugins (JSON + CSS without code, broken theme files, validation, `api.plugin.url`). `e2e/appearance.e2e.ts` (free) drives the panel, Dusk's glass and "Reduce effects", the blur check, a theme-only plugin written to disk (its picture loads over `tinkr-plugin`), the terminal's resolved colors, and the fallback when the plugin is deleted; it puts the user's appearance settings back.

## Milestone 7 notes
The plugin system; the built-in panels moved onto it.

- **Loading code:** the webview can't `import()` from disk, and the asset protocol can't make a hot reload fetch fresh copies of the files an entry imports. So Rust serves plugin files over a custom URI scheme (`src-tauri/src/plugins.rs`, part of core module 3): `tinkr-plugin://localhost/<plugin>/<version>/<path>` (`http://tinkr-plugin.localhost/...` on Windows). The version segment is ignored when reading and bumped on every reload, so every file of the plugin is new to the browser and relative imports work. Only plain path segments are accepted (no `..`, roots or drive letters; Rust unit tests); responses carry CORS (module imports cross origins) and `no-store`.
- **Folder and settings:** Rust creates `~/.config/tinkr/plugins` and adds `~/.config/tinkr` to the fs scope at startup, so the webview lists plugins, reads `plugin.json`, watches the folder and writes `settings.json` there (approvals and per-plugin settings, written 300 ms after a change; an unparsable file is left alone).
- **Registry and API:** `src/stores/plugins.ts` holds plugins, panels, commands, actions, layout presets and the Console log. `src/plugins/host.ts` builds each plugin's `TinkrApi`: ids prefixed with the plugin name, everything registered tracked and undone on unload, `agent`/`fs`/`pty` parts replaced by functions that throw "needs X in permissions" unless plugin.json asks for them. File access refuses paths outside the open folder and any `..`.
- **Panels are mounted once** into a persistent element (`.tk-panel-root`, a flex column); `PanelHost` moves it into the dock and back to a hidden parking box. Built-in Vue panels each run as a small Vue app sharing the Pinia instance (`src/pinia.ts`). Milestone 6's Teleports are gone. Dock panels all use one dockview component (`host`, the panel id in params); the old per-panel component names still load saved layouts.
- **Loader** (`src/plugins/loader.ts`, disk access behind `PluginSource`): built-ins first, then plugins on disk; the dock waits for both before laying out the saved arrangement (so plugin panels keep their places across restarts). New plugins found at startup are asked about after the window is laid out; later ones right away. The watcher reloads a plugin 250 ms after its files stop changing (one reload per burst), loads new folders, unloads deleted ones. During a reload the plugin's panels keep their place in the dock; panels it no longer registers are closed. One operation per plugin at a time.
- **Shell:** App.vue is just the titlebar (the `titlebar` action slot + Layout menu), the dock, the status bar (`statusbar` slot), the command palette and toasts. Keyboard shortcuts are command keybindings; the terminal lets through Ctrl+`, Ctrl+O and bindings with Shift or Alt, and keeps plain Ctrl+<letter> for the shell. The folder actions moved to `src/app/workspace.ts`; the message box draft moved into the chat store (so `api.agent.setDraft` and "Ask Claude to fix" can fill it).
- **New panels:** Console (plugin logs and errors, "Ask Claude to fix") and Plugins (state, turn on/off, reload, open the folder). Status bar buttons open them; the Console button lights up while there are errors.
- **Example:** `examples/plugins/word-count` (panel, selection action, command with keybinding, settings, a relative import, agent).
- **Fixed along the way:** spreading a permission-guarded object read every property, so with a throwing proxy every plugin without `fs` failed to load (caught by the unit tests; now plain functions that throw when called). Built-in panels didn't fill their panel once they were separate Vue apps (`tk-fill`). In e2e scripts, a `\r` inside `Input.insertText` doesn't press Enter.
- **Not done yet:** layouts are still in localStorage (settings.json is ready for them); a plugin's settings have no UI (added later, see "Plugin settings"); `api.git` waits for Milestone 11; themes are Milestone 8.
- **Tests:** unit tests for the loader (approval asked once and remembered, deferred at startup, refusals, load errors undone, bad manifests, half-written folders, hot reload with one reload per burst, panels kept or removed, deleted folders, built-ins), the API (prefixes, duplicates, disposal, permissions, file access limits, settings, panel mount/visibility/cleanup, a throwing mount) and keybindings/URLs; Rust tests for the path rules. `e2e/plugins.e2e.ts` (free) writes real plugins into the plugins folder and covers the palette, loading, buttons in every slot, keybindings, settings, hot reload of an imported file, the error/Console/"Ask Claude to fix" path, recovery, permissions, a plugin left off, and deleting one; it removes them and their settings afterwards.

## Milestone 6 notes
Docking and layout presets, with `dockview-vue` 8.10 (spike 2 used 8.9).

- **Panels:** Chats, Files, Chat, Editor, Terminal, each a dock panel you can drag to split or stack. The chat has no close button (a `#tab-pinned` slot); the others can be closed and come back with their shortcuts.
- **Content is created once.** Dockview rebuilds a panel's content when a layout is restored or a panel moves between layouts, which would lose the chat draft, the shells' screens and the editor's undo history. So each panel's dockview content is just an empty `PanelHost` box that registers itself in the layout store, and App.vue `<Teleport>`s the real component into it (or into a hidden "parking" box while the panel isn't in the layout). Changing a Teleport's target moves the DOM without remounting, so nothing is rebuilt. Checked in the e2e: a draft, an unsaved edit with its undo history and a shell's output all survive a preset switch.
- **Hiding keeps the place.** Hiding a panel hides its whole group (`group.api.setVisible(false)`); dockview keeps its slot and saves the hidden flag in its JSON. A panel stacked in the chat's group is closed instead (the chat can't be hidden) and comes back at its home position. A group that comes back below a usable size (dockview squeezes hidden groups to its 100px minimum) gets its default size.
- **Presets:** "Agent" (default): Chats and Files stacked on the left, the chat in the middle, the editor on the right when a file is open, the terminal along the bottom. "Editor": Files and Chats on the left, the editor in the middle, the chat on the right, the terminal under the editor. Each preset remembers its last arrangement (saved 300 ms after a change; a pending save is written when the window closes). "Reset" goes back to the preset's starting arrangement. "Save layout as…" (Layout menu) adds a preset whose start is the arrangement at the time; saved presets can be deleted. Ctrl+Alt+1..9 switch presets in menu order.
- **Stores stay in charge of "wanted":** the editor and terminal stores still say whether they want to be seen (a file opened, Ctrl+`); App.vue shows or hides their panel. Closing a panel's tab in the dock sets the store back to hidden. After any preset is laid out, editor and terminal visibility is re-applied (an arrangement may include an editor with no file open).
- **Shortcuts:** Ctrl+B hides or shows Chats and Files together; Ctrl+Shift+E the editor; Ctrl+` the terminal; Ctrl+Alt+<n> presets. Opening a folder yourself brings Files to the front.
- **Theme:** `dockview-theme-tinkr` (src/styles/dock.css) maps dockview's `--dv-*` variables to Tinkr's `--tk-*` tokens; no colors of its own.
- **Storage:** localStorage (`tinkr.layout.*`), like the old panel sizes. Settings move to JSON in the config folder with the settings API (Milestone 7).
- **Gotchas:** `DockviewVue` doesn't pass `class` through (`inheritAttrs: false`), so the dock needs a wrapper with the size; without it dockview falls back to 100px and the saved layout gets squeezed. CDP can't return a Vue reactive proxy by value (it arrives as `{}`): e2e scripts read store objects as JSON.
- **Not done yet:** panels can't be resized from the keyboard any more (the old splitters could; dockview's drag handles don't take focus). Floating and pop-out windows are left off for now.
- **Tests:** unit tests for the layout store with a fake dock (first launch, restore, unusable saved layouts, switching, reset, save as/delete, toggle, the "applied" hook). `e2e/layout.e2e.ts` (free) drives the real window through presets, shortcuts, content surviving switches, hide/show sizes, a panel stacked with the chat, and saving/reloading/resetting/deleting a preset; it saves the user's layouts first and puts them back. The other e2e checks were updated for the dock, and now delete the chats they create and close their temporary folders (they used to leave both behind).

## Milestone 5 notes
Desktop-style chat. A live spike first (SDK 0.3.331, CLI 2.1.332) showed the SDK covers all of it:
- `listSessions({ dir })`, `getSessionMessages`, `renameSession`, `deleteSession` read and change Claude Code's stored chats. `listSessions()` without `dir` returns every session on the machine (321 here, in 15 folders).
- Titles: `customTitle` is set by rename *and* by Claude Code's own generated title (e.g. "Image color and file password"), usually after the first turn. `summary` falls back to the **latest** prompt, so it makes a poor title; Tinkr uses `customTitle`, then `firstPrompt`.
- Transcripts keep the user's content blocks as sent (image and document data included). Assistant replies are stored one block per entry (thinking, text, tool_use); tool results come back as "user" entries. Plain-string prompts may be stored as a string or as one text block.
- `query().supportedModels()` lists the account's models (14 on Claude Pro, including "default"), each with `supportedEffortLevels`. It works in the same no-prompt query that reads the login.
- `query()` takes `model` and `effort`. A resumed chat can switch models between turns.
- Attachments: a prompt given as a stream of `SDKUserMessage`s takes Messages API blocks. Images (base64), PDFs (base64 document) and plain-text documents (`source.type: 'text'`, `title` = file name) all worked.

Where other tools' sessions live (checked on the author's machine):
- The CLI, Desktop's **Code** tab and Tinkr all store transcripts in `~/.claude/projects/<folder>/`, so Tinkr lists all of them (307 of the recent sessions came from Desktop). Each transcript entry records its `entrypoint` (`claude-desktop`, `cli`, `sdk-cli`, `sdk-ts`).
- Desktop's Code tab lists only sessions it has its own record for (`%APPDATA%\Claude\claude-code-sessions\...\local_<id>.json`, pointing at the transcript by `cliSessionId`). Tinkr's sessions don't appear there, and writing those private, undocumented files isn't safe, so Desktop doesn't see Tinkr's chats.
- Desktop's regular chats are on claude.ai, not on disk. Reading them would need a claude.ai login, which this spec rules out.

How it works:
- **Chats without a folder** run in the home folder (author's decision, 2026-11-25), like the CLI started there: `claude --resume` from home lists them, and Tinkr's no-folder list shows the CLI's and Desktop's home-folder sessions. (Briefly a Tinkr-only folder was used; it kept them apart from other tools, which turned out to be the opposite of what's wanted.) They still get no edit tools. (Since Milestone 10 they can edit the plugins folder, and nothing else.)
- **Protocol v3:** `send` gains `model`, `effort` and `attachments` (name, media type, base64). `status` carries `models`. History requests `listChats` (per folder or `allFolders`), `loadChat`, `renameChat`, `deleteChat` carry a `requestId`; the sidecar answers with `chatList`, `chatHistory` or `requestDone` (with `error` on failure). The provider matches answers to requests and rejects waiting ones if the sidecar exits or restarts. `AgentProvider` gained `listChats`, `loadChat`, `renameChat`, `deleteChat`.
- **Turns** always send the message as a one-item stream (the form that takes content blocks), kept open until the turn ends so permission answers still reach the CLI. The review e2e (permission card, Allow) passes this way; Stop still ends a turn within ~20 ms.
- **History (sidecar `history.ts`):** turns a transcript into rows (user text with attachments, Claude's text with consecutive blocks joined, tool calls with their error state). Sub-agent work, thinking and Claude Code's bookkeeping messages (slash-command echoes, "[Request interrupted by user]") are left out. In the webview, `parsePrompt` turns `<selection>` blocks back into chips.
- **Chats tab:** the sidebar has Chats | Files tabs. Chats lists the current folder's chats (or the no-folder ones), newest first, with search once there are more than 6. "All folders" lists every stored chat with its folder; opening one from another folder opens that folder first (asking about unsaved edits and running terminals as usual), then the chat. Rename = double-click or ✎; delete asks first and removes the transcript for good. The list reloads after every turn. Opening a folder yourself switches to the Files tab; opening one from the list keeps Chats.
- **Attachments** are read in the webview as browser `File`s (paste, drop anywhere on the chat, or an `<input type=file>` behind the Attach button), so the fs scope stays limited to opened folders. Tauri's own drag-and-drop is turned off (`dragDropEnabled: false`) so drops reach the webview. Images (PNG/JPEG/GIF/WebP, ≤ 5 MB), PDFs (≤ 20 MB) and UTF-8 text without NUL bytes (≤ 2 MB) are accepted, ≤ 30 MB per message; anything else is refused with a message. They go to Claude before the text. Sent messages and reopened chats show image thumbnails and chips for the rest.
- **Model and effort:** pickers in the composer, remembered in localStorage. "Default" sends no `model`, so Claude Code's own default (and the user's settings) apply; effort is only sent when the model offers that level. Each turn's summary line names the model it ran on.
- **Typing cursor:** only the message still receiving text shows it (`streamingId`), not replies from history, text before a tool call, or a turn cut off by a crash.
- **Tests:** unit tests for transcript conversion and titles, attachment blocks, folder comparison (sidecar), and in the chat store: models/effort, attachments (accepted, refused, removed), history (per folder, all folders, open, failed open, rename, delete, double folder switch), `parsePrompt`, and the typing cursor. The sidecar smoke test adds the model list, an image with a picked model and effort, and list/load/rename/delete/all folders. `e2e/history.e2e.ts` (a few cents, Haiku) covers the pickers, dropping an image and picking a text file (Claude reads both), the list, reopening and continuing, renaming, deleting, and opening a Desktop session of another folder from "All folders".
- **Later:** source labels (Desktop / CLI / Tinkr, from each transcript's `entrypoint`), as a plugin or a setting; archiving instead of deleting (the SDK has `archiveSession`); a no-folder chat while a folder stays open.

## Milestone 4 notes
Claude edits files, with review. Verified with a live spike first (SDK 0.3.331, CLI 2.1.332):
- In `acceptEdits` mode Claude Code auto-approves edits *and* file commands like `mkdir` in the working folder, so `canUseTool` never sees them. In `default` mode every edit and every non-read-only command reaches `canUseTool`; read-only tools and safe commands (`echo`, `ls`) still run without asking.
- A `PreToolUse` hook runs **before** the permission check, so it's the place to snapshot a file before an edit.
- Claude Code's "always allow" suggestions target `.claude/settings.local.json`.

How it works:
- **Agent options (sidecar):** Claude Code's full toolset (`tools` preset), the user's settings and CLAUDE.md files (`settingSources: user, project, local`), Claude Code's system prompt plus a short Tinkr addition (`TINKR_PROMPT`: edits are reviewed as diffs; what `<selection>` blocks mean), and `permissionMode: 'default'`.
- **Permission policy** (`sidecar/src/tools.ts`, `decide`): edits inside the open project are allowed and reviewed afterwards; edits outside it are denied with a reason Claude sees; everything else is asked in the chat (Allow / Allow for this chat / Deny). "Allow for this chat" passes Claude Code's suggestions back with `destination: 'session'`, so Tinkr never writes the user's settings files. A chat with no folder open gets no edit tools (`disallowedTools`), because there's nowhere to review them. Stopping a turn cancels its pending requests.
- **Protocol v2:** `toolUse` / `toolResult` (shown as rows in the chat; sub-agent tool calls and text are left out), `fileWillChange` (path + text before the edit, or null for a new file; files over 2 MB or binary are skipped), `fileChanged` (sent when that edit's tool result arrives), `permissionRequest` / `permissionCancelled`, and the `permissionResponse` request. `AgentProvider` gained `respondToPermission`.
- **Review store** (`src/stores/review.ts`): the first "before" text per file is its *baseline*, kept across turns until the file is reviewed. A file is listed while its text on disk differs from the baseline, with git-style line counts. Accept = drop the baseline (or move it forward for one chunk); reject = write the baseline back, or delete a file Claude created. User saves and disk changes refresh it. Changes made by shell commands (`Bash`) aren't tracked: only the edit tools are. Switching folders clears it.
- **Diffs in the editor:** files under review show `@codemirror/merge`'s unified diff against the baseline, with Accept/Reject on each chunk. Accepting a chunk moves the baseline; rejecting one reverts it in the document and saves the file right away (it's a review decision, not a draft). An "Accept all / Reject all" bar sits above the file. When Claude edits a file it opens in the editor and jumps to the first change, without taking the keyboard focus from the chat box or a terminal.
- **Changes bar:** above the chat box while anything is unreviewed: file count, +/− totals, Accept all / Reject all (with a confirmation), and per file: open, accept, reject.
- **Selection menu:** a small popup on any selection, Ctrl+L / Ctrl+Shift+L (these replace CodeMirror's "select line" / "select matches"), and a right-click menu (Ask Claude, Request changes, Cut, Copy, Paste) all add a chip to the composer. On send, each becomes a `<selection file lines purpose>` block before the text; the chat shows the chip, not the raw block. A reference with no text still sends ("Explain the selected code." / "Improve the selected code."). This is also how to comment on a diff hunk: select it and Ask or Request changes.
- **Layout:** chat in the center; the file tree is a collapsible sidebar (Ctrl+B) that shows the open-folder screen when no folder is open; the editor panel opens on the right when a file opens and hides with its ⟩ button or Ctrl+Shift+E (default width 40% of the window); the terminal spans the bottom. The window itself never scrolls.
- **Tests:** unit tests for the policy and helpers (sidecar), the chat store (text segments around tool calls, permission answers and cancellation, file events, references and prompt format), the review store (baselines across edits, no-op edits, accept/reject, created files, chunk accept, disk changes), line counts, and selection-to-reference. `e2e/review.e2e.ts` drives real Claude turns (about $0.60): layout, popup + Ctrl+L + right-click menu, a two-chunk edit shown as a diff with one chunk rejected and one accepted (checked on disk), a permission card for `mkdir` that runs on Allow, and a created file deleted on reject.
- **Not done yet:** tracking changes made by shell commands (would need a git-based snapshot), and a per-hunk comment button (selecting the hunk covers it for now).
