# Tinkr

**A desktop app that puts a Claude chat and a code editor in one window, and lets Claude extend it while it runs.**

[![Latest release](https://img.shields.io/github/v/release/mccrosno/tinkr)](https://github.com/mccrosno/tinkr/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![Tinkr with a chat beside the editor, showing Claude's edits as a diff to accept or reject](docs/screenshots/review.png)

Tinkr is chat first. You talk to Claude, and the editor opens beside the conversation when there is something to look at: Claude's changes as diffs, or a file you want to edit by hand. The core is small, and everything in the window is a plugin, including the built-in panels. Ask for a new panel or command and Claude can write it, load it and fix it without a restart.

Tinkr runs on your own Claude Code installation and login, and on your own installations of the other agents. It is an independent project, not affiliated with or endorsed by Anthropic, OpenAI, Google, xAI or the OpenCode project.

## Highlights

- **Chat with your agents.** Resume, fork and rewind chats, nest them under the chat that started them, group them into projects, and schedule them. Claude's chats are shared with the Claude Code CLI and Claude Desktop.
- **Claude and more.** Start a chat with Codex, Gemini, Grok or OpenCode (or a local model) instead. They share Tinkr's tools and a memory every agent can read. [Agents and memory](docs/agents.md)
- **Review every change.** Claude's edits arrive as diffs you accept or reject chunk by chunk. Manual, Auto and Plan modes decide how much it asks first.
- **A real workspace.** File tree, CodeMirror editor, terminal, project search, a Browser panel, and Git with pull request checks and branch review.
- **Rich replies.** Charts, tables, dashboards, diagrams, maps and your own card templates, drawn in your theme, straight from your CSV, JSON or database.
- **Yours to reshape.** Dock, float and save panel layouts, pick or write themes, and add plugins with hot reload and no build step. [Plugin guide](docs/plugins.md)
- **Local and in your control.** It uses your own logins, asks before anything risky, and never installs or updates itself.

![The Appearance panel's theme picker](docs/screenshots/themes.png)

The [full feature list](docs/features.md) has the rest, and the shortcuts.

## Install

1. Install [Claude Code](https://docs.claude.com/en/docs/claude-code) and sign in (run `claude`, then `/login`), or set `ANTHROPIC_API_KEY`.
2. Download the installer for your system from the [latest release](https://github.com/mccrosno/tinkr/releases/latest):
   - **Windows** (64-bit): `Tinkr_<version>_x64-setup.exe`, or the `.msi`. Run it.
   - **Linux** (x86-64): the `.AppImage` (make it executable and run it), or the `.deb` or `.rpm` for your package manager.
   - **macOS** (Apple silicon): the `.dmg`. Drag Tinkr to Applications.

[Git](https://git-scm.com) is also needed for project search and for installing plugins from a repository.

**Platforms.** Tinkr was made on Windows. Since 1.2.0 Linux has installers and the same features, except holding the mouse pointer and blurring the desktop behind the window. The macOS build is new and untested: it lacks those two and a see-through window.

**Unsigned installers.** The installers aren't code-signed, so Windows SmartScreen may warn you: choose "More info", then "Run anyway". Windows Smart App Control blocks unsigned apps altogether. On macOS, the first time you open Tinkr it's refused: go to System Settings, Privacy & Security, and choose "Open Anyway".

Tinkr checks for a newer release at startup and every hour, tells you when one is out, and puts a dot on its logo in the title bar. Hover over the logo to see your version, or click it for the releases page. It doesn't download or install anything itself, and the check can be turned off in Settings.

## Plugins and themes

A plugin is a folder with a `plugin.json` and an ES module. It can add panels, commands, themes and tools for Claude, restyle the window, or draw over it. Plugins are trusted code: they run inside Tinkr with access to your files, terminals and Claude, so only turn on ones you trust.

See [docs/plugins.md](docs/plugins.md) to write or install one, the [example plugins and themes](examples/plugins), and [tinkr-plugins](https://github.com/mccrosno/tinkr-plugins) for larger ones.

## Documentation

| | |
|---|---|
| [docs/features.md](docs/features.md) | Everything Tinkr does, and the keyboard shortcuts |
| [docs/agents.md](docs/agents.md) | Codex, Gemini, Grok, OpenCode and local models; shared memory and past-chat search |
| [docs/plugins.md](docs/plugins.md) | Writing and installing plugins and themes |
| [docs/data-cards.md](docs/data-cards.md), [docs/card-templates.md](docs/card-templates.md) | Charts, tables and card templates |
| [SPEC.md](SPEC.md), [RELEASES.md](RELEASES.md) | Design decisions and release history |

## How it works

```
Webview (Vue core + plugins) <-- Tauri IPC/events --> Rust core <-- stdio JSON lines --> Agent sidecar (Bun) --> Claude Agent SDK, or another agent over ACP
```

| Layer | Choice |
|---|---|
| Shell | Tauri 2 (Rust) |
| UI | Vue 3, Vite, TypeScript, Pinia |
| Docking | Tinkr's own ([`src/layout/`](src/layout)) |
| Editor | CodeMirror 6 |
| Terminal | xterm.js + `portable-pty` |
| Agent | A compiled Bun sidecar: the Claude Agent SDK, and the Agent Client Protocol for other agents |

The Rust core stays thin and most of the logic is TypeScript. [SPEC.md](SPEC.md) records the design decisions.

## Building from source

You'll need:

- [Rust](https://rustup.rs), [Bun](https://bun.sh), and the [Tauri prerequisites](https://v2.tauri.app/start/prerequisites/) for your OS.
- [Claude Code](https://docs.claude.com/en/docs/claude-code) installed and signed in (`claude`, then `/login`), or `ANTHROPIC_API_KEY` set. Tinkr reuses that installation and login; it has no login of its own.

```bash
bun install
bun run app        # start Tinkr in dev mode (hot reload for the UI)
bun test           # unit tests
bun run typecheck
bun run release    # compile the sidecar and build installers
```

On Windows, `.\dev-second.ps1` runs a second copy beside the one you're using, with its own config folder and port. It still shares `~/.claude`, so deleting a chat there deletes it everywhere.

Layout:

| Path | What |
|---|---|
| `src/` | Vue UI: `agent/` (the `AgentProvider` interface and the Claude implementation), `stores/` (app state), `plugins/` (the plugin API and loader), `builtins/` (the built-in plugins), `layout/` (the dock), `theme/`, `chat/`, `markup/` (marking up pictures), `editor/` (CodeMirror languages and theme), `terminal/` (PTY access and xterm.js colors), `workspace/` (file access), `components/` |
| `src-tauri/` | Rust core: window/config (open project, recent folders), the sidecar manager, the PTY (terminal shells), the plugins folder, running programs for plugins, the mouse pointer, and the browser view |
| `sidecar/` | Bun process that drives the Claude Agent SDK and the other agents |
| `shared/protocol.ts` | The JSON-lines messages between UI and sidecar |
| `examples/plugins/` | Example plugins and themes |
| `e2e/` | End-to-end checks that drive the real window over the DevTools protocol |
| `spikes/` | Throwaway experiments behind the design decisions in SPEC.md |

On Windows, turn off Smart App Control to build. It blocks the DLLs Rust compiles for itself (see SPEC.md).

## License

[MIT](LICENSE)
