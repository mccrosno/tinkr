# Tinkr

**A desktop app that puts a Claude chat and a code editor in one window, and lets Claude extend it while it runs.**

[![Latest release](https://img.shields.io/github/v/release/mccrosno/tinkr)](https://github.com/mccrosno/tinkr/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

![Tinkr with a chat beside the editor, showing Claude's edits as a diff to accept or reject](docs/screenshots/review.png)

Tinkr is chat first. You talk to Claude, and the editor opens beside the conversation when there is something to look at: Claude's changes as diffs, or a file you want to edit by hand. The core is small, and everything in the window is a plugin, including the built-in panels. Ask for a new panel or command and Claude can write it, load it and fix it without a restart.

Tinkr runs on your own Claude Code installation and login, and on your own installations of the other agents. It is an independent project, not affiliated with or endorsed by Anthropic, OpenAI, Google, xAI or the OpenCode project.

## Features

**Chat**
- Past chats in a list that you can reopen, continue, rename and delete. Claude's are shared with the Claude Code CLI and Claude Desktop's Code tab.
- Other agents: start a chat with Codex, Gemini, Grok or OpenCode instead of Claude, or a local model through OpenCode. See [Other agents](#other-agents).
- Chats with or without a project folder. Paste, drop or attach images, PDFs and text files.
- Mark up any picture in the chat or project: draw, point, select areas, add numbered notes and crop, then add it to your message, copy it or save it, with a mask of the selected areas for image tools.
- Agents can search your past chats, and keep a shared memory that all of them read. See [Memory and past chats](#memory-and-past-chats).
- Pick the mode (Auto, Manual or Plan), model and effort for each chat.
- Claude's questions are answered on a card in the chat, one at a time or all at once.
- See who is signed in to each agent and how much of your limit is used, and sign in or out, from Settings. Buttons there open each vendor's page for adding usage credits (Tinkr buys nothing itself), and Codex's free limit resets can be used from its card.
- In Plan mode, approve a plan (running on in Auto or Manual), send it back with changes, or reject it.
- Chats nest under the ones that started them and can report back; you see their instructions and model before they start.
- Slash commands (which you can also ask an agent to run), `@` file suggestions, queued messages, and forking or rewinding a chat from any of your messages.
- Pin chats and drag them into order. Export a chat, or a whole chat project, to a zip from its `···` menu.
- Claude's task list shows as a live checklist while it works, and a reply can end with buttons for your likely next message. Chats say when Claude is compacting one, and Settings, Chat sets the Autocompact size.
- Sounds and desktop notifications for a finished reply, an error, or Claude waiting for you, each switched on or off in Settings.
- Agents can do most of what the buttons do: arrange panels, change settings, manage chat projects and scheduled chats, pin or move chats, and open files in the editor. Anything that widens what a chat can read or change asks you first.
- A Tasks panel for sub-agents, background commands and plugin tasks, with each sub-agent's whole conversation. Plugins and agents can list tasks, but not stop them.
- Replies can include charts, stats, diagrams, checklists, calculators, picture rows, equations, diffs, colored code and sortable tables, all following your theme. Plugins can add more kinds.
- Charts and tables can be drawn straight from a CSV or JSON file in your project, filtered and grouped by Tinkr rather than retyped by the agent. Cards sent together make a gallery.
- Dashboards with shared filters, cards you can pin to a panel or save as a picture or CSV, and queries on SQLite, SQL Server or PostgreSQL that run only when you say so.
- More cards for comparing options, graphs, forms, timelines, trees, boards you can rearrange and maps (which load only when you allow it). Style lines change how a card looks, and plugins can add skins.
- Card templates: ask an agent for a card of your own. It runs walled off from your files and the web, once you allow it.
- Preview Markdown as a document, in the editor or in a reply's code block.
- Rewind a Claude chat to any message, and optionally put back the files Claude edited since (shell commands' changes aren't undone). `/mcp` shows whether Claude Code's MCP servers are connected.
- Group chats into projects, each with an overview: your notes for every chat in it, memory the chats share, and a folder of living documents that its chats can keep up to date. The gallery holds only what you keep.
- Start a chat in its own git worktree, and remove the worktree safely when you're done.
- Scheduled chats: have Tinkr start a chat every weekday morning, weekly or every few hours, while it's open.

**Code**
- Review Claude's edits chunk by chunk, and accept or reject each one.
- Select code and press Ctrl+L to ask about it or request a change.
- A Browser panel for previewing your app or looking something up. Agents can open pages in it, read them and their console errors, take pictures and, on Windows, click and type with a cursor you can watch, or run JavaScript, asking you first. You can also turn the page into a picture and mark it up. Windows and Linux (macOS untested).
- A Window view panel that shows another window live, such as a 3D app or a running game. You pick it in your system's picker; it's view only, and you can zoom in or mark up a snapshot.
- A file tree with file and folder icons (which icon-theme plugins can replace), a CodeMirror editor, project-wide search and replace, and a built-in terminal.
- Git: switch, create, merge and rebase branches from the title bar, and stage, commit, push, stash and reset in the Changes panel. Diffs and merge conflicts open in the editor, and Claude can help resolve a conflict.
- See the branch's pull request, checks and comments in the Changes panel (needs `gh`), and review the whole branch against main with line comments you hand to the agent.
- Pick an element on a page in the Browser panel and it goes into your message, with a picture of it (Windows).
- Save each project's dev, test and setup commands and run them from the title bar.

**Make it yours**
- Dock, split, stack and resize panels, and save layouts to switch between.
- Float a panel inside a chat (so it is there when you open that chat and nowhere else) or over every chat, and give a chat a layout of its own.
- Built-in themes, each with its own settings, see-through windows, animated backgrounds, and your own themes as JSON files. A folder, chat project or chat can have its own theme.
- Plugins with hot reload and no build step. Install them from a Git repository, or ask Claude to write one.
- Remappable keyboard shortcuts.
- After an update, a short tour points out what is new in the window itself.
- Pictures, recordings, pages and sounds shown together make one gallery to page through, with thumbnails in the large view. Several sounds are a playlist.
- Ask Claude for a screenshot or a short recording of the window, shown in the chat or saved into your project. Recordings can be WebP, GIF, MP4 or WebM. (Recording has only been tested on Windows.)

![The terminal docked below the chat and editor, in the Dusk theme](docs/screenshots/terminal-dusk.png)

![The Appearance panel's theme picker](docs/screenshots/themes.png)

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

## Memory and past chats

Any agent can save a note, for one project or for everywhere, and every agent finds it in later chats. Agents can also search and read earlier conversations: Claude's (including those from the CLI and Claude Desktop's Code tab) and the other agents' chats made in Tinkr. You read, edit and delete the notes in Settings, Memory.

**Both are on for every agent by default.** What an agent gets from them is sent to its provider, so a note or a chat from one agent can reach another company; OpenCode's free models may keep what they're sent and train on it. Switch either off per agent in Settings, Memory.

Agents save notes on their own as they learn things worth keeping. Turn off "Save memories automatically" in Settings, Memory to have them save only when you ask, with a question before each new one.

Tinkr asks you before a memory is replaced or deleted, before a new one from a chat that has read content from outside the project (and before every new one from agents other than Claude), and, outside Bypass permissions, before another project's chats are searched or read. This is a safeguard, not a sandbox:

- A shell command is judged only by its text, so a script that fetches something isn't noticed.
- Shell commands, and some edits by other agents, can write memory files without being asked about as memories.
- An agent with memory or past chats switched off can still read those files with its ordinary file tools and commands.

## Other agents

Claude is the agent Tinkr is built around. A new chat can use another one instead; Settings, Agents sets the default, shows which are installed and gives each one's install and sign-in commands for your system (the ones below are for Windows; on Linux and macOS, Gemini and Grok install with `curl -fsSL <the same address, ending install.sh> | bash`). Each is a separate program with its own account and limits, and what you send goes to its maker.

| Agent | Install | Sign in |
|---|---|---|
| Codex (OpenAI) | `npm install -g @openai/codex @agentclientprotocol/codex-acp` | `codex login` |
| Gemini (Google's Antigravity CLI) | `irm https://antigravity.google/cli/install.ps1 \| iex` | `agy acp --login` |
| Grok (xAI) | `irm https://x.ai/cli/install.ps1 \| iex` | `grok login` |
| OpenCode | `npm install -g @opencode/cli` | `opencode auth login` |

Their chats do less than Claude's:

- **Manual, Auto or bypass.** In Manual the agent asks before it changes files or runs commands, and may read without asking. Auto is picked per chat: Codex (in a chat with a folder) and Grok use their own reviewer, which approves or blocks actions; OpenCode and Gemini change files in the chat's folder and ordinary Tinkr settings without asking, and still ask about commands.
- A card for a file in another folder can offer **Allow files in any folder for this chat**. Commands are still asked about, and so are settings folders, other sensitive files and plugins. This one is in Claude chats too.
- A permission card may offer to allow the same thing for the rest of the chat: one exact command, edits inside the chat's folder, or one of Tinkr's tools. "Allowed" under the message box lists these and takes them back. Gemini offers it for Tinkr's tools only.
- **Bypass permissions** is in the mode picker, marked as a warning. A chat you put in it runs commands and changes files without asking. Questions still wait for you, Tinkr's own refusals still apply, some [memory](#memory-and-past-chats) changes are still asked about, and no chat starts in it.
- They have the same Tinkr tools as Claude, including shared memory, past-chat search and the tools your plugins offer.
- Settings, Account shows each one's sign-in and usage, as far as it reports them, and `/usage` does the same in its chats. A few of its own commands, such as `/compact`, are in the slash menu.
- Edits they ask Tinkr about are shown for review. A file changed by a command they run is not.
- No attachments, forking, rewinding, `/btw`, Plan mode, or messages added to a running turn. Background tasks always run Claude.
- They don't get what you wrote for Claude (`~/.claude/CLAUDE.md`, skills): Tinkr switches that reading off in OpenCode and Grok. A project's `AGENTS.md` is the way to give them instructions.
- Tinkr keeps its own copy of these chats in its config folder. Deleting one there may leave the agent's copy.

OpenCode's free models may keep what you send and train on it ([OpenCode Zen](https://opencode.ai/docs/zen)).

**Local models.** In Settings, Agents, give the address of a server with OpenAI's API (Ollama: `http://localhost:11434/v1`, LM Studio: `http://localhost:1234/v1`). Its models then appear in an OpenCode chat's model picker, marked "(local)".

## Shortcuts

| Keys | Action |
|---|---|
| Ctrl+Shift+P | Command palette: commands, files and past chats |
| Ctrl+N | New chat |
| Shift+Esc | Focus the message box |
| Ctrl+O | Open a folder |
| Ctrl+Alt+N | New file |
| Ctrl+B | Show or hide Chats and Files |
| Ctrl+Shift+B | Show or hide the side bar |
| Ctrl+W | Close the panel (in the editor, the file in front) |
| Ctrl+Alt+1 to 9 | Switch to a saved layout |
| Ctrl+Alt+H | Show only the background; any key or click brings the panels back |
| Ctrl+Shift+E | Show or hide the editor |
| Ctrl+` | Show or hide the terminal |
| Ctrl+Alt+B | Show or hide the browser |
| Ctrl+L | Ask Claude about the selected code |
| Ctrl+Shift+F | Search in files (Ctrl+Shift+H to replace) |
| Ctrl+Shift+G | Changes (Git) |
| Ctrl+, | Settings, where shortcuts can be changed |
| Ctrl+Alt+Shift+S | Safe mode: turn plugins off |

## Plugins and themes

A plugin is a folder with a `plugin.json` and an ES module. It can add panels, commands, themes and tools for Claude, mark lines and take margin clicks in the editor, show a file type its own way, add to menus and the color picker, follow what your chats are doing, and restyle or draw over the window. A theme can carry both a light and a dark side.

Plugins are trusted code: they run inside Tinkr with access to your files, terminals and Claude. Tinkr asks before running one it hasn't seen, so only turn on plugins you trust.

See [docs/plugins.md](docs/plugins.md) to write or install one, and the [example plugins and themes](examples/plugins) to see them in action.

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
