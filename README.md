# Tinkr

A modular, agentic code editor. Think Claude Desktop and VSCode in one window, built on Tauri.

Tinkr ships with a minimal core. Everything else, including the editor, chat, file tree, terminal, and diff review, is a plugin. The goal is for Claude to write new plugins for you while the app is running.

> **Status:** Version 0.13.0 redesigns the interface. The side bar has labels when it fits whole (icons otherwise), answered permission cards fold to one line, tool calls sit in a list, the message box shows how full the context is, the command palette also finds files and past chats, and the title bar shows the git branch. Settings shows one section at a time and sets the model and effort that new chats start with. Themes can change shapes as well as colors, and are picked in the Appearance panel. (Parts of this haven't been tried in the running app yet.)
>
> Milestones 1 to 12 are built. The latest added a UI API for plugins: plugins and themes restyle any named part of the window, plugins draw and animate over it knowing where its pieces and text are, move those pieces and knock words loose, Claude can look at the layout (never the text) to check what its plugin did, and safe mode (Ctrl+Alt+Shift+S) turns plugins off if one breaks it. Version 0.4.0 added more for plugins (terminal handles, a startup script for new terminals, themes that update in place, a list of installed plugins), and lets Claude change Tinkr's settings and theme and turn plugins on and off when you ask (not yet checked in the running app). Plugins can be installed from a git repository, pinned to a version, updated and removed. Claude writes plugins inside Tinkr: ask for a new panel or command, and it writes it, loads it and fixes what breaks. A new interface: panels are floating cards you can close, split and rearrange, a collapsible side bar holds the ones you pin, and Tinkr draws its own title bar. Themes: pick one in the Appearance panel (including see-through panels over animated backgrounds), or add your own as a plugin, even as plain JSON. Everything in the window is a plugin, including the built-in panels, and plugins you drop into `~/.config/tinkr/plugins` load and hot-reload while Tinkr runs. Panels dock anywhere: drag a tab to split or stack it, switch between the chat-first "Agent" layout and a classic "Editor" layout (Ctrl+Alt+1/2), or save your own. A chat-first app that works as a Claude Desktop replacement: past chats in a list (reopen, continue, rename, delete), including the ones you started in the Claude Code CLI or Claude Desktop's Code tab, from every folder; chats with or without a project folder; images, PDFs and text files by paste, drop or the attach button; and mode, model and effort pickers (they change only the chat you're in; what new chats start with is set in Settings). Each chat runs in one of Claude Code's modes: Auto (the default), Manual (asks before edits and commands) or Plan (changes nothing until you approve the plan). In a project folder, the edits Claude makes with its editing tools show up as diffs you accept or reject chunk by chunk (changes made by shell commands aren't listed). When Claude has a multiple-choice question, you answer it on a card in the chat. A Settings panel (Ctrl+,) covers the chat, editor and terminal, and lets you change any keyboard shortcut. Settings live in `~/.config/tinkr/settings.json`, which you can also edit by hand, and your own themes are JSON files in `~/.config/tinkr/themes`. Type `/` in the message box for slash commands (`/model`, `/effort`, `/usage`, `/btw`, `/clear` and more run inside Tinkr without a call to Claude; Claude Code's own skills and commands are listed too, every panel is a command, and plugins can add their own). A Tasks panel shows Claude's sub-agents and background tasks and lets you look inside one as it works, the chat says what Claude is doing step by step (switch it off in Settings), and messages you type while Claude replies reach it at its next step ("Send now" interrupts instead). Claude can also edit files outside the project, asking you first, and plugins can read your plan's usage limits if you let them. Claude can take a picture of Tinkr's window (or one panel) to check how a plugin looks, save it into your project for a README, and show images and small HTML previews in the chat; it asks you each time. (None of this has been tried in the running app yet.) Claude can also open, close, hide, resize and move panels and switch layouts when you ask (not yet tried in the running app). With the "pointer" permission a plugin can hold your mouse pointer inside an area while you drag something of its own, and move it; Claude can move it when you ask (Windows only; not yet tried in Tinkr itself). Plugins can also offer Claude tools of their own, such as searching your notes; you're asked before one runs (not yet tried in Tinkr itself). Select code and press Ctrl+L (or right-click) to ask Claude about it or request changes. There's a file tree, an editor that opens beside the chat when needed, and a terminal (Ctrl+`). Every code block in a reply, and each reply as a whole (as Markdown), has a copy button. Hover one of your own messages to copy it, fork a new chat from just before it, or rewind to there (files stay as they are; not yet tried in the running app). A link in a reply to a file in the open folder opens it in the editor, at the line it names. Dropping a file outside the chat or editor does nothing, and built copies ignore the browser's reload and print keys, so neither can throw your session away. A Search panel (Ctrl+Shift+F) finds and replaces across the project with match case, whole word, regular expressions and include/exclude, and needs Git. Typing `@` in the message box suggests files from the open folder. Built copies ask GitHub at startup whether a newer release exists and tell you if so (nothing is installed; there's a setting to turn it off). The panels are docked by Tinkr's own code: opening or closing one keeps the others' proportions, and sidebars keep their width. See [SPEC.md](SPEC.md) for the full design and the [roadmap](#roadmap) below.

## Features

- **Watch Claude work live.** Agent edits stream into the editor as inline diffs. Accept, reject, or comment on each hunk, or edit by hand at any time.
- **Everything is a component.** Panels are dockable, resizable, and replaceable. Save layouts as presets (e.g. "Editor", "Agent") and switch with a hotkey.
- **Plugins all the way down.** A plugin is a folder with a `plugin.json` and an ES module. No build step required. Hot reloads on save.
- **Background tasks for plugins.** A plugin you allow can have Claude work something out apart from the chat, reading only what the task declares.
- **Claude-authored plugins.** Ask Claude for a new panel or command; it writes the plugin, reloads it, and fixes its own errors.
- **Full theming.** Design tokens as CSS variables, plus image or SVG (including animated) backgrounds.
- **Uses your existing Claude login.** No separate sign-in. Tinkr uses your Claude Code subscription or an `ANTHROPIC_API_KEY`.

## Architecture

```
Webview (Vue core + plugins) <-- Tauri IPC/events --> Rust core <-- stdio JSON lines --> Agent sidecar (Bun + Claude Agent SDK)
```

| Layer | Choice |
|---|---|
| Shell | Tauri 2 (Rust) |
| UI | Vue 3, Vite, TypeScript, Pinia |
| Docking | Tinkr's own ([`src/layout/`](src/layout)) |
| Editor | CodeMirror 6 |
| Terminal | xterm.js + `portable-pty` |
| Agent | Claude Agent SDK in a compiled Bun sidecar |

The Rust core stays thin: window and config, sidecar management, file watching, PTY, and the host API (permissions, running programs for plugins). Everything else lives in TypeScript.

## Writing a plugin

The quickest way is to ask: "New plugin with Claude" in the Plugins panel (or just ask in any chat). Claude asks before it edits the plugins folder, in every mode, since plugin code runs inside Tinkr, and you review its changes as diffs like any other. If you'd rather auto mode didn't ask, turn on "Let auto mode edit plugins without asking" in Settings (off by default; a new plugin still needs your OK to run). Tinkr also puts a guide (`CLAUDE.md`), the typed API (`tinkr-api.d.ts`) and a Claude Code skill in that folder, for writing plugins by hand or from the CLI.

Claude can't see a picture of the window, so inside Tinkr it has an `inspect_ui` tool instead. It says which named parts are on screen and where, what's inside one (elements, classes and computed styles), and what a plugin has put there (its overlays, whether its canvas has drawn anything, how long each frame takes). It never includes text from the screen, such as your messages, file names or terminal output.

By hand: a plugin is a folder in `~/.config/tinkr/plugins/<name>/` with a `plugin.json` and an ES module. No build step:

```json
{ "name": "notes", "displayName": "Notes", "version": "0.1.0", "main": "index.js", "permissions": ["agent"] }
```

```js
export function activate(api) {
  api.panels.register({
    id: 'notes',
    title: 'Notes',
    location: 'right',
    icon: 'M4 6h16M4 12h16M4 18h9', // SVG path data, or an .svg file in the plugin's folder
    mount(el, ctx) {
      el.textContent = 'Hello from a plugin' // any framework, or none
      return () => {} // cleanup
    },
  })
  api.commands.register({ id: 'hello', title: 'Notes: say hello', keybinding: 'Ctrl+Alt+H', run: () => api.notifications.info('Hello') })
  api.actions.register({ id: 'open', slot: 'titlebar', title: 'Notes', run: () => api.layout.show('notes.notes') })
}
```

Plugins add panels, commands (with keybindings, listed in the command palette, Ctrl+Shift+P), buttons in the title bar, side bar, message box or the selection menu, and layout presets. The host API covers the open folder's files, the editor, Claude, the terminal, the list of plugins, running programs you approve (so a plugin can use your `gh` login, say), settings and notifications; see [`src/plugins/api.ts`](src/plugins/api.ts) for all of it, and [`examples/plugins/word-count`](examples/plugins/word-count) for a working example. Save a file and the plugin reloads; errors show in the Console panel, with a button to hand them to Claude.

With the `"pty"` permission a plugin can open terminals, type into one in particular and hear when shells start. With `"pty:startup"` it can have every new PowerShell terminal run a script from its folder before the first prompt, and set variables in new shells.

You can also ask Claude to change how Tinkr is set up: "switch to the Dusk theme", "make the editor text bigger", "turn off the notes plugin". It follows the chat's mode (Manual asks first, Auto doesn't, Plan changes nothing), except that it always asks before turning a plugin on, changing safe mode or the settings that control what Claude may do, or changing a setting of a plugin that can run commands.

A plugin can list settings in its `plugin.json`; they appear under Settings > Plugin settings, a separate page with one screen per plugin.

Plugins can also restyle Tinkr: `api.styles.add(css)` adds a stylesheet and `api.themes.override({ accent: '#0ff' })` changes colors on top of any theme. The pieces of the window have stable names (`[data-tk-part~="chat.send"]`), listed in `tinkr-parts.md` in the plugins folder; see [`examples/plugins/rgb-chat`](examples/plugins/rgb-chat). If a plugin ever breaks the window, safe mode (Ctrl+Alt+Shift+S) turns the plugins off, and Tinkr starts that way by itself after two starts that didn't finish.

With the `"ui"` permission, a plugin can lay a transparent overlay over the window or one part of it, draw and animate there, ask where parts and lines of text are in the overlay's own coordinates, and add content above the message box. Try [`examples/plugins/pet`](examples/plugins/pet) (a pixel cat that walks along the message box) and [`examples/plugins/bouncing-ball`](examples/plugins/bouncing-ball) (a ball that knocks the conversation's words loose, which then drift back).

Plugins can move Tinkr's own things too. `api.ui.modify` keeps styles on real elements, to shift or restyle them, and `overlay.grab` takes a word off the page and hands the plugin a copy to animate. Both put everything back when the plugin is turned off, and neither can touch the cards where Claude asks your permission.

The window can be see-through: pick the "Glass" theme, or turn on "See through the window" in Settings or Appearance, with your desktop clear or blurred behind it (blur effects are Windows only). The theme's color (or picture) tints what's behind, and you set how much shows through the panels, all at once or one by one, and through the window behind them. Themes can set the same things.

A plugin can depend on others, by listing them under `dependencies` or `optionalDependencies` in its `plugin.json`. It gets what the other plugin exports and can use its files, so sprites can live in one plugin and be drawn by another, and a theme can make a pet change its look (not yet tried in Tinkr itself).

Plugins can make sounds and richer notifications. `api.sounds` plays built-in sounds, generated notes or a file from the plugin's folder, and a notification can have buttons, a lifetime and a sound, and be updated while it's up. Settings has a switch and a volume for sounds. Tinkr plays a sound when Claude is waiting for you, and can also play one when a reply finishes or fails; each has a switch and a choice of sound in Settings. Plugins can add sounds and events of their own, or change what Tinkr's events play, as [`examples/plugins/chimes`](examples/plugins/chimes) does (not yet tried in Tinkr itself).

`api.alerts` shows dialogs and toasts, in the style of SweetAlert2: icons, buttons, a text field or list, your own HTML, nine positions, any size and a timer bar, with the answer returned to the plugin (not yet tried in Tinkr itself).

Themes are picked in the Appearance panel, and a theme's settings, reload, folder and delete are there too (its `···` menu); they aren't listed in the Plugins panel. A theme plugin lives in `~/.config/tinkr/themes/<name>/`, which is where installing one from git puts it; one left in `plugins` still works. A plugin that also has panels or background tasks stays a plugin.

A theme can be a plugin with no code: list JSON files in `plugin.json` (`"themes": ["mytheme.json"]`), each with a `kind` (`dark` or `light`), the colors to change (`tokens`, e.g. `"accent": "#3fb0c9"`), and optionally a background picture (PNG, JPEG, WebP, GIF or SVG, animated ones too), how see-through the panels are over it, blur, and a CSS file. Tokens set shapes as well as colors, such as `"gap": "8px"` for the space between panels, the corner radius of controls, their height, and how tabs look; `"nav": "rail"` keeps the side bar to icons. The built-in "Refined" and "Console" themes change shape using only tokens. See [`examples/plugins/harbor-theme`](examples/plugins/harbor-theme).

You don't need a plugin for a theme of your own: put the same kind of JSON file in `~/.config/tinkr/themes`, or choose "Copy this theme to a file" in the Appearance panel and edit the copy. Saving it restyles Tinkr right away.

Plugins are trusted code: they run inside Tinkr with access to your files, terminals and Claude. Tinkr asks before running a plugin it hasn't seen before; only turn on plugins you trust.

## Installing a plugin

In the Plugins panel, choose "Install from Git" and enter a repository's URL and, if you want a particular one, a tag, branch or commit. The repository's top folder is the plugin (`plugin.json` and its code). Tinkr uses your own `git`, so repositories you can clone yourself work. Later, "Check for update" or "Change version" shows the new commits and changed files before anything is updated. A repository that only adds themes is installed into the themes folder and appears in Appearance. Any plugin, installed this way or not, has a switch to turn it on or off and a `···` menu with "Open folder", which shows its files in your file manager, and "Delete", which removes its folder and settings after asking.

## Roadmap

1. ✅ Window, chat UI, sidecar streaming Claude responses
2. ✅ File tree + CodeMirror
3. ✅ Terminal
4. ✅ Claude edits files with review (live diffs, accept/reject/comment), "Ask Claude" selection menu, chat-first layout
5. ✅ Desktop-style chat: history (shared with the Claude Code CLI and Desktop's Code tab), chats without a folder, attachments, model and effort picker
6. ✅ Docking layout + saved layout presets
7. ✅ Plugin loader, slots, hot reload (built-ins are plugins too)
8. ✅ Themes and backgrounds
9. ✅ Interface refresh: floating panels, a collapsible rail of pinned panels, a combined title bar
10. ✅ In-app plugin authoring by Claude
11. ✅ Git install for plugins
12. UI API for plugins: ✅ restyling and safe mode, ✅ overlays and text positions, ✅ tools for Claude to inspect the window, ✅ moving text and elements

## Development

You'll need:

- [Rust](https://rustup.rs), [Bun](https://bun.sh), and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS.
- [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and signed in (`claude`, then `/login`), or `ANTHROPIC_API_KEY` set. Tinkr reuses that installation and login; it has no login of its own.

```bash
bun install
bun run app        # start Tinkr in dev mode (hot reload for the UI)
bun test           # unit tests (sidecar + UI store)
bun run typecheck
bun run release    # compile the sidecar and build installers
```

On Windows, `.\dev-second.ps1` runs a second copy beside the one you're using, with its own config folder and port. It still shares `~/.claude`, so deleting a chat there deletes it everywhere.

Layout:

| Path | What |
|---|---|
| `src/` | Vue UI: `agent/` (the `AgentProvider` interface and the Claude implementation), `stores/` (app state), `plugins/` (the plugin API and loader), `builtins/` (the built-in plugins), `layout/` (the dock), `theme/`, `chat/`, `editor/` (CodeMirror languages and theme), `terminal/` (PTY access and xterm.js colors), `workspace/` (file access), `components/` |
| `src-tauri/` | Rust core: window/config (open project, recent folders), the sidecar manager, the PTY (terminal shells), the plugins folder, and running programs for plugins |
| `sidecar/` | Bun process that drives the Claude Agent SDK |
| `shared/protocol.ts` | The JSON-lines messages between UI and sidecar |
| `examples/plugins/` | A working example plugin and an example theme |
| `e2e/` | End-to-end checks that drive the real window over the DevTools protocol |
| `spikes/` | Throwaway experiments behind the design decisions in SPEC.md |

On Windows, turn off Smart App Control to build. It blocks the DLLs Rust compiles for itself (see SPEC.md).

## License

MIT
