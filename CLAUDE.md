# CLAUDE.md

Guidance for Claude Code when working in this repository.

## What this is

Tinkr is a modular agentic code editor: an Electron desktop app combining a Claude chat with a VSCode-style editor. The chat is the main focus (it's meant to replace Claude Desktop); the editor is for viewing Claude's changes and small hand edits. The core ships minimal; everything else (including the built-in Editor, Chat, File Tree, Terminal, Diff Review) is a plugin, and Claude can write plugins live.

## Current status

Work ships as numbered releases. What each one added is in `src/tour/releases.ts` (the in-app "What's new") and in the GitHub release notes. Say in the pull request what was and wasn't tried in the running app.

Work is merged through a GitHub pull request with a merge commit. Tinkr uses the user's installed Claude Code CLI; it doesn't bundle one. When a release has something to show, add it to `src/tour/releases.ts` with its tour (older tours stay, to be retaken from the What's new window's version picker); its pictures go in `src/assets/whats-new/`.

Windows dev notes:
- Never change the user's security settings yourself.
- Test the running app over the DevTools port (start it with `bun run app --remote-debugging-port=9222`; see `e2e/cdp.ts`), not with mouse/keyboard automation. The user may be using the machine. Avoid relaunching the app window unnecessarily, because it can steal focus.

The README is the public front page: no progress notes there. Keep its features, install steps and shortcuts true; plugin documentation is in `docs/plugins.md`.

Releasing: the full steps, notes format and how to overwrite a published version are in `docs/releasing.md` (repository only; installers don't bundle `docs/`). In short: set the version in `package.json`, merge, then run the Release workflow on `main` with the notes in a file (`gh workflow run release.yml --ref main -F notes=@notes.md`; add `-f dry_run=true` to publish nothing). It runs the checks, builds the installers (`electron.yml`: Windows `.exe`, Linux `.AppImage`, macOS `.dmg`), tags `v<version>` and publishes those as a full release (not a draft or pre-release, or the update check ignores it). A pull request builds installers only when it touches the Electron files, the sidecar, dependencies or the build's configuration (the `paths` in `electron.yml`), so run that workflow on a branch by hand when packaging is in doubt.

## Style

- Frontend is Vue/TypeScript. Keep the Electron main process (`electron/`) thin and push logic into TypeScript where reasonable.
- This is a public MIT project: favor readable code, small focused commits, and good docs.

## Stack

| Layer | Choice |
|---|---|
| Shell | Electron. The page talks to the main process only through the typed host (`shared/host.ts`, used as `host.fs.readText(...)` from `src/host`) |
| UI | Vue 3 + Vite + TypeScript + Pinia |
| Docking | Tinkr's own (`src/layout/`, no library) |
| Editor | CodeMirror 6 |
| Terminal | xterm.js + `node-pty` |
| Agent | Claude Agent SDK (TS) in a Bun sidecar compiled with `bun build --compile` |
| Files | Node's `fs.watch` (`electron/src/fsHost.cjs`); `git` CLI via shell-out |
| Storage | JSON files in the config dir |

## Architecture rules

```
Webview (Vue core + plugins) <-- typed host: `shared/host.ts` over `window.tinkrHost` --> Electron main process <-- stdio JSON lines --> Agent sidecar (Bun + SDK)
```

- **The Electron main process is limited to a few modules** (`electron/src/`): window/config, the sidecar manager, file access and watching (also drives plugin hot reload), PTY, running programs for plugins (`programs.cjs`), holding and moving the mouse pointer (`pointer.cjs`), and the Browser panel's view (`browser.cjs`). Don't add new ones without a reason written down in the pull request.
- **The page asks the main process for things only through `shared/host.ts`.** Every command is `area.name` with typed arguments and result; the page calls `host.<area>.<name>(args)` (`src/host`), and `electron/src/handlers.cjs` must answer it (`bun run typecheck` and `test/hostContract.test.ts` fail if a command has no handler). A new command goes in `HostCommands` and `HOST_COMMAND_NAMES` and gets a handler; failures reject with a plain string, bytes are `Uint8Array`, and a stream (file watch, terminal, program, pointer) is started by the page picking an id with `openStream`. Never call `window.tinkrHost` or Electron directly from page code.
- **Agent access goes through the `AgentProvider` interface** (start session, send message, stream events, abort, permission requests). One implementation, which talks to the sidecar; the sidecar picks Claude's SDK or an ACP agent. Never call the SDK directly from UI code.
- **No sign-in of Tinkr's own.** The sidecar uses the existing Claude Code login or `ANTHROPIC_API_KEY`. The Account page only runs the CLI's own `claude auth` commands. Do not build a claude.ai OAuth flow.
- **Built-ins use the public plugin API.** If a built-in needs something the API doesn't offer, extend `TinkrApi` rather than reaching into core internals.
- Panels are framework-agnostic: `mount(el, ctx) => cleanup`.
- Host APIs (fs, pty, agent, git, layout, settings, notifications) are backed by the Electron main process and permission-gated.
- Theming is CSS variables as tokens; no hard-coded colors in components.
- **New interface is open to plugins and themes in the same change:** named parts (`src/ui/parts.ts`) for what can be styled, and a `TinkrApi` member where a plugin could reasonably add to it or change it. If something is left closed, say so and why. Adding it later is how API gaps form.

## Adding a feature: checklist

Every new feature walks through these. Each line says where the rule is written in full.

- **Interface:** open to plugins and themes in the same change (named part, `TinkrApi` member; see Architecture rules). Update the `tinkr_help` article (`src/app/help.ts`) and, for plugin API changes, `plugins/authoring` (guide and skill).
- **Settings:** each one gets a row in `src/app/preferences.ts` and `src/app/settingsCatalog.ts`; never `localStorage`.
- **Host commands:** `shared/host.ts` (`HostCommands`, `HOST_COMMAND_NAMES`) plus a handler in `electron/src/handlers.cjs`.
- **Release:** its entry and tour in `src/tour/releases.ts`; the number is set once per release (see Versions and releases).
- **Tests and checks:** a unit test beside the existing ones, run only the relevant ones while working, and say in the pull request what was tried in the running app.
- **Token cost (below):** what Tinkr injects into every chat is paid for in every turn, so a new tool, prompt line or note has to earn its place.

### Token cost of what Tinkr injects

Everything an agent is given up front (tool definitions, system-prompt text, the memory list) is sent in every turn of every chat, in every folder. Measured roughly, the tool definitions are the largest part.

- **A new agent tool is deferred by default.** Tools are found through tool search and loaded when needed. Add a tool's name to `ALWAYS_LOADED_TOOLS` in `sidecar/src/toolLoading.ts` only if a system-prompt line tells agents to call it by name, and keep that list tiny. Never set `alwaysLoad` on a tool definition itself: `deferTools` (applied in `agent.ts`) decides, and `sidecar/test/toolLoading.test.ts` fails if the always-loaded set changes by accident.
- **A new system-prompt line is the exception.** Put detail in a `tinkr_help` or `card_help` article the agent reads on demand, and leave only a one-line pointer in the prompt. Offer a line only when the setting it concerns is on (as `dataTools.ts` does for memory and chat search).
- **Shared memory holds lasting facts, not state.** The memory instruction (`SAVE_ON_OWN` in `sidecar/src/dataTools.ts`) says what to save: preferences, decisions the repository doesn't record, and hard-won gotchas. Progress, branch or release status and handoffs are not saved; what earlier chats did is found with `chats_search`. Keep new text there in line with that, and put a repository's facts in project scope, not global.

## Conventions

- TypeScript strict mode. Vue SFCs with `<script setup lang="ts">`.
- Sidecar protocol: one JSON object per line on stdio. Keep message types defined in one shared TS file.
- Panels are any size: a card can be a narrow column, a wide short strip, or as small as 100px. Lay them out fluidly (wrap rows, `min-width: 0`, ellipsis for long text, one part that scrolls; `@container` rather than `@media`), and never float controls over text. Plugin authors get the same advice in `plugins/authoring/guide.md` ("Panels at any size").
- Where an icon says it, use an icon button with a `title`; confirmations are "Cancel" and the action.
- Cross-platform: the app targets Windows (WebView2), macOS (WKWebView), and Linux (WebKitGTK). Development happens mostly on Windows; avoid POSIX-only assumptions in scripts and paths.

## Versions and releases

- A version number means a **published GitHub release**. The version being worked on is the one right after the latest release (`gh release list`): the next minor number if it adds features (1.0.0 → 1.1.0), the next patch number if it only fixes things (1.1.0 → 1.1.1).
- However many branches or sessions go into a release, they share that one number. Never raise it for a branch, a feature or a test build.
- The number changes once per release, in `package.json`. If a fixes-only release gains a feature before it is published, raise it then.
- "Since x.y.z" notes and `minTinkr` use the number being worked on. `test/version.test.ts` fails if the four files disagree or a note names a later version.
- A release is tagged `vx.y.z` and published with its installers by the Release workflow on `main` (`bun run release` builds the same for the machine it runs on). Publish only when the maintainer says so.

## Commands

Run from the repo root:

| Command | What |
|---|---|
| `bun install` | Install all workspaces (root UI + `sidecar/`) |
| `bun run app` | The app with hot reload (Vite plus Electron; run `npm ci --prefix electron` once). Extra arguments go to Electron, such as `--remote-debugging-port=9222`. Debug runs the sidecar from source with `bun` |
| `bun test` | Unit tests (`test/`, `sidecar/test/`, `vite/`) |
| `bun run typecheck` | `vue-tsc` for the UI, `tsc` for the build config and the sidecar |
| `bun run e2e` | Chat checks in the running app over CDP (see the header of `e2e/chat.e2e.ts` for how to launch it) |
| `bun e2e/composer.e2e.ts 9333` | Message box and chat list checks with real mouse and key events, in a second copy (`dev-second.ps1`) |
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
| `bun sidecar/scripts/rewind-smoke.ts` | Live check without the app: putting files back on a rewind; a cent or two |
| `bun sidecar/scripts/background-smoke.ts` | Live check without the app: a plugin's background run reads, is held to its folder and can be stopped; under a cent |
| `bun sidecar/scripts/tools-smoke.ts` | Live check without the app: calls to plugins' tools in each mode, a very long result and a long call; a few cents to $0.30, over a minute |
| `bun sidecar/scripts/toolsearch-smoke.ts` | Live check without the app: a deferred Tinkr tool is found through ToolSearch and called (Sonnet; Haiku has no tool search); about 20 cents |
| `bun sidecar/scripts/plugin-smoke.ts` | Live check without the app: Claude writes a plugin in temp folders; plugin edits are asked about even with allow rules; a few cents |
| `bun sidecar/scripts/smoke.ts [exe]` | Live stdio test of the sidecar (source, or a compiled exe) |
| `bun run build:sidecar` | Compile the sidecar to `sidecar/dist/` |
| `bun run release` | Build the page and the sidecar, then the installers (`electron/scripts/dist.ts`; `--dir` for an unpacked app only). `bun test electron` tests the main process's modules |
| `bun run --cwd sidecar gen` | Regenerate `sdkVersion.generated.ts` after upgrading the Agent SDK (a test fails until you do) |
| `bun scripts/genTkTypes.ts` | Regenerate `src/kit/tk.generated.ts` (the `<Tk>` prop types) after changing a built-in component's props, events or `vmodel` (a test fails until you do) |

`e2e`, `editor.e2e.ts`, `review.e2e.ts`, `history.e2e.ts`, `authoring.e2e.ts`, `mode-smoke`, `plugin-smoke` and `smoke` use the real Claude Code login and cost money (cents, more for the review check). The e2e scripts drive the window the user may be using: ask before running them, and don't run them while the user is in the app. After changing sidecar code, restart the sidecar (the agent status dot's menu, or `chat.restart()` over CDP): Vite hot-reloads the UI, but the running sidecar keeps the old code. The main process (`electron/`) also keeps the old code until you restart the app; `bun test electron` covers its modules.

## Layout

- `shared/protocol.ts`: the only definition of sidecar messages. Change both sides together and bump `PROTOCOL_VERSION` on breaking changes.
- Browser panel: `electron/src/browser.cjs` (the native view), `src/stores/browser.ts`, `src/browser/` (addresses, placement, console), `components/BrowserPanel.vue`. Agents' tools: `sidecar/src/browserTools.ts` (the question, for every agent) and `src/app/browserTool.ts`.
- `sidecar/src/`: `main.ts` (stdio loop), `agent.ts` (SDK turns, auth, model list), `cli.ts` (find `claude`, version check), `history.ts` (list/load/rename/delete stored chats, transcript -> chat rows), `attachments.ts` (files -> content blocks), `pluginTools.ts` (Tinkr's own tools: `reload_plugin` / `plugin_status` / `inspect_ui`, `list_plugins` / `list_settings` / `change_setting` / `set_plugin_enabled`, `list_panels` / `change_layout`, and their system prompt).
- Other agents (Codex, Gemini, Grok, OpenCode): `shared/agents.ts`, `sidecar/src/acp/`, `components/settings/AgentSettings.vue`. An agent runs only if `asksBeforeChanging` has been seen to hold; recheck with `bun sidecar/scripts/acp-smoke.ts [agent]` (`CHECK=command` for a shell command) after updating one. Tests: `sidecar/test/acp.test.ts`.
- Chats: `src/stores/chat.ts` holds several conversations (`current` on screen, `parked` running behind it). Its public members mean the chat on screen. Events are routed by `turnId` (`conversationOf`), so a handler must use the chat it finds, never `current`. `sidecar/src/turnEnd.ts` decides when a turn is over (background work keeps it open).
- `src/agent/`: `types.ts` (`AgentProvider`), `claudeSidecar.ts` (events from the main process ↔ protocol). UI code uses only the provider via the `chat` store.
- `electron/src/sidecar.cjs`: spawn/relay/restart. The main process never parses protocol lines.
- `electron/src/config.cjs`: `config.json` (last/recent projects), `open_project`, which adds the folder to the allowed scope (`scope.cjs`), and `folder_exists` (a yes or no, for Settings > Memory); `images.cjs` takes the picture of Tinkr's own window. The page can only touch opened folders; add new file commands to the scope rules deliberately.
- `src/workspace/fs.ts`: the `FileSystem` interface the stores use (the fs plugin's API, answered by the main process, in the app, `test/fakeFs.ts` in tests). `src/stores/workspace.ts` = tree + watcher, `src/stores/editor.ts` = tabs/dirty/save/disk changes, `src/components/EditorPane.vue` = one CodeMirror view with a state per tab.
- Settings: `components/SettingsPanel.vue` (+ `components/settings/`), `src/app/preferences.ts` (each setting's key, default and check). Shortcuts: `src/stores/keybindings.ts` (user choices over command defaults) and `src/app/keys.ts`; show keys with `keys.label(id)` / `keys.hint(...)`, never as literal text. Config folder: `src/app/configFolder.ts` reads and watches `settings.json`, `layouts.json` (`layoutFile.ts`) and `themes/` (`src/theme/userThemes.ts`); `migrate.ts` moved old `localStorage` values once. Don't store settings in `localStorage`.
- Plugin settings: `src/plugins/settingsSchema.ts` (checking `settings` in plugin.json and saved values), `components/settings/PluginSettings.vue` (the list and screen) and `PluginSettingsForm.vue`, `src/stores/settingsView.ts` (which page is open).
- Run commands: `src/app/runCommands.ts` (keep it out of `settingsCatalog.ts`, the command registry and the plugin API), `components/RunMenu.vue`, `RunCommandsDialog.vue`.
- Pull request line and branch review: `src/git/pr.ts`, `src/git/review.ts`, `src/stores/branchReview.ts`, `components/git/`. Element picker: `src/browser/pick.ts`.
- File rewind: `sidecar/src/checkpoints.ts`, `src/chat/rewind.ts`, `stores/rewind.ts`, `components/RewindCard.vue`. Never let a real rewind run without `expect` matching a fresh dry run. MCP status: `sidecar/src/mcpStatus.ts` (no configuration leaves it), `stores/mcp.ts`, `components/McpStatus.vue`.
- Worktrees: `src/git/worktree.ts`, `src/app/worktreeRecords.ts`, `stores/worktrees.ts`. Removing never forces and only touches recorded worktrees.
- Scheduled chats: `src/app/schedule.ts`, `scheduler.ts`, `stores/schedules.ts`, `components/SchedulePanel.vue`. Only the user makes or changes entries.
- Chat projects (named groups of chats; not the open folder): `src/chat/projects.ts`, `src/app/chatProjects.ts`, `app/projectGallery.ts`, `components/ProjectOverview.vue`, `shared/chatProject.ts`, `sidecar/src/chatProject.ts`. Membership widens what a chat can read: never let an agent change it. Tests: `test/chatProjects.test.ts`. The overview draws the About and memory notes as Markdown and folds a long About.
- Main folder and moving a chat (2.6.0): `mainFolder` in `chat/projects.ts`, `openProjectChat` in `app/workspace.ts`, `sidecar/src/moveChat.ts`, `moveChatToFolder` in `stores/chat.ts`. Tests: `sidecar/test/moveChat.test.ts`.
- Picture markup: `src/markup/` (`model.ts` and `tools.ts` are DOM-free, `draw.ts` the canvas, `output.ts` where the result goes, `files.ts` which files are pictures), `components/MarkupEditor.vue`, `stores/markup.ts`; the viewer offers it for any item with a `picture`. Tests: `test/markup.test.ts`.
- Shared memory and past chats: `shared/memory.ts` (format and limits, used by both sides), `sidecar/src/memory/` and `sidecar/src/chats/` (store, search and the tools), `dataTools.ts` (which are offered, and what agents are told), `dataGate.ts` (what is asked), `outsideContent.ts` (has the chat read outside content), `components/settings/MemorySettings.vue`, `stores/memory.ts`, `MemoryLine.vue`. Anything unrecognized counts as outside; never loosen that or the gate without a test. Set an agent's `reportsAllTools` only after checking the real program. Tests: `sidecar/test/memory.test.ts`, `chatSearch.test.ts`, `dataGate.test.ts`, `outsideContent.test.ts`, `test/memory.test.ts`.
- `electron/src/pty.cjs`: shells in PTYs (`node-pty`). The main process picks the shell; output streams as raw bytes over a per-terminal `Channel`. `src/terminal/pty.ts` = the `PtyHost` interface, `src/stores/terminal.ts` = tabs and shell lifecycle, `src/components/TerminalView.vue` = one xterm.js instance.
- Claude's edits and permissions: `sidecar/src/tools.ts` = Tinkr's rules (`decide`) and tool helpers; `sidecar/src/agent.ts` = turn options, permission mode, `canUseTool` (including the plan and question cards; picking answers is `src/chat/questions.ts` and `components/QuestionCard.vue`), the `PreToolUse` hook (refusals and baselines). Anything Tinkr must refuse goes in `decide`, so the hook enforces it in every mode. Modes in the UI: `CHAT_MODES` in `src/stores/chat.ts`; `src/stores/review.ts` = baselines and accept/reject; `EditorPane.vue` shows the diff (`@codemirror/merge`). `src/chat/refs.ts` = code references and the `<selection>` prompt format; `src/editor/askClaude.ts` = selection popup, Ctrl+L, right-click hook.
- Claude changing settings and plugins: `src/app/settingsCatalog.ts` (every setting Claude can reach, with what it accepts; a new setting goes here too), `src/app/manage.ts` (the tools' answers). Which changes are always asked about: `GUARDED_SETTINGS` in `shared/protocol.ts` and `describeChange` in `sidecar/src/tools.ts`. Tests: `test/manage.test.ts`, `sidecar/test/settings.test.ts`.
- Accounts: `sidecar/src/account.ts` (runs `claude auth ...`; Tinkr never touches credentials and builds no OAuth flow), `src/stores/account.ts`, `components/settings/AccountSettings.vue`. Tests: `sidecar/test/account.test.ts`, `test/account.test.ts`.
- Which tools Claude gets in full: `sidecar/src/toolLoading.ts` (`ALWAYS_LOADED_TOOLS`, `deferTools`; everything else is found through tool search). Test: `sidecar/test/toolLoading.test.ts`. Applies to the Claude SDK path only; other agents (`sidecar/src/acp/`) are offered every tool.
- Help for the agent: `src/app/help.ts` (the `tinkr_help` tool's articles). **When the interface changes, update the article about it in the same PR.** Tests: `test/help.test.ts`.
- Claude arranging panels: `src/app/panels.ts` (the tools' answers, and what it may not do to the chat), `Dock.resizePanel` in `layout/dock.ts`. Tests: `test/panels.test.ts`.
- Steering: `sidecar/src/steering.ts` (messages pushed into a running turn; it relies on parts of the SDK that aren't in its public types), `handOver` / `steered` in `stores/chat.ts`. Edits outside the project: `outsideEdit` and `isSensitivePath` in `sidecar/src/tools.ts`, `askOutside` in `agent.ts`.
- Fork and rewind: `branchAt` in `stores/chat.ts`; `branchPoint` / `branchChat` in `sidecar/src/history.ts`.
- Slash commands: `src/chat/slash.ts` (parsing, ranking), `slashOutput.ts` (text of `/usage`, `/help`...), `src/stores/slash.ts` (the registry and the merged list), `src/app/composer.ts` (what submitting does: command, panel, Claude Code skill or message; also queues), `src/builtins/slash.ts` (Tinkr's own, through `api.slashCommands`), `components/SlashMenu.vue`. Claude Code's list, `/usage` and `/btw` are answered by `sidecar/src/sessionInfo.ts`.
- Screenshots and shown things: `src/app/screenshot.ts` (`takeScreenshot`, `cropBox`), recordings in `src/app/recording.ts` (formats in `recordingFormats.ts` and `animatedWebp.ts`) (the `record` tool), `sidecar/src/artifacts.ts` (which files may be shown or saved), the `screenshot` and `show` tools in `sidecar/src/pluginTools.ts`, `components/ArtifactCard.vue` (a picture, or a page in a sandboxed iframe), `stores/viewer.ts` + `components/ViewerOverlay.vue` (the floating viewer: a card opens it with a picture, plugins fill it with anything through `api.ui.showViewer`, or a picture with `showImage`). A picture is asked about in every mode (`askInAuto` in `describeChange`).
- Tasks and progress: `sidecar/src/tasks.ts` (`TaskTracker`), `src/chat/tasks.ts` (merging updates, numbers as text), `src/chat/progress.ts` (step labels, folding tool calls, the thinking line), `components/TasksPanel.vue`, `ToolLine.vue`, `WorkingIndicator.vue`. The queue lives in `stores/chat.ts` (`Conversation.queue`).
- Reply blocks: `src/chat/blocks/` (splitting, parsing, the built-ins and the registry), `components/ReplyBlock.vue`, `src/chat/markdown.ts` (the renderer), `sidecar/src/replyBlocks.ts` (what agents are told; a new built-in must be named there). Pictures other agents send: `sidecar/src/acp/pictures.ts`.
- Data cards: `shared/data/` (the engine: reading, expressions, steps; no DOM), `src/data/load.ts` (the one loader and its checks), `read_data_file` in `config.rs`, `src/chat/blocks/dataChart.ts`, `tableView.ts`, `dataBlocks.ts`, `hover.ts`, `src/app/queryDataTool.ts`. Nothing from a fence is run as code; never loosen what may be read without a test. Galleries of reply cards: `groupBlocks` in `split.ts`, `CardGallery.vue`. Markdown preview: `components/MarkdownPreview.vue`, `src/editor/markdownPreview.ts`.
- Databases and plugin sources: `src/data/connections.ts`, `database.ts` (sqlcmd, psql), `gated.ts` (nothing runs without Run or an approval), `sidecar/src/sqlite.ts`, `gateQuery` in `tinkrGate.ts`, `components/settings/DataSettings.vue`. Never let a query run because a card was drawn, and never loosen the gate without a test. Tests: `test/databaseSources.test.ts`, `sidecar/test/databaseQueries.test.ts`.
- The agent's help on card formats: `src/chat/blocks/cardHelp.ts`. A new line a card understands goes there.
- App icon: `src/theme/mark.ts` (the drawing), `icon.ts` (a theme's own picture instead), `windowIcon.ts` and `electron/src/images.cjs`. Tests: `test/themeIcon.test.ts`.
- Copy buttons: `src/chat/copy.ts` (clipboard, which text is "a reply"), `MessageBody.vue` (code blocks, inside the rendered Markdown), `CopyButton.vue` (under replies). A plugin's folder in the file manager: `src/plugins/folder.ts`.
- Models: `sidecar/src/pinnedModels.ts` = the hand-kept list of versions added to Claude Code's own (update it when a model is released or retired); `src/chat/models.ts` = names, family grouping, a typed id, `/model` matching.
- Search and replace: `src/app/searchPattern.ts` (options as JavaScript and as git arguments), `projectSearch.ts` (`git grep` through `api.programs.run`), `projectReplace.ts` (writing files; never loosen what it skips without a test), `components/SearchPanel.vue`. "@" suggestions: `src/chat/mention.ts`, `components/FileMenu.vue`. The update notice: `src/app/updates.ts`. Tests: `test/projectSearch.test.ts`, `projectReplace.test.ts`, `mention.test.ts`, `updates.test.ts`.
- Chat history and Desktop-style features: `src/components/ChatList.vue` (Chats tab: list, all folders, rename, delete), `src/chat/attachments.ts` (reading files in the webview, limits), `AttachmentChip.vue`; the mode/model/effort pickers (`PickerMenu.vue`, lists that open upwards) and paste/drop live in `ChatView.vue`. History requests (`listChats`, `loadChat`, ...) are answered by `requestId` (see `ask` in `claudeSidecar.ts`).
- Plugins: `src/plugins/api.ts` (the public `TinkrApi` contract, no imports), `host.ts` (builds each plugin's API: prefixes, tracking, permissions), `loader.ts` (built-ins + disk, approval, hot reload; disk access behind `PluginSource`), `diskSource.ts` (fs plugin + `tinkr-plugin` URLs), `boot.ts` (startup). `src/stores/plugins.ts` = registry (plugins, panels, commands, actions, presets, Console log), `src/stores/settings.ts` = `~/.config/tinkr/settings.json`. `src/plugins/icons.ts` + `components/AppIcon.vue` = panel and button icons. `electron/src/pluginScheme.cjs` = the plugins folder + the `tinkr-plugin` URI scheme. Built-ins: `src/builtins/` (`core.ts` = app commands, shortcuts, editor/terminal visibility sync; `index.ts` = the panels, via `vueMount`). Copies of a panel (`multiple`): `openInstance` / `removeInstance` in the registry, `src/app/panelInstances.ts`, and the layout store ending copies it no longer holds; tests `test/panelCopies.test.ts`. Example plugin: `examples/plugins/word-count`.
- Plugins depending on plugins: `src/plugins/dependencies.ts` (declarations, circles, load order); in `loader.ts`, `stopDependents` stops them before a dependency and `settle` starts them again. `settle` is never awaited inside `serial`. Tests: `test/dependencies.test.ts`.
- Sounds and notifications: `src/sound/player.ts` (checking and limits, behind `AudioOut`; `webAudio.ts` is the real one), `src/plugins/notifications.ts` (`api.notifications`), Tests: `test/sound.test.ts`.
- What's new and tours: `src/tour/` (`releases.ts` is what each release shows; `whatsNew.ts`, `place.ts` and `check.ts` are DOM-free), `stores/tour.ts`, `components/WhatsNew.vue`, `TourOverlay.vue`. Tests: `test/whatsNew.test.ts`.
- Closing and reply pictures: `src/app/closeGuard.ts` (what closing would lose; attached in `main.ts`) and `src/chat/images.ts` (only `data:` pictures are drawn in replies; never loosen that without a test). Tests: `test/closeGuard.test.ts`, `test/images.test.ts`.
- Event sounds: `src/sound/catalog.ts` (Tinkr's events and sound names), `events.ts` (when they play), `stores/sounds.ts` (what's registered and which sound an event plays), `components/settings/SoundSettings.vue`. A new built-in event or sound is a table entry plus its name in `api.ts`. Tests: `test/soundEvents.test.ts`.
- Alerts (toasts and dialogs): `src/stores/notifications.ts` (what's up, timers and holds), `components/Alerts.vue` (places, the dialog) + `AlertBox.vue` (one alert's content), `src/plugins/alerts.ts` (`api.alerts`). Tests: `test/alerts.test.ts`; looks and animation need a browser.
- Plugins and terminals: `src/stores/terminal.ts` (start events, text waiting for a shell, plugins' startups), `src/plugins/terminalStartup.ts` (checking a startup's script and variables), `add_startup_scripts` in `pty.rs`. `registerStartup` has its own permission, `pty:startup`.
- The mouse pointer: `electron/src/pointer.cjs` (the Win32 calls and the release rules that must work with a stuck page), `src/pointer/controller.ts` (who may hold or move it; tested with fakes in `test/pointer.test.ts`), `page.ts` (the real window), `native.ts` (the calls into the main process), `src/app/pointerTool.ts` (Claude's `move_pointer`). Never loosen a release rule without a test.
- Plugins' background sessions: `shared/background.ts` (path patterns both sides check), `src/plugins/backgroundTasks.ts` (declarations, asking, the runs), `sidecar/src/background.ts` (the sealed session and the file access). Tests: `test/backgroundTasks.test.ts`, `sidecar/test/background.test.ts`. Claude never writes in one.
- Plugins' tools for Claude: `src/plugins/toolSchema.ts` (what a plugin may declare, input and result checks, limits), `claudeTools.ts` (the registry and running a call), `describePluginCall` and `askPluginCall` in `sidecar/src/tools.ts` and `agent.ts` (asking; the one-time approval). Tests: `test/claudeTools.test.ts`, `sidecar/test/pluginCalls.test.ts`. A call must never run without an approval.
- Plugins running programs: `electron/src/programs.cjs` (start without a shell, time limit, output cap; since 3.0.0 spawned jobs: batched output over a `Channel`, stopping the whole tree by tracking descendants, Job Objects on Windows), `src/plugins/programs.ts` (`ProgramRunner`, decoding a job's output), `programJobs.ts` (`api.programs.spawn`/`attach`/`list`: jobs that outlive a plugin's reload), permission check in `host.ts` (`checkProgram`, `run:<program>`), `approval.ts` (what the user is asked; asked again for any new permission). Tests: `test/programJobs.test.ts` and `electron/test/programs.test.ts`.
- Installing plugins from git: `src/plugins/git.ts` (git commands, run through `ProgramRunner`), `installer.ts` (staging, checks, update, remove), `components/PluginInstall.vue` and `PluginFromGit.vue`.
- Claude writing plugins: `src/plugins/authoring/` (the files Tinkr puts in the plugins folder: `guide.md` becomes its `CLAUDE.md`, `skill.md`, and `api.ts`/`tokens.css` as they are), `report.ts` (what the plugin tools answer), `uncaught.ts` (later errors -> Console), `chatRequests.ts` ("New plugin with Claude", "Ask Claude to fix"). Edits in the plugins folder are asked about (`decide` and the `PreToolUse` hook); the only exception is the user's auto-mode setting (`isOrdinaryPluginFile` in `tools.ts`). When the plugin API changes, update the guide and skill too.
- Restyling by plugins: `src/ui/parts.ts` lists the named parts (`data-tk-part`), the public contract; add new ones there and to `PartName` in `api.ts`, and never rename one without keeping the old name for a release. `ui/styleSheets.ts` + `stores/pluginStyles.ts` = `api.styles` and token overrides. `vite/cssLayer.ts` puts all bundled CSS in `@layer tinkr` (its test is beside it). Safe mode: `src/plugins/safeMode.ts`, `startupGuard.ts`, `components/SafeModeBar.vue`.
- Overlays and positions (`api.ui`, `api.app`): `src/ui/overlays.ts` (the window's one `UiHost`: overlays, watchers, stacking and holes), `uiApi.ts` (the per-plugin API), `targets.ts`, `visible.ts`, `textRects.ts`, `frame.ts`, `changes.ts` (what counts as a change; plugins' own overlays and slots don't), `geometry.ts`; slots are `stores/uiSlots.ts` + `components/PluginSlot.vue`. Logic that can be tested without a page is kept out of the DOM files (`test/ui.test.ts`). The examples in `examples/plugins` are copied into the kit (`authoring/examples.ts`).
- Moving Tinkr's things: `ui/modify.ts` (inline styles in layers, so each can be undone; `offLimits` keeps plugins off cards where Claude asks the user) and `ui/grab.ts` (hiding a word with a CSS highlight and finding it again). Tests: `test/move.test.ts`; hiding and following words need a real browser.
- Claude seeing the window (`inspect_ui`, and what plugin reports say is on screen): `ui/inspect.ts` makes the text and holds the allowlists of attributes and styles. **No report may contain text from the screen:** never read `textContent`, `title`, `aria-label`, `value` and the like there or in `ui/inspectPage.ts` (the real page, behind `PageView`). `ui/selectors.ts` finds unknown part names and selectors that match nothing. Tests: `test/inspect.test.ts`.
- Themes: `src/theme/apply.ts` (`themeVars`/`applyTheme`), `transparency.ts` (theme + user choices -> how see-through), `backdrop.ts` (the native effect behind the window), `layout/panelColors.ts` (single panels), `components/TransparencySettings.vue`, `probe.ts` (blur frame check), `src/stores/appearance.ts` (chosen theme, reduce effects), `BackgroundLayer.vue`, `AppearancePanel.vue`, built-in themes in `src/builtins/themes.ts` (+ `src/assets/themes/*.svg`). Tokens: `src/styles/tokens.css` (dark/light sets, `data-tk-scheme`); menus/popups use `--tk-popup`, the window `--tk-window`. Theme example: `examples/plugins/harbor-theme`.
- App shell: `App.vue` (`TitleBar` with `WindowControls`, `PanelRail`, the dock, `CommandPalette`, `Alerts`); `stores/rail.ts` = pins and collapsed, `AgentButton.vue` = the agent status dot (beside it `VolumeButton.vue` and `SettingsButton.vue`), `PanelList.vue` = "All panels". Menus and popups use `PopupBox.vue` (`ContextMenu.vue` on top of it). `main.ts` wires stores, connects the agent and boots plugins. Shortcuts are command keybindings (changeable in Settings). Folder actions: `src/app/workspace.ts`.
- Layout: Tinkr's own dock. `src/layout/tree.ts` = the model (rows and columns of cards; a node has a fixed `px` length or a `weight` share, which is what keeps proportions) and its operations; `geometry.ts` = boxes, sashes, resizing and drop targets; `saved.ts` = the JSON format and its checks; `legacy.ts` = converts layouts saved by dockview; `dock.ts` (`Dock`: the built-in presets and show/hide/close/move rules, behind the `DockHost` interface). All of these are plain TypeScript, tested without a page (`test/dock.test.ts`, `test/dockGeometry.test.ts`); dragging and drawing need a real browser. `src/stores/layout.ts` (presets, saved arrangements, which panels are shown), `src/components/DockLayout.vue` (draws the cards and handles pointer dragging; one `PanelHost` per panel; cards are never moved in the DOM, which would reset scrolling), `LayoutMenu.vue`; each card's tabs are `PanelTab.vue`, its menu `PanelMenu.vue`, and `EmptyDock.vue` shows when nothing is open. A panel's content is a persistent element from the registry that `PanelHost` moves in and out, so it's never rebuilt by the dock. Default "Agent": Chats|Files (Ctrl+B) | chat | editor on demand (Ctrl+Shift+E), terminal at the bottom (Ctrl+`). Ctrl+N = new chat, Ctrl+, = Settings, Ctrl+Shift+B = the rail, Ctrl+Alt+1..9 = presets.
- Floating panels and chats' own layouts (2.6.0): `layout/floats.ts` (a float's box, no DOM), `layout/chatRecords.ts` (what each chat keeps), `components/FloatingPanel.vue`, `stores/layout.ts`. Floating never edits the dock tree (`Dock.setAway`), so docking puts a panel back. Tests: `test/floatingPanels.test.ts`.
- Run e2e scripts one at a time. Ask before running any, and check the script itself before calling it free. The temporary folders they open stay in the user's recent-folders list and can push real ones out.
- e2e scripts read store objects as JSON (`JSON.stringify(...)` in the page): CDP returns a Vue reactive proxy as `{}`. They delete the chats they create (`deleteTestChats` in `e2e/cdp.ts`) and close their temporary folders.
- Dev-only window hooks for e2e: `window.__tinkr.pinia`, `window.__tinkrOpenFolder(path)`, `window.__tinkrDock` (the `Dock`: `view()`, `panelIds()`, `drop()`, `resizePanel()`). `window.__tinkrSkins` (skins before themes carry them, `src/kit/skin/devHook.ts`): `apply(variant)`, `reset()`, `stop(variant?)` (a synthetic Stop), `status()`, `check()`, `engine()`, `bench(n)`.
