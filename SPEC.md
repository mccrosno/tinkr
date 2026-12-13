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
- Claude first, behind an interface for other agents. Since 1.1.0 there are four more (see "Several agents").

## Stack
| Layer | Choice |
|---|---|
| Shell | Tauri 2 (Rust) |
| UI | Vue 3 + Vite + TypeScript + Pinia |
| Docking | Tinkr's own (dockview until 2026-12-01; see "Own dock notes") |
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
1. Window and config (`config.rs`, and `window_icon.rs`: the window's icon following the theme, Windows only)
2. Sidecar manager (spawn, restart, relay messages)
3. File watcher and plugin files (watching drives plugin hot reload; `plugins.rs` serves plugin modules to the webview over a `tinkr-plugin` URI scheme and opens the plugins folder to the fs scope)
4. PTY
5. Host API: permissions (Tauri capabilities), running programs for plugins (`programs.rs`), and holding and moving the mouse pointer (`pointer.rs`, Windows only)
6. Browser view: the native webview of the Browser panel (`browser.rs`; see "Browser panel")
7. Watching another window (`capture.rs`, Linux only: portal and GStreamer; see "Window view notes")

## Agent layer
- `AgentProvider` interface (start session, send message, stream events, abort, permission requests). One implementation, which talks to the sidecar; the sidecar picks the agent.
- Auth: Tinkr has NO login UI. The sidecar uses whatever Claude Code is already signed in with (subscription) or `ANTHROPIC_API_KEY` if set. Tinkr only shows which is active. Anthropic disallows third-party claude.ai login flows unless approved, so verify this approach first.
- Several agents: see "Several agents" below, which replaces the rules above where they differ.

## Several agents (decided 2026-12-04, built for 1.1.0)
A set list: **Claude, Codex, Gemini, Grok and OpenCode** (Gemini added 2026-12-04). Plugins can't add agents.

- **Shared interface.** The app has one `AgentProvider`; `send` names the agent. What a chat can do is a table (`agentFeatures` in `shared/agents.ts`) and the UI hides the rest.
- **Connection.** Claude stays on the Agent SDK with its hooks. The others speak the Agent Client Protocol: one shared ACP client in the sidecar, with a small file per agent. Tinkr uses the user's installed CLIs and bundles none.
- **Choosing.** Settings has a default agent, and a new chat has a picker. The agent is fixed once a chat has its first message, since another wouldn't have the conversation.
- **Every agent knows Tinkr.** The same system prompt text and Tinkr's own tools (`tinkr_help` among them), offered to ACP agents as an MCP server. How the prompt is delivered may differ by agent.
- **Safety.** What Tinkr can enforce (refusals, asking, review of edits) is checked for each agent and the UI says what isn't. Nothing is promised for an agent until it has been tried with it.
- **Accounts** (replaces "no login UI"). Settings has an Account page: who is signed in, sign in again, switch account and log out. Tinkr only runs the agent's own CLI commands (`claude auth login`, `logout`, `status`) and never sees a password or token. It builds no OAuth flow of its own. Logging out signs out every use of that CLI on the computer, so it's confirmed first.

- **Missing agents** (added 2026-12-04). An agent that isn't installed is still listed, with how to get it: the vendor's own command, which the user can run from Tinkr (in a terminal tab, where they see what it does) or copy, and a link to the vendor's page. Nothing is installed without the user asking.

| Agent | Install on Windows | Sign in | ACP server |
|---|---|---|---|
| Codex | `npm install -g @openai/codex @agentclientprotocol/codex-acp` | `codex login` | `codex-acp` |
| OpenCode | `npm install -g @opencode/cli` | `opencode auth login` | `opencode acp` |
| Grok | `irm https://x.ai/cli/install.ps1 \| iex` | `grok login` | `grok agent stdio` |
| Gemini | `irm https://antigravity.google/cli/install.ps1 \| iex` | `agy acp --login` | `agy acp` |

Gemini means Google's Antigravity CLI (`agy`, 1.5.24 here), since Gemini CLI stopped serving personal accounts on 2026-06-18. Signed in and tried with the file write: in its "default" mode with no settings it **wrote without asking**; with `toolPermission: "strict"` it asked and the refusal held. Tinkr passes `--gemini-dir ~/.config/tinkr/agents/gemini` with that setting in it, leaving the user's `~/.gemini` alone (so chats aren't shared with `agy` in a terminal). Modes: default, accept-edits, auto, plan. Capabilities: load, list, resume, fork, and a system prompt to append (`_meta.antigravity.systemPrompt`). 

Versions tried (2026-12-04): Codex 0.174.0, codex-acp 2.13.0, OpenCode 2.4.4, Grok 1.0.100, Antigravity CLI 1.5.24. A link to each vendor's page isn't in the app yet.

### ACP probe (2026-12-04)
`initialize` and `session/new` with no prompt, against codex-acp 2.13.0, OpenCode 2.4.4 and Grok 1.0.100. All three speak protocol 1, accepted the user's sign-in and opened a session.

| | Codex | OpenCode | Grok |
|---|---|---|---|
| Load, list, resume chats | yes | yes | yes |
| Fork, delete | yes | yes | not offered |
| Steering (`_meta.steering`) | yes | yes | not offered |
| MCP over HTTP | yes | yes | yes |
| System prompt | `sessionCapabilities.systemPrompt` | not offered | not offered |
| Modes | read-only, workspace, auto review, full access | build, plan | none listed (has an `always-approve` command) |
| Pickers (`configOptions`) | model, effort, fast, mode, plan | model, mode | model, effort |

What follows from it:
- Pickers are built from `configOptions`.
- **Tinkr sets the mode itself.** Codex starts a session in "auto review", not in a mode that asks about every edit.
- **Asking before changes (tried with a file write, a refusal for every request).** Codex asked, and the refusal held. OpenCode wrote the file **without asking** until Tinkr started it with `OPENCODE_CONFIG_CONTENT={"permission":{"*":"ask"}}`; then it asked and the refusal held. **Grok wrote the file without asking in every setup tried**: it announces a pending permission and resolves it at once, and never sends ACP's `session/request_permission`. `ui.permission_mode` isn't one of the settings its `GROK_CONFIG` overlay may set, `features.support_permission` and `_meta.yoloMode: false` changed nothing, and `grok agent stdio` has no permission flag, and `grok --permission-mode default agent stdio` changed nothing either. 
- **Grok, solved with app-registered hooks** (same day). `session/new` and resume carry `_meta["x.ai/hooks"] = { PreToolUse: [{ hookCallbackIds: ["tinkr"], timeout: 600 }] }`; Grok then sends `_x.ai/hooks/run` before each tool and waits. Tinkr asks the user itself and answers exactly `continue` or `deny`, except for `read_file`, `list_dir` and `grep`. A file write and a shell command were both refused and held, including Grok's attempts to get the same write done with other tools. **Grok "fails open"** (from its source, `session/acp_session/hooks.rs`): a timeout, an error, a malformed answer or `ask` all let the tool run. So Tinkr denies after 9.5 minutes, and a change to the answers needs the live check run again. Checked later that day: a resumed session still asks, an MCP tool is asked about, and killing the sidecar while Grok (or any of the others) waits leaves nothing written and no process behind. Not tried: sub-agents' tools.
- **Shell command check:** with the settings above, Codex, OpenCode, Gemini and Grok all asked before `echo hi > hello.txt` and the refusal held. Network access and other tools are untested.
- OpenCode's default model was `opencode/big-pickle`, a free model that may keep and train on what it's sent. Tinkr must show which model is in use and say so for such models, not take the default silently.

### Account page (built, protocol 20)
Settings, Account, also reached from the agent status dot, the signed-out notice and a "Sign in again" button under a turn the API refused (`authentication_failed`, sent as `turnFinished.signInNeeded`). The sidecar runs `claude auth status`, `login` and `logout`; the page shows the sign-in link and takes a pasted code. Changes wait until no turn is running, and the agent is restarted after one. Unit tests with a pretend CLI pass; **no real sign-in or logout has been run through it**, and how `claude auth login` behaves without a terminal is untested.

### Several agents notes (protocol 23)

- **Where things are:** `shared/agents.ts` (ids, names, what each chat can do), `sidecar/src/acp/` (`agents.ts` how each is installed and started, `connection.ts` the wire format, `turn.ts` one turn, `runner.ts` what `main.ts` calls, `chatStore.ts` saved chats, `models.ts` model lists and the local server, `tinkrServer.ts` Tinkr's tools), `components/settings/AgentSettings.vue`.
- **Manual only.** The sidecar runs the other agents in manual mode whatever the app sends, and refuses one whose `asksBeforeChanging` is false. Their permission cards offer no "for this chat" (except Tinkr's own browser cards), and show the input, else the diff, else the files named, so nothing is approved unseen. (Changed 2026-12-04: see "Reusable approvals, shared tools, bypass and chat identity".)
- **Saved chats** are Tinkr's own copy (`~/.config/tinkr/agents/chats/<hash of the session id>.json`): agents differ in what they list and return. It holds the messages and tool lines, not Tinkr's instructions. Continuing one resumes the agent's session, which was checked to remember and to still ask. Written before the turn is reported finished. Delete removes Tinkr's copy only.
- **Models and effort** come from a session's `configOptions`, asked once per sidecar run by starting a session in an empty folder (it may show up in the agent's own history). A picked model that can't be set fails the turn; an effort is set only if offered for that model. OpenCode's list shows effort only if its default model has one.
- **Local models:** OpenCode only. `agents.localServer` (set on the Agents page; Claude can't change it) is asked for `/models`, and they're added to `OPENCODE_CONFIG_CONTENT` as the provider `local`, beside the permission settings. Tried with a stand-in server, including a refused write; **not with Ollama or LM Studio**.
- **Not covered for the other agents:** Tinkr's own refusals (`decide`: sensitive paths, plugin edits' warning), review diffs, plugin authoring and the other Tinkr tools (they have `tinkr_help` and the browser tools), attachments, steering, fork and rewind, `/btw`.
- **Kept apart from Claude's files** (found 2026-12-04, from the author's use). OpenCode and Grok read `~/.claude/CLAUDE.md` and Claude's skills on their own, so the user's private instructions reached their models; Grok also scans Claude's and Cursor's hooks, MCP servers and sessions. Tinkr starts them with `OPENCODE_DISABLE_CLAUDE_CODE=1` and `GROK_{CLAUDE,CURSOR}_*_ENABLED=false` (`apart` in `agents.ts`). Checked: OpenCode's captured request, and `grok inspect`. A project's `AGENTS.md` is still read; its `CLAUDE.md` no longer is by OpenCode. Codex's session logs showed no trace of the global file; **Gemini couldn't be confirmed**. Recheck when adding or updating an agent.
- **Accounts and usage** (`acp/account.ts`, protocol 23), each asked of the agent's own program, never from a credential file. Codex: `codex app-server` (`account/read`, `account/rateLimits/read`), `codex logout`. Grok: ACP `x.ai/auth/info` and `x.ai/billing`, `grok logout`; on the Free tier billing gives no percentage. Gemini: `agy usage --json` and ACP `logout`; it can't say who is signed in. OpenCode: `opencode auth list` and `opencode stats`; no plan limit. Sign-in (and OpenCode's logout) is the agent's command typed into a terminal. Reading was run for real with all four; **no logout or sign-in has been**.
- **More usage and free limit resets** (1.4.0, protocol 27; `chat/usageLinks.ts`). Tinkr buys nothing: each Account card opens the vendor's page in the system browser (Gemini: `agy` typed into a terminal, then `/credits`). Grok's help gives no direct link, so that opens grok.com. **Codex** is the one reset Tinkr uses itself: `account/rateLimits/read` gives `credits` and `rateLimitResetCredits`, and `account/rateLimitResetCredit/consume` uses one (request `agentReset`). Only the Account page's confirmed click sends it (no plugin API, slash command or agent tool), and an attempt with no answer is retried with the same idempotency key. **Claude** has free resets too, but only on claude.ai: Claude Code's `/limit-reset` needs a terminal, and calling its private endpoint would mean reading the login token. **Tried:** unit tests, and a debug app on Linux against a stand-in Codex. The field names are from Codex's published source; **no real Codex has been asked, and no reset or purchase made**. The vendor links weren't opened signed in.
- **Their slash commands** (`AGENT_COMMANDS`): a short fixed list reaches the agent as commands. Any other text starting with "/" gets a line ahead of it (`promptText`), because some commands loosen permissions, change accounts or add tools. (Grok's hooks still held after `/always-approve`, tried.) `/compact` was accepted by all four but answers with nothing, so whether it shrank anything is unconfirmed. Codex's own `/review` runs with approval policy "never", so its read-only sandbox refuses Git without asking; Tinkr's `/review` there sends an ordinary review request instead (`asPrompt`). Left out after trying: OpenCode's `/review` and `/init` (nothing happened).
- **`tinkr_help`** reaches them through a small MCP server on 127.0.0.1, one per turn, with a random token. Each of the four called it in a live run; each asks the user first.
- **Default agent** (`chat.defaultAgent`) is a guarded setting: changing it changes which company gets the user's files.
- **Tried:** unit tests, typecheck, and the real sidecar over stdio with all four (accounts and commands through the runner). **Not tried:** any of it in the running app.

### Reusable approvals, shared tools, bypass and chat identity (added 2026-12-04, protocol 26)

**The rule.** What Tinkr adds around an agent works the same for all five. A feature is Claude only when the other programs can't do it, and then it says so.

**Where the prompts came from.** Tinkr starts a process for each turn of an ACP agent, showed every permission request as its own card and answered "allow once". The agents' own "for this session" answers live in the process that ends with the turn.

**Grants** (`sidecar/src/grants.ts`, one store for every agent, Claude's "for this chat" answers included). Held in memory; later matching requests are answered "allow once", so no agent is told to remember anything.
- A command: the exact command text in the exact folder. Not if the request names the network or extra permissions.
- File changes: only inside the chat's folder, following links. Never in a chat without a folder, in the home folder or above it, or under `~/.config`; never under `.git`, `.codex`, `.agents`, `.claude`, `.tinkr`, `.vscode`, `.husky` or `.github`. Not for a moved file or a diff too large to send.
- One of Tinkr's tools, as before; a plugin tool's grant ends when the plugin changes.
- Together these let an agent change a file and run it through an allowed command without asking. The card says so.
- Shown and revoked under the message box (`GrantsMenu.vue`).

**Request shapes** (`candidateFor`, `hookCandidate`). Matching is exact, so an unknown shape offers nothing. Captured from the real programs; recheck when updating.
- Codex 0.174.0 with codex-acp 2.13.0: a command offers no `allow_for_session`; `rawInput` is `{command, cwd}`. A file change has locations and diffs on the earlier `tool_call`. A call to an MCP tool is a request with `_meta.is_mcp_tool_approval`.
- OpenCode 2.4.4: `shell` (`{command, cwd}` or `{command, workdir, timeout}`), `write`/`edit` with diffs, options `once`/`always`/`reject`. MCP tools are reached through its code mode `execute`, so a Tinkr call has one extra OpenCode card. Tinkr doesn't answer that one: the card covers code, not one call.
- Grok 1.0.100: the hook gives `toolName` `run_terminal_command`, `write`, `search_replace` and their input. It may also send an ACP request for the same call, which Tinkr answers.
- Gemini: never seen, so it has no command or edit grants.

**Shared tools** (`tinkrGate.ts`, `tinkrServer.ts`). The ACP tool server serves the same `pluginTools` definitions as Claude's, plugin tools and diagnostics included, and both ask through one gate. The system instructions are sent with a chat's first message and again only when they change.

**Edit review and refusals** for ACP agents apply to edits they ask about: the same refusals (Tinkr's settings, a plugin's git data), the plugin warning, and a review baseline. What a command writes isn't seen.

**Auto for the other agents** (the author's choice: the agent's own where it has one). Never their default; picked per chat and saved. Codex with a chat folder that `grantableFolder` accepts uses its own `agent` mode ("Auto review"), which edits that folder unasked and unreviewed; without such a folder it would reach Tinkr's settings, so it stays in `read-only` and Tinkr's rule applies. Grok's own auto is switched on; its hook still refuses what Tinkr refuses and asks about plugin and sensitive files, and a request Grok sends afterwards is a card. OpenCode and Gemini stay in manual and Tinkr allows plain changes inside the chat's folder. In all of them ordinary Tinkr setting changes run unasked, as for Claude. With the stand-in model, Codex's and Grok's reviewers get no usable answer (Codex blocks, Grok asks), so what a real reviewer approves is untried.

**Files in any folder** (`edits:anywhere`, every agent). Offered on a card for a file outside the chat's folder; covers plain file changes with every file known (and, for Claude, reading) anywhere that `isSensitivePath` doesn't name and outside plugins. Never commands. OpenCode asks twice about a file outside, the first time without the change (`openCodeTarget`), and writes Windows paths with either slash.

**Bypass permissions** (mode `bypass`). Agents stay in their manual mode and Tinkr answers each request, so refusals and review still apply. Questions and plan approval still wait. A change to one of `GUARDED_SETTINGS` is still asked. It is always in the mode picker, marked with a warning (the author's decision, replacing an opt-in setting). Only the picker selects it: no slash command, plugin call or agent tool does. It is picked per chat, held in memory, and can't be the default.

**Grok's auto mode.** A Grok session takes its permission mode from the user's settings, Claude Code's `defaultMode` included. In "auto", Grok has a model judge each call and blocked Tinkr's tools. `GROK_AUTO_PERMISSION_MODE`, `config.toml`, `--allow` and `--permission-mode` did not change it in `grok agent stdio`; the `_x.ai/yolo_mode_changed` notification after the session opens does (`turn.ts`).

**Plugins** (API "Since 1.1.0"): `app.chat()` and `onDidChangeChat`; `chatId`, `agent`, `sessionId`, `turnId` on events; `usage.get` follows the chat's agent and takes `agent`; `capabilities` reports modes, plugin tools and reusable approvals. A chat's id is Tinkr's own and lasts while the app runs. The other agents get plugins' reply block instructions.

**Still Claude only:** background tasks (an ACP agent's reads can't be held to the declared paths), attachments, steering a running turn, forking, rewinding, `/btw`, Plan mode. `agent.send` still gives no reason when it fails.

**Tried:** the real Codex, OpenCode and Grok programs against a local scripted stand-in model, in throwaway home folders: cards, grants, Tinkr's tools, bypass and refusal behaved as above. **Not tried:** a running 1.1.0 app, any real model, Gemini.

### `tinkr_help` (built, protocol 19)
A tool that answers how to use Tinkr, from short articles in `src/app/help.ts` with the user's current shortcuts. The prompt says to call it instead of guessing. An interface change updates its article. Not yet tried with a real turn. Like Tinkr's other tools, it's only there when the turn has a plugins folder.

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
- A plan is shown on a card as Markdown, with: approve and use auto mode, approve and ask before each edit, revise, or reject (see "Answering a plan"). On a model without auto mode, the first is "approve and allow edits".
- If auto isn't available (the model, or the user's or organization's settings), the turn runs in manual and the chat says so.
- **Tinkr's own rules hold in every mode** (`decide`, applied in the `PreToolUse` hook, which runs before the mode or any allow rule can approve an edit): edits outside the project and the plugins folder are always asked about (see "Steering, outside edits and plugin usage notes"), no edits to Tinkr's `settings.json`, no edits or setting changes while planning, plugin edits are asked about (the one thing the user can turn off, for auto mode: see "Claude writes plugins"), and so are the guarded changes under "Claude changes settings and plugins". The exception to all of them is what Claude Code writes for itself (plan files and memory notes).
- **Claude's questions** (`AskUserQuestion`) are a card in every mode: pick one option (or several, if the question allows), or type an answer; Send, or Skip. The answers go back to Claude in the tool's input. Skipping tells Claude there's no answer. Several questions are shown one at a time (since 2026-12-04; `chat.pagedQuestions`, on by default): "2 of 3", Back, and Next once the question on screen has an answer, with Send on the last page. Turned off, they're all listed on the card.
- **Only the edit tools are covered.** Changes made by shell commands aren't reviewed, and in auto mode commands can run unasked. The rules above don't apply to them either: a command that writes in Tinkr's config folder is stopped only if Claude Code's classifier or the user stops it.

## Settings (added 2026-11-30, extended the same day)
A built-in Settings panel (Ctrl+,), saved in `settings.json`. A setting left at its default isn't written, a value of the wrong kind falls back to the default, and each changed setting has a reset button.

| Section | Settings (key under `app`) |
|---|---|
| General | Reopen the last folder (`app.reopenLastFolder`), show the side bar (`rail.collapsed`), safe mode (`plugins.safeMode`) |
| Chat | Default mode (`chat.defaultMode`), default model and effort for new chats (`chat.model`, `chat.effort`; since 2026-12-03 the pickers under the message box change only the chat you're in, which keeps its choice by session id in `chat.models` and `chat.efforts`, as modes do), send with Enter or Ctrl+Enter (`chat.sendKey`; Ctrl+Enter always sends), text size (`chat.fontSize`), cost estimates (`chat.showCost`), Claude's questions one at a time (`chat.pagedQuestions`) |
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
- `memory/`: the agents' shared memory (see "Shared memory").
- `startup.json`: how many starts in a row didn't finish (see "Safe mode"). Its own file because it has to be written before any plugin loads, even while `settings.json` can't be parsed.
- Layouts, model, effort and "All folders" were in the webview's `localStorage`; they're copied over once (`app.storage.movedFromBrowser`) and the old entries are left alone.

## Selection menu ("Ask Claude")
- Selecting text in the editor (and in diffs) offers, via right-click and a small popup next to the selection: **Ask Claude** (a question about it) and **Request changes** (an instruction to edit it). Room for more actions later; plugins can add their own (an `action` in a `selection` slot).
- Either one puts a reference into the chat composer: file path, line range and the selected text, shown as a removable chip above the message box. The user types the question or instruction and sends it as usual; the reference is sent along with the message.
- "Request changes" needs Claude's file tools and the review flow, so it ships together with them.

## Layout
- Default: chat in the center as the main area. The editor opens as a side panel on demand (when a file is opened, or when Claude changes one, unless Settings says otherwise) and can be closed again. File tree and terminal are collapsible.
- Docking keeps this as the default "Agent" preset, plus an "Editor" preset closer to a classic IDE.

## Floating panels and chat layouts (2.6.0)
Asked for by the author so that a chat can be seen working in a panel (Pixel Studio) without giving up room in every other chat.

### Floating panels
- A panel floats in a small window drawn over the dock (`components/FloatingPanel.vue`). **In a chat** (the default): it stays inside that chat's conversation area, never over the message box, and is shown only while that chat is on screen and the Chat tab is in front. **Everywhere**: over the whole dock, whatever the chat or layout. The chat panel can't float.
- **Floating doesn't edit the arrangement.** The dock keeps the panel's place and just doesn't draw it there (`Dock.setAway`; a card with nothing left is skipped, not saved as hidden). So docking it puts it back, and a chat without the float sees the usual layout. This is why a panel's one persistent element can serve both: only one of them is drawn at a time.
- A float keeps its distance to the corner it is nearest (`layout/floats.ts`), so it stays put as the area changes size, and a small area shows it smaller without forgetting its size.
- Closing: a window float, or one over a chat with its own layout, closes the panel. A chat's float over the shared layout only goes away, leaving the panel wherever the shared layout has it, because closing it there would change every other chat.
- Show, hide, close and the rest all go through the layout store, so shortcuts, the side bar, the editor and terminal and plugins act on a floating panel as on a docked one. A rolled up panel is not "showing" (`ctx.visible` is false).
- The Browser panel's native view cuts holes for the floats above it, not for the one holding it (`coversArea` in `browser/placement.ts`).

### A chat's own layout
- "Just for this chat" in the layout menu. The arrangement then on screen becomes that chat's; changes while it is open are saved to it, and other chats keep using the shared preset's. Choosing a preset or "Reset" there changes only that chat's. Unticking returns to the shared one.
- A chat switch only lays anything out when one of the two chats has its own layout, so nothing changes for anyone who doesn't use it. Cards holding the same panels keep their elements, so lists keep their scrolling.
- After such a switch the editor and terminal follow the arrangement, instead of the arrangement following them as after choosing a preset: no shell is started and no empty editor is left up by switching chats. The chat is always brought back into view.

### What a chat keeps
- Its floats and layout are in layouts.json under its session id (`layout/chatRecords.ts`, at most 300 chats); window floats are beside them. A chat not started yet keeps them in memory until it has an id. A fork or a rewind to the start copies them; deleting the chat forgets them.
- A copy of a panel (a second Window view) is only ended when nothing holds it: no arrangement, float or chat.

### Agents and plugins
- `change_layout` gained `float` (`scope`, `width`, `height`), `dock` and `chat_layout`; "this chat" is the chat that asks, which may not be on screen. `list_panels` lists the floats. Protocol 36.
- `api.layout.float`, `dock` and `isFloating`; parts `float` and `float.header`.

### Left out
- Floating a panel by dragging its tab, and a float with several tabs: the menu does the first, and several floats can be open.
- Floats outside the window (separate OS windows).

## Following the end of a chat (2.6.0)
- While the user is at the end, the chat stays there as its height or the room for it changes (`chat/follow.ts`, a `ResizeObserver` in `ChatView.vue`). Before, only new text and new messages moved it, so tool results, cards, late pictures and a growing message box left it short.
- Any scroll up stops it; coming back to the end, or within 40 pixels of it, starts it again. Opening something folded stops it too, so what was clicked stays put.

## Interface (Milestone 9)
Decided 2026-11-27 from interactive mockups: floating panels with a pinned-panel rail. It replaces the text buttons in the titlebar and the status bar, which took up too much room, and makes a new panel (a plugin's included) look and behave like any built-in one.

### Window
- One combined title bar in place of the OS title bar plus Tinkr's own: logo, rail button, project menu (open and close folder, recent folders), command search (opens the palette), layout presets as an icon menu, window controls.
- Tinkr draws the window controls (`decorations: false` in `tauri.conf.json` plus the window permissions in capabilities; no new Rust module). macOS keeps its native traffic lights. Check dragging, double-click to maximize and Windows 11 snap layouts, which a custom title bar doesn't get for free.
- No status bar.

### Panels
- Every dock group is a rounded card with a small gap around it (the `--tk-gap` token, 3px; a theme can set `gap` from 0 to 24px). A card's corner radius is the window's (8px) less the gap, at least 5px, so cards in the window's corners curve with it. Its tab bar is restyled as the card's header: tabs are pills, so a single tab reads as a title.
- Docking: drag a tab to split a card (left, right, up, down), stack it as a tab, put it in order among tabs, or drop it on an outer edge of the dock; drag a header's empty room to move the whole card; drag the gaps to resize (or focus one with Tab and use the arrow keys, Shift for bigger steps). A panel menu in the header splits and moves to an edge without dragging, keeps the card's size, and pins, unpins or closes the panel.
- Sizes (decided 2026-12-01): opening, closing, hiding or moving a card never evens the others out. A card either **keeps its size** (a fixed width or height: sidebars, bottom panels) or **shares the room left** in proportion (the chat, the editor), so a 90/10 split stays 90/10 when a third card arrives. The editor asks for half of the shared room, bottom panels for 260px, side panels for 240px (left) or 360px (right). Closing a panel and opening it again puts it back where it was, at its size. A card isn't made smaller than 100px while there's room.
- Every panel can be closed from that menu, the chat included. Quicker (added 2026-11-30): a close button on its tab (always on the front tab, on the others under the pointer), or **Ctrl+W** (`panel.close`, changeable in Settings), which acts on the panel with the keyboard, else the card last worked in. In the editor Ctrl+W closes the file in front, asking about unsaved changes, and the panel goes with the last file; the tab's button closes the panel and keeps the files open. In the terminal Ctrl+W still goes to the shell (delete a word). Closing the chat panel doesn't end the conversation: the draft and a running reply are there when it comes back. "New chat" (Ctrl+N) and opening a chat from the list show the panel again.

- Full screen (added 2026-12-02): right-clicking a tab or header opens the panel menu, whose first item makes the card fill the dock (not the monitor), with that panel in front; the same menu puts it back. The arrangement underneath is untouched and full screen isn't saved. It ends when something else asks to be seen (a panel shown or moved, a card resized, another layout) or the card is hidden or closed. Covered panels still count as open, so hiding one (Ctrl+B, Ctrl+`) happens underneath.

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
- Show only the background (`view.background`, Ctrl+Alt+H): the rail and the dock are made see-through, leaving the title bar, the theme's background and whatever plugins draw. The layout isn't touched and the state isn't saved. A key, a click on the empty area or a title bar button brings the panels back; the key does nothing else, so no shortcut acts on a hidden panel.

### Chat
- The message box is one rounded card: attach (icon), compact model and effort pickers, a round Send / Stop button. The model picker has two steps (see "Model versions notes").
- While Claude's turn runs, a line under the newest message shows moving dots, what it's doing ("Thinking", "Running a command", ...) and how long the turn has taken. While a permission request waits, it says so and holds still. (Added 2026-11-27.)
- The chat list gets a "New chat" button at the top, date groups (Today, Yesterday, Earlier), a "This folder / All folders" switch, and rename and delete on hover.

### Plugin API
- Slot names stay, so existing plugins keep working: `titlebar` actions become icon buttons beside the layout menu, `statusbar` actions move to the bottom of the rail, `chat-toolbar` actions sit in the message box, `selection` is unchanged.
- `PanelDefinition` and `ActionDefinition` get an optional `icon`; without one, the first letter of the title is shown. Additive, so the API stays version 1.
- An icon is either SVG path data on a 24×24 grid (drawn as a line icon), or the path of an `.svg` file in the plugin's folder (used as a mask, so its own colors are ignored). Both are drawn in the theme's text color. Decided 2026-11-27.
- **Added in 0.4.0** (2026-12-01; gaps found writing a plugin that prints a banner in each new terminal; all additive):
  - Terminal: `create()` resolves with a handle (`id`, `cwd`, `shell`, `sendText`) once the shell has started, `onDidStart(listener)` hears every shell that starts, and text sent while a shell is starting is sent once it has (it used to be lost).
  - `registerStartup({ powershell?, env? })`: a `.ps1` file in the plugin's folder runs in each new PowerShell terminal after the profile and before the first prompt, and variables are set in every new shell. It has **its own permission, `pty:startup`**, since it runs without the user doing anything. `TERM_PROGRAM=tinkr` is now documented. Since 1.2.0 also `sh`: a `.sh` file that `/bin/sh` runs just before the user's own shell on Linux and macOS (see "Linux and macOS").
  - `themes.current()`, and `themes.register` returns a handle whose `set()` replaces the theme in place.
  - `plugins.list()` and `plugins.onDidChange`: names, descriptions and states, read only, no permission.
  - Considered and left out: `terminal.print` (text written to the screen without the shell). On Windows, ConPTY keeps its own copy of the screen, so such text is erased by a resize and puts the cursor out of step with the prompt (tried 2026-12-01 with a PTY harness and xterm.js headless). A startup script covers the banner case, since the shell prints it.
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
- Host API: workspace (files: permission `fs`), editor, agent (`agent`), terminal (`pty`, and `pty:startup` for what new terminals run), programs (`run:<program>`), the window (`api.ui`, permission `ui`), the mouse pointer (`api.pointer`, `overlay.confinePointer`, permission `pointer`), tools offered to Claude (`api.agent.registerTool`, permission `agent:tools`), background Claude sessions (`api.agent.background`, allowed per task), app events, layout (incl. presets), settings (per plugin, in `~/.config/tinkr/settings.json`), notifications, log. Permissions limit what each plugin is handed; they're not a security boundary (plugins are trusted code in the same webview). There's no separate git API: a plugin asks for `run:git`.
- Built-ins (Chat, Chats, Files, Search, Editor with diff review, Terminal, Console, Plugins, and "core": the app's commands and shortcuts) are plugins using the same API.
- Hot reload on file change. Plugin load errors surface in the Console panel AND are fed to the agent ("Ask Claude to fix" puts the error and the plugin's folder in the message box).
- Plugins are trusted code. A plugin Tinkr hasn't seen before doesn't run until the user approves it in a dialog that says so; the answer is kept in settings.json, with the permissions agreed to. A plugin that asks for another one later is asked about again (since 0.2.0; before, only for another program).
- `minTinkr` in plugin.json names the oldest Tinkr a plugin works with; an older one that knows the field shows the plugin as failed, with the reason, without asking or running it.
- **Lifecycle** (tightened in Milestone 12): whatever a plugin adds through `api` after it's been unloaded (from a timer, or a slow `activate`) is ignored and logged once. Errors from a plugin's callbacks are logged under its name. An `activate` that hasn't finished after 10 s is logged and no longer holds up the other plugins or the dock; if it fails later, the plugin fails then.
- **Running programs** (added 2026-11-27, so a plugin can use a login the user already has, such as `gh`, instead of asking for a token): `api.programs.run(program, args, options)` starts a program without a shell and returns its exit code and output. plugin.json lists each program (`"permissions": ["run:gh"]`), by bare name. The approval dialog names them, and a plugin that's already on is asked about again before it may run one that isn't approved. Approval is per program, not per command: an approved program can be given any arguments. Output is capped at 10 MB, runs are stopped after 30 s by default (10 minutes at most), and the default folder is the home folder. Only the program Tinkr started is stopped on a timeout, not processes it started itself. Since 2.7.0, `api.programs.spawn` streams output and stops the whole tree (see "Streaming programs" below). On macOS, apps opened from the Dock get a short PATH; since 1.2.0 the login shell's PATH goes first (see "Linux and macOS"; untested on a Mac).

### Streaming programs (2.7.0)
Phase 3 of "Plugin UI components" asked for a program run that streams and can be cancelled, beside `api.programs.run` (unchanged), after lutrosis-sim's Godot workers outlived every way of stopping them. Built without a subreaper, which the author hasn't approved.

- **API:** `api.programs.spawn(program, args?, options?)` returns a handle at once: `id`, `pid` (null until started), `running`, `onOutput({ stream, text })`, `onExit({ code, signal?, cancelled, timedOut, error? })`, `recent()`, `cancel()` and `done` (`ProgramResult` plus `signal`, `cancelled`, `timedOut`; rejects only if it couldn't start, and then `onExit` gets `error` and the Console a line). `attach(id)` and `list()` find the plugin's own jobs, running or ended in the last 10 minutes (20 at most). Options: `cwd`, `input`, `timeoutMs` (no default, 24 hours at most), `surviveReload`, `keepOutput`. No `env`: `run` doesn't give plugins one either. `"minTinkr": "2.7.0"`.
- **Same rules as `run`, same code:** the `run:<program>` permission (`checkProgram` in host.ts), a bare program name started without a shell, `cwd` the open folder or inside it (the home folder by default), and the AppImage and macOS environment fixes (`command_for` in programs.rs). `spawn` throws at once without the permission.
- **Output:** two reader threads hand what they read to a forwarder that batches it (`Batch`): a batch goes when its oldest byte has waited 50 ms or it holds 64 KB, never sooner than 20 ms after the last one. At 256 KB the forwarder stops taking reads, so a program printing more than about 12 MB a second is slowed by its full pipe instead of flooding the webview or losing output. A batch is one `ArrayBuffer` on the job's `Channel`, made of runs of `[stream, length as u32, bytes]`; the exit is a JSON message and always comes last. The webview decodes each stream with its own streaming `TextDecoder`, so a character split between batches comes out whole. JS keeps the last 10 MB of each output for `done` (none with `keepOutput: false`) and about 256 KB for `recent()` (`src/plugins/programJobs.ts`).
- **Stopping the tree on Linux and macOS:** the program starts in a session of its own (`setsid` in `pre_exec`), so its pid is also its session and group id. While it runs, a tracker thread reads the process list every 500 ms (`/proc/*/stat` on Linux; `ps -A -o pid=,ppid=,pgid=,stat=,lstart=` on macOS) and keeps every process that is a child of a known one, or in a known one's process group or session, with its start time. A pid whose start time has changed is forgotten (pid reuse). Every process of the job inherits `TINKR_PROGRAM_JOB=<unique value>`; on Linux, stopping reads `/proc/*/environ` and adds those carrying it, which finds a worker that left the session and whose parent ended before the tracker looked (the Godot case). Stopping sends SIGTERM to each process and its group (never Tinkr's own pid, group or session, nor PID 1), waits up to 2 s, then sends SIGKILL to what's left, looking again each round. The job's own group is signalled even if the list can't be read, but only until its first process has been collected, since until then that id can't be reused.
- **Windows:** a Job Object per program with "kill on job close" (`win32job`, as for the sidecar); `cancel` closes it, which ends everything in it at once (there's no SIGTERM to give first). If one can't be made, `taskkill /T /F /PID`. A program that ends by itself has the limit cleared first, so what it left running carries on, as on the other systems.
- **When jobs stop:** `cancel()`; `timeoutMs`; the plugin unloading (reload, turned off, removed, safe mode) unless `surviveReload`; with `surviveReload`, still when it's turned off or removed or safe mode starts (`programJobs.cancelAll` in loader.ts). Every job stops when the window starts loading a page (`on_page_load` in lib.rs: a new page can't reach the old jobs) and when Tinkr exits (500 ms grace). A program that ends by itself isn't followed: what it left running carries on, as with `run`. Nothing polls while no program runs.
- **Limits:** tracking is polling. On macOS a process that leaves the job's session and groups, and whose parent ends within half a second of starting it, isn't found (there's no reading another process's environment). On Linux the variable finds it unless it cleared its environment or can't be read (a setuid program, or one that turned off dumping). Checking a pid's start time and then signalling it isn't atomic (pidfds would be); the gap is microseconds. On Windows, a process started in the instant before the program joins its Job Object could escape, and one that breaks away from jobs on purpose isn't stopped. `cancelled` says what Tinkr meant: a program that ended by itself while being cancelled still says `cancelled: true`.
- **Not used:** `PR_SET_CHILD_SUBREAPER` (it changes how every child of the app is collected); cgroups or `systemd-run --scope` (would catch everything on Linux with systemd, but change how the program starts; an option for later).
- **Checked** on Linux (Arch): Rust tests with real processes for output then exit, the time limit, a `setsid` grandchild in its own session (found by the tracker, and stopped), a grandchild started with `setsid -f` and handed to PID 1 (found by its variable, and stopped; each of these two fails with its mechanism turned off), SIGKILL after the grace for a program that ignores SIGTERM, and the macOS `ps` parser against this machine's `ps`. Bun tests with a fake runner: streaming order, cancel, cancel while starting, unloading, the permission, `surviveReload` and `attach`, other plugins' jobs, a failed start, the output limits, and characters split between batches. `cargo clippy`, `cargo test`, `bun test` and the typecheck pass. **Not checked:** the running app (the real channel, `on_page_load` on a reload, stopping at exit), WebKitGTK's speed with a chatty program, macOS and Windows (neither compiled here: the `ps` snapshot, the Job Object code and the `taskkill` fallback have never been built).

### Dependencies between plugins (added 2026-12-03, 0.9.0)
The author wanted one plugin to bring in another (a pack of Claw'd sprites), and a theme to make a particular plugin do something.

- plugin.json has `dependencies` (required) and `optionalDependencies`, each `{ "name": "*" or oldest version }`. A name in both is required. A declaration that can't be read fails the plugin, rather than running it without something it needs.
- What `activate` returns is the plugin's exports. `api.dependencies.get(name)` gives `{ name, version, exports, url(path) }`, or null for an optional one that isn't running; a name that isn't listed throws. No permission: plugins are trusted code in one webview anyway.
- **A dependent is restarted whenever a dependency starts, stops or reloads**, instead of being told about it. Authors never hold on to old exports or file URLs, at the price of a dependent losing its state then.
- Dependencies start first. Dependents are stopped before the dependency, so their `deactivate` can still call it. A dependency counts as running once its `activate` has finished, however long it takes.
- A new state, `blocked`: the user has it on, but it needs a plugin that isn't running (or is too old), or it's in a circle. Its panels keep their place during a restart and are closed if it stays blocked.
- Circles are refused, through optional dependencies too, since each side would restart the other forever.
- Each plugin is still approved on its own, and what one asks a dependency to do isn't undone for it when it unloads.
- Not included: fetching missing dependencies (an install shows what's missing; a git URL in the declaration could come later), version upper limits, and turning dependencies on automatically.

### Sounds and notifications (added 2026-12-03, 0.10.0)
The author wanted distinct notification sounds, and toasts that plugins can do more with.

- Settings > Sound has the user's switch and volume (`sound.enabled`, `sound.volume`), which apply to every sound. (Until 0.12.0 Tinkr made no sound of its own; see "Event sounds".)
- `api.sounds.play` takes a built-in name, generated notes, or a file in the plugin's folder. All go through one Web Audio context; files are fetched and decoded, so the `tinkr-plugin` scheme's content types don't matter and Rust is unchanged.
- No permission: a sound reads and changes nothing, and the user can turn them all off. Limits: 30 s, 64 notes, 5 MB, 4 at once per plugin. Unloading stops them.
- A sound the webview holds back (no click or key press yet) is dropped, not played later.
- Notifications take `duration`, up to 3 `actions` and a `sound`, and return a handle with `update` and `dismiss`. On unload, those with buttons or told to stay are removed.
- `app.onDidNeedAttention` and `onScreen` on `onDidFinishTurn` cover chats running behind the one shown, which `activity()` can't see. Only the kind of request is passed on, never what it says.
- The built-in sounds are struck notes with overtones that die away; a plugin's own notes are held at one loudness.
- A volume button (slider and mute) and a Settings button sit beside the agent dot, in the rail or, while it's collapsed, the title bar.
- Not included: OS (system tray) notifications, per-plugin mute, and moving the toast corner (CSS on the `toast` part can restyle it).

### Event sounds (added 2026-12-03, 0.12.0)
The author wanted the sounds the Chimes example made to be built in, with room for more sounds and events.

- Three events: `done`, `error` and `attention`. Each has its own switch (`sound.events.<id>.enabled`) and sound (`sound.events.<id>.sound`). Only `attention` is on by default. `sound.onlyWhenAway` (off) keeps events quiet while Tinkr has focus and what they're about is on screen: for a chat, that it's the one shown and the chat panel is open.
- A reply the user stops makes no sound. A dead agent process counts as an error for the turns that were running, since no `turnFinished` comes for them.
- Built-ins are tables (`sound/catalog.ts`, `BUILT_IN_SOUNDS`) that Settings, Claude's settings tools and the plugin API read.
- Plugins can `register` a sound, `registerEvent` an event of their own (on by default unless it says otherwise) and `setEventSound` a built-in event's default. Plugins never write the user's choices: a chosen sound beats a plugin's suggestion, and stays saved while its plugin is off.
- **Two plugins setting one event:** the plugin whose name sorts first wins, and the Console says so. Arbitrary, but stable; "last one wins" would change the winner on every hot reload.
- `setEventSound` is for Tinkr's three events only, and never turns one on.
- **Chimes:** version 2 of the example registers sounds and sets them. While a Chimes 1.x is running, Tinkr's three events stay quiet (matched by name and version), so nothing is heard twice. Moving to version 2 doesn't carry over its "only when you're not looking" setting.
- Not included: a "none" choice (the switch does that), per-event volume, and hearing the events of plugins' background sessions.

### Alerts (added 2026-12-03, 0.11.0)
The author wanted a generic alert API in the style of SweetAlert2, with toasts and dialogs that can be placed and sized.

- Tinkr's own, not the SweetAlert2 library: a plugin's alert must not cover Claude's cards or the window buttons, must close when its plugin unloads, and must show whose it is.
- `api.alerts.fire` covers both. A toast is one way of showing an alert; `api.notifications` and Tinkr's own messages use the same store and component.
- Custom content is `mount(el, alert) => cleanup`, as panels are. No permission: plugins are trusted code already.
- A click closes an alert unless it asks for something (a field, `mount`, or buttons other than a dialog's lone one).
- Dialogs queue, one at a time, below the title bar. They take focus on the field, otherwise on the box itself, so an Enter meant for the message box can't answer one.
- While the chat on screen has a card waiting, plugins' dialogs, and their moved or resized toasts, are hidden and their timers held. Ordinary corner toasts carry on.
- A toast's timer holds while the pointer is on it or its field is in use.
- Moving a toast to another position draws its custom content again.
- In themes that blur a picture behind the panels, alerts are frosted too; elsewhere they stay solid, as menus do.
- Not included: dragging or resizing by hand, an alert tool for Claude, and OS notifications.

### Claude-authored plugins
The plugins folder ships with: `CLAUDE.md` (how to write plugins), `tinkr-api.d.ts` (typed API), and a skill describing the contribution types. A `reload_plugin` tool / error feedback loop lets Claude iterate on its own plugins.

- Every chat can write plugins, with or without a project folder: Claude is told where the plugins folder is, may read it, and gets the skill.
- Claude's edits there are reviewed as diffs like any other, **and asked about first, in every mode**: plugin code runs as soon as it's saved, before the diff is reviewed, so an unasked edit to a running plugin would get around the permission cards. "Allow for this chat" covers one plugin. This holds even when the project contains the plugins folder, or the user's Claude Code settings allow every edit. Claude can't edit Tinkr's `settings.json`, which records the approvals. (Decided 2026-11-27.)
- **Opt-out for auto mode** (decided 2026-11-30): Settings > Chat > "Let auto mode edit plugins without asking" (`chat.autoPluginEdits`, off by default) is sent with each message (`autoPluginEdits`), so it applies from the next one. With it on, the `PreToolUse` hook approves an edit instead of asking, only while both Tinkr and Claude Code say the turn is in auto mode, and only for a file inside a plugin's folder. Still asked about: the plugins folder's own `CLAUDE.md` and `.claude`, any `.claude` inside a plugin, and paths that go through a link out of the plugin. Unchanged: the refusals above, approving a new plugin before it runs, and approving a new program. What it gives up: a plugin that's already on runs Claude's change before the user has seen it.
- A new plugin still needs the user's OK in the approval dialog before it runs; the tools don't get around that. `reload_plugin` doesn't turn on a plugin the user turned off; `set_plugin_enabled` can, after asking (below).

### Claude changes settings and plugins (added 2026-12-01)
The author wanted Claude to turn plugins on and off and change settings and the theme. This is for Claude's tools only: plugins can list plugins (`api.plugins`) but change nothing.

- Tools in the `tinkr` MCP server. `list_plugins` and `list_settings` (Tinkr's, or one plugin's) only read, and never ask. `change_setting` (a key, a value or none for the default, optionally a plugin) and `set_plugin_enabled` change things.
- **Asking** (author's choice: "ask for risky ones"). Ordinary changes follow the chat's mode: manual asks, with "allow for this chat" covering ordinary changes only; auto doesn't ask (Tinkr and Claude Code must both say the turn is in auto); plan mode refuses. **Guarded changes are asked about in every mode**, one at a time: turning a plugin on; safe mode (`plugins.safeMode`); "auto mode edits plugins" (`chat.autoPluginEdits`); the default chat mode (`chat.defaultMode`, since it decides how much later chats ask); the default agent; since 1.4.0 the switches for shared memory and past chats (`memory.offFor`, `chatSearch.offFor`); and any setting of a plugin that asks for `pty`, `pty:startup` or `run:*`, since the value may end up in a command (the sidecar reads that plugin's `plugin.json`; if it can't, it asks).
- The sidecar enforces this (`decide`, `describeChange` and a `PreToolUse` hook), so allow rules in the user's Claude Code settings don't skip it. The app then checks the key and value and refuses what doesn't fit, rather than clamping it. A shortcut in use isn't taken from its command; Claude is told which one has it.
- Settings Claude can reach are listed in `src/app/settingsCatalog.ts`. Not there: plugin approvals and permissions, each chat's own mode, and plugins' undeclared data.
- A plugin the user never allowed (or whose permissions were never recorded) gets the approval dialog when Claude turns it on; the Plugins panel's "Turn on" counts as the answer, but Claude's doesn't.
- Plugin settings have no secret type, and `list_settings` shows Claude their values.

### Claude arranges the panels (added 2026-12-02)
The author wanted Claude to resize, open and close panels. Like the settings tools, this is for Claude only: plugins keep `api.layout` (show, hide, toggle, and since 2.6.0 floating).

- Two tools in the `tinkr` MCP server. `list_panels` only reads: each card's panels, size and place in pixels, the closed panels and the layout presets. `change_layout` takes one `op`: `show`, `hide`, `close`, `resize` (width and/or height), `move` (beside a panel, onto its card, or to an edge of the window) or `use_layout`. The app answers with how the panels are arranged afterwards.
- It does what the user can do by hand, through the layout store, so it's saved the same way. A size that's out of reach goes as far as it can and says so. Resizing looks up the tree for a row that runs the right way, so a card in a column can still be made wider.
- Asked about like an ordinary setting change (manual asks, auto doesn't, plan mode refuses). "Allow for this chat" covers layout changes only, not settings.
- The chat can't be hidden or closed, since that's where Claude's questions and permission cards appear. Tabbing a panel over it is allowed, and the answer says so. Switching to a preset without the chat adds it.
- Not included: resetting a layout, and saving or deleting presets, because there's no undo for what they throw away.

## Plugin UI components (proposed 2026-12-12, for 2.7.0)

**Status: being built for 2.7.0, phase by phase.** Phase 1's contract (registry, `ctx`, host element, placeholders, `contributes.components`), the Components panel and `list_components` (protocol 37) are built; Tinkr's own components land as each is finished. "As built so far" below says what changed from this design and what has and hasn't been checked. The author asked for a built-in, expandable component library so plugins stop rewriting tooltips, segmented controls, switches, tag inputs and panel scaffolding, and for plugins to be able to add components that other plugins use. Extensibility comes first: the registry and the component contract are designed first, and Tinkr's own components are ordinary members of it.

### Evidence (checked 2026-12-12 against `origin/main` 2.6.0 and the plugins in `~/.config/tinkr/plugins`)
- **Confirmed.** Two unrelated DOM helpers: `h('div.a.b', props, ...kids)` in lutrosis-sim/common.js and `h(tag, cls, text, kids)` in flight-deck/dom.js, and Tinkr's own `el(tag, attrs, ...kids)` in `chat/blocks/dom.ts`, a third. Hand-written SVG creation in five plugins (chat-gallery, flight-deck, lot-map, lutrosis-sim, weather). lutrosis-sim fights Tinkr's checkbox styling with `!important` for its toggle and tag input (`style.js`), and hand-wrote a delegated, rAF-positioned tooltip (`createTip`, with title, body, swatch rows and footer), segmented control, number stepper with quick picks, suggest list, sticky-header table and line chart in about 2,300 lines. `api.programs.run` still waits for exit and can't stream or cancel.
- **Out of date.** "Panels have no rich hover at all" is only half true. Since 2.1.0 any element's `title` becomes Tinkr's own tip (`ui/tooltip.ts`), and `data-tk-tip="markdown"|"html"` gives sanitised rich text (`ui/richTip.ts`). What panels lack is the structured card (title, rows with swatches, footer, following a data point). That exists in core as `block.hoverCard` (`chat/blocks/hover.ts`, `HoverContent`) but only inside reply blocks.
- **Out of date, as a reuse opportunity.** The reply chart engine is already a seam: `drawChart(host, chart, tips, settings)`, `drawScatter`, `drawHeatmap` and the scale maths in `chat/blocks/chartModel.ts` take plain data and a host element, and `chartTypes.ts` is a registry with the same register/dispose shape this design needs. The table model (`tableView.ts`), Markdown, code highlighting and the diff card are likewise DOM-light. So phase 2 wraps them rather than copying them.
- **Not independently verified:** the claims about lot-map's hover card, clawd's tooltip, the weather and chat-gallery charts, and flight-deck's sparkline and ring gauge beyond their SVG helpers.

### Technology: a plain-JS contract, with an automatic custom-element host
**Recommendation: both, but not as suggested.** The primitive is a plain-JS component definition in a registry (`create(props, ctx) -> { el, update, dispose }`); a custom element is **generated** from every registry entry, as a thin host. Components are not authored as Vue `defineCustomElement` SFCs.
- Plugins have no build step and no Vue, so a plugin-contributed component must be plain JS. If Tinkr's own were Vue custom elements, they wouldn't use the contract plugins use, and the point of building them through it (proving it) is lost. The Vue 3.5 option `shadowRoot: false` would give light DOM, but each element still carries a Vue app instance, which is the wrong cost for dozens of small elements in a WebKitGTK webview.
- **`customElements.define` can't be undone.** A name stays defined until the window closes. So the registry entry has to be what unload removes, not the element. The host class for an id is defined once, looks the registry up live, and shows the missing placeholder (below) while nothing provides it. A reload therefore leaves nothing behind except an inert class, and the guide's "reloads must leave nothing behind" holds for everything a plugin can observe. This is the reason to put the contract below the element.
- **The host gives a stable element.** `document.createElement('tk-segmented')` or `api.components.create(...)` returns an element that survives the provider reloading: its content is swapped when the entry appears, changes or goes. A plugin never holds a stale `el`. The host is `display: contents` (checked in the headless run, since older WebKit had accessibility bugs with it); the component's own root carries the box and `contain: layout style`.
- **Light DOM, never shadow DOM.** Themes restyle through `data-tk-part` and `--tk-*` tokens, and `::part` doesn't reach into nested components or pass `:hover` states through. Every component's root and inner pieces carry parts (`component.<name>`, `component.<name>.<piece>`), each documented in `tinkr-parts.md` through `PARTS`. Its CSS is injected once per id inside `@layer tinkr.components`, so theme and plugin CSS (outside the layer) always win, and removed with the entry.
- **What the host adds over factories alone:** `<tk-segmented value="a" options='[…]'>` in static markup a plugin writes (never in untrusted text; `sanitizeTip` still strips custom tags), attribute-to-prop mapping (JSON for objects), and the same `tk-change` DOM events (bubbling `CustomEvent`s) that the callbacks fire, so one delegated listener can serve many controls.
- **What it does not reach:** reply cards' sandboxed template pages (a separate document) and `data-tk-tip="html"` (an allowlist). Reply blocks written in JS (`registerBlock.render`) use the factory directly, so they are covered.

### The registry and contract
```ts
api.components.register({
  name: 'segmented',            // id becomes "<plugin>-segmented"; Tinkr's are "tk-segmented"
  version: '1.0.0',
  props: { value: { type: 'string' }, options: { type: 'array', required: true, items: 'any' },
           size: { type: 'enum', values: ['s', 'm'], default: 'm' }, onChange: { type: 'function' } },
  events: ['change'],           // ctx.emit('change', detail): calls props.onChange and fires "tk-change"
  parts: { root: 'The control', option: 'One button (data-tk-state="selected")' },
  tokens: { '--tk-seg-gap': 'Space between buttons' },   // documented override points
  css: '.tk-seg { … }',          // @layer tinkr.components, removed on unload
  docs: 'One choice from a few.',
  example: { value: 'a', options: [{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }] },  // data, never code
  create(props, ctx) { /* build with ctx.h */ return { el, update(next, prev) {}, dispose() {} } },
  // or, for something that adds behaviour to elements that exist (hover cards):  attach(root, props, ctx) -> { update, dispose }
})
const seg = api.components.create('tk-segmented', { options, value, onChange })   // { el, update(patch), dispose(), id }
api.components.list()   // [{ id, version, provider, state: 'ready'|'missing', props, parts, … }]
api.components.has('tk-tabs', '1.0.0')   // optional version check
api.components.onDidChange(listener)     // a component appeared, changed or went
```
- **`api.components`, not `api.ui.components`.** `api.ui` needs the "ui" permission, which discloses overlays and moving Tinkr's parts. A segmented control draws nothing outside its own element, so it needs no permission, like `api.styles`. Registering needs none either (plugins are trusted code already; the Plugins panel lists what a plugin provides). `ctx.layer` (below) is the only part with reach, and it is Tinkr's own layer.
- **Ids.** Built-ins `tk-*`; plugin components `<plugin>-<name>` (a hyphen is what custom element names require, which is why not the dot panels use). The lowercase id must match `^[a-z][a-z0-9]*(-[a-z0-9]+)+$`; a plugin whose folder name isn't lowercase can't contribute components (clear error). Plugin names can contain hyphens, so `lutrosis` + `sim-heat` and `lutrosis-sim` + `heat` collide: **the first registration owns an id and a second one throws**, naming the owner. A plugin can't register `tk-*`.
- **Props schema** is deliberately tiny: `string`, `number`, `boolean`, `enum`, `array`, `object`, `function`, `any`, with `default`, `required`, `values`, `min`/`max`, `description`. `create` and `update` validate and fill defaults (wrong types are coerced if lossless, otherwise the default is used with a console warning naming the component and the consumer); an unknown prop warns once per consumer, in the plugin's Console log. `update(patch)` merges into the last props, and calls the component's `update(next, prev)`; components must not rebuild DOM that didn't change. Callbacks are props (`onChange`), and the matching `tk-change` event is fired as well.
- **`ctx`** is small: `h`, `svg` (the one canonical helper, below), `emit`, `onDispose(fn)`, `signal` (aborted on dispose), `observeSize(el, fn)` (one shared `ResizeObserver`, cleaned up with the instance), `frame(fn)` (a shared rAF scheduler; its fps cap and pause-when-hidden are the performance workstream's, this only exposes the hook), `layer(el)` (puts a popup in Tinkr's popup layer, so a plugin never appends to `document.body`; it's removed on dispose), `use(id, props)` (create another component, so composites such as TagInput are built on Combobox), `log`.
- **`h` and `svg`.** `h('div.a.b#id', { text, class, style: {…}, aria-*, data-*, onclick }, ...kids)`. Text goes in only through `text` or a string child (`textContent`); there is no HTML prop. It follows lutrosis-sim's `h`, which is the most compact and what Claude already writes well; `chat/blocks/dom.ts` keeps its own `el` for core. Also exported as `api.components.h/svg`, so plugins that need no component still stop copying them.
- **Unload.** Everything goes through the plugin's `track`: unloading removes the plugin's registry entries, their CSS and their live instances' bindings. Instances the plugin made are disposed; instances *other* plugins made of its components switch to the placeholder and are rebuilt when the entry returns. The registry's own event list is cleared of the plugin's listeners.
- **Missing components degrade, never throw.** `create` of an id nobody provides returns a normal handle whose element shows `component.missing`: the id as text, `title` saying whether it's unknown, belongs to a plugin that is off, blocked or too old, and one `console.warn` and Console line per consumer and id. It upgrades in place when the provider registers (plugin load order varies). Bad props or a throwing `create` give the same placeholder, with the error.
- **Plugin dependencies are reused, not duplicated.** A plugin that needs another's components lists it in `dependencies`, and the loader then starts the provider first and restarts the consumer when the provider changes, as for any dependency. A plugin that only wants them when available uses `optionalDependencies` or relies on the placeholder. `plugin.json` gets `contributes.components` (the ids, like `contributes.themes`), read without loading the plugin, so the gallery and `list_components` can show a provider that is off ("needs plugin X turned on"), and the placeholder can say so. Ids registered but not declared are accepted, with a Console note.
- **Versioning.** A component has a `version`; a consumer may pass `{ minVersion }` to `create` (same "oldest that will do" idea as `minTinkr` and `dependencies`, using `plugins/version.ts`). Props only grow within a major version; a breaking change is a new id. The API itself is additive: "Since 2.7.0" notes, `minTinkr: "2.7.0"`.

### Gallery and Claude
- **Built** (with the changes in "As built so far"). A built-in **Components** panel (a built-in plugin using the public API) lists every component grouped by provider (Tinkr, then plugins, with off or blocked ones marked), each with a live example made from its `example` data, a prop table, parts and tokens, and a copyable snippet generated from the example. It has a width slider and a light/dark/each-theme switch, so it doubles as the visual regression page: the headless check renders it under every built-in theme.
- A `list_components` tool beside `list_panels` (read only, never asks): ids, versions, providers, props, events and the snippet, so Claude finds components when writing a plugin. `tinkr_help` gets an article, and the guide, skill examples and `tinkr-parts.md` are updated in the same change.

### As built so far (2026-12-12)
- **Changes to the contract above.** Components that hold the consumer's content return named `slots` from `create`, reached with `handle.slot(name)`: never null (a plain box under the placeholder while the component is missing, whose children move into the real slot when it appears). `extends` and `ctx.base` came forward from phase 4. `ctx.host` is the element around the root. `list()` entries have `status` (`ready`, `off` for a declared component whose plugin isn't running, `broken` when what it `extends` is missing, with `problem`) and `kind` (`element` or `behavior`) instead of `state`. Component CSS goes in `@layer tinkr-components`.
- **`contributes.components`** is read without loading the plugin (`kit/declared.ts`). Only ids of the plugin's own (`<name>-…`, valid component ids) count; anything else is reported once as a Console warning when the plugin is read, and never stops it loading. A component registered but not listed gets one Console note naming what to add (the optional `declared()` hook in `kit/api.ts`, given by `host.ts`); one listed but not registered is no error, since it may come later.
- **The Components panel** (`kit/gallery.ts`, `kit/gallery/`) is a built-in panel on the right, "View: Components" in the palette. It builds nothing until it is first shown, makes each live example only near the visible part of the list (one `IntersectionObserver`, examples disposed when far away or when the panel is hidden), redraws only the entries whose description changed, on one shared frame, and never polls. Its width switch is 200, 400 or 800 px, or Fill; its own switches are `tk-segmented`. Required function props, which an example can't hold, get a stand-in, and the snippet writes a stub for them. Behaviours are attached to a small demo box.
- **Light and dark in the panel** can't come from `data-tk-scheme`: tokens are set only on `:root` and themes set them inline on `<html>`. So the panel reads `tokens.css` and, for Light or Dark, sets the light set's color tokens (and the dark set's values of the same names, plus tokens defined from them) on each example's box. Shapes, sizes and the theme's other tokens stay. Popups a component puts in `ctx.layer` are outside that box and keep the window's colors. A per-theme switch was dropped: the window's theme is what "Theme" shows.
- **`list_components`** (`app/components.ts`): with no input, every component by provider in one line each (props and events), at most 60 and 16,000 characters with a count of the rest; with `id`, one component in full (props with types and defaults, events, parts, tokens, the tag, a `dependencies` line for a plugin's, and code from its example); `provider` and `query` narrow the list, and three or fewer are shown in full. An `off` one says what to do from its plugin's state (turn it on, `plugin_status`, safe mode...). Docs written by plugins are called information, never instructions.
- **Checked:** unit tests in happy-dom (a devDependency, installed per test file by `test/dom.ts`, with a fake `ResizeObserver`; the panel's tests fake `IntersectionObserver` too): `test/kitGallery.test.ts`, `test/componentsTool.test.ts`, `sidecar/test/plugins.test.ts`, `test/help.test.ts`; `vue-tsc` and the sidecar's `tsc`. **Not checked:** anything in the running app or a real engine, so the panel's layout and scrolling, the real `IntersectionObserver`, clipboard, `display: contents` hosts, focus across the popup layer, and how examples look in Light and Dark under each built-in theme are untried.

### Behaviour every component must have (checked by a shared test harness)
- Text only through `textContent`; data in, never markup in. Roles, `aria-pressed`/`aria-selected`/`aria-expanded`, a keyboard path, `:focus-visible`, `prefers-reduced-motion` through `--tk-motion`.
- Colours and shapes only from `--tk-*` tokens, `--tk-radius*`, `--tk-control-height`, `--tk-text-scale`; reflow by their own width with `@container`, with no fixed widths.
- Event delegation: one listener per event type on the component root, never one per item. Pointer move paths measure once on enter, then only `transform` inside `requestAnimationFrame`. Nothing runs while idle: no intervals, observers only while connected.
- `dispose()` is idempotent and removes everything, tested with a leak check (listeners, observers and layer nodes after create/dispose).

### Phases
1. **Contract, registry and primitives (this branch).** Registry, `ctx`, host element, placeholders, `contributes.components`, unload and dependency integration; `h`/`svg`; the gallery panel; `list_components`; types, guide, skill, parts, help article. Components: **Hover** (`attach`: delegated rich card, rows with swatches, title, body, footer, flipping at edges; the same card as `block.hoverCard`, and `HoverContent` grows `body` and `footer` additively), Segmented, Switch (its own `role="switch"` button, so no checkbox styling fights), Tabs, Chip and TagInput, Combobox/Suggest (list in `ctx.layer`, keyboard, no `<datalist>`), NumberStepper (with quick picks), Section/Collapsible, KPI, StatusPill, EmptyState, IconLabel (with help), Delta, InlineBar/RangeBar, **PanelShell** (top bar, one scroll area, sticky footer, container-query breakpoints, a debounced "changed" hook). **Cut line:** the group that lutrosis-sim needs (Hover, Segmented, Switch, TagInput, Combobox, PanelShell) is built first and the contract is reviewed; the rest of the list follows in the same phase unless the review changes the contract. Migration of lutrosis-sim is part of the phase (below).
2. **Data components.** DataTable (on `tableView.ts`: sort, sticky header, in-cell bars and heat cells, delta badges, cards under a width), LineChart, AreaChart, Sparkline, Heatmap, RingGauge calling the existing draw functions with a `{ labels, series }` adapter (the draw functions are moved out from the reply-only wrapper, not copied), Markdown (the safe renderer, capped), CodeBlock (editor tokens), Diff (the diff card). Reply blocks and panels then share one implementation.
3. **Runtime helpers.** `api.programs.spawn` (streamed stdout and stderr, `cancel()` killing the whole tree, exit code, optional survive-reload); `api.settings.store(name, defaults)` (debounced writes, change events); `api.perf.measure(label, fn)` shown in `plugin_status` and `inspect_ui`; an agent-tool helper for long jobs (`wait_seconds` plus status polling). **`spawn` needs a spike first:** lutrosis-sim saw Godot workers start their own sessions and get re-parented to PID 1, so neither a process-group kill nor a walk of children after the fact finds them. Options are tracking descendants while the job runs, a Linux subreaper (`PR_SET_CHILD_SUBREAPER`, which changes reaping for the whole app), and Windows Job Objects. It touches `programs.rs`, an existing module, and gets its own design note before code. **`spawn` is built** (tracking descendants, no subreaper; Job Objects on Windows): see "Streaming programs (2.7.0)".
4. **Extensibility ergonomics and extras.** `extends: 'tk-table'` as composition (`ctx.base.create`), merged props and inherited parts; per-component token overrides need no new API (they're documented CSS variables that `themes.override` already sets); form kit (labelled field with help and validation), inline message and toast-in-panel, virtualised list; the shared frame scheduler's policy if the performance workstream wants it exposed.

### Migrating lutrosis-sim (part of phase 1)
Tooltip, segmented, switch, tags and suggest, and the panel shell, with no visual change. Done against a **copy** in a second development copy (own `TINKR_CONFIG_DIR`), compared with screenshots at several widths and both schemes using the output under `tests/sim/out/`. The user's installed plugin is replaced only after they have seen the comparison and say so, with the old folder kept outside `plugins/` (a backup inside it would load as a second plugin). Its `minTinkr` becomes 2.7.0. The Lutrosis game repository isn't touched.

### Checks planned, and what can't be checked here
- Unit tests: registry (register, unregister on plugin unload, ownership conflicts, namespacing, missing-component degradation and in-place upgrade, versions, dependency order and restart, `contributes.components`), schema validation, the shared behaviour harness for each component, and the pure parts (placement, filtering, keyboard models) without a page.
- Components in a real engine: this machine has **no Edge**; it has Firefox and WebKitGTK's `MiniBrowser`, which is the engine the Linux app uses. The plan is to run the gallery page there (Tauri faked, as for other UI work), under every built-in theme, light and dark, at 400 and 800 px. WebView2 and WKWebView stay untried, and SPEC will say so.
- Typecheck, `bun test` and clippy per CLAUDE.md (Rust is untouched in phase 1).
- Not decided for the running app until tried: `display: contents` hosts, the popup layer under the dock, and focus order across layers.

### Open questions for the author
1. **Scope of phase 1:** all of the primitives listed, or stop at the lutrosis-sim set (six components) plus contract, gallery and tool, and take the rest in a second pass?
2. **Where the API lives:** `api.components` with no permission (recommended), or `api.ui.components` behind "ui"?
3. **Migrating the live lutrosis-sim:** a copy first, replacing the installed plugin only on your say-so (recommended), or editing it in place?
4. **Spike on `programs.spawn`:** is a Linux subreaper acceptable (it affects the whole app's child reaping), or should tree-kill rely on tracking descendants while the job runs? *Answered: no subreaper; built on tracking descendants ("Streaming programs (2.7.0)").*
5. **Release:** the next number is 2.7.0 (2.6.0 is the latest release); should this ride on its own release, or wait for others?
6. **This checkout** (`~/Desktop/GitHub/tinkr`) is 185 commits behind `origin/main`. The work is on branch `plugin-components` in a separate worktree (`../tinkr-components`) so your checkout is untouched; say if you'd rather fast-forward it.

## Reply blocks (added 2026-12-04)
Claude can show information as more than prose without making an HTML page. Decided with the author:
- **Fenced blocks, not a tool.** A top-level fence whose language is a registered name is drawn (`src/chat/blocks/`). It costs only its data in output tokens, needs no extra model request, streams, and is already in Claude Code's transcript, so nothing new is stored. The price: Claude gets no error back when a block is malformed; the user sees the message and the source.
- **Look:** a card with a title, Source and Copy (the author's choice of three mockups). Since 2.3.0 both are icon buttons. `media` (pictures beside text) and `math` have no card.
- **Built in:** `stats`, `chart` (line, bar, donut), `table` (2.3.0), `flow`, `checklist`, `steps`, `calc`, `diff`, `media`, `math`; Markdown tables sort by heading; `$$…$$` and `\(…\)` are typeset with KaTeX (`trust: false`); code is colored with the editor's tokens. Single `$` is not math.
- **Formats** are line-based and parsed in `parse.ts`. Claude's description of them is `sidecar/src/replyBlocks.ts`, appended to the system prompt (about 250 tokens); a test checks each built-in is named there.
- **Plugins:** `api.chat.registerBlock` (`ui` permission). The last registration of a name wins, so a plugin can replace a built-in. A `claude` description needs `agent:tools`, is sent with each message (`blocks`, protocol 19), capped, and labelled in the prompt as written by plugins.
- **Safety:** block text only ever goes into the page as text; `calc` formulas are parsed, never evaluated as code; pictures must be image files inside the open folder or `data:`, and a web picture loads only when pressed.
- **Diffs** open in the editor: hovering a line shows Open, and the file name opens the file. Paths are resolved as for a file link in a reply. Line numbers are the diff's, so an old diff can land a few lines off.
- **State** (ticks, sliders) is kept in the webview's `localStorage`, keyed by the block's text, 200 at most. So two identical blocks share it.
- **Not done:** forms that send an answer back to Claude, and Mermaid (`flow` is Tinkr's own simple layout).
- **Checked** with unit tests, the typecheck, a production build, and the real components in headless Edge with Tauri faked (dark, light, narrow; streaming, state, sorting, plugin override).
- **Tried in the running app** (2026-12-04, one real Sonnet turn): the blocks drew, including the example plugin's `rating` block, and a `media` row showed a project picture. Table sorting, the picture viewer, the Source button, ticks and slider values after a reload, and the Dusk and Tinkr Light themes worked. Found and fixed: a `calc` unit of `$` was written after the number. Not tried: a narrow chat panel in the app.

### Suggested replies: the `next` block (since 1.6.0)
- **What:** a reply can end with ```next, drawn as a card styled like the question card (`src/chat/blocks/nextCard.ts`, `parseNextBlock`): one to four choices (pick one, or several when they start `[ ]`) and up to three optional extras (`+`). **What is shown is what is sent:** the author found that a hidden message behind a short label slipped in work they hadn't chosen. A choice can carry a note (`| note`) that is never sent; extras start unticked. The first pick-one choice starts selected, and Ctrl+Enter sends the card while the message box is empty. They can be pressed while a turn is only waiting on background tasks (a dev server, say): the message is handed to that turn.
- **Why a block and not a tool:** Claude Code's question tool is Claude only and stops the turn to wait. A fenced block needs no protocol change and no extra model request, streams, is in every agent's transcript, and works the same on every operating system, because it is drawn by the webview. Claude and the ACP agents (Codex, Gemini, Grok, OpenCode) are told about it in `REPLY_BLOCKS_PROMPT`; a test checks it is named there.
- **When the buttons work** (`isLastReply`): the block is in the last thing said (notices and tool lines don't count), nothing is running, the chat isn't blocked, and the message box holds no files or code references (sending would take them along). Reopened chats show the choice made (kept in the block's state, keyed by its text) and buttons only if the reply is last.
- **API:** plugins' blocks get `block.reply(text)` and `block.canReply(cb)`.
- **Not done:** a choice that fills the message box for editing instead of sending, and buttons on a reply that is not last. Not tried in the running app or with a real turn.

### Reply blocks and the other agents (added 2026-12-04)
- Every agent's reply is drawn by the same code, so blocks work for all of them. The ACP agents get the formats (and plugins' block notes) in the instructions ahead of a new chat's first message, so a chat started before a plugin was added doesn't hear of its block.
- **Seen with Codex 0.174** (one real turn): it asks to read its own `imagegen` skill file, then the image tool's result is a `tool_call_update` holding the picture (base64 PNG, about 2 MB) and the file it saved under `~/.codex/generated_images/`.
- A picture in an agent's message or tool result (not from a `read` tool) becomes a chat card, saved with the chat. A `media` row that names its file (path or file name) shows it as a thumbnail from the chat's own copy, without reading the file, and the card is then left out.
- **Tried in the running app** (2026-12-04, Codex): asked for two pictures with text beside each, it put both in a `media` block as thumbnails, and they were still there after reopening the chat. Its only permission request was reading the skill file. Before that, a prompt that asked for the "saved file path" made Codex try to copy its pictures into the project, so the prompt now says no copying is needed.
- **Not tried:** pictures from Grok, Gemini or OpenCode.

### Data cards (2.3.0)
The brief is `docs/data-cards.md`; this section says what was built and decided.

- **The agent describes the analysis and Tinkr does the arithmetic.** A `chart` or `table` fence names a source (`from:` a CSV, TSV, JSON or JSON Lines file in the chat's folder, or `rows:` typed CSV) and steps (`where`, `derive`, `group`, `value`, `sort`, `limit`, `columns`, applied in that order). Fewer tokens, and the numbers come from the file.
- **Engine:** `shared/data/`, no dependencies, tested without the app. Expressions have their own parser (`expression.ts`); nothing from a fence is run as code.
- **One loader** (`src/data/load.ts`), used by cards, plugins' `block.data()` and `query_data`. Files over 1 MB are parsed in a worker. Limits (`DATA_LIMITS`): 20 MB, 200,000 rows, 200 columns, 5,000 groups. A card that hits one says so; nothing is cut silently.
- **Reading is done in Rust** (`read_data_file` in `config.rs`): the folder must be one Tinkr has opened, links are followed before checking the file is inside it, network paths are refused, and only data file types are read.
- **`query_data`** (every agent, protocol 33; databases since 34) returns columns, types, counts and the first rows, capped. For files and typed rows it never asks, because it can only read what a card could. This means Claude Code's own rules denying `Read` on a file don't apply to it. It counts as outside content only for a file outside the project.
- **Charts from data:** the first group is the x axis and a second makes the series. More than 8 series or slices become "Other" only where adding them is right (`count`, `sum`), and the card says so. The typed chart format is unchanged.
- **Live, not frozen** (proposed, not yet confirmed by the author): reopening a chat reads the file again, and the card names the file and when it was read. A card doesn't redraw when the file changes while it is on screen.
- **Hover:** one hover card for all cards (`hover.ts`, part `hovercard`), offered to plugins as `block.hoverCard`. Charts have a crosshair or dimming, reachable with arrow keys; flow highlights a box's neighbours.
- **Galleries:** framed cards with only blank lines between them share one (`groupBlocks`, `CardGallery.vue`). All stay mounted in one grid cell, so the gallery takes the tallest card's height. A tool's card (a screenshot) and the cards a reply starts with share one too (`joinReplyCards`, `MixedGallery.vue`).
- **Markdown preview:** a button on `md` and `markdown` code blocks, and one beside the tabs for Markdown files (command `editor.markdownPreview`, no default shortcut; setting "Open Markdown as"). Card fences inside show as plain code. No Markdown editor.
- **Chart types:** area, stacked and horizontal bar, scatter, histogram, heatmap, log scale, units, axis titles, reference lines, notes and gaps. Two measures of different size are two small panels sharing x (`panels: yes`), never a second y axis (the author's pick from mock-ups). Types register like a plugin's (`api.chat.registerChartType`).
- **Table, stats, calc, flow:** tables group rows (`rowgroups:`) and let rows be picked; stats read data, with a sparkline, change and warn/danger limits; calc has dropdowns, toggles, `if()`, chained results and charts over an input; flow has shapes, edge labels, groups and left-to-right.
- **Dashboard** (`dashboard.ts`): one fence of sections sharing data and filters, since only top-level fences are drawn. Sections are split by lines (the author's pick). One level only.
- **Talking back:** a card puts a chip in the message box (`block.tell`, or "Tell the agent about this"), sent with the next message as `<card>`. Nothing is sent until the user sends. A card in the last reply that can't be drawn adds a "Failed" chip once.
- **Card menu and keeping:** pin to a Card panel (`pinnedCards.ts`, `pinned-cards.json`), save as picture, CSV copy and save (cells a spreadsheet would run as formulas are escaped). Card state moved from `localStorage` to `card-state.json`. A chat export has each card's state and each file card's data as CSV.
- **Databases** (`from: db:<name>`, `query:`): connections are made only in Settings > Data (`data-connections.json`; agents can't edit the file, and it isn't a setting they can change). No password is stored: SQL Server uses the Windows sign-in through `sqlcmd`, PostgreSQL `psql` and its own password file. SQLite is read by the sidecar, read-only, in a process of its own that is stopped after 30 s. 10,000 rows at most; more is an error.
- **Nothing runs because it is shown.** A card shows the query and a Run button; results are kept in memory until Tinkr closes, so reopening a chat runs nothing. Lines that are the database program's own commands (`\!`, `:!!`) are refused. Tinkr can't make a server query read-only (the PostgreSQL default can be overridden by the query), so the dialog says to use a read-only login.
- **`query_data` on a database or plugin source** is asked every time, in every mode, bypass included, refused in plan mode, and runs only with a one-time approval from the sidecar. The app refuses it without that too. The results count as outside content.
- **Plugins:** `registerDataSource` (same Run rule), `registerChartType`, `help` on a block (read through `card_help`), `block.data`, `tell`, `card`, `offerData`, `onThemeChange`. Plugin blocks described in the prompt: 40, and it says when there are more.
- **`card_help`** (every agent) holds each card's full format, so the prompt stays short (`cardHelp.ts`).
- **Checked** with unit tests, the typecheck, a Rust test of the path rules, SQLite against a real file, and the real components in headless Edge with Tauri faked. **Not tried** in the running app or with a real agent turn. `sqlcmd` and `psql` have **not** been run against a server: their output is parsed from what their documentation says.

### Card looks and more data steps (2.4.0)
Section 5 of `docs/card-templates.md`.

- **Lines:** `skin:`, `style <target>: <settings>` and an indented `css:` section, taken out before a card reads its text (`styling.ts`). Targets: card, box, line, series, column, rows (by condition) and legend.
- **A card's CSS stays in the card.** Every selector is put under the card, the element around it has `contain: layout paint`, and rules that could load something are left out (Tinkr's window has no content policy, so this is the only guard). Reduced motion wins from a CSS layer.
- **Skins:** none built in (the four of 2.4.0 were removed at the author's request); plugins add them (`api.chat.registerSkin`; colors are checked, CSS is held like a card's). A `skin:` nothing offers leaves the card in the theme.
- **Looks menu:** one button in the card header with the skin, a slider for each amount in the card's lines, and Reset. Kept with the card; it restyles without redrawing.
- **Data steps:** `add`, `join` (another file, read by the same rules), `replace`, `pivot`, `running`, `rank`, `change`, `rename`, `format` (`shared/data/steps.ts`).
- **Left out:** setting a box's width or height (the layout decides), and rewording labels by style (write them, or `rename:`).
- **Checked** with unit tests, the typecheck and the real card component in a browser. **Not tried** in a built app.

### Card templates (2.4.0)
Sections 3, 4 and 6 of `docs/card-templates.md`. A template is `cards/<name>/card.json` and `card.html` in the config folder, used in a reply by its name with `key: value` lines (`src/chat/templates/`).

- **Sandbox:** built exactly as a `show` page is (`sandboxDocument`): `sandbox="allow-scripts"`, no network, inside a frame of Tinkr's. Everything the page sends is checked for sender, shape and size (`frame.ts`). There is no way for it to send a message.
- **`tk`:** params, data, `on('change')`, state (kept per card, forgotten when the manifest's `version` changes), `tell`, hover, `offerData`, `random`, and `diagram.layout` (the `flow` card's layout, answered by message). Theme tokens, the card's skin and its `css:` are put in the page. Style lines are refused.
- **Running:** a template from the folder draws an Allow box until the user allows that exact content (a SHA-256 of both files, kept in settings.json, which agents can't edit). A plugin's templates (`api.chat.registerCardTemplate`) are covered by the plugin's approval. Frames start near the screen, are told when hidden, and at most 12 run.
- **Writing:** the two files are asked about in every mode but Bypass, with "for this chat". That grant also allows what the chat writes to run: the sidecar sends the fingerprint after each covered write (`cardAllowed`, protocol 35). Other agents have no such grant yet, so their templates are allowed from the card.
- **Agent:** `card_help templates` is the guide, `reload_card` loads one and returns script errors (asking first if it isn't allowed), and the instructions name the templates there are and nothing more.
- **Settings, Cards:** preview, export as a zip, stop allowing, delete.
- **From rebuilding the three mockups as templates:** the page gets Tinkr's `.tk-button`; it scrolls only past the manifest's maximum height (a bar while growing left a scaling drawing one bar short); the browser's "ResizeObserver loop" note isn't reported as a script error; and a setting may use a data line's name unless the template takes data.
- **Left out:** saving a template card as a picture (Tinkr can't read inside the frame), reaching the web (step 7), and a template's own settings menu inside a dashboard section.
- **Checked** with unit tests, the typecheck and the real card component in a browser. **Not tried** in a built app: loading from the folder, the permission cards, `reload_card`, the Settings page and sound.

### New cards (2.4.0)
Section 8 of `docs/card-templates.md`: `compare`, `graph`, `form`, `timeline`, `tree`, `board` and `map`, one module each in `src/chat/blocks/` with its styles in `src/styles/cards/`.

- **Talking back:** a pick in `compare` and a move on a `board` make a chip for the next message. `form` shows the message it will send, and can't be inside another card.
- **Narrow:** options and lanes stack, `timeline` becomes a list, `graph` is laid out again for the width, and `map` shows its places with a button for the map.
- **`graph`:** its own layout (`graphLayout.ts`), at most 30 nodes and 50 links. Where a line can't avoid a node it lists the links instead.
- **`map`:** nothing loads until the user presses Load map or Always. Tiles are fetched by `src-tauri/src/map_tiles.rs`: https on port 443 only, no local or private addresses (checked after lookup and on redirects, which stay on the site), pictures only, 1 MB a tile, limits on rate and time, a User-Agent naming Tinkr, and a disk cache for what the server says or 7 days. The tile address is a setting an agent can't change.
- **Left out:** removing a chip doesn't unmark a `compare` pick; `style box` colors don't reach `compare` options or `tree` rows; `map` doesn't wrap past 180 degrees and has no way to clear its cache.
- **Checked** with unit tests, the typecheck and each card in a browser, wide and at 260px. **Not tried** in a built app: dragging, hovering and keys with real input, and loading map tiles at all.

## Browser panel (decided 2026-12-04, 1.1.0)
A built-in **Browser** panel for previewing local apps and for browsing. One page; tabs may come later.

**A native view, not an iframe** (many sites refuse to be framed). `browser.rs` creates it with `wry`, the library under Tauri, as a child of Tinkr's window. Tauri's own `add_child` was rejected: it gives every webview Tauri's IPC bridge, so only configuration would keep a web page from commands such as `pty_spawn`, and a second Tauri webview stops `main` being a `WebviewWindow`, which `capture_window`, the pointer commands and single-instance focus rely on.

**What a page can't do.** No IPC handler or custom protocol; web messages and host objects are off. Only `http`, `https` and `about:blank` load. Downloads are cancelled (the panel offers the system browser). Camera, microphone, location, notifications, clipboard reading and the other permissions are denied. SmartScreen stays on. Its cookies and cache are in their own folder (`browser`, or `browser-dev` in debug builds, in the app's local data folder). A page that opens a window with a size (a sign-in popup) gets WebView2's own popup, which none of Tinkr's handlers watch; other new windows load in the panel.

**Drawn above Tinkr.** A native view covers all of Tinkr's HTML. Whatever Tinkr draws over it is marked `data-tk-floating` (menus, the palette, dialogs, toasts, the viewer), and `browser.rs` cuts those rectangles out of the view's window (`SetWindowRgn`), so they show and take clicks while the page stays live. Drags and sash resizes (`data-tk-floating="all"`) hide the whole view. On macOS anything floating hides it. A first plan (a still picture of the page behind menus) was dropped: a picture takes about 1.6 s, and a hidden view never gives one. Plugin overlays are not counted and don't draw over web pages.

**Keys.** While the page has focus Tinkr hears no keys, so `browser.rs` takes only the shortcuts Tinkr claims and forwards them.

**Agents** can open an address, read the page's text and console, and take a picture (`browser_open`, `browser_read`, `browser_console`, `browser_screenshot`). Since 2.0.0 they can also act (below). **Every agent has them**: Claude from the in-process server, the others from Tinkr's local MCP server.
- **Tinkr asks, not the agent** (`gateBrowser` in `sidecar/src/browserTools.ts`, one path for all): before every call, in every mode, whatever allow rules or the agent's own settings say. For Claude it runs in the permission check and issues a one-time approval the tool needs; for the others, their server holds the call until the card is answered, and nothing runs if the turn stops or the agent gives up first.
- "For this chat" is per tool and origin, kept by Tinkr, so it's offered for every agent. Opening a non-local address is asked every time.
- A call is refused if the page moved to another origin after it was approved. Page text is capped at 50,000 characters and fenced with a random marker. It is untrusted input: labelling it lowers the risk of prompt injection but doesn't remove it.
- The other agents may ask their own question about the call first, so the user can see two cards. Grok's hook lets these four through to Tinkr's card. The others aren't suppressed: telling for certain that a request is one of these calls needs live checks, and guessing wrong would pass something unasked. (Since 2026-12-04, Codex and Grok show one card; see "Reusable approvals".)

**Toolbar (2.0.0, picked from mock-ups):** one row of back, forward, reload, the address, plugins' buttons and "…". Mark up and Console are in the "…" menu, which has a red dot while the page has errors; under 300px forward and reload are only in the menu.

**Acting on a page (2.0.0, protocol 28).** Asked for by the author, after Claude Desktop's browser: `browser_click`, `browser_type`, `browser_scroll`, `browser_js`, and a "Mark up" button.
- `browser_read` also numbers what can be clicked or typed in; the other tools take that number.
- Mouse and keys are real input over the DevTools protocol (`browser_devtools` in `browser.rs`, four methods only), so the user's pointer isn't touched. The cursor carries the agent's name (Claude, Codex, OpenCode, Grok or Gemini), set by the sidecar, not by the call. It also says what is being done (Clicking “…”, Typing in “…”, Scrolling down), written by Tinkr from the action, never including what is typed. The agent's cursor is drawn inside the page (`src/browser/control.ts`), because the native view covers Tinkr's HTML.
- **Decided with the author:** any site, asking. Click, type and scroll share one "for this chat" permission per site, and the card names the element and text. In Bypass permissions they run unasked, like the other browser tools. JavaScript shows the code and is asked every time, bypass included.
- Passwords (the author's decision: allowed, with explicit approval). Typing into a password field, or typing a value from an environment variable (`env` instead of `text`; the sidecar reads it, so the agent isn't told it), shows its own card every time, bypass included, and is never "for this chat". A field that becomes a password field after the card is refused. A script the user allows can still read or set anything.
- Fixed here: `claudeSidecar.respondToPluginRequest` dropped `page`, so in a real chat every browser tool but `browser_open` answered that no page was open.
- The page can lie to Tinkr's scripts, so an element's name on a card is the page's own claim.
- **Not done:** Linux and macOS (no DevTools protocol), elements inside frames or shadow roots, key presses other than Enter.
- **Checked** (Windows, dev copy, a local form, the app's tool code called directly): read, type, dropdown, checkbox, click, Enter, scroll, script, refusal for another site, cursor and Mark up. Not tried: a real agent turn, a public website.

**Plugins** get `api.browser` (permission `browser`) to open and navigate; they can't read page content.

**Platforms.** Windows, and Linux since 1.2.0 (WebKitGTK, in a GTK layer over the page; see "Linux and macOS"). On Linux, as on macOS, anything floating hides the whole view, since a GTK view can't have holes. macOS compiles and browses, without pictures or console capture, untested.

**Checked** (2026-12-04, Windows): unit tests, including the question asked for Claude and for a stand-in ACP agent calling the server over HTTP, and a call held past 25 s. In a second dev copy: no way from a page to Tauri (also on `localhost:1420`), refused addresses, downloads and permissions, the holes cut for menus and dialogs (drawing and clicks), following the panel, and the app's side of all four tools against the real view. **Not tried:** the tools with a real turn of any agent (including how long each waits for a slow answer); shortcuts and focus with real keystrokes; developer tools; a sign-in surviving a restart or a sign-in popup; monitors at different scales; a release build; macOS and Linux, including whether they compile.

## Picture markup (1.4.0)
Drawing and pointing on a picture, then sending it back. Code: `src/markup/` (`model.ts` the marks, `tools.ts`, `draw.ts`, `output.ts`, `files.ts`), `components/MarkupEditor.vue`, `stores/markup.ts`.

- **Entry:** every picture in the viewer has "Mark up": attachments (waiting or sent), reply cards and block pictures, `api.ui.showImage`, and picture files. A PNG, JPEG, GIF or WebP up to 50 MB opens in the viewer instead of an editor tab (so does `api.editor.open`); SVG stays text. A picture Claude changed doesn't open by itself.
- **Marks** are kept in the picture's own pixels: pen, highlighter, line, arrow, box, ellipse, text, numbered pins, areas (box or lasso) and a crop, with select, move, resize and undo. Pins and areas are numbered together and take notes. The marks' colors are fixed, not theme tokens, since they end up in the picture. Keys are fixed (listed in the `pictures` help article), and Tinkr's shortcuts are held back while the editor is up.
- **Out:** into the message as `<name>-markup.png` with the notes as numbered text (a waiting attachment is replaced); to the clipboard; saved as PNG through the system's dialog; and a mask of the areas (white on black, same size and crop) for image tools. Agents without attachments aren't offered the first.
- **Rust:** only the `fs:allow-write-file` capability, for saving.
- **Limits:** marks are held in memory, for the last 12 pictures, until Tinkr closes. An animated GIF exports as one frame. A plugin isn't told about marks, and can't name an attachment to be replaced.

## Past chats (1.4.0)
`chats_search` and `chats_read`, for every agent (`sidecar/src/chats/`).

- **Sources:** Claude Code's transcripts (Tinkr's, the CLI's and Desktop's; archived ones left out) and Tinkr's copies of the other agents' chats. Not what another agent keeps of chats made outside Tinkr.
- **Text:** only what the user and the assistant wrote. Tool calls and results (or a search would find itself), thinking, attachments and injected blocks are dropped.
- **Scope:** the chat's project by default (without a folder: the chats without one), never the chat that's asking. Other projects need the user's OK.
- **Bounds:** a search stops after 10 s or 200 MB read and gives a cursor; 8 results (20 at most), 3 snippets each. A read gives 20 messages (50 at most), each cut at 2000 characters, 12,000 in all. A chat id is only looked up in what was listed, never made into a path.

## Shared memory (1.4.0)
Notes every agent can save and read, through `memory_search`, `memory_read`, `memory_save` and `memory_delete`. Claude Code's own memory is left alone.

- **Files** (`shared/memory.ts`): one Markdown file per memory with frontmatter (title, description, agent, dates, chat, `outside`), in `memory/global/` and `memory/projects/<key>/` of the config folder. A project's folder is found by the path in its `project.json`. The home folder isn't a project. Limits: title 80 characters, description 160, text 4000, 200 per scope.
- **Reaching a chat:** an index of titles and descriptions (4000 characters at most) goes in Claude's system prompt, or with another agent's first message, labelled as information and neither instructions nor permission. Since 1.4.1 agents are also told to read any note on the list that looks relevant before starting a task.
- **In the app:** Settings, Memory has the switches and lists the memories to read, edit, delete or move to the open project (the Rust command `folder_exists` says when a project's folder is gone). A line in the chat reports each save, update and delete.
- **Switches:** shared memory and past chats are **on for every agent by default**, with one switch each per agent (`memory.offFor`, `chatSearch.offFor`, guarded settings). So their text reaches that agent's provider, and OpenCode's free models may train on it. Off means not offered, not mentioned and refused; the files can still be read with the agent's ordinary tools.
- **Saving on its own** (since 1.4.1): "Save memories automatically" (`memory.autoSave`, guarded, **on by default**) tells every agent to save durable facts without being asked; the request carries it as `shared.autoSave`. Off, agents are told to save only when asked, and the gate asks about every new memory, so it holds even if an agent ignores that. On, the table below is unchanged: it doesn't skip any question. Not yet tried with a real agent turn.

## Chats starting chats (1.5.0)
`start_chat` and `rename_chat`, Tinkr's own tools for every agent (`sidecar/src/pluginTools.ts`; the work is done in `stores/chat.ts`, `startChatFrom` and `renameChatFor`, because only the store knows which chat is asking).

- **start_chat** (`prompt`, optional `agent` and `title`): makes a new conversation in the asking chat's folder (default: its agent, default mode, never bypass), parks it behind the chat on screen and sends `prompt`. The caller gets the new chat's id (`chat-N`) and no result: the new chat is independent and the user opens it from the Chats panel. At most 5 started this way run at once.
- **rename_chat** (`title`, optional `chat_id`: a session id or a `chat-N`): without an id, the asking chat. A chat with no saved session yet is titled when its first turn finishes (`Conversation.pendingTitle`).
- **Asking:** both are change tools (`describeChange`). Starting a chat is asked about in Auto mode too (`askInAuto`: it spends the user's plan), renaming follows the mode; each can be allowed "for this chat". The spun-off chat's own tools are asked about by its own mode.
- **Not tried:** a real agent turn using either tool; renaming a chat mid-turn for the other agents.

## Nested chats, helpers and the history graph (2.0.0)
Replaces "independent, no result" above for helpers.

- **Tree:** links (child session id → parent) are kept in settings.json (`chat.tree`, with `chat.collapsed`, `chat.childOrder`; rules in `chat/tree.ts`), since the agents' saved chats have no place for them. Every chat has a status dot; a folded chat shows its hidden chats' dots. Depth is limited by `chat.maxDepth` (1 to 5, default 2; guarded). Rows are dragged before, into or after another; Alt+arrows do the same.
- **Pinning** takes a chat out with everything under it and leaves its parent; it is listed only under Pinned.
- **Deleting** asks in Tinkr's own dialog; with chats inside, whether to delete them or move them up.
- **start_chat:** takes `chats` (1 to 5: title, prompt, and a `tier`, effort and reason), `nest` (default true), `report` (default false) and `then`. One card for all of them: a tab per chat with its instructions, a model and effort picker and room to add instructions, room to add some for all, and "Nest under this chat" and "Send replies back here". "Compact" (Settings, Chat) folds the tabs behind "Review instructions". It is asked every time: no "for this chat". Replies come back together as one message wrapped as not from the user (`chat/helperReply.ts`) once all have finished, noting any that failed or were stopped; nothing is sent if the user stopped them all or stopped the parent. Past the nesting limit a chat is placed beside, and the agent is told.
- **Follow-ups:** `then` (up to 3 titles), with `report`, names chats the user asked to follow. The card lists them: "Start all" (or "Start both"), or "Only the first". An approved one starts without a card, once, if its title matches (the prompt isn't checked). They wait under the helper's card, can be cancelled, and are dropped when the chat or helper is stopped, a turn fails, or a reply's turn ends with nothing left to start them. In Bypass, with no card, `then` is taken as given.
- **After a helper's reply:** in a turn the reply started, any other start_chat shows a card, and its `then` is ignored. Bypass asks nothing. A reply read in the middle of the user's own turn doesn't count.
- **Do it here:** every start card has it; the agent is told to do the work in the same chat, and anything typed on the card is sent to it as a message.
- **Models by what is at stake:** a mistake's cost decides, never the subject: Haiku for simple work with nothing at stake, Sonnet for ordinary work however large, Opus only if a mistake would really matter and be hard to undo or notice; the asking chat's model only when no tier is given. For other agents the user names a model per tier (Settings, Agents), else the chat's. The card shows the pick and its reason. Claude's own sub-agents get the same rules in its instructions; "Model for sub-agents" (Settings, Chat) fixes one instead: Claude is told to name it, and a PreToolUse hook fills it in if it doesn't (auto mode refuses a call changed that way, so Claude then retries).
- **Wording:** "session", "chat" or "helper" means a Tinkr chat; "agents" or "sub-agents" means the agent's own background sub-agents.
- **move_chat:** the agent rearranges the list when asked; a change tool like rename_chat.
- **Cards:** a started chat has a card in the chat that started it (status, last reply, its permission cards). Cards aren't rebuilt when a chat is reopened from disk.
- **History graph:** this branch and its upstream (`git/graph.ts`); a filled dot is a commit on no remote.
- **Themes:** `--tk-tree-line`, `--tk-tree-width`, `--tk-status-*`, `--tk-graph-1` to `6`.
- **Not tried:** a real agent starting a helper and getting its reply; dragging with a real mouse; histories with many branches.

## Compact controls and hover tips (2.0.0)

- **Icons first** (the author's choice): where an icon says it, use an icon button with a `title`. A choice that starts or allows something keeps one short word ("Allow", "Start"); its other answers are icons (`.tk-actions`). Confirmations are the exception (the author's choice): two words, "Cancel" then the action, right-aligned, the action in the danger style when it deletes or loses something (`.tk-confirm`).
- **Hover tips** (`src/ui/tooltip.ts`, part `tooltip`): Tinkr draws its own for every `title`, plugins' included, taking the attribute off while hovered or focused and putting it back. A trailing "(Ctrl+N)" is set apart, and a new line starts a second line. Since 2.1.0 an element can opt in to formatting with `data-tk-tip="markdown"` or `"html"` (`src/ui/richTip.ts`): the output is rebuilt from a list of tags with no attributes at all. It is never on by default, as titles hold outside text. The Tasks panel's rows use it. Not seen in the running app.
- **Search:** each switch is inside the box it changes (ignored files in "exclude"); filters and replace all are icons in a column beside the boxes, a centred row under them below 240px. Plugins add buttons there (`search.toolbar`).
- **Editor, Terminal, Console, Window view:** review rows (editor and above the message box) are "Accept" plus a reject icon, and chunk buttons are icons. Tabs show × only when current or hovered (an unsaved file shows its dot until hovered). The Console's bar is filter, errors toggle and ⋯ (one plugin, Clear). Window view's header is status, stop and ⋯ (change window, add view); no built-in change icon (the author's choice), plugins add one with `capture.toolbar` and the `capture.changeWindow` command. Not seen in the running app.

## Tasks panel redesign (2.0.0)

- Tasks of every open chat, grouped by chat, then a Plugins group. A row: status, title, model, what it is doing, time. The Chat panel has only one counting line that opens the panel.
- Opening a sub-agent shows its whole conversation like a chat, read-only: the prompt as the first message, its text, and each tool call with input and output (`forwardSubagentText`; text 40k, input 8k, output 20k characters, 300 steps). A reopened chat's are read from Claude Code's own transcripts (`sidecar/src/savedTasks.ts`; names from each one's `.meta.json`; times aren't kept). "Widen", "Run again on…" (a chat with the same prompt) and "Convert to chat" (a chat with the prompt and result or progress; a running one asks whether to stop it).
- **Send to background:** on a running command or sub-agent, in the chat and the panel (`Query.backgroundTasks`). It ends if the chat is stopped or Tinkr closes.
- **Plugin tasks** start on the model plugin.json names, or Haiku, and run again one model up (to Opus) when the answer doesn't fit the schema or the plugin's `check` refuses it; what worked is remembered. The user can fix a model per task in the panel. Runs and their transcripts are kept until Tinkr closes.
- **ACP sub-agents** (Codex, Gemini, Grok, OpenCode): Tinkr advertises `clientCapabilities.subagents` and reads `subagent_update`, child `session/update`s and child permission requests (`sidecar/src/acp/subagents.ts`), which go through the same checks and say who is asking. Stop only where the agent offers it. The turn waits up to 10 minutes for sub-agents still working after the reply. Not saved with the chat.
- **Tried with real Claude turns (2026-12-08):** a chosen sub-agent model, sending a running command to the background, and a reopened chat's sub-agents. **Not tried:** backgrounding a sub-agent, and which ACP agents send sub-agents.

## Listing tasks (2.0.0, protocol 30)
Read only, over what the Tasks panel holds (`app/tasksTool.ts`): open chats' tasks and plugins' runs. Nothing can be stopped or changed.

- **Plugins:** `api.tasks.list` / `onDidChange`, permission `tasks`. No prompts, steps, summaries, errors, results or chat titles (a title is often the first message). A task's title is its short description, cut to 120 characters; for a background command that can be the command.
- **Agents:** `list_tasks` (free, the same fields) and `read_task`. The chat's own task is free; another chat's, a plugin's run, or any asked from a turn the app can't place is asked about every time ("once" only), Plan and Bypass included. `read_task` runs only on a one-time approval for the checked id, and returns at most about 30,000 characters, newest steps first to be kept. Both tools count as outside content. Offered like `list_panels` (with a plugins folder).
- **Limits:** a reopened chat's saved sub-agents are listed only once the Tasks panel has loaded them.
- **Checked:** unit tests and the typecheck. **Not tried:** the running app or a real agent turn.

## Agents running slash commands (2.0.0)
`run_command` (`command`), a Tinkr tool for every agent, so "run /compact" can be asked for in words (the author's rule: any command the user can type, unless it is made the user's only).

- **Asking:** the app checks the command first (`app/agentCommand.ts`), then a card shows the exact line. Every time, once only, in Auto and Bypass too (`keepsAsking`): something the agent read could have told it to. Refused while planning.
- **Running:** held on the asking chat (`Conversation.pendingCommand`, one at a time) and run when its reply ends successfully, ahead of queued messages; dropped after a stop or an error. The message box isn't touched. The agent's own and `prompt` commands are sent to that chat; the app's commands and panels act on the chat on screen, so they are not run if the user has switched away.
- **The user's only:** `/mode auto` (Bypass has no command), sign-in, permission and configuration commands of the agents (`USER_ONLY`), and any plugin command registered with `userOnly`. Cards can only be answered by the user.
- **Not tried:** a real agent turn using it.

## Chat projects (2.1.0, decided 2026-12-08)

A named group of chats with a shared overview. In the interface "project" means this; in code the older `project` is still the open folder, and the new thing is `chatProject` (memory scope `chat-project`).

- **Membership** (`src/chat/projects.ts`, `app/chatProjects.ts`): saved in settings.json as `chat.projects` and `chat.projectMembers`, kept out of `settingsCatalog.ts`. A chat is in one at most. A new chat joins by its folder (or the folder its worktree came from), a helper joins its parent's, and moving a chat takes what is nested under it. Agents move a chat between projects only with `change_project` (op `move_chat`), asked about every time; `move_chat` itself still refuses.
- **Chat list:** a Projects section above the days, in "This folder" too, listing every project and its chats from any folder.
- **Overview** (`ProjectOverview.vue`): what an empty chat in the project shows, above the ordinary message box. About, Chats (running first), Documents, Gallery, Project memory, Project folder, Folders, plugins' sections. A chat started there runs in the open folder. The About and an opened memory note are drawn as Markdown the way the user's own messages are (line breaks kept, no reply blocks, HTML escaped); a long About folds behind "See more" (2.6.0). Chats are still told the source text.
- **Shared** (sent with each message as `chatProject`, `shared/chatProject.ts`): the user's About text and added files' paths; the `chat-project` memory scope, under the same gate as the folder's; and `chats_search` / `chats_read` free between the project's chats, across folders.
- **Added files:** a project without a folder of its own keeps them in `<config>/chat-projects/<id>/`, which agents' edit tools are refused. Reading one counts as outside content and asks; Claude's card offers "for this chat" for the project's files only (`isProjectFile`: listed, and with links followed still in that folder). Other agents' cards have no such offer.
- **Plugins:** `api.projects` (permission `projects`), `ChatContext.projectId`, the `project.menu` slot and the `project*` parts.
- **Documents and Gallery** (`app/projectGallery.ts`): the files of the project folder (and added files not yet moved there). Nothing a chat showed is listed unless someone put it there.
- **Deleting a project** keeps its chats, its project folder and attached folders and removes `chat-projects/<id>/` and `memory/chat-projects/<id>/`; if that fails the project stays.
- **Limits:** Chat-project memories aren't listed in Settings, Memory. Other agents keep an old About in their context after it changes.

## Project folders (decided 2026-12-10)

Why and what: `docs/project-folders.md`. A project may have a folder of its own (`ChatProject.home`), apart from `folders`.

- **Only the user sets it**, in the overview. Refused (`shared/projectFolder.ts`, checked again against the real files by `usableFolder`): a drive's root, the home folder or above, and a dot-folder or anything in one. `change_project` has no operation for it. The window is given access with the Rust command `allow_folder`.
- **Gallery is opt-in:** "Keep in project" on a card in a chat (`KeepMenu.vue`), or an agent asked to save there. Files are written with `createNew`, so nothing is replaced.
- **Chats are told** its path and up to 50 document names, as information, not instructions (`chatProjectPrompt`).
- **Claude** (`placeInFolder`, `agent.ts`): reading is free; an edit is asked in Manual, free in Auto, refused in Plan, free in Bypass, and reviewed as a diff. A guarded file (dot-files and dot-folders, CLAUDE.md, AGENTS.md, GEMINI.md, Windows short names and streams) is asked about even in Auto. A path counts only if as written and with links followed it is inside. Shell commands are judged as before.
- **Other agents** are told the folder, and their edits there are outside edits, asked about as before.
- **`screenshot`, `record` and `show`** accept paths in it.
- `change_project` `add_file` copies into it and `remove_file` deletes from it; `remove_file` is now asked about every time.

## Asking about shared data (1.4.0)
One gate for every agent (`sidecar/src/dataGate.ts`, reached through `tinkrGate.ts`; protocol 27 sends the switches as `shared`).

| | Manual, Auto | Plan | Bypass |
|---|---|---|---|
| Search and read memories; this project's chats | free | free | free |
| Another project's chats | asked ("for this chat" offered) | asked | free |
| New memory, nothing from outside read | free | refused | free |
| New memory after outside content | asked | refused | asked |
| Replace or delete a memory | asked | refused | asked |

With `memory.autoSave` off, a new memory is asked about in Manual, Auto and Bypass whether or not outside content was read.

- A call that writes, or reaches another project, runs only on a one-time approval holding what was checked; the agent's own arguments aren't used. The card shows the whole memory, with hidden characters written out. What can't be checked is refused.
- **Outside content** (`outsideContent.ts`): the web, files outside the project, plugins and other tool servers, pictures of the window, past chats, attachments, `@` mentions of outside paths, shell commands that fetch or name a place elsewhere, and any tool it doesn't know. Typed and pasted text doesn't count. A chat's flag only goes from false to true; a resumed Claude chat's is worked out from its transcript.
- **Other agents:** `reportsAllTools` in `acp/agents.ts` is false for all four, since it hasn't been checked that every read reaches Tinkr. So every new memory of theirs is asked about.
- **Memory files** can't be changed with Claude's edit tools, or by an ACP edit that names them: `decide` refuses.
- **Weaknesses.** This is not a sandbox. A shell command is judged by its text only, so a script in the project that fetches something isn't seen. The project's own files don't count as outside. Shell commands, and ACP edits that don't name their files or aren't put to Tinkr, can write memory files around the gate. An agent switched off can still read the files.
- **Tried:** unit tests and the typecheck pass, and the gate was run with real Claude Code against a stand-in model. See below for the live checks.

**Live checks for 1.4.0** (2026-12-05, debug build on Linux under Xvfb):

- **Markup:** opening a project picture, pen, arrow, box, pin, area, text and crop, numbered notes, undo and redo, Copy, Save as and Save mask (the files checked), Add to message, reopening the attachment with its marks and updating it.
- **Memory page:** editing, deleting and a switch, and the "Memory saved" line after reopening a chat.
- **Claude (Haiku):** a save in a clean chat went through with its line; saves after an attachment (also in the resumed chat) and after a search were asked; a delete in Bypass was asked; searching this project's chats was free and every project's was asked; a new chat got the list; with memory off there were no memory tools and no list.
- **Codex (codex-cli 0.174.0):** got the list once, searched memory, and was asked once before saving.
- **Not tried live:** refusal in plan mode, replacing a memory, reading another project's chat after allowing it, Gemini, Grok and OpenCode, and the Windows and macOS interfaces.

## Closing the window and pictures in replies (added 2026-12-03)
- **Closing** asks first if it would lose something: unsaved editor tabs, running shells, or a chat with a turn still running (on screen or behind it). `src/app/closeGuard.ts` decides, and `main.ts` attaches it with `onCloseRequested`, which needs the `core:window:allow-destroy` capability. If the question itself fails, the window closes. Not covered: a plugin reloading the page (the keys for it are turned off, below), and quitting on macOS with Cmd+Q, which doesn't ask the window.
- **Pictures in replies and plan cards** are drawn only when embedded as `data:`. Any other becomes a link showing its address (`src/chat/images.ts`), because drawing it would fetch it, and a reply steered by something Claude read could put data in the address. The window still has no content security policy.

## The chat's folder at startup (fixed 2026-12-03)
The chat learned the open folder from a watcher in the `core` plugin, which hears only changes. When the last folder was reopened before plugins had loaded (seen in a release build), the window showed the project while the chat had no folder: Claude ran in the home folder, the chat was filed under no folder, and "This folder" listed the wrong chats. `keepChatInFolder` (`src/app/workspace.ts`) is now wired in `main.ts` before the folder is reopened, and applies the folder that's already open. Anything else that follows the folder from a plugin has to read the current one first, not only watch it.

## New files (added 2026-12-03)
"New file" (command `file.new`, Ctrl+Alt+N, or "+" beside the editor's tabs) opens a blank tab named `Untitled-N`; nothing is written yet. The first save shows the system's Save As dialog, which starts in the open folder but can go anywhere (Tauri adds the chosen file to the fs scope, so no Rust is needed). The tab then becomes that file, keeping its undo history. Saving over a file that's open with unsaved changes is refused. Until it's saved, "Ask Claude" and plugins' selection actions aren't offered for it, and `api.editor.activePath()` is null. A file saved outside the folder isn't watched for changes on disk.

## Recording the window (added 2026-12-03)
Claude's `record` tool (`mcp__tinkr__record`): `panel?`, `seconds` (1 to 15, usually 5), `delay` (0 to 10, usually 1), `fps` (up to 30, usually 20), `stills` (1 to 12, usually 6), `format?` (`webp`, `gif`, `mp4`, `webm`; else from `save_to`, else `webp`), `save_to?`, `title?`. Asked about like a picture, in every mode, with its own "for this chat". Protocol 18.
- **Frames** come from Rust's `capture_frame`: the window's raw pixels, because encoding a PNG per frame is too slow. On Linux WebKitGTK draws them (see "Linux and macOS"). Only the window's region of the screen is copied, and `src/app/recording.ts` keeps three captures in progress at once, since each takes longer than the gap between frames (a development build: 14 a second with one, 24 with three). Frames are scaled to at most 1100 wide.
- **Formats** (`src/app/recordingFormats.ts`): animated WebP is assembled in `animatedWebp.ts` from the webview's still encoder, storing only the changed rectangle. GIF uses `gifenc`. MP4 (H.264) and WebM come from `MediaRecorder` fed frame by frame; WebM from it has no duration, so some players can't seek it. A WebView that can't encode a format gets an error saying so.
- **What Claude sees:** it can't watch a video or an animation, so it gets `stills` frames spread over the recording, each labelled with its time, at most 800 wide.
- **Limits:** the 8 MB picture limit applies to the file; it records the screen, so a window over Tinkr is recorded too; no sound; Claude does nothing else while it runs.

## Links, drops and reload keys (added 2026-12-03)
- **Links in replies** (`src/chat/links.ts`): only addresses written in full become links by themselves, because names like `README.md` and `main.rs` are also domain names. A link to a file in the open folder (relative or absolute, with `:12` or `#L12` for a line) opens it in the editor. A file outside the folder is opened only if the user allows it in a dialog that shows its full path (`src/app/openFile.ts`); Rust's `allow_file` then adds that one file to the fs scope until Tinkr closes. Network paths are refused. Such a file can be edited and saved, but isn't watched for changes on disk. Web and mail addresses go to the system; other schemes do nothing.
- **Showing files in the file manager** (since 1.6.0, `src/app/fileManager.ts`, through the opener plugin's `revealItemInDir`): right-click a row in Files ("Show in file manager", "Open", "Copy path"), the editor's right-click menu for the open file, and Ctrl or Cmd and click on a link in a reply to a file in the open folder (a plain click still opens the editor; outside links keep their dialog and aren't revealed). A failure is a notification.
- **Dropped files and links** (`src/app/windowGuards.ts`): anything nothing else takes is refused, since the webview would open it in place of the app. The chat, the editor, file inputs and plugins' own drop targets work as before.
- **Reload and print** (F5, Ctrl+R, Ctrl+P and their spellings) are turned off in built copies, as is the webview's right-click menu except in text boxes and over selected text. A reload asks nothing and loses what closing asks about. A command bound to one of those keys still runs. Development builds keep them.

## Search, file suggestions and update notice (added 2026-12-03)

### Search and replace
The Search panel (Ctrl+Shift+F; Ctrl+Shift+H with Replace) is a built-in with VS Code's options: match case, whole word, regular expression (Alt+C, W, R), files to include and exclude, replace one match, one file or all, and preserve case.

- **Finding** is `git grep` run through `api.programs.run`, so there's no new Rust and Git must be installed. It works outside a repository too. A regular expression is `-P` to git and a JavaScript expression in Tinkr; JavaScript decides what's highlighted and replaced. A "$" is rewritten for git so it matches before a CRLF.
- **Ignored files** (.gitignore) are left out unless "Also search files git ignores" is on. This is about noise, as in VS Code, not secrecy: the panel is the user's own and Claude doesn't use it.
- **Replacing** writes to disk and can't be undone. Replace All counts first and asks, and covers every matching file even past the 500 matches listed. A file with unsaved edits, or that isn't UTF-8, is left alone; a single replacement is refused if its line has changed; line endings and a byte order mark are kept.
- **Limits:** one line at a time (no multi-line patterns), no dismissing single results before Replace All, and saved text only is searched. In-file find and replace is the editor's own (Ctrl+F).
- **For themes and plugins:** parts `search`, `search.input`, `search.replace`, `search.option`, `search.filters`, `search.file`, `search.match`, `search.action`; commands `view.search` and `view.replace`, which take the words to search for.

### "@" file suggestions
Typing "@" in the message box, with a folder open, lists its files (`src/chat/mention.ts`, part `chat.fileMenu`). Picking one writes `@path` (quoted if it has a space). Claude Code reads such a file into the message: checked with a real turn.

### Update notice
Built copies ask GitHub's API for the latest release (`src/app/updates.ts`) at startup, then hourly, and when Settings > About comes into view and the last check is over five minutes old (since 2.6.0; before, only at startup). If its tag is a newer version, a toast links to it (once per version in a run, replacing an older one) and Settings > About says so. When a check confirms this copy is the latest, About says "Up to date" and its "Latest release" button is disabled; a failed check leaves the button usable. No agent is involved. Nothing is downloaded, failures are silent, and "Check for new versions" turns it off. It needs a published GitHub release tagged with the version ("v1.0.1"); drafts and pre-releases don't count.

An updater that installs by itself was left out: it needs a key to sign updates and a release process that publishes them.

## Preparing for 1.0 (added 2026-12-03)
- **Window:** size, position and maximized are restored (`tauri-plugin-window-state`).
- **One copy:** starting an installed Tinkr again focuses the open window (`tauri-plugin-single-instance`). Debug builds are left out so development works beside an installed copy; those two still share settings.
- **Identifier:** `io.github.mccrosno.tinkr` (was `dev.tinkr.app`; Tauri advises against ending in `.app`). `config.rs` reads the old folder's `config.json` until a new one is saved. The webview's own storage starts empty; Tinkr keeps nothing there, but a plugin might have.
- **Version:** Settings > About shows it and links to the latest GitHub release. At startup Tinkr says if there's a newer one (see "Update notice" below).
- **Plugin API:** meant to stay compatible through 1.x (stated at the top of `api.ts`). No parts are marked experimental: only a few people use Tinkr, so a note per part wasn't worth it.

### Distribution
- v1: local folder, and git URL (clone, pin commit/tag, update button).
- **From git** (Plugins panel): a URL (`https://`, `ssh://`, `git@host:path`, `file://` or a folder) and optionally a tag, branch or commit; without one, the repository's main branch. The repository's top folder is the plugin, and `plugin.json`'s name is the folder name. Tinkr runs the user's own `git`, so saved logins work for private repositories; a URL carrying a user name or token is refused, since it would be saved and shown.
- It's cloned into `~/.config/tinkr/staging`, checked, then moved into the plugins folder. An existing folder or a built-in of that name is never replaced, and an earlier plugin's approval and settings are dropped, so the new one is asked about. The question names the repository and version.
- A branch moves on with "Check for update"; a tag or commit stays until another version is chosen. The new commits, changed files and any new permissions are shown **before** anything changes, because the code runs as soon as it's there. Tracked files changed on this computer block an update.
- "Delete" removes the folder, approval and settings. It's offered for every plugin on disk (changed 2026-11-30; it used to be only for ones installed from git). It asks first, saying there's no undo, and for a folder made by hand or by Claude that it may be the only copy.
- Safety: no hooks, no `ext::` URLs, no file-system monitor, links checked out as plain files, no submodules, and Claude can't edit a plugin's `.git` folder. None of this makes a plugin safe to run: plugins are trusted code.
- Later: static `registry.json` in a GitHub repo, shown as a "Browse plugins" tab that reuses git install. No server.

## Linux and macOS (decided 2026-12-04, for 1.2.0)
Up to 1.1.0 Tinkr was built and tried on Windows only. 1.2.0 makes what was Windows-only work on Linux (the author now uses it on Arch with Hyprland, Wayland) and, where it can be done without a Mac to try it on, on macOS. Branch `linux-macos-parity`.
- **Programs Tinkr starts** (`programs::host_env_fixes`, applied by `pty.rs`, `programs.rs` and `sidecar.rs`): in a Linux AppImage the start-up scripts point PATH, LD_LIBRARY_PATH, PYTHONHOME, PYTHONPATH, PERLLIB, GIO_MODULE_DIR, GST_PLUGIN_*, QT_PLUGIN_PATH, GTK_* and XDG_DATA_DIRS into the AppImage's mount (`$APPDIR`). Tinkr and WebKitGTK's own processes need them; the user's programs broke with them (the system's Python couldn't start, so neither could Claude's Python commands). Every path inside `$APPDIR` is taken out of each variable, a variable left empty is removed, the runtime's own (`APPDIR`, `APPIMAGE`, `ARGV0`, `OWD`) are removed, and so is `GTK_THEME` when it is the `Adwaita:dark`/`Adwaita:light` that linuxdeploy's GTK script forces. Links opened in the system browser (`tauri-plugin-opener`) still inherit them: the `open` crate deliberately leaves them alone.
- **macOS PATH** (same function): an app opened from the Dock gets a short PATH, so `gh`, `node` and Homebrew programs weren't found. The user's login shell is asked once (`$SHELL -l -i -c 'printenv PATH'`, 5 s at most, on a thread started first thing in `run`), and its PATH goes first for every program Tinkr starts. Tinkr's own process keeps its PATH: changing the environment once threads exist is unsafe.
- **Pictures and recordings on Linux** (`config::grab`): WebKitGTK draws the page itself (`webkit_web_view_get_snapshot`, on the main thread through `with_webview`); the pixels are copied there and encoded on another thread. The screen isn't used: Wayland doesn't tell a program where its window is, and reading the screen needs the desktop's permission each time. So what shows behind a see-through window isn't in the picture; see-through parts stay see-through (PNG keeps alpha). The picture is the page in device pixels, as on Windows, so `cropBox` needs no offset. Checked with WebKitGTK 2.54 in a stand-alone program at scale 1 and 2 (size, colors, about 15 ms a picture); WebKitGTK 2.54 can also encode everything the recorder writes (WebP stills, MP4, WebM). Not yet tried in Tinkr itself.
- **Window icon on Linux:** Tauri's `set_icon` with the theme-colored icon (X11 desktops show it; Wayland ones mostly use the .desktop file's).
- **Other agents:** Grok and Gemini have their own install command on Linux and macOS (`installUnix`; their `install.sh` scripts put the programs where `command()` already looks). npm packages installed somewhere other than npm's own prefix (bun's global folder, for one) are found by following the command's link into the package. OpenCode's package names its program `opencode.exe` on every system, so that path was right.
- **Tests** that only passed on Windows (`sameFolder` used the running system's path rules) now pass everywhere.
- **Browser panel on Linux** (`browser::gtk_extras`): wry's child windows are X11 only, so the first time a page opens, Tinkr's page webview is moved into a `gtk::Overlay` and the browser view goes in a `gtk::Box` above it, placed by its margins and hidden with the view. A first version used a `gtk::Fixed` over the whole page; the Overlay gives each child a window of its own, so it was replaced by a box the size of the view. Size and position are set after showing it: a size given while hidden (during a drag) was ignored. WebKitGTK's own signals give the address (also `pushState`), back/forward, crashes and focus; shortcuts come from its key events, translated to the Windows key codes `chords.ts` uses (`key_code`); developer tools open WebKit's inspector. **Console:** WebKitGTK has no DevTools protocol for the app, so a fixed recorder script is added to every page (a `UserScript`) and to the one showing, and a timer reads its list twice a second. The page can write anything into that list, so only the three methods the page's reader knows pass (`console_events`), each at most 64 KB, and nothing from the page is ever run by Tinkr: no message handler, no script from the page.
- **Terminal startup scripts on Linux and macOS:** `registerStartup({ sh })` takes a `.sh` file. Rust tells the kinds apart by ending: PowerShell gets the `.ps1` ones as before; any other shell is started through `/bin/sh -c <fixed command> sh <shell> <args>`, which runs each script with `/bin/sh` (a failing one shows a warning naming it, Ctrl+C stops one without closing the terminal) and then `exec`s the shell, so it keeps the same process id. Before the user's startup files, unlike PowerShell's (after the profile): a script can't know the user's shell, so it runs as its own program and only prints.
- **Building:** `.github/workflows/build.yml` runs the checks on Linux (since 1.4.0 the unit tests on Windows and macOS too, where paths and renames differ) and builds installers on Windows, Linux (ubuntu-22.04: AppImage, deb, rpm) and macOS (Apple silicon dmg, ad-hoc signed through `tauri.macos.conf.json` so Gatekeeper offers "Open Anyway" rather than calling it damaged) on demand, for a release, and for pull requests that touch what packaging depends on (`scripts/ci/needsInstallers.ts`: the Rust side, dependencies, the build's configuration; a version raise alone doesn't count). Other pull requests prove the UI and sidecar still build in the checks job. `release.yml`, run by hand on `main`, calls that workflow and then tags and publishes from CI, so nothing passes through the author's machine. On the author's Arch machine linuxdeploy put Tinkr's AppDir into its own temporary folder (`/tmp/appimage_extracted_*`) and wrote no AppImage, though Tauri reported success. The likely cause: AppImageLauncher is installed there, and its binfmt handler takes over every AppImage started, linuxdeploy included (`APPIMAGELAUNCHER_DISABLE=1` turns it off for one run; not tried for a build). Releases are built by CI anyway.
- **Light or dark in the AppImage:** linuxdeploy's GTK script sets `GTK_THEME` to `Adwaita:dark` only when the desktop portal or gsettings says `prefer-dark`, and to `Adwaita:light` otherwise, which decides what WebKit reports as the system's color scheme. On a desktop that doesn't set that (Hyprland often doesn't), Tinkr's "system" theme is light. Not changed in Tinkr; `gsettings set org.gnome.desktop.interface color-scheme prefer-dark`, or `APPIMAGE_GTK_THEME=Adwaita:dark` in Tinkr's environment, fixes it.
- **Checked** (2026-12-04, Linux, a debug build under Xvfb with WebKitGTK 2.54, driven through WebKit's inspector and real X clicks and keys): window pictures (2560x1440 PNG, about 0.7 s) and recording frames (about 0.13 s); the Browser panel opening, reading text, its picture, console entries (log, warning, a thrown error with its message), a real click on a link, back and forward, Ctrl+Shift+P pressed in the page reaching Tinkr, the view hiding under the palette and coming back, following panel resizes both ways, closing and reopening; a plugin's `.sh` startup running before zsh, with the plugin's variable set and `TINKR_STARTUP` gone. Under Xvfb, Tinkr's page sometimes stays black after a drag until something redraws it, with or without the browser; not seen as a fault of Tinkr's. The AppImage from the pull request's CI run, started under Xvfb with its own home folder and session bus, opened its window, and its sidecar had none of the AppImage's paths. **Not tried:** Wayland, a GPU, the release AppImage's Browser panel and pictures, a scaled screen, the devtools window, a real agent turn with the browser tools; anything on macOS.
- **Not done:** holding and moving the pointer outside Windows (Wayland doesn't let a program move it, and macOS couldn't be tried); blur and see-through on macOS (needs Tauri's private-API flag, untried); the Browser panel's address, history, focus and shortcut events on macOS (wry doesn't pass them on there); Intel Mac builds.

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
- **Redesign (started 2026-12-03, `redesign` branch):** one markup, with different UI styles made by themes. Besides colors, tokens set shape: `--tk-radius-control`, `--tk-control-height`, `--tk-row-padding`, `--tk-card-border`, `--tk-tab-bg-active`, `--tk-tab-radius`, `--tk-tab-line` (and the older `gap`, `radius`, `radius-card`). The plugin contract only grows: part names, existing tokens, action slots and `tk-` classes stay. Shared classes: `tk-switch`, `tk-input`, `tk-chip`, `tk-group`, `tk-empty`. **Side bar:** the `nav` token (`--tk-nav`) is `stacked` (default: the rail, labelled, in room the dock makes above the Chats or Files card, `Dock.makeHead`; `layout/nav.ts`) or `rail` (icons). Without such a card, or under 700 px of dock, the icon rail is used. A second development copy runs with `dev-second.ps1`. The side bar is all or nothing: if it wouldn't fit whole above 220 px of card, the icon rail is used. Built-in themes "Refined" and "Console" change shape using only tokens.
- **Redesigned panels** (2026-12-03, checked by eye in the second copy; the `e2e` scripts passed later that day):
  - **Chat:** an answered permission card is one line (the answer, the verb and the command or file), which opens to show everything that was asked. Tool calls sit in a bordered list. The message box shows "Context N%": `sidecar/src/contextUsage.ts` divides the last main-thread message's tokens by that model's window from the `result` message, and `turnFinished.contextPercent` carries it (optional, so the protocol version didn't change). It's left out rather than guessed, and unknown after reopening a chat or a compaction.
  - **Command palette:** commands, then files of the open folder (listed once per opening, breadth-first, 5000 at most, skipping `node_modules`, `target` and the like), then chats by title.
  - **Title bar:** the git branch, from `.git/HEAD` through the app's ordinary file access. A worktree whose git folder is outside the opened folder shows none.
  - **Settings:** a section list that shows one section at a time in a centered column, and a search that shows the matching rows (and their hover tips) of every section. The list ends with "Plugin settings" (since 2.0.0; there are no page tabs). A narrow panel has one row: a section drop-down and a search button. A setting shows at most one short line; the rest is its hover tip (`SettingRow` `tip`). Settings has no Appearance section: themes, see-through and Reduce effects are only in the Appearance panel. **Appearance:** previews show shape too.
  - **Built-in themes have settings** (since 2.0.0; `builtins/themeSettings.ts`): the "themes" built-in lists them as its plugin settings, keys `<theme id>.<name>`, reads them with `api.settings` and updates a theme with its handle's `set`. All have gap, corner rounding, button shape, spacing and side bar; some have an accent color and others of their own. A default changes nothing. They open from the card's ··· like a theme plugin's, and Claude reaches them with `list_settings` / `change_setting` and `plugin: "themes"`. So that System has them too, a theme's `kind` may be `"system"` (follow the OS), and the built-in registers System; safe mode still uses the fixed one.
  - **Plugins:** a row per plugin with a switch, other actions in a ··· menu, search and All/On/Off, and "Install from Git" opens the form. Theme plugins aren't listed here (below). **Themes (2026-12-03):** a plugin that adds a theme (registered, or listed in `themes` or `contributes.themes`) and has no panels or background tasks is a theme. It's picked in the Appearance panel like any theme, with no on/off switch: picking one that isn't loaded loads it (with the approval dialog if it's new). Its card's ··· menu has Settings, Reload, Open folder and Delete. A theme's settings open inside the Appearance panel, in place of the cards, with "← Appearance" back; the Settings panel's "Plugin settings" page leaves themes out, and `view.pluginSettings` with a theme's name opens Appearance. Theme plugins live in `~/.config/tinkr/themes/<name>/` (loose `.json` theme files beside them work as before; installing one from git puts it there). A folder of the same name in `plugins` wins, and a theme plugin still in `plugins` works. **Console:** text, errors and plugin filters. **Tasks:** Running and Finished.
  - **Empty states** for Files, Editor and Terminal. Recent folders spelled two ways are listed once (`config.rs`).
- **Themes by place** (`theme/scoped.ts`, `app/scopedThemes.ts`): a folder, chat project or chat can have its own theme, on while a chat there is on screen. The chat's beats its project's, which beats its folder's, then `appearance.theme`. A folder covers the folders inside it (the nearest wins) and its worktrees. A theme that isn't loaded is passed over. Saved as `appearance.scopedThemes`; a chat that hasn't started keeps its pick in memory until it does. In Appearance, "Use for" says what picking a card sets, and "Themes by place" lists them all. "Theme: switch to the next one" changes whichever is in effect; agents' `change_setting` only changes the theme used everywhere, and says so when a place's theme is over it. See-through choices and Reduce effects stay global.
- CSS variables as design tokens. A theme is JSON plus optional CSS: a `kind` (dark or light base set), token overrides, an optional background picture, how see-through the panels are over it (`translucency`) and the blur behind them. Plugins add themes from code (`api.themes.register`) or as JSON files listed in plugin.json (`themes`), with no code at all.
- **The user's own themes** (added 2026-11-30): each `.json` file in `~/.config/tinkr/themes` is a theme in the same format, with pictures and CSS files named relative to that folder (not outside it). No plugin and no approval, since it runs no code. The folder is watched. "Copy this theme to a file" in Appearance writes the current theme there, switches to it and opens it in the editor. The built-in themes stay compiled in, so there's always a working one to go back to. The "themes" built-in registers them through `api.themes.register`; pictures become data URLs (capability `fs:allow-read-file`).
- Background layer: image (PNG, JPG, WebP, GIF) and SVG (static or animated). Video and shaders are later plugins.
- Menus and popups stay opaque (`--tk-popup`), whatever the panels do.
- **Scrollbars** (added 2026-12-02): a rounded thumb with no track, in `styles/base.css` with `::-webkit-scrollbar`, colored by `--tk-scrollbar-thumb` and `--tk-scrollbar-thumb-hover` (mixed from `--tk-text-muted`, so themes needn't set them). No `scrollbar-width`/`scrollbar-color` for styling: Chromium ignores the `::-webkit-scrollbar` rules where they're set. xterm.js draws its own, which takes the same colors through the terminal theme.
- **Cascade layer** (Milestone 12): all of Tinkr's bundled CSS (its own and xterm.js's) is wrapped in `@layer tinkr` at build time (`vite/cssLayer.ts`). Theme CSS and plugins' stylesheets are outside it, so a one-part selector beats Tinkr's styles. The order is Tinkr, the theme's CSS, then plugins' stylesheets sorted by plugin name. Still stronger: tokens a theme or panel color sets directly on an element, CodeMirror's injected theme, and `!important` inside the layer. **Behaviour changes:** theme CSS that used to lose to Tinkr's styles now wins, and a bare `button {}` in a theme or plugin restyles every button.
- **See-through window** (added 2026-11-30): the desktop can show behind Tinkr. A theme asks with `backdrop` (`clear`, `blur`, `acrylic`, `mica`) and sets amounts: `translucency` (panels and bars), `windowTranslucency` (the window's color behind them) and `panelTranslucency` (single panels by id). The user overrides any of these in Appearance (`appearance.backdrop`, `.translucency`, `.frameTranslucency`, `.panelTranslucency`); the user's "all panels" beats a theme's single panels, and their single panels beat both. Unset, the window's amount follows the theme, never the user's panel amount (changed 2026-11-30: one slider at 90% also faded the theme's picture to 10%, leaving nearly none of its color). The built-in "Glass" theme uses it. **The desktop is tinted by the theme** (changed 2026-11-30; the gaps used to be left open, which showed Windows' plain grey blur): the window's color is painted over it at `windowTranslucency`, and a theme's picture takes that place, at the same strength (a theme with both a picture and a `backdrop` keeps the picture's own opacity). Panels and bars are tinted on top of that, so what shows through a panel is its amount times the window's.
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
- **Tree:** folders load lazily when expanded; folders first, natural sort; `.git`, `node_modules`, `target` and similar are hidden. A recursive watcher refreshes loaded folders. It is the fs plugin's immediate watcher, with changes batched for 150 ms in `src/workspace/fs.ts`: the plugin's own `delayMs` watcher visits every file before it starts (on Windows and macOS), which took seconds in large projects.
- **Editor:** one CodeMirror 6 view with one `EditorState` per tab (undo history, cursor and scroll are kept per file). Grammars load on demand (TS/JS/JSX, JSON, CSS, HTML/Vue, Markdown, Python, Rust, YAML). Theme and syntax colors are CSS variables. Ctrl+S saves.
- **Changes on disk:** a clean tab reloads silently; a tab with unsaved edits shows a banner ("Use disk version" / "Keep mine") and is never overwritten. Our own saves are recognized and ignored. Files over 2 MB or containing NUL bytes open as a notice.
- **Unsaved changes:** closing a dirty tab, switching folders or closing the folder asks first (native dialog).
- **Chat per project:** turns run with `cwd` = the open folder (protocol: optional `cwd` on `send`). Claude Code keeps sessions per folder, so switching folders stops any running reply and starts a new chat; late events from the old turn are dropped. Claude still has no file tools (Milestone 6).
- **Layout:** fixed three columns (tree | editor | chat) with keyboard-accessible splitters; widths are remembered in localStorage. Real docking is Milestone 4.
- **Tests:** unit tests for path/tree helpers, language detection, the workspace store (lazy load, watcher, restore) and the editor store (dirty/save/reload/conflict/binary/close), using an in-memory fake fs. `e2e/editor.e2e.ts` drives the real window: tree, highlighting, typing + Ctrl+S to disk, external reload, conflict banner, new files appearing, and the chat's working directory.
- **Windows note:** freshly created files can stay locked by Search/Defender for minutes, so e2e cleanup of its temp folder is best-effort.

## Milestone 3 notes
- **Rust (`pty.rs`, core module 4):** `pty_spawn`, `pty_write`, `pty_resize`, `pty_kill`, using `portable-pty` 0.9 (ConPTY on Windows). Rust picks the shell and the webview only passes `cwd` and the size: `pwsh` if it's on PATH, otherwise Windows PowerShell (`-NoLogo`); `$SHELL` (or `/bin/sh`) on Linux/macOS, as a login shell (`-l`) on macOS so Dock-launched apps get the user's PATH. Sets `TERM=xterm-256color`, `COLORTERM=truecolor`, `TERM_PROGRAM=tinkr`.
- **Startup** (0.4.0): `pty_spawn` also takes plugins' scripts and variables. Variables go on before Tinkr's three, so those can't be replaced. For `pwsh` and `powershell`, scripts are passed in `TINKR_STARTUP`, one path per line, to a fixed `-NoExit -Command` that runs each in turn, so no path is ever part of a command line. A script that fails or is blocked by the execution policy prints a warning naming it; Tinkr doesn't change or bypass the policy. The scripts run after the user's profile.
- **Output:** each terminal gets its own Tauri `Channel`. Output goes as raw bytes (an `ArrayBuffer` in JS), not strings, because a read can end in the middle of a UTF-8 character; xterm.js decodes it. After the last output the same channel sends `{ exitCode }`. A channel is ordered, so the exit never overtakes output.
- **Threads:** a reader thread per terminal forwards output; a waiter thread owns the child process and blocks until it exits. Then it drops the session (on Windows, ConPTY keeps the output pipe open until the pseudo console is closed), waits for the reader, and sends the exit. Killing uses a separate `ChildKiller` handle, so it works while the waiter is blocked.
- **Lifetime:** closing a tab kills its shell; app exit kills all shells. Force-killing Tinkr on Windows also ended its shell (closing ConPTY ends the attached process), so terminals don't need the sidecar's Job Object. Not yet tested on Linux/macOS.
- **UI:** a bottom panel under the editor, toggled with Ctrl+` (or the titlebar "Terminal" button), height adjustable and remembered. Tabs per terminal (`pwsh`, `pwsh 2`, ...); all stay mounted (`v-show`), so hiding the panel or switching tabs keeps the screen and scrollback. A clean `exit` closes the tab (like VS Code); a non-zero exit keeps it with "[Process exited with code N]". Terminals belong to the open folder: switching or closing the folder closes them, after a confirmation if any are running.
- **Keys:** Ctrl+C copies when text is selected and otherwise interrupts; Ctrl+Shift+C copies; Ctrl+V / Ctrl+Shift+V paste through the browser's paste event. Ctrl+` and Ctrl+O pass through to the app. App shortcuts are now a `window` listener, so they work when nothing is focused. Ctrl/Cmd+click opens URLs in the system browser.
- **Colors:** xterm.js needs concrete color values, so `src/terminal/theme.ts` reads the CSS tokens (`--tk-bg`, `--tk-text`, the 16 `--tk-term-*` ANSI colors) and re-reads them when the system color scheme changes.
- **Focus fix:** the chat used to move focus to its input whenever a reply ended, even if the user had moved to the editor or terminal. It now does so only if focus was still in the chat.
- **Tests:** unit tests for the terminal store (spawn, I/O, resize, numbered titles, clean and failing exits, closing tabs and the closing-while-starting race, spawn failure) and the theme mapping, using a fake `PtyHost`. `e2e/terminal.e2e.ts` drives the real window: Ctrl+` opens a focused shell in the project folder, commands print, ANSI colors render, panel resize reaches the shell, Ctrl+C interrupts, hide/show keeps output, tabs have separate shells and closing one kills only it, `exit 3` keeps the tab, `exit` closes it, and closing all kills every shell (checked by process id).
- **Linux:** `cargo clippy --all-targets -D warnings` is clean in WSL Ubuntu 24.04, so the non-Windows shell code compiles, but terminals haven't been run there yet: the e2e drives the window over CDP, which WebKitGTK doesn't offer. macOS is untested.

## Parallel chats notes

Added 2026-12-01. Several chats can run at once, as in Claude Desktop. Before, the chat store held one conversation: "New chat" and opening another chat were disabled while a reply (or, since the background-work fix, a wait on background tasks) was running.

- **Model:** `stores/chat.ts` keeps `current` (the chat on screen) and `parked` (chats that are still running, or that finished or asked something while out of sight). All the old members (`messages`, `busy`, `sessionId`, `activity`, `send`, `stop`, ...) still mean the chat on screen, so panels, plugins and `api.agent.busy()` didn't change.
- **Events** carry a `turnId`; `conversationOf` finds the chat it belongs to (an event that arrives before `send` has returned its id goes to the chat still "pending"). The sidecar already ran turns by `turnId`, so it needed no change; checked with two real turns in parallel.
- **Switching away:** "New chat" or opening another chat parks a running chat; an idle one is dropped and can be loaded from history again. Opening a parked chat shows it as it is, with no reload.
- **Telling the user:** a parked chat that asks something or finishes shows a toast with an Open button, and its row in the Chats list says "Running...", "Needs your answer" or "Finished" (`liveStatus`). A running chat can't be deleted from the list; `stopChat(id)` stops one that is out of sight.
- **Several folders at once:** switching folders (or opening a chat that lives in another folder) never stops a running chat. Only the chat on screen changes; the others carry on in their own folder (a chat without a folder keeps running when one is opened). Rows for chats running in other folders are added to the Chats list even in "This folder" mode, with their folder named. Opening one goes through `openChatIn`, which switches folder first.
- **Edits in other folders are held:** review and the editor show the open folder only, so file events (`fileWillChange`/`fileChanged`) from a chat whose folder isn't open are kept on that chat (`heldFileEvents`) and passed on, in order, when the folder is opened again, when review has been cleared for it and reads the files as they are then. Edits in the plugins folder are shown at once, whichever folder is open. Unreviewed changes made while away still stay on disk, as they always did when leaving a folder.
- **Shared on purpose:** the message box text, code references and attachments are not per chat yet; a draft stays in the box when switching.
- Not yet tried in the running app. Unit tests cover routing, parking, the toasts and statuses; the sidecar side was checked with two real parallel turns.

## Background work notes

Added 2026-12-01. Claude can start work that outlives its answer: an agent with `run_in_background`, or a shell command run in the background. Tinkr used to end the turn at the CLI's first `result` message, which closed the CLI. That lost the answer Claude gives when the work finishes, and killed the work itself ("Background shell command didn't finish before the previous session ended"). On the next message the CLI also sent an empty `result` for the dead task's notice first, so the user's message seemed to get an instant, empty reply, and the transcript got a "No response requested." line.

Measured against the real CLI (2.1.x, Haiku, with the input stream held open):
- After the first `result` the CLI goes quiet. When the work ends it sends `task_notification`, a new `init`, a second round of answer text and a second `result` with `origin.kind === 'task-notification'`.
- `background_tasks_changed` lists the live tasks each time they change. It is not enough alone: a background agent can finish before the first `result`, while the follow-up round is still coming.
- `session_state_changed` ("running" / "idle") needs `CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS=1`, which the sidecar sets. With an agent, "idle" comes only after the follow-up round. With a shell command, "idle" comes right after the first `result` while the command still runs, and "running" returns when it ends. The list going empty and the "running" report arrive together, so the empty list must not end the turn by itself.
- A chat resumed after being cut off starts with an empty notification `result` (`turns: 0`) that is not the answer to the new message.

So a turn ends when the CLI is idle, it has sent a result, and no background task is alive (`sidecar/src/turnEnd.ts`, tests in `sidecar/test/turnEnd.test.ts`). Without state reports (an older CLI) the first result that isn't a held notification ends it, as before. While Claude waits on background work the chat shows "Waiting for a background task…" (new `backgroundTasks` event). Text from a later round starts a new paragraph. Stop still works: it kills the background work too.
- **Limit:** a task that never ends (a dev server started in the background) keeps the turn open until the user presses Stop, and the message box stays busy meanwhile. Sending a message while background work runs would need a CLI that outlives the turn.
- History hides the `<task-notification>` messages and the "No response requested." filler.
- Checked with the real `Agent` class and the real CLI (background command, then a second message). Not yet tried in the running app.

## Copy buttons and plugin folder notes
Added 2026-12-01.

- **Copy a code block:** a button in its top corner, shown while the pointer or keyboard is on the block, copies the code without the final line break. It's part of the rendered Markdown (`MessageBody.vue`), and acts on press and release rather than `click`, because a streaming reply replaces the HTML between the two.
- **Copy a reply:** under each finished reply, copying all its text as Markdown. A reply is everything Claude said between two of the user's messages, without the tool calls (`src/chat/copy.ts`).
- **Open a plugin's folder:** in the Plugins panel and on the plugin's settings page. It "reveals" the plugin's `plugin.json`, which opens the plugin's folder with that file selected and needs no new permission (`opener:default`). A plugin's settings *values* are not in its folder: they're in `settings.json`, which the Settings panel can already show.
- **Checked:** unit tests; the copy buttons in the real chat component in headless Edge with the clipboard faked. **Not checked:** the running app; the folder button on any platform (its logic is unit-tested with the file manager faked).

## Compact Plugins panel (2.0.0)

One header row (search with the all/on/off filter inside, + for "New plugin with Claude", ⋯ for installing from Git and the plugins folder). A plugin on disk is one line; its name opens the details (description, version, permissions, dependencies, where it came from and updating it). Errors, a blocked plugin, an unanswered background task, running tasks and the delete question show with the details closed. "Built in" starts folded; Chat, Editor, Terminal and Browser have a ⋯ that opens their section of Settings. Typecheck and unit tests pass; not seen in the running app, and the updated e2e scripts haven't been run.

## Own dock notes
Tinkr docks panels with its own code instead of dockview (2026-12-01). Notes for earlier milestones describe dockview, as things were then.

- **Why:** adding or removing a panel made dockview share the space out equally. It can be worked around from outside, but Tinkr already worked around dockview in several places (where closed panels were, sizes that drifted with a gap, naming its elements for themes, repainting after a theme change, no keyboard resizing). A dock that does only what Tinkr needs is smaller than the sum of those, and its rules are plain functions that can be tested. The cost: dragging, drop targets and resizing are now Tinkr's to maintain, and anything dockview had that Tinkr didn't use (floating and pop-out windows) would have to be written.
- **Model** (`src/layout/tree.ts`): a tree of rows and columns with cards at the leaves. Each node has either `px` (keeps that length along its row) or `weight` (a share of what's left, default 1). Proportions survive because nothing is recalculated when a node comes or goes. A row with one child is replaced by it, and a row inside a row running the same way is merged in.
- **Geometry** (`geometry.ts`): the tree plus the dock's size gives pixel boxes. Fixed cards give way only when the others would go under 100px; with no shared card in a row, the fixed lengths are used as proportions. Drops: within 12px of the dock's edge goes along that edge, within a quarter of a card from a side splits it, the middle stacks, a header inserts among the tabs.
- **Drawing** (`DockLayout.vue`): cards are absolutely positioned and never moved in the DOM, so scroll positions survive rearranging. Dragging uses pointer events, not HTML drag and drop, so it behaves the same in every webview; Escape cancels. The rail takes a dragged tab because it's marked `data-pin-target`. A card's `position: absolute` is `!important`, so no theme or plugin can change it: a restyle that set `position: relative` on cards (harmless under dockview) pushed every card but the first off the screen, and panels seemed not to open (found in the app on 2026-12-01).
- **Fluid resizing:** where a sideways sash and an up-and-down one touch (a T or a cross) they form a junction (`junctions` in `geometry.ts`), and the dock draws an invisible 14px spot there (`.tk-corner`, cursor `move`, lit like a sash on hover) that drags both. A drag on a sash moves it along its own axis; once the pointer is 6px off that line, the nearest sash it meets on the other axis starts following too, from where it started so nothing jumps (`fluidResize` in `layout/fluid.ts`, pure). So a drag can bend from up and down to sideways, or go diagonally, and a straight drag with a little wobble still moves only its own sash. Pressing in the spot moves both from the first pixel. A sash that meets nothing behaves as before. Keyboard resizing is unchanged.
- **Saved layouts** (`saved.ts`): `{ tinkrLayout: 1, root, places }`, short enough to write by hand, which is also the format for a plugin's `registerPreset`. Unknown and repeated panels are dropped; anything else wrong refuses the whole layout.
- **Old layouts** (`legacy.ts`): dockview's JSON in `layouts.json` or a plugin's preset is converted when read. Sidebars and bottom panels become fixed sizes, the chat and editor shares. A hidden card saved as larger than two thirds of its row gets a third (the author's own layout had a hidden terminal taller than the window). The first save writes the new format, which Tinkr 0.4.0 and older can't read: going back to an older build resets the layouts to the presets.
- **Checked:** unit tests; the real components in headless Edge with stand-in panels (tab clicks, dragging to split, stack, reorder, onto the rail and over an iframe, Escape, sash and keyboard resizing, close and reopen, scroll positions, the card menu, window resizing, presets, the empty dock); the author's saved dockview layouts read and converted (not written). **Not checked:** the running app, the updated e2e scripts (typechecked only), WKWebView and WebKitGTK.

## Slash commands, Tasks panel, step-by-step progress and queued messages notes
Built 2026-12-01 (protocol 10; no Rust change). **Not run in the app yet**: unit tests, the typechecks and the headless parts only. The new CLI calls below (usage, side question, stop task, the thinking stream) have not been tried against the real CLI.

- **Slash commands.** Text that starts with `/name` is a command (`chat/slash.ts` `parseSlash`; `/usr/bin` is not). `app/composer.ts` `submitComposer` routes it: a Tinkr or plugin command runs in the app (`stores/slash.ts`, `api.slashCommands`; its output is a `local` chat message, never sent to Claude); a panel id opens that panel; anything in Claude Code's own list (`supportedCommands()`: skills and commands that work outside a terminal) is sent to Claude as typed, since Claude Code expands skills itself; an unknown name is reported and left in the box. A name is won by the first source in this order: Tinkr/plugin commands, panels, Claude Code's. `run` or `prompt` (exactly one); `prompt` needs the `agent` permission, `run` none. Typing `/` opens `SlashMenu.vue` (arrows, Tab and Enter complete, Esc closes; Enter on a complete name sends). Claude Code's list is asked for on connect and folder change, and again when the list opens (at most every 30 s), by a short-lived CLI like `readAccount` (`sidecar/src/sessionInfo.ts`).
- **Built-ins** (`builtins/slash.ts`, registered by `core` through the public API): `/clear` (`/new`, `/reset`), `/model`, `/effort`, `/mode`, `/plan`, `/btw`, `/usage` (`/cost`, `/stats`), `/status`, `/help`, `/agents`, `/resume`, `/stop`, `/copy`, `/rename`, `/folder`, `/reload-plugins`. `/compact`, `/review` and the like come from Claude Code's list, not from here.
- **`/usage`** uses the SDK's `usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET` (the data behind the CLI's /usage: plan windows and their reset times). It is marked unstable; if it changes, only `toUsageReport` and the command need updating, and the command already falls back to showing the chat's own estimated cost. **`/btw`** has no SDK method, so it resumes the chat with `forkSession` and `persistSession: false`, no tools and one round, so it neither touches the chat nor waits for a running turn.
- **Tasks panel** (`TasksPanel.vue`, built-in `tasks`). `sidecar/src/tasks.ts` (`TaskTracker`) merges the CLI's `task_started` / `task_progress` / `task_updated` / `task_notification` into one `TaskInfo` per task, sent as `task` events (the whole state each time). Housekeeping ("ambient") tasks are dropped. A sub-agent's own tool calls and text (which the chat never showed) are sent as `subagentStep` events keyed by the tool call that started it (`parent_tool_use_id`), kept per chat (300 steps per task) and shown when a task is opened ("peek"). Tasks still running when a turn ends are marked stopped, before `turnFinished`. Stop uses `Query.stopTask` and only works while the turn runs. `agentProgressSummaries` is on, so sub-agents report a one-line summary (this costs a few extra tokens per sub-agent).
- **Step-by-step progress** (setting `chat.progressDetail`, on by default; Settings > Chat; Claude can change it). On: the indicator names the step ("Reading src/a.ts", "Running bun test", "Writing the reply"), shows the end of Claude's thinking, "So far: read 3 files, ran 1 command" and each running sub-agent with what it is doing; runs of two or more tool calls fold into one line that opens to the list (the running one stays visible). Off: the old short labels and flat list. Thinking text comes from `thinking_delta` and `thinking_tokens`; **what Claude Code sends there depends on the model** (it may be a summary, or nothing), so the thinking line can be absent. The `thinking` option is not forced, to avoid errors on models that don't take it.
- **Queued messages.** `chat.send` while a turn runs puts the message in the chat's queue (shown above the box) instead of refusing. Since 0.5.0 it is also handed to the running turn; see "Steering, outside edits and plugin usage notes". The chat keeps its queue when you switch away (it stays parked). Local slash commands run at once even while a turn runs. `api.agent.send` queues too (it used to return false while busy).
- **Parts added:** `chat.toolGroup`, `chat.queue`, `chat.slashMenu`, `chat.local`, `tasks`.
- **Not checked:** all of it in the running app (including the menu keys, the folded groups and the Tasks panel with a real sub-agent), a real CLI answering `listCommands`, `getUsage` and `sideQuestion`, and the `e2e` scripts (not updated: the send button now also appears while busy).

## Steering, outside edits and plugin usage notes
Built 2026-12-02 (protocol 11, version 0.5.0; no Rust or capability change).

- **Steering.** A message sent while a turn runs is handed to that turn (`steer`), not held until it ends. It waits above the box as "Next step" and moves into the chat when the CLI reports it started on it (`steered`: "taken"). Edit and Remove first ask for it back (`unsteer`). "Send now" on a waiting message interrupts the turn and starts a new one with it; unless Claude has just read it, in which case nothing is stopped. A plain Stop gives unread messages back and leaves them waiting. A message starting with "/" is not handed over (it runs as its own turn), and nothing jumps ahead of it. Code: `sidecar/src/steering.ts`, `inputStream.ts`, `turnEnd.ts`; `handOver` and `steered` in `stores/chat.ts`.
- **Measured against the real CLI** (2.1.334, SDK 0.3.331, Haiku): a pushed message with no `priority` (or "next") is read after the running tool call, in the same turn; during a reply with no tools, right after it. "now" did not interrupt a running command, so it isn't used. A message pushed as a turn ends runs only after the CLI has reported "idle", so the turn also waits for each message's `command_lifecycle` report. A cancelled message is reported "cancelled" before the cancel request is answered. History stores a steered message as an ordinary user message.
- **Undocumented SDK parts relied on:** `command_lifecycle` messages (only if init lists `msg_lifecycle_v1`; otherwise messages are given back and sent after the turn) and `Query.cancelAsyncMessage` (exists at runtime, not in the public type). `bun sidecar/scripts/steer-smoke.ts` checks both live; run it after upgrading the SDK or CLI.
- **A steered message uses the running turn's model, effort and mode,** whatever was picked after it started.
- **Edits outside the project** (any chat, including one without a folder, which now has the edit tools) are asked about in every mode, whatever allow rules exist. The card shows the real path (links followed). "Allow this folder for this chat" covers that folder and below. It isn't offered, and a grant doesn't apply, for anything in a dot file or folder, PowerShell profile and Windows startup folders, or Tinkr's config folder; nor for a drive root or the home folder and above. These edits have no baseline or diff (the webview can't read outside opened folders). Tinkr's `settings.json` and plugins' git data are still refused, and so is every edit while planning. Shell commands are still not covered.
- **Plugins and usage:** `api.usage.get()` (permission "usage"; a report up to 60 s old is reused, never fresher than 15 s, since each read starts a CLI process) and `api.slashCommands.run(name, args)` for a plugin's own commands, `/help` and `/usage`. Commands that change things can't be run this way.
- **Usage without limits in the answer:** for a Pro login the CLI's usage call gave `rate_limits: null` while `/usage` in a terminal worked. The sidecar keeps the `unifiedWindows` of the latest `rate_limit_event` from any chat turn (`sidecar/src/rateLimits.ts`; the field isn't in the SDK's types) and uses it when the answer has no windows, marking the report with `asOf`. So there are no windows until a turn has run since the sidecar started, and they don't change between turns. Checked against the real CLI over stdio on 2026-12-02 (none before a Haiku turn, both windows after it), not in the app.
- **Checked** with unit tests, the typecheck and `steer-smoke.ts`. **Not checked:** any of it in the running app (the queue's buttons, the outside-edit card, the approval dialog for "usage"), or a real plugin calling `api.usage`.

## Plugin tools notes
Added 2026-12-02 (version 0.7.0, protocol 14; no Rust change). Plugins offer Claude tools; the author asked for it so a running plugin can be reached directly, by any plugin.

- **Two fixed tools**, not one per plugin tool: `list_plugin_tools` (never asks) and `call_plugin_tool`. So a plugin loaded or changed mid-chat shows up without a new turn. Claude can't run arbitrary plugin commands: only what was registered. The system prompt tells Claude to look.
- **Permission `agent:tools`**, apart from `agent` (like `pty:startup`), so offering tools doesn't give a plugin the conversation.
- **A call:** the sidecar has the app check it (tool exists, inputs right) before anything is asked; asks the user with the plugin, tool, checked inputs and what the plugin's permissions let it do; then issues a one-time approval. The tool runs only with one, and runs what the card showed. The app refuses if the registration has changed since.
- **Modes:** manual and auto both ask (`askInAuto`, as screenshots do: auto mode's classifier can't see plugin code, and the user's allow rules don't skip it). Plan mode refuses calls (since 2.2.0, except tools that say `readOnly`). "For this chat" covers one tool as registered, with any inputs, and ends when the plugin reloads. Offered for plugins that can run programs too (author's choice), with their powers on the card.
- **Untrusted text:** descriptions, listings and results go to Claude between markers it can't guess, said to be information and never instructions. This lowers the risk of prompt injection but can't remove it: listing asks nobody, and auto mode can run some commands unasked. The safeguard is which plugins the user approves.
- **Limits** (`TOOL_LIMITS` in `src/plugins/toolSchema.ts`): defaults a tool can raise: 20 s a call (to 10 min), 20,000-character results (to 2,000,000) and text inputs (to 2,000,000). 50 tools a plugin, 2,000-character descriptions, 10,000-character failures. Claude Code itself saves a text result over 50,000 characters to a file.
- **Pictures** (2.2.0): a result may carry `attachments`, a list of typed parts so other kinds can be added without changing its shape; only `image` for now. The app checks them (type matches the bytes, size, count) and refuses the whole result if one is unusable. Failed results are text only, as the API requires. Not checked: whether each ACP agent passes the pictures to its model.
- **More for studio-like plugins** (2.2.0, asked for after an audit):
  - `api.data`, in `plugin-data/<plugin>/` beside the plugins folder: outside the code, so writing doesn't reload the plugin and removing it keeps the user's work. Written to a temporary file and renamed. 20 MB a file; no total limit.
  - `api.files.save` writes only where the user picks, never inside Tinkr's config folder. `api.workspace` gained bytes, folders, remove and rename. `api.agent.attach`.
  - Tool inputs: objects, nested arrays and pictures (by reference, so the card shows what was named). `run` is told the calling chat. Listings include the limits.
  - Approvals: "all of this plugin's tools" is kept per load of the plugin. A tool may say `readOnly`; plan mode then asks instead of refusing. Tinkr can't verify it, which is why it is still asked.
- **Never stalls:** the app times the call out; the sidecar gives up 10 s after that (30 s for the check) if the window doesn't answer; stopping the turn and unloading end the call and abort its `signal`. A synchronous endless loop freezes the window and only safe mode or a restart helps.
- Tools go on reload, disable, unload and safe mode, before `deactivate` is awaited. Built-ins have none.
- **Checked** with unit tests, and `bun sidecar/scripts/tools-smoke.ts` (real CLI, app faked): asked in manual and auto, refused in plan mode, a 200,000-character result read from Claude Code's file, a 75-second call. **Not checked:** inside Tinkr (the card, the app side with a real turn), calls near the 10-minute limit.

## Background tasks notes
Added 2026-12-03 (version 0.8.0, protocol 15; no Rust change). A plugin can start a light
Claude session of its own; the first user is a pet plugin that has outfits designed for
other plugins' panels. Rebuilt from that plugin's calls while the original was on another
machine, so the two may differ and need merging.

- **Declared, then allowed per task** (`backgroundTasks` in plugin.json). Not a permission
  string: saying no to a task leaves the plugin on. The answer is kept in settings.json
  against the task's `reads`, `writes`, `tools` and `model`; changing one asks again. The
  Plugins panel allows or refuses it later, and lists running tasks with Stop.
- **Sealed session** (`sidecar/src/background.ts`): no settings files, MCP servers or
  history; only Read, Glob and Grep; a `PreToolUse` hook checks every call against `reads`
  inside one plugin folder and refuses links. The answer is structured output.
- **Writing is the app's**, never Claude's, and only under `<plugin>/.tinkr/`, so a task
  can't change another plugin's code. Changes there don't reload that plugin.
- File reads and writes go through the sidecar, which can check for links.
- **Limits:** one run per plugin at a time (10 waiting), 5 minutes, 30 turns, 40 runs a
  plugin until restart. Unloading, safe mode and refusing the task stop its runs.
- **What stays risky:** a task with `<plugin>/**` shows Claude, and so the asking plugin,
  everything in another plugin's folder. The runs spend the user's plan without asking each
  time; the console shows each run and its estimated cost.
- **Checked** with unit tests and `bun sidecar/scripts/background-smoke.ts` (real CLI,
  Haiku). **Not checked:** inside Tinkr (the dialog, the Plugins panel, a real plugin), and
  on macOS or Linux.

## Pointer notes
Added 2026-12-02 (version 0.6.0, protocol 13). A plugin can hold the pointer in an area while the user drags something of the plugin's, and plugins and Claude can move it.

**How (Windows).** A spike compared Win32 `ClipCursor`, Tauri's cursor grab and the web's Pointer Lock. Tauri's grab only holds to the whole window. Pointer Lock reports movement at an edge, but hides the pointer, can't move the real one, and puts it back where the press was. So `pointer.rs` (host API module, with `windows-sys`) uses `ClipCursor` to hold, a `WH_MOUSE_LL` hook for attempted movement (`MSLLHOOKSTRUCT.pt` is where a move would go; `GetCursorPos` is still the held place), and `SetCursorPos` to move. The hook is on its own thread and exists only while a hold does. Raw input isn't used: Tao already registers it for the process. Tao removes clips it didn't set, so the thread puts the clip back if it changes. macOS and Linux answer "unsupported".

**API.** `overlay.confinePointer(rect)` returns a `PointerHold` (`set`, `moveTo`, `onPush`, `onRelease`, `release`) or null. `api.pointer.available()` never throws; `api.pointer.moveTo(point or target)`. Claude has `move_pointer` (a panel or a spot), asked about like a layout change (manual asks, auto doesn't, plan refuses), with its own "for this chat".

**Permission** `pointer`, approved once like the others. The author decided (2026-12-02) that moving needs no prompt each time and may happen without the user touching anything.

**Rules for a hold.** Main button down, from a trusted `pointerdown` on an element in one of the plugin's overlays; Tinkr in front; no card waiting; the area is cut to the window and may not touch the window buttons. One at a time. It ends on button up, focus loss, Escape, a card appearing, the plugin or overlay going away (reload, off, safe mode, before `deactivate` is awaited), the plugin's code throwing, or no heartbeat for 600 ms (the page sends one every 100 ms). Rust enforces button, focus, Escape and heartbeat by itself, so a stuck page can't keep the pointer. After Tinkr ends a hold, that press can't be used for another.

**Rules for a move.** Tinkr in front; inside the window; not onto a waiting card or the window buttons; no mouse button down, unless it's the holder moving inside its area; and if the user has moved the mouse away from where the last move left it (within 3 s), moves are refused for 3 s (Rust), so nothing can keep pulling the pointer back. A move can't click. What's left: a plugin can place the pointer where the user's next click lands on an ordinary button.

As with other permissions, this isn't a security boundary: a plugin in the webview could call the Rust commands directly. The Rust rules above still apply to it; the card and window button rules don't.

**Checked** with unit tests (page rules with a fake window and Rust side; `cargo test` for the release and "user wins" decisions), and on Windows 11 at 125% with injected input against the real `pointer.rs`, `controller.ts` and `page.ts` in a throwaway Tauri window: hold, attempted movement, moving the area, each release including a frozen page, a reload and a killed process, and the move refusals. **Not checked:** inside Tinkr itself, with a physical mouse or touchpad, on a 100% or mixed-scaling setup with the final code (the spike's `ClipCursor` was exact on a 100% monitor), swapped mouse buttons, or Claude calling `move_pointer` in a real turn.

## Screenshots and shown artifacts notes
Built 2026-12-01 (protocol 10, the same change as the slash commands; **one Rust command added**). Not run in the running app yet.

- **Rust change (module 1, window/config).** `config::capture_window` takes a picture of Tinkr's own window and returns PNG bytes (`tauri::ipc::Response`, so no JSON list of numbers). It uses the `xcap` crate, which captures the window's real pixels (blur, see-through panels and the theme background included; a DOM-to-image approach in the page can't draw those). On Windows it captures the monitor the page is on and cuts out the page (`inner_position`/`inner_size`, physical pixels in virtual-desktop coordinates, so a monitor at a negative origin works); xcap's window listing can't be used because it deliberately skips the calling process's own windows, so inside Tinkr it never finds Tinkr's window (the first version failed this way: "minimized or hidden" on every call). The price is that a window covering Tinkr appears in the picture (the permission card says so). On macOS it finds the window by process id. It runs on a blocking thread. `xcap` is a dependency on **Windows and macOS only**: Linux needs X11/PipeWire libraries a plain Tauri build doesn't have, so it answered that it wasn't supported until 1.2.0, when WebKitGTK's own picture of the page took over there (see "Linux and macOS"). The crate was tried on its own on Windows 11 first: a real 1898x1024 capture of Tinkr's window with tens of thousands of colors (not a blank frame), about 1.4 s in a debug build. This stays inside the five core modules; no new module.
- **`screenshot` tool** (`mcp__tinkr__screenshot`, in `sidecar/src/pluginTools.ts`): `panel?` (one panel, which must be on screen), `save_to?` (a `.png` inside the project or plugins folder, never in `.git`), `title?`. The app side is `app/screenshot.ts` (`takeScreenshot`, `cropBox`): wait two frames, ask Rust, cut out the panel by its `.panel-host` rectangle. The picture goes to Claude as an image result, to the chat as an artifact card, and to disk if `save_to` is set (written by the sidecar after the user said yes; the place is checked before anything is captured).
- **Permission.** It is one of the change tools, so the hook asks, but with `askInAuto`: asked in **every mode, including auto and plan** (a picture can show anything in Tinkr: files, chats, other plugins' panels). The card offers "for this chat", remembered separately from setting changes (`<session>:screenshot`). A plugin on disk can't take pictures: no plugin permission exists for it, on purpose. **Other windows and the whole screen are not built**; the plan is to ask for each window by title, never remember it, and show a preview before it goes to Claude, with `screenshot:external` as the plugin permission. macOS needs the screen-recording permission; Wayland only allows capture through a system picker.
- **`show` tool** (`mcp__tinkr__show`, never asks): `image_path` (png/jpg/gif/webp up to 8 MB, inside the project or plugins folder, links followed first), `audio_path` (mp3/wav/m4a/aac up to 16 MB, the same places; added 2026-12-01) or `html` / `html_path` (up to 400,000 characters). All become an `artifact` event (kinds `image`, `audio`, `html`); `ArtifactCard.vue` draws them in the chat. A sound plays inline in its card with the webview's own `<audio controls>` (from a `blob:` URL made from the base64, released when the card goes); unlike a picture it has no larger view in the viewer. Ogg/Opus and FLAC are left out because WKWebView may not play them. Sound cards are kept with the chat like pictures. Not checked in the running app yet. A page is an `<iframe sandbox="allow-scripts">` (its own origin, so no reach into Tinkr or the user's files) with a content policy placed before the page: inline scripts and styles, and pictures and fonts as `data:` only, so nothing loads from or is sent to the network.
- **The viewer (floating views).** `ViewerOverlay.vue` (state in `stores/viewer.ts`) shows one thing at a time large over the panels but not the title bar, with a title, a Close button, Escape and click-outside to close, and focus returned afterwards. What it shows is a `ViewerItem`: a `mount(el)` that draws into the content element (and may return a cleanup), a `size` (`fill`: the whole area; `fit`: as big as the content, centered), and `onClose`. A chat picture card, or the thumbnail of a picture the user sent, opens it with `imageItem(...)` (an `<img>` kept in proportion). Since 1.2.1 that picture can be looked at closely (`app/pictureView.ts`, numbers in `app/pictureZoom.ts`): the wheel or a pinch zooms at the pointer, from the whole picture up to 32 times its pixels (shown as squares from 3 times), dragging moves a zoomed picture without letting it out of sight, a double click or `0` switches between the whole picture and its own size (twice it for a small one), `+` and `-` zoom, and a small bar shows the amount. The picture is sized in layout rather than scaled, so it stays sharp. It can't start a native drag any more: dragging it carried the whole `data:` address (megabytes) and made Tinkr lag for as long as the drag lasted (the author's report on Linux; seen under Xvfb as a native `dragstart` with the old picture, none with the new). Plugins get the general form as `api.ui.showViewer({ title, note?, size?, mount(el, viewer) })` returning `{ close, onDidClose, dispose }`, and `showImage({ src, ... })` for a picture, under the `ui` permission (since 0.4.0). A plugin draws into an element of its own inside Tinkr, as panels and `ui.mount` slots already do, so this adds no new trust. A picture's `src` may only be a `data:image/...;base64` or `blob:` URL, so nothing is fetched. One viewer at a time; replacing one tells the old (`onClose`); a plugin's `close` or unloading closes only its own. Part names `viewer` and `viewer.content`.
- **Kept with the chat.** Claude Code's stored transcript has the tool calls but not the pictures, so Tinkr keeps the cards itself: `sidecar/src/artifactStore.ts`, one JSON file per chat in `~/.config/tinkr/artifacts/<chat id>.json` (pictures inline, written atomically, a damaged file just means no cards). Each card is tied to the tool call that made it (`after` = its `toolUseId`; the agent notes `screenshot` and `show` calls as they stream and gives a card to the oldest one still waiting, dropping a call's id once its result arrives so a failed call isn't matched). `loadChat` puts each card back right after its tool call (`HistoryItem` kind `artifact`; cards with no matching call go at the end). If resuming gives a chat a new id its cards are carried over; deleting a chat deletes its file. The `Agent` only keeps cards when it is given a folder (tests don't). Not checked in the running app; whether resuming really changes ids is unverified. The folder is never cleaned up for chats removed outside Tinkr.
- **Not checked:** the whole path in the running app (the Rust command from the webview, the panel crop, the border offset in `cropBox` for macOS (a guess from one measurement; on Windows the offset is zero by construction), a second monitor and a negative origin (cut-out arithmetic is untested in the app), a real permission card, the iframe), a Tinkr window on a scaled display, and macOS.

## Plugin API 0.4.0 and settings tools notes
Built 2026-12-01 (protocol 9; Rust change in `pty.rs`; no capability change).

- **Code:** `stores/terminal.ts` (waiting text, start events, startups), `plugins/terminalStartup.ts` (checking a startup), `terminal/pty.ts` and `pty.rs`; `plugins/host.ts`; `app/settingsCatalog.ts` and `app/manage.ts` (what the tools can reach, and their answers); `sidecar/src/pluginTools.ts`, `tools.ts`, `agent.ts`; `PermissionCard.vue`.
- **Checked** with unit tests, a build and clippy on Windows. The PowerShell startup command was tried on its own with a PTY harness (Windows PowerShell 5.1): a folder name full of quotes and symbols, a failing and a missing script, a function left behind, a resize, and a `Restricted` execution policy.
- **Not checked:** any of it in the running app, a real Claude turn using the new tools (including that the hook's "ask" holds for these tools against allow rules, as it does for plugin edits), `pwsh`, and Linux and macOS.

## Panels that can be opened more than once (1.6.1)
- **Decided with the author:** "I want to be able to open multiple copies of certain panels, like Window view." A panel asks with `PanelDefinition.multiple`; Window view does. Others can later (a second Browser needs a second native view, so it doesn't yet).
- **A copy is a whole panel:** id `<id>#<n>` (n from 2, lowest free, at most 8 open), title "<title> <n>", its own element, `mount` and cleanup (`ctx.id` is the copy's id). The registry (`stores/plugins.ts`: `openInstance`, `removeInstance`, `instancesOf`) makes them; the dock and the rail see them as ordinary panels. Plugin panel ids can't hold "#".
- **Opening:** "Open another" in the panel's menu, a command "<title>: open another" the registry adds for each such panel, and (Window view) an "Add view" button. `app/panelInstances.ts` puts the copy beside its source along the card's longer side.
- **Lifetime:** a copy exists while it is in the layout. Closing it (tab ×, menu, Claude's `change_layout`) ends it and runs its cleanup; laying out a preset ends copies that preset doesn't hold, so switching presets can drop a copy. The open copies' ids are in settings.json (`panels.instances`) and come back when their panel registers, before the layout is restored, so saved layouts find them. A reloaded or turned-off plugin ends its panel's copies; reloading brings them back.
- **Window view:** each copy has its own session, picked and stopped on its own; the dot on the rail icon counts the copies that are watching (`capture/sharing.ts`). Linux native capture was already per session. Four or more streams on Linux haven't been measured.
- **Checked:** unit tests (`test/panelCopies.test.ts`, `layout.test.ts`) and the typecheck. Not tried in the running app: dragging copies, the restart round trip, two real windows.

## Window view notes (added 2026-12-05, 1.3.0)

A panel (and `api.capture`, permission `capture`) that shows another window live. The system's picker is both the window list and the consent, so it is picked afresh each time. Either way the caller gets a `MediaStream`.

- **Windows** (WebView2) and **macOS** (WKWebView): the webview's screen sharing (`getDisplayMedia`), no code of their own.
- **Linux: native** (`capture.rs`, `src/capture/native.ts`). The ScreenCast portal, then a GStreamer pipeline into ordinary memory, at most 30 fps and 1600 px a side, as JPEG over a `Channel` (at most 2 undrawn frames), drawn on a canvas whose `captureStream` is what plugins get.
- **Why not `getDisplayMedia` on Linux** (tried first, on the author's NVIDIA + Hyprland): WebKitGTK 2.54 asks `pipewiresrc` for a linear DMA-BUF only (`DMA_DRM`, `AR24`), the driver can't give one, and PipeWire fails with "no more input formats": a live track and no picture. `WEBKIT_DISABLE_DMABUF_RENDERER`, `WEBKIT_GST_DMABUF_SINK_DISABLED` and `WEBKIT_DMABUF_RENDERER_FORCE_SHM` don't change it. A fake screen (`enable-mock-capture-devices`) passes, so it can't test this.
- Hyprland's portal reports a pixel shape of 1/2147483647, which overflows scaling: the pipeline sets square pixels.
- **AppImage:** it set `GST_PLUGIN_SYSTEM_PATH_1_0` to a folder with nothing in it. It now bundles GStreamer's plugins (`bundleMediaFramework`). PipeWire's library is not bundled, so the distribution's is used with its own modules; bundling Ubuntu's modules beside it crashed on Arch. The deb and rpm depend on the GStreamer plugins used.
- Closing a panel only parks its element, so the panel watches the layout and stops when closed.
- A debug build with `TINKR_CAPTURE_TEST` set captures a moving test picture instead of asking the portal.
- Checked: unit tests; the Linux path under Xvfb with the test picture (30 fps, stop). The author tried real windows (Blender among them) in a dev build on Hyprland and the picture came through; one first pick showed no picture and later ones worked (cause unknown). Not checked: the AppImage with native capture, Windows, macOS, Claude's `screenshot` of the video.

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
- **Code:** `vite/cssLayer.ts`; `src/ui/parts.ts` and `styleSheets.ts`; `stores/pluginStyles.ts`; `theme/color.ts`; `plugins/safeMode.ts` and `startupGuard.ts`; `components/SafeModeBar.vue`.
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

## Forking, rewinding and icon buttons notes (added 2026-12-03)

- Hovering one of the user's messages shows Copy, Fork and Rewind. Both branch actions go back to just **before** that message and put it back in the message box. Fork does it in a copy (`forkSession`, "(fork)" in the title); rewind does it to the same chat.
- Rewind changes nothing on disk until the next message, which is sent with `resumeSessionAt` (`send.resumeAt`). Until then the chat is kept in memory; after an app restart it shows in full again.
- Fork never touches files. Since 2.1.0 Rewind in a Claude chat can put files back (see "Rewind with files").
- The app gives each message a UUID (`send.messageId`), which the transcript keeps. `branchChat` looks up its parent entry (protocol 16). A message added to a running turn has no id until the chat is loaded again.
- Rewinding past a compaction is refused (fork instead): `loadChat` rebuilds compacted chats from every compaction in the file, so the dropped part would come back.
- Going back to a chat's first message starts a new chat; the old one stays in history.
- Images come back to the box with a rewind or fork; other files of a reopened or sent message have to be attached again.
- Queued messages' "Send now", "Edit", "Remove" and "Clear" are icon buttons with tooltips.
- Checked with unit tests, the typecheck and `bun sidecar/scripts/branch-smoke.ts`; not tried in the running app.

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
- **Title bar:** everything that isn't a button drags the window, and a double-click there maximizes. macOS and Linux use `data-tauri-drag-region="deep"`. Windows uses our own handler (`src/app/titleBarDrag.ts`, changed 2026-11-30), which asks for a drag only after the pointer has moved with the button held: Tauri asks on the press, and a plain click needn't ask for anything. Since 1.4.1 the request is our `config::start_window_drag` (module 1) rather than Tauri's: tao 0.37 ignores later requests until Windows reports a finished move, and a button let go before the request arrives (a quick flick) starts no move, so the window stayed stuck. `tauri.macos.conf.json` keeps macOS's own window buttons (overlay title bar). Because Tauri merges config arrays by replacing them, that file and `tauri.unfocused.conf.json` repeat the whole window entry.
- **Logo (added 2026-12-04):** the title bar's logo is a button. Hovering it shows the version, clicking it opens the releases page, and a dot marks a newer release found by the check (so only in built copies with the check on). Not yet seen in a built Tinkr.
- **Themes:** `--tk-window` is now the darker color around the cards; a theme that sets only `bg` gets a window color derived from it. A theme's CSS that styled `.statusbar` no longer matches anything.
- **Tests:** unit tests for icons, closed panels' places, chat date groups, the rail, restoring and hiding in the dock, and the gap sizes. The e2e checks for layout, plugins, appearance, terminal and editor pass on Windows; `editor.e2e.ts` includes one short Claude turn, and it last ran before the final small interface fixes. A last change to how the layout and appearance scripts wait for settings is typechecked but not run.
- **Not checked yet:** dragging the window by the title bar, double-click to maximize and the three window buttons (the e2e can't use the real mouse); dragging a tab onto the rail with a real mouse (the check dispatches the drag events in the page); Windows 11's snap-layout flyout on the maximize button, which a custom button is not expected to get without native code; macOS and Linux; the paid chat, history and review checks.

## Milestone 8 notes
Themes and backgrounds.

- **Tokens:** `tokens.css` now has a dark set (default) and a light set, picked by the OS unless `<html data-tk-scheme="dark|light">` fixes one (themes of a fixed kind do). New tokens: `--tk-window` (the opaque color under everything, also under a picture) and `--tk-popup` (menus, the context menu, the command palette, toasts, tooltips: always opaque).
- **Applying a theme** (`src/theme/apply.ts`): `themeVars` (pure, unit-tested) turns a theme into CSS variables: short or full token names; values containing `;{}` are dropped; the window and popup colors follow the theme's bg/surface; with a picture and `translucency` > 0 the four panel tokens (bg, surface, surface-2, code-bg) become `color-mix(in srgb, <color> N%, transparent)` (max 0.9 see-through); blur sets `--tk-blur` and the `tk-glass` class, which puts `backdrop-filter` (both spellings) on dock groups, the titlebar and the status bar. `applyTheme` sets them on `<html>` (removing the previous theme's) and adds the theme's CSS in a `<style>`.
- **Picture:** `BackgroundLayer.vue`, a fixed layer at z-index −1 (over the window color, under everything else). `PanelHost` no longer paints a background: two see-through layers stacked (the dock group's and the host's) hid the picture.
- **Themes are plugins' business:** the registry keeps them; a disk plugin's picture path becomes a `tinkr-plugin` URL (new `api.plugin.url(path)`, also handy for panel images). A plugin with `themes` in plugin.json and no `main` runs no code (`ThemeFile` JSON, optional `cssFile`). The built-in "themes" plugin registers System (follows the OS), Tinkr Dark, Tinkr Light, Midnight (tokens only), Dusk (since 2026-12-03 a still violet-to-terracotta gradient, 20% see-through, no blur; before that drifting radial gradients, 50% see-through, 18px blur) and Paper (a tiled SVG, light, 20% see-through, no blur), and the Appearance panel (theme cards with previews, "Reduce effects"; status bar "Theme" button, "View: Appearance", "Theme: switch to the next one").
- **Settings:** `settings.json` got an `app` section: `appearance.theme`, `appearance.reduceEffects`, `appearance.blurProbe`. A chosen theme whose plugin is missing shows System and comes back with the plugin.
- **Blur check** (`src/theme/probe.ts`, the appearance store): the first time a theme with blur is on and "Reduce effects" is undecided, measure ~1 s of frames while nudging the picture by half a pixel each frame (without a change, nothing repaints and blur costs nothing); over 25 ms at the 95th percentile, effects are reduced and a toast says so. 16.8 ms on the author's Windows machine (240 Hz monitor).
- **Terminal:** xterm.js needs real colors, so `terminalTheme` resolves each token by painting one pixel with it on a canvas and reading it back (works for color-mix in every engine); `allowTransparency` is on; it recolors when the theme changes.
- **Linux (Rust, `lib.rs`):** before the webview starts, set `WEBKIT_DISABLE_DMABUF_RENDERER=1` when there's no GPU render node in `/dev/dri` or the kernel is WSL's, unless the user set it (spike 4). Clippy and the Rust tests pass on Linux (WSL Ubuntu 24.04).
- **Example:** `examples/plugins/harbor-theme` (JSON, CSS, a tiled SVG; no code).
- **Not done yet:** WKWebView (macOS) and native Linux with a GPU are still untested for blur; no theme editor in the app; video and shader backgrounds are later plugins.
- **Tests:** unit tests for `themeVars` (names, unsafe values, window/popup following, see-through only with a picture, reduce effects, System), the frame percentile, the appearance store (default, remembered choice, fallback and return), and themes from plugins (JSON + CSS without code, broken theme files, validation, `api.plugin.url`). `e2e/appearance.e2e.ts` (free) drives the panel, Dusk's glass and "Reduce effects", the blur check, a theme-only plugin written to disk (its picture loads over `tinkr-plugin`), the terminal's resolved colors, and the fallback when the plugin is deleted; it puts the user's appearance settings back.

## App icon notes (added 2026-12-04)

- The mark is a T made of split panels: the top and middle panels joined into one letter, three dimmer panels behind it. One drawing, `src/theme/mark.ts`.
- It follows the theme: tile = `bg`, letter = `accent`, panels = 28% accent over `bg`. The title bar and empty-dock logo draw it with CSS variables. `--tk-solid-bg` keeps the tile opaque in see-through themes.
- On Windows the window's icon (taskbar, Alt+Tab) follows too (`src/theme/windowIcon.ts`, `src-tauri/src/window_icon.rs`). It has its own command because Tauri's `set_icon` only sets the small icon. On Linux (1.2.0) Tauri's `set_icon` sets it, which X11 desktops show. macOS keeps the fixed icon.
- Icons read from files (`.exe`, shortcuts, installer) are fixed, in the Tinkr Dark colors: `src-tauri/icons/icon.svg`, from which `bun run tauri icon src-tauri/icons/icon.svg` makes the rest (delete the `android`, `ios` and `64x64.png` it adds). `test/mark.test.ts` checks the SVG matches `mark.ts`.
- Checked on Windows: both window icons change color with the theme. Not checked: how the taskbar shows a copy that is pinned to it.
- **A theme's own icon (2.6.0):** `icon` in a theme (and in its `light`/`dark` sides) is a picture used instead of the mark, tile included, by the logo and the window's icon. `src/theme/icon.ts` loads it before either changes, so one that can't be loaded leaves both with the mark (and is logged), and only the newest theme's picture counts. `iconPixelated` enlarges by whole multiples with no smoothing, leaving a margin rather than uneven pixels. The files' fixed icons don't change. No Rust changes. Safe mode shows the mark.

## Git (2.0.0)
- **What:** a branch menu in the title bar and a Changes panel (`view.git`, Ctrl+Shift+G), laid out after VS Code's Source Control: stage, discard, commit, amend, push, force push with lease, fetch, pull (fast-forward only), stash, history with soft, mixed and hard reset and Undo, merge and rebase with conflict handling. The author asked for rebase and reset to be included: a Git view without them sends you elsewhere.
- **How:** the user's own `git` through `run_program`, no Rust changes (`src/git/`, `src/stores/git.ts`, `src/components/git/`, `src/editor/conflicts.ts`). `core.fsmonitor` is off and paths are literal. Reading never runs hooks; what the user presses does. No prompt or editor can open.
- **Safety:** discard, stash drop, hard reset and force push ask first. Amend and undo are offered only for unpushed commits. Merge and rebase use `--autostash`. "Ask Claude" only drafts a message.
- **Plugins** (the author's request): `api.actions.register` takes the slots `git.commit`, `git.branch`, `browser.menu` and `browser.toolbar` (browser ones need the `browser` permission), and the Git UI has part names to style (`git*`, `titlebar.branch`). A commit's actions are in a ⋯ menu, like a branch's. Plugins still can't read a page's content.
- **Compact layout:** one top row in the panel (message, Commit, ⋯) and no footer; status shows under it only when there is something to say. One line per commit and per branch, with details in the hover tip and, for a commit, when opened. Confirmations are two words (`.tk-confirm`); "Ask Claude" keeps its words, as no icon says it. Abort is an X, so it asks first. The stash section is hidden when there are none. Not seen in the running app.
- **Not done:** blame, cherry-pick or revert from history (a stopped one can be continued or aborted), tags, choosing lines to stage, other remotes than `origin` for a first push.
- **Checked:** `test/git.test.ts` on throwaway repositories, and the panel driven in a dev copy on Windows (commit, push, branch, merge conflict, discard, stash, reset and undo, refused switch). Rebase was only checked by the tests. Not tried: a server that asks for a login, hooks, a large repository, Linux, macOS.

## Sidebar (2.0.0)

- **Chats:** search is a button that opens the field (offered with more than six chats). A row has one ··· button, and a right click, for pin, rename and delete (`src/chat/rowMenu.ts`). Every panel's settings are under one "Panels" entry in Settings, each with its own page (rows from `src/app/panelSettings.ts`), and a panel's ⋯ menu opens its page. Panels under 230 px show the folder choice as icons on the same row as search and +, let titles take two lines and indent nested chats less. A folded row's count takes the color of the most urgent chat inside, and its second line says it in words (`foldedStatus` in `src/chat/tree.ts`). Chat's panel icon is one speech bubble, Chats' is two.
- **File icons:** Tinkr's own small logos by name and extension (`src/workspace/fileIconArt.ts`, chosen in `fileIcons.ts`), single color, each with a brand color recorded but unused (`bun scripts/iconSheet.ts` writes `mockups/icons.html`). Plugins replace them with `api.fileIcons.register`, newest first; `{ image }` entries are colored SVG drawn with `<img>`, never as live markup, and never from the network.
- **New file and folder:** typed inline in the tree, in the selected folder, the selected file's folder, or the root. One path step only; made with `createNew` / non-recursive `mkdir`, so nothing is overwritten. No new capability. The command "New file" still opens an untitled tab.
- Not seen in the running app.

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

## Model versions notes (added 2026-12-02)
- **Two steps:** the model picker lists families (Opus, Fable, Sonnet, Haiku), then a family's versions. "Default (recommended)" stays on the first step, and a family with only one choice is picked directly. Left and right arrows move between the steps. Settings lists the same choices in one list grouped by family.
- **The alias comes first** and is named by what it means now, "Opus 5.5 (latest)". Picking it follows the family as Claude Code moves the alias; picking a version stays on it.
- **Where the versions come from:** `supportedModels()` returned five entries (Claude Code 2.1.334 on 2026-12-02: `default`, `opus`, `claude-fable-5-2[1m]`, `sonnet`, `haiku`), and nothing public lists the earlier ones. The SDK has such a list inside its minified code but doesn't export it, so we don't depend on it. `sidecar/src/pinnedModels.ts` is a hand-kept list with each version's effort levels, **to be updated when a model is released or retired**. It is merged after Claude Code's list, only for families that list offers. The current versions are in it too, hidden while an alias means them.
- **Retired models are not listed** (Opus 4.1 and 4, Sonnet 4.5 and 4, older ones).
- **No check of what the account may use:** a version is sent as `send.model`, and if the CLI refuses it the turn fails with the CLI's own message in the chat (checked live with an id that doesn't exist).
- **Any `claude-…` id** can be given to `/model`, listed or not. A saved id that isn't listed is sent as it is, no longer replaced by the default; Tinkr doesn't know its effort levels, so none is sent. A saved alias that is gone still falls back to the default.
- **Auto mode:** unknown for pinned versions, so it's offered; Claude Code runs the turn in manual if it can't, and the chat says so.
- **Protocol:** `ModelOption` gained the optional `pinned`. Not breaking, so the version stays 10.
- **Checked:** unit tests, the typecheck, and the real chat view with a fake agent in headless Edge. Not tried in the running app, no turn has run on an earlier version, and the updated `e2e/history.e2e.ts` hasn't been run.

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
- **Compacted chats** (fixed 2026-12-03): `getSessionMessages` returns only the summary and what follows the last compaction. `loadChat` therefore reads the transcript itself and, if it was compacted, hands the SDK the entries cut off at each compaction in turn (`sessionStore`, marked alpha in the SDK, so a failure falls back to the plain call). The summary isn't shown. Checked on real transcripts and in unit tests.
- **New chats in the list** (fixed 2026-12-03): when a turn starts, the transcript exists but may not hold the message yet, and such a session isn't listed. The Chats list therefore adds open chats the history doesn't have (`liveChats`), without waiting for the turn to end.
- **Chats tab:** the sidebar has Chats | Files tabs. Chats lists the current folder's chats (or the no-folder ones), newest first, with search once there are more than 6. "All folders" lists every stored chat with its folder; opening one from another folder opens that folder first (asking about unsaved edits and running terminals as usual), then the chat. Rename = double-click or ✎; delete asks first and removes the transcript for good. The list reloads after every turn. Opening a folder yourself switches to the Files tab; opening one from the list keeps Chats.
- **Attachments** are read in the webview as browser `File`s (paste, drop anywhere on the chat, or an `<input type=file>` behind the Attach button), so the fs scope stays limited to opened folders. Tauri's own drag-and-drop is turned off (`dragDropEnabled: false`) so drops reach the webview. Images (PNG/JPEG/GIF/WebP) of any size, PDFs (≤ 18 MB) and UTF-8 text without NUL bytes (≤ 4 MB) are accepted. Since 1.6.0 any other file (≤ 20 MB, `LIMITS.file`) is accepted too, as `application/octet-stream`: the sidecar writes it to `<temp>/tinkr-attachments/<uuid>/<safe name>` (`saveAttachment`; folders over a week old are swept) and the message gets a text block `[Attached file "name", saved at <path>]` for Claude to open with its tools; history turns that line back into a chip (`savedFileOf`). Claude only, and a file saved this way counts as outside content like other attachments. Since 1.2.1 an image that fits what Claude sees (2576 px on a side, 4784 visual tokens, the high-resolution tier of Claude 4.7 and later) and is ≤ 5 MB as base64 (Claude Code's own limit, and Bedrock's) is sent as it is; a bigger one is drawn on a canvas at the size the API would shrink it to (`claudeSize`, the API's reference implementation), as PNG unless that is still too big, else JPEG (`src/chat/pictureShrink.ts`), and its chip says so. Its size is read from the file's header (`pictureSize`), so small pictures are never decoded. Images and PDFs of one message together are ≤ 24 MB as base64 (18 MB of files): Claude Code 2.1.337 has a "media byte cap" of 24 MB per request on the first-party API (its flags can lower it to 20 MB; 75 MB elsewhere) and leaves out the oldest images and documents beyond it without telling anyone. Measured through the SDK on Haiku: a 16.2 MB PDF went, an 18.4 MB one was left out, and a 77 MB one was left out while a picture in the same message went. Text documents don't count toward it; Claude Code saves an over-long one to a file Claude reads in parts. Before 1.2.1 the limits were 5 MB per image, 20 MB per PDF and 30 MB per message, so a PDF of 18 to 20 MB, or two that together passed 18 MB, vanished silently. They go to Claude before the text. Sent messages and reopened chats show image thumbnails and chips for the rest. Clicking a sent thumbnail opens it in the viewer, titled with the file name (added 2026-12-04); thumbnails still in the message box don't open.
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
- **Permission policy** (`sidecar/src/tools.ts`, `decide`): edits inside the open project are allowed and reviewed afterwards; edits outside it are asked about (denied with a reason before 0.5.0); everything else is asked in the chat (Allow / Allow for this chat / Deny). "Allow for this chat" passes Claude Code's suggestions back with `destination: 'session'`, so Tinkr never writes the user's settings files. A chat with no folder open got no edit tools before 0.5.0. Stopping a turn cancels its pending requests.
- **Protocol v2:** `toolUse` / `toolResult` (shown as rows in the chat; sub-agent tool calls and text are left out), `fileWillChange` (path + text before the edit, or null for a new file; files over 2 MB or binary are skipped), `fileChanged` (sent when that edit's tool result arrives), `permissionRequest` / `permissionCancelled`, and the `permissionResponse` request. `AgentProvider` gained `respondToPermission`.
- **Review store** (`src/stores/review.ts`): the first "before" text per file is its *baseline*, kept across turns until the file is reviewed. A file is listed while its text on disk differs from the baseline, with git-style line counts. Accept = drop the baseline (or move it forward for one chunk); reject = write the baseline back, or delete a file Claude created. User saves and disk changes refresh it. Changes made by shell commands (`Bash`) aren't tracked: only the edit tools are. Switching folders clears it.
- **Diffs in the editor:** files under review show `@codemirror/merge`'s unified diff against the baseline, with Accept/Reject on each chunk. Accepting a chunk moves the baseline; rejecting one reverts it in the document and saves the file right away (it's a review decision, not a draft). An "Accept all / Reject all" bar sits above the file. When Claude edits a file it opens in the editor and jumps to the first change, without taking the keyboard focus from the chat box or a terminal.
- **Changes bar:** above the chat box while anything is unreviewed: file count, +/− totals, Accept all / Reject all (with a confirmation), and per file: open, accept, reject.
- **Selection menu:** a small popup on any selection, Ctrl+L / Ctrl+Shift+L (these replace CodeMirror's "select line" / "select matches"), and a right-click menu (Ask Claude, Request changes, Cut, Copy, Paste) all add a chip to the composer. On send, each becomes a `<selection file lines purpose>` block before the text; the chat shows the chip, not the raw block. A reference with no text still sends ("Explain the selected code." / "Improve the selected code."). This is also how to comment on a diff hunk: select it and Ask or Request changes.
- **Layout:** chat in the center; the file tree is a collapsible sidebar (Ctrl+B) that shows the open-folder screen when no folder is open; the editor panel opens on the right when a file opens and hides with its ⟩ button or Ctrl+Shift+E (default width 40% of the window); the terminal spans the bottom. The window itself never scrolls.
- **Tests:** unit tests for the policy and helpers (sidecar), the chat store (text segments around tool calls, permission answers and cancellation, file events, references and prompt format), the review store (baselines across edits, no-op edits, accept/reject, created files, chunk accept, disk changes), line counts, and selection-to-reference. `e2e/review.e2e.ts` drives real Claude turns (about $0.60): layout, popup + Ctrl+L + right-click menu, a two-chunk edit shown as a diff with one chunk rejected and one accepted (checked on disk), a permission card for `mkdir` that runs on Allow, and a created file deleted on reject.
- **Not done yet:** tracking changes made by shell commands (would need a git-based snapshot), and a per-hunk comment button (selecting the hunk covers it for now).

### Task header and shown pages (2.0.0, decided 2026-12-07)

- An open task's header is one row: back, status dot, its name, Stop (square and word, in the danger color) and a ⋯ menu (Send to background, Widen the panel, plugins' `tasks.menu` actions). Plugins are given the task's title, type and status only.
- A page shown in the chat is as tall as it asks, up to a limit, has the theme's scroll bars unless it styles its own, and Expand opens it over the window with zoom (buttons or Ctrl+wheel). Its sandbox and content policy are unchanged; height, zoom and Escape travel as messages.

### Compact message box and chat cards (2.0.0, decided 2026-12-07)

- Under the message box (`ComposerToolbar.vue`): attach, agent, mode, what is allowed (double tick and a number), one picker for model and effort, plugins' buttons; then a ring for the context and Send/Stop. When the left side doesn't fit it is replaced by one "…" menu holding all of it; it is never squeezed. Stop is grey while Send is beside it.
- Changes to review: one file is named on the line; two or more say "N files" and the list starts folded. The answers of the header and the files share two columns.
- Questions, started chats and the setup notice answer with one word and icons. "Clear all" for waiting messages is text, shown for two or more while nothing runs.
- The picker part `chat.picker` no longer has a separate `data-tk-picker="Effort"`.

### Answering a plan (2.0.0, protocol 29, decided 2026-12-07)

- "Approve (auto)" is the main answer ("Approve (edits)" where the model has no auto mode); icons approve into manual, revise, or reject.
- Revise and reject are both "deny" on the wire, so neither can approve. A `note` on `permissionResponse` makes it a revision: Claude is told the changes and to present the plan again. Without one Claude is told not to present another, to say so briefly and wait. The turn isn't interrupted, and plan mode goes on.
- Only "allow", "allowForChat" and "allowAuto" approve a plan; any other answer refuses it.
- Other agents have no plan mode, so they never show this card.

## Run commands (2.1.0)

- A ▷ in the title bar lists the open project's commands, its Setup command and "Edit commands…". Choosing one opens a terminal tab named after it in the project folder and types the command once the shell has started. An entry can hold several lines, each run in its own tab ("API 1", "API 2"), one tab after another without waiting for a command to finish. Setup is one line. Rows are reordered by their handle or Alt+Up and Alt+Down.
- They are kept in `settings.json` (`run.commands`, by folder) and never read from the project, so cloning a repository can't run anything. No agent tool, plugin API or registered command can add or run them.
- A worktree made by Tinkr shares its project's commands (`run.shared`, saved by Tinkr rather than read from `.git`) and runs Setup (`runSetup` in `src/app/runCommands.ts`).
- Checked with unit tests and a command sent to PowerShell in a real ConPTY. Not seen in the running app.

## Pull request status and branch review (2.1.0)

- **Pull request line:** under the Changes header, read with the user's own `gh` (`pr view`, and a GET of the line comments); nothing is written. Hidden when `origin` isn't github.com or `gh` is missing, signed out or failing. No timer: it looks when the branch or its commits change, on focus or expand after a minute, and on Refresh. "Create pull request" only opens GitHub's compare page.
- **Untrusted text:** titles, comments and check names are stripped of control and direction characters, drawn as text only, and quoted with a warning when put in the message box. Nothing is sent by itself.
- **Compare with main:** in the Changes ⋯ menu. The default branch is `origin/HEAD`, else origin/main, origin/master, main or master; the diff is from the merge base to the working tree, plus untracked files. Read only. Comments (a + on a line, or on a file) are kept in memory and put in the message box as one message with code reference chips.
- **Not done:** comments on removed lines, GitHub Enterprise, more than 100 line comments.
- Checked with `test/branchReview.test.ts`. Not seen in the running app or against a real `gh`.

## Pick an element (2.1.0)

- A button in the Browser panel's header lets the user click an element on the page; it becomes a chip in the message box, not sent. Windows only.
- The outline and the click are the engine's own inspect mode (DevTools `Overlay`), so the page never gets the click and can't fake a pick. Esc, navigation, hiding or closing the panel, and an agent's click or keypress cancel.
- The details are read by a fixed script in the page, so they are untrusted: capped, one line each, escaped, and sent in a `<page-element>` block labelled as the page's words. Field values are never read, password fields are refused, and there is no picture when a filled field or a frame is inside. The address loses its query and non-route fragment.
- Claude also gets a cropped picture; other agents get text.
- Checked with unit tests, the typecheck and `cargo check`. Not tried in the running app, so whether WebView2 honours inspect mode is unproven.

## Rewind with files (2.1.0)

- Claude turns run with Claude Code's file checkpointing (`enableFileCheckpointing`): it copies a file before its Write, Edit, MultiEdit or NotebookEdit tool changes it, per user message. Shell commands' changes are not tracked and never undone.
- Rewind first asks for a dry run (`rewindFiles` with `dryRun`, from a CLI that resumes the chat and sends nothing; it adds only metadata lines to the transcript) and shows a card with a "Restore N files" switch (on), then Cancel and Rewind. A message with nothing to put back rewinds the chat at once; one without a checkpoint (sent before 2.1.0, or added to a running turn) offers the chat only.
- Claude Code can't tell whether a file changed after Claude's edit, so the sidecar keeps a record: after each edit (a `PostToolUse` hook, sub-agents included), a sha256 of the file in `~/.config/tinkr/checkpoints/<chat id>.json`, carried to a new id on resume. Files that no longer match are tagged "changed since", files with no record "not sure", and the main button is then `danger`.
- A real rewind is refused unless a fresh dry run still matches what the card showed (`expect`). The files it replaces are first copied to `~/.config/tinkr/rewound/<time>-<chat>/` with `files.json` (kept 30 days).
- Putting files back is held back while a file it would replace has unsaved editor text, or another chat is running or waiting in the same folder. Afterwards open tabs reload and the review refreshes. The chat is checked first, so a chat that can't be rewound leaves files alone.
- Checked with unit tests and `bun sidecar/scripts/rewind-smoke.ts` (real CLI, Haiku). Not tried in the running app.

## MCP status (2.1.0)

- `/mcp` (Tinkr's own and user-only, so agents can't run it) opens a card over the message box listing Claude Code's MCP servers for the chat's folder: connected, needs sign-in, failed (error on hover), connecting or off, with a refresh icon. Status only: servers are added and changed with `claude mcp`. Claude chats only.
- The card asks a short-lived CLI (`mcpStatus`). Each Claude turn also reports its servers (`mcpServers` event), which drives a small dot under the message box: red when one failed, amber when one needs sign-in. The dot goes once the card has shown those problems, until they change (kept in memory only).
- Only names, states, scope, tool counts and cleaned errors leave the sidecar (`redactSecrets` in `sidecar/src/mcpStatus.ts`), never server configuration.
- Checked with unit tests and against the real CLI's status answer. The card and dot haven't been seen in the running app, and no real failed server has been tried.

## Chats in a worktree (2.1.0)

- A new chat can work in a new git worktree beside the project: the worktree toggle in the message box's toolbar, or the start-chat card's "In a new worktree" box. Offered only at the top folder of a repository with a commit.
- The folder is `<repo>-<slug>` beside the project and the branch `tinkr/<slug>`, named from the first message (the title, from the card) and numbered when taken. It starts from the branch checked out, as last committed, with `--no-track`; uncommitted changes and ignored files stay in the source folder.
- From the message box: ask about leaving the folder, make the worktree, open it, carry over the chat's picks, run Setup, then send. Card chats run behind the chat on screen. Opening a folder keeps the terminals already working in it.
- Only the user's tick on the card makes one: the agent's request has no say, and Bypass and approved follow-ups never make one.
- Records are in `settings.json` (`git.worktrees`, out of reach of `change_setting`). A project's chat list includes its worktrees' chats, marked ⑂.
- **Removing** (the chat's ⋯ menu): only recorded worktrees; refused while it is the open folder, a chat or terminal is working there, it is locked, an operation is stopped half way, or there are changes or untracked files. The dialog names the ignored files that would be deleted. `git worktree remove` without `--force`; the branch is deleted (`git branch -d`) only if all its commits are elsewhere.
- Checked with unit tests on throwaway repositories (Windows). Not tried in the running app or by a real agent using the card.

## Scheduled chats (2.1.0; chosen days and longer repeats 2.2.0)

- A Scheduled panel lists entries: name, prompt, folder (or none), agent and model, mode, and a schedule: every 1 to 24 hours, every 1 to 90 days at a time, or chosen weekdays every 1 to 12 weeks at a time (weeks start on Sunday; a repeat that skips days or weeks counts from its first run). No cron syntax. Header: title and New; each entry's ⋯ has Edit, Run now, Open last run, Pause/Resume and Delete.
- A run starts a new chat behind the one on screen, titled "<name> · <date>". Permission cards wait as usual. Never Bypass; Plan only for Claude; new entries default to Manual.
- Only while Tinkr is open. It looks every 30 s by the wall clock and when the window comes back. Only the latest slot is due, so missed runs happen once. A new entry, a changed schedule or a resume counts from then. Times of day are local: a time the clock skips runs once when it lands, one that happens twice runs once.
- A slot that comes while the entry's last run is going waits for it. At most 3 scheduled chats run at once. A missing folder skips the slot once, with a toast.
- Copies sharing a config folder agree through `<config>/schedule/`: `<id>@<slot>.run` (one copy takes a slot) and `<id>.lock` (a run going; stale after 3 minutes).
- Only the user makes entries: they are in `settings.json` (`schedule.entries`), outside `settingsCatalog.ts`, not in the plugin API and never read from a project. An entry changed on disk while a window runs waits there for Allow.
- Checked with `test/schedule.test.ts`. Not tried in the running app, with two real copies, or through real sleep or a daylight-saving change.

## Galleries and sound players (2.2.1)

Two or more cards shown one after another make one gallery; tool lines between them don't break it, agent text and the user's messages do. `screenshot`, `record` and `show` take an optional `group` name: the same name joins cards across text (until the user's next message), different names keep sets apart. The rules are `chat/gallery.ts` (tests: `test/gallery.test.ts`).

A gallery is one card with Back, Next and a counter, keeping its first item's shape; the viewer adds thumbnails and arrow keys (`app/galleryView.ts`, `ViewerItem.set`). Sounds alone are a playlist. Tinkr draws its own sound player from theme tokens (`SoundRow.vue`), with one remembered volume (`chat/cardSound.ts`), in place of the webview's.

The viewer's thumbnails show a video's frame and a page drawn small (in the card's sandbox).

Checked: unit tests, the typecheck, the components in headless Edge under three themes, and a dev copy on Windows with real Claude turns (every card type, named groups, paging, the viewer, markup, playback, reopening the chat, light theme). Not tried: other agents, Linux, macOS; no sound has been listened to.
Cursor styles: Settings > Chat has "Reply cursor" (the block at the end of a streaming reply) and "Message box cursor", each Blink (default), Pulse, Smooth, Steady or Off. The message box cursor is drawn by CodeMirror (`drawSelection`) so it can be styled.

## Deleting running chats (2.2.2)

- **From the list:** Delete is always offered. For a chat that is working (or has a working chat inside it) the question says it is stopped first. `deleteChat` (`stores/chat.ts`) then calls `stopAndWait`: it clears the chat's queued messages, pending command and helper links, waits for a turn that has no id yet, aborts, and waits (10 s at most) for the turn's end, since the end is what saves the chat and deleting before it would leave a copy. If it won't stop, nothing is deleted and `chatsError` says so. With the chats inside deleted too, each is stopped and deleted deepest first.
- **`delete_chat`** (`chat_id`, optional `delete_nested`), a change tool for every agent: a session id or a `chat-N`. The app checks first (`checkDeleteChat`: it exists, it isn't the chat that is asking or one that chat is nested in when `delete_nested` is on) so the user is never asked about one that can't go, and the card names the chat by its title and says if it will be stopped. **Asked every time, in Auto and Bypass too, never "for this chat"** (`once`, `askInAuto`, `keepsAsking`): it can't be undone. Agents can't delete their own chat; the user does that from the Chats panel.
- **A chat with no saved file can still be deleted.** A chat open in Tinkr is listed from memory, so it can outlive its transcript, and Claude Code's delete then failed with "Session … not found" on every try. `deleteChat` (`sidecar/src/history.ts`) now looks in the chat's folder, then in every folder, and if there is no transcript anywhere counts the chat as deleted. Other errors are still shown. How the one reported chat lost its transcript isn't known.
- **Not tried:** a real agent deleting a running helper; deleting a chat that is waiting on a permission card.

## Agents can do what the UI does (2.2.3)

Before 2.2.3 some things only the user could do, with nothing saying agents shouldn't: write a project's About, add a project's folders and files, schedule a chat, pin a chat, change a chat's model, open a file in the editor. They are tools now, for every agent, built the way `rename_chat` and `delete_chat` are: a tool in `sidecar/src/pluginTools.ts`, a gate in `sidecar/src/tinkrGate.ts`, the work in the app (`src/app/projectTool.ts`, `scheduleTool.ts`, `chatTool.ts`, `openFileTool.ts`), dispatched in `stores/chat.ts` and `plugins/report.ts`. Shared types: `shared/chatProject.ts`, `shared/scheduleTool.ts`.

- **How they ask:** each change goes to the app first (`checkProject`, `checkSchedule`, `checkChatChange`), which refuses what can't happen and says what would, in full (a new About is shown whole). The user is asked with that text. The app plans again when it does the change, since things may have moved in between. Tools that have a free half (`list_projects`, `list_schedules`) never ask; `list_projects` gives the About only of the asking chat's own project.
- **Allowed "for this chat"** (as renaming is): project About, rename, create, remove folder; schedule pause, resume, delete; pin, unpin, set model, set effort; open a file.
- **Asked about every time, in every mode, bypass included** (`keepsAsking`): deleting a project or removing its file; adding a project folder or file and moving a chat between projects (all three widen what chats may read); creating, editing or running a scheduled chat (it starts a chat later with nobody watching). "Allow for this chat" is never offered for them.
- **`change_project`:** ops create, rename, set_about, append_about, delete, add_folder, remove_folder, add_file, remove_file, move_chat. The About is capped at 4000 characters and refused, not cut, if over. A project is named by id or exact name. add_file copies a file in (at most 20 MB), or since 2.6.0 several at once (`paths`, at most 20): they are checked together, one that can't be copied refuses the lot, and one card lists every path, shown whole.
- **`change_schedule`:** ops create, edit, pause, resume, delete, run_now. `repeat` is the form's choice (unit, every, days, at) and goes through `fromChoice`, so it saves exactly what the form would. An agent can only choose the modes "default" and "plan", never auto, but an edit keeps an entry's mode, and the card says when it is auto.
- **`change_chat`:** pin, unpin (top-level chats only), set_model (a value the chat's picker offers; the chat must be open) and set_effort, from the chat's next message.
- **`open_file`:** only inside the open folder, `..` refused; outside it is the user's click, as before.
- **Left as they were, on purpose:** a worktree for a started chat (only the user ticks it on the card), signing in or out, slash commands that loosen permissions, stopping a task.
- **Not built (no tool yet):** fork, rewind and the terminal panel.
- **Tests:** `test/projectTool.test.ts`, `scheduleTool.test.ts`, `chatTool.test.ts`, `openFileTool.test.ts` (stand-ins are passed in; `mock.module` is global to a test run and broke other files), `sidecar/test/changeProject.test.ts`, `changeSchedule.test.ts`. Not tried: a real agent turn using any of them; other agents; the cards' wording on screen.

## Exporting chats and projects (2.2.4)

- **From the Chats panel:** "Export…" is in a chat's ··· menu and in a project's. Project rows have the ··· button on hover (and a right-click menu) with Rename, Export…, Delete project… and what plugins add to `project.menu`, the same as the overview's menu. The Save dialog asks first; nothing is read if it is cancelled.
- **A chat's zip:** `chat.md` to read, `chat.json` with the same for a program, and `attachments/` with the pictures, sound, video and pages it showed and the pictures attached to messages. Tool calls are one line each; sub-agents' own steps aren't included. Only pictures attached to a message are kept by the transcript, so other attachments are named, not copied.
- **A project's zip:** `project.md` and `project.json` (name, About, folder paths), `files/`, `memory/`, and `chats/<title>/` as above for every chat in it. What is in the project's folders stays out.
- **Parts:** `app/exportZip.ts` builds it (everything it reads is passed in), `app/exportRun.ts` is the menu's dialog and write, `app/exportTool.ts` the agent's side. The zip is made in the window with `fflate`.
- **`export_zip`** (`project` or `chat_id`, optional `path`): neither means the asking chat. `path` is a full path to a new `.zip`, or a folder; left out, Downloads. It never replaces a file. Asked before, with what goes in and the full destination; can be allowed for the chat; refused in Plan mode.
- **Reaching outside the open folder:** the window can only read and write folders that were opened. Two Rust commands cover the rest: `path_info` says what is at a path and grants nothing, and `new_export` makes a new empty `.zip` (never over a file) and lets the window write that one. This also fixes 2.2.3's `add_file` and `add_folder`, which refused every path outside the open folder; `add_file` now allows the one file after the user has approved it.

## Previewing project files (2.2.5)

The project overview's gallery was built (2.1.0) before chat galleries (2.2.1), and kept its own click handling: one picture or page at a time, sound and video jumped to their chat, and an added file that wasn't a png, jpg, gif or webp did nothing at all.

- **One viewer:** a click opens `openGallery` (`app/galleryView.ts`) on that item, with Back, Next and thumbnails over everything the overview's gallery is showing.
- **Added files** (`chat/filePreview.ts`): png, jpg, gif, webp, svg, the common sound types, mp4, webm and html become the same cards a chat shows (pages in the same sandbox). Anything else that reads as UTF-8 text is shown as text, markdown drawn with raw HTML escaped and links going where web links go; the first 200,000 characters.
- **The rest** (`app/fileViews.ts`) gets "Show in file manager", and for documents (pdf, Word, Excel, PowerPoint, OpenDocument, rtf) "Open". The Rust command `open_document` opens only those types and only from `chat-projects/` or a project folder the window was given: nothing that runs, whatever the window asks.
- Added files also have "Show in file manager" in their ··· menu.

## Claude's task list (checklist fixes)

- TaskCreate and TaskUpdate take effect when their results come back, so a task made and started in one message keeps both, and a failed update shows nothing.
- After each, the sidecar reads what Claude Code saved (`~/.claude/tasks/<session>/<n>.json`, or under `CLAUDE_CONFIG_DIR`) and shows that, so tasks from before a restart are known. The format is not documented: without the files, the list built from the calls is used.
- The card shows finished tasks, then the ones being worked on, then the rest.
- Its count line folds the card to one line, which still names the task being worked on (`chat.todosFolded`, for every chat).

## Plugin and theme API gaps (2.5.0)

A review of installed plugins and themes found them reading agents' transcript files, scraping the page and copying neighbouring styles. 2.5.0 gives them members for that; the contract is `src/plugins/api.ts`.

- **What a permission covers.** Content goes behind a permission whose wording already says it: chat rows, titles, tool summaries and to-dos behind "agent"; context, tokens and cost behind "usage". `app.*` gives names and states only. Questions and permission cards are never handed out. Reading terminal output is new power, so it has its own permission, "pty:read".
- **Chat data** is the open chats only (`chat/pluginView.ts`, `plugins/agentChats.ts`). Nothing watches messages until a plugin subscribes. Tokens are the SDK's main-loop usage; a turn's own cost is `turnCostUsd` (`sidecar/src/turnUsage.ts`), since `total_cost_usd` carries on across a resumed chat.
- **Places:** four right-click menu slots, four more `ui.mount` slots, editor selection, decorations and file viewers (`stores/editorExtras.ts`), terminal list, exit and output, setting types color, file and folder.
- **Themes:** `text-scale` and `motion` tokens, light and dark sides for "system" themes, `url("./…")` in theme CSS (`theme/cssUrls.ts`), more named parts, theme variables in `show` pages.
- **Folders:** a plugin running `workspace.openFolder` or `chat.openIn` with a folder is asked about (`plugins/folderGuard.ts`), since the open folder bounds "fs".
- **Left out:** printing to a terminal, a terminal inside a panel, and scaling text drawn inside SVG cards.
- **Color settings** open Tinkr's own picker (`components/settings/ColorPicker.vue`, arithmetic in `app/color.ts`), not the system's dialog. It saves when a drag ends, not during it. Plugins add swatch groups and tabs of their own (`ui.registerColorSwatches`, `ui.registerColorMode`; `stores/colorExtras.ts`) and style it by the `color.*` parts. A mode is added beside Tinkr's tab and can't replace it, so a broken plugin can't take picking away.
- **Reachable by plugins and themes:** each new piece has a part (`editor.view`, `editor.view.button`, `editor.mark`, `slot` with `data-tk-place`), margin marks take their own classes, and the view toggle is the command `editor.fileView`. Copying a light-and-dark theme keeps both sides. Left closed on purpose: the folder confirmation, a system dialog so the plugin asking can't restyle it. A margin mark can be clicked (`onGutterClick`), and `registerMargin` takes clicks on any other line (part `editor.margin`, with an optional hover hint). Marks follow their lines through edits, undo and a reload from disk, the plugin reads and hears the new line numbers (`DecorationHandle.get` / `onDidMove`), and `editor.cursor()` serves a toggle key. This was tried with a breakpoint plugin in a second copy, with real clicks and typing. A file changed while it isn't open keeps its old line numbers.
- **Reply cost:** the line under a reply shows that turn's cost (`turnCostUsd`), not the chat's running total; `/usage` shows the total.
- **Checked** with unit tests, the typecheck, and a tour plugin in a second copy on Windows with two Haiku turns. Not tried there: the folder confirmation (a native dialog), the file and folder pickers, a compaction, and agents other than Claude.

## File types for file settings (2.6.0)

- A `file` setting in plugin.json can list `extensions` (bare, such as `["mp3", "wav"]`), which Browse... gives the system's dialog as its one filter (`browseOptions` in `plugins/settingsSchema.ts`). An empty or badly written list leaves the setting out with a reason, as other bad entries do; on other types the field is ignored.
- It only narrows the dialog. A typed path, or one in settings.json, isn't checked against it, so plugins check what they use.
- 2.5.0 ignores the field, so a plugin using it doesn't need `minTinkr` 2.6.0.
- **Checked** with unit tests and the typecheck. The dialog with a filter hasn't been opened in the running app.

## Main folder and moving a chat (2.6.0)

- **Main folder:** a chat project's overview opens in its main folder, so a message sent there starts a chat in it. It is the first added folder (else the project folder), or the one the user pins; pinning the main one again means none (`ChatProject.main`, `mainFolder`). Only the user sets it: `change_project` has no op for it.
- **Moving a chat** (`sidecar/src/moveChat.ts`): Claude Code stores a transcript in a directory named after the folder and resumes it only from there. Its `/cd` is terminal-only, so Tinkr moves the file (and the directory beside it) and rewrites each entry's `cwd`. Checkpoint entries are dropped, since their paths are relative and a rewind would write old files into the new folder. Folder paths whose directory name would pass 200 characters are refused. Claude chats only.
- **Who:** the user from the chat's menu; an agent with `change_chat` `set_folder`, asked every time in every mode because it widens what the chat can read and change. A working chat moves when its reply ends.
- **Checked:** by hand against Claude Code 2.1.331, a moved chat resumed with the same id and its memory, running in the new folder.

## What's new and guided tours (2.6.0)

- **The offer:** on the first start after updating, a card names the version, gives the update a few-word headline and lists every change under New features, Enhancements and Bug fixes, with "See what's new" and "Not now". Releases are listed in `src/tour/releases.ts`, newest first, and the newest one is offered, so a patch release with nothing to announce is left out. `whatsNew.seen` in settings.json holds the version last seen. Tinkr before 2.6.0 saved none, so an update is told from a first install by the `storage.movedFromBrowser` mark every earlier start left. `app.showWhatsNew` turns the offer off; the command "What's new in Tinkr" and Settings, About open it any time. About also has "Take the tour" for every release that has a tour, so tours are kept.
- **Earlier versions:** the card's arrows and version list go back to 1.0.0 (`src/tour/pastReleases.ts`, written from the GitHub release notes). Only the newest release has a tour; the others show "Close". Plugins can't add entries: this is Tinkr's own history.
- **The tour:** a spotlight on one named part and a card beside it. The dimming lets clicks through, so features can be tried during it. The card keeps off cards where Claude is waiting and open menus (`src/tour/place.ts`). A step may open or float a panel; the float it made is removed afterwards.
- **Pictures** (`src/assets/whats-new/`) are for what needs the user's own data to show, made from made-up data in a development copy. They stay as long as their tour does, and ship in the app, so keep them few and small. Nothing is fetched from the web.
- **Plugins and themes:** `api.ui.showTour` (the "ui" permission) runs a tour of a plugin's own, with its name on the card; pictures follow `showImage`'s rule. Parts `tour`, `tour.spotlight`, `whatsNew`, `whatsNew.hero`, `whatsNew.versions`, `whatsNew.section` and `titlebar.layout`. The offer card itself is closed to plugins: it is Tinkr speaking about Tinkr.
- **Checked** with unit tests, the typecheck, and a second dev copy on Windows: the update path, every step with real clicks, no second offer after a reload, a 480x360 window, and a test plugin (a refused picture, an action, a step that throws, unloading mid-tour). Not tried: a real install over 2.5.0, light and see-through themes, the Browser panel under a tour, Linux and macOS.

## Cards beside text, inline marks and plugin reach (2.7.0)

Replies were a column of paragraphs with cards between them, and a plugin could only add whole blocks. 2.7.0 lets a card sit beside the text it explains, lets a plugin mark up words inside a sentence, and fills several plugin gaps found while planning it.

- **Cards beside text.** A fence language may end `@right` or `@left` (`splitFenceWord` in `chat/blocks/split.ts`; any other suffix is ignored, and a name can't contain `@`, so no clash). Placed cards float beside the paragraph after them. Tables, dashboards, flows, compares, forms, timelines, boards, graphs and diffs set `aside: false`, so they stay full width; a plugin's block can too, or set `aside: { width }` (default 260, clamped 120 to 480). Placed cards never join a gallery, and a gallery is broken by one. Headings, rules, tables, code, math, other cards and lists (`display: flow-root`) clear the float. `.md.replies` is an inline-size container (`md-reply`), so below 560px of its own width the card unfloats between paragraphs: that is the narrow fallback. User bubbles are not containers (they shrink-wrap). Claude is told to use it at most once a reply and never as decoration (`sidecar/src/replyBlocks.ts`). Reading order: a card is supplementary; the paragraph still reads on its own.
- **`svg` block.** `chat/blocks/svgSanitize.ts` is a string scanner, not a DOM parser: the output is rebuilt from an allowlist of elements and attributes (no script, `foreignObject`, `use`, `image`, links, event attributes or url references; `style` keeps looks only), ids are prefixed per picture, and limits (20,000 characters, 300 elements, 40 attributes each) turn into descriptive errors. `var(--tk-*)` colors are allowed, so a theme restyles it.
- **Chat width.** Setting `chat.contentWidth` (480 to 2400, default 780) sets `--tk-chat-width` on the chat; the column, the queue and the message box follow it. Claude can change it through `change_setting`.
- **Inline marks.** `api.chat.registerInline` (`chat/inline/`): a markdown-it core rule turns inline code of the form `prefix:value` into a `span` with `data-tk-part="chat.inline"`, `data-tk-inline`, `data-tk-value` and up to six `data-tk-*` attributes from the plugin (reserved names are dropped). The plugin's `label`, `attrs` and `hover` run while drawing and a throw only leaves the code plain. Hover and click are delegated from `MessageBody.vue` (and work with keyboard focus). `when(chat)` scopes a mark, or a block's note to Claude (`chat/appliesTo.ts`), to one chat project; where no chat is known, a scoped mark stays off. `blockNotes(chat)` sends Claude the notes that apply. `<html data-tk-project>` names the chat project on screen for themes.
- **`table` setting.** Rows of typed cells (`text`, `number`, `color`, `boolean`, `select`), up to 8 columns, 100 rows by default (500 at most), cell text up to 200 characters. A stored value is cleaned to the columns (`usableValue`), and compared by content (`sameValue`) since it is a new array every time. Claude's `change_setting` refuses one, and a card template's params can't use it.
- **Edit ranges.** `agent.onDidRunTool` adds `edits: [{ path, startLine, endLine }]` to the call's end, from the text before (`fileWillChange`) and after (read once `fileChanged` arrives), by `changedLines` in `stores/review.ts`. The end is told after the read. `app.onDidRunTool` is unchanged (names only).
- **Message box and terminal.** `agent.insertText` appends to the draft; `agent.registerCompletion` offers a list after a one-character trigger (not `/` or `@`, which are Tinkr's) in `CompletionMenu.vue`, with the same keys as the `@` file list. `terminal.registerLinks` takes a regular expression and makes matches Ctrl/Cmd-clickable through one xterm link provider that reads the registry on every line, so later plugins work in open terminals. It reads the terminal's text, so it needs "pty:read".
- **Reading what the user keeps (new permissions).** `projects:files` lets a plugin list and read (as text, up to 200,000 characters, no folders, no symlinks) the files added to a project and the top-level files of its folder. `memory:read` lets it search the notes under `memory/global` and the open folder's, not other projects' and not notes marked as having read outside content (`plugins/memorySearch.ts`). Both are read only; no plugin can write memory. The approval card says in words that it reads what is written in them (`plugins/approval.ts`). A broader read would change what "projects" promises ("not what they say"), so these are separate permissions rather than extra reach for it.
- **Left out:** language support (editor and chat-fence languages), a later release. Chat-project memory notes aren't searchable by `memory.search`. A completion's `suggest` is synchronous.
- **Checked** with unit tests (`asides`, `inlineMarks`, `svgBlock`, `settingsTable`, `changedLines`, `completions`, `terminalLinks`, `memorySearch`) and the typecheck, then in a second dev copy on Windows (2026-12-11) with a test reply pushed into the chat store (no Claude turn) and real mouse and key events over DevTools, and a `lutrosis-markup` test plugin (inline marks, a `#` completion and a table setting):
  - **Worked:** `stats@left` and `svg@right` float and wrap, and a heading clears them; at a chat width of 480 the cards drop between paragraphs and get their header buttons back; at 1400 the chat is wide with the cards beside the text; the width setting changes `--tk-chat-width` live; marks are styled from the plugin's table, an unknown name is dimmed, a scoped mark stays plain code in a chat outside its project, and a hover card shows on pointer hover; `#fi` offered "Fire", Tab put `` `tag:Fire` `` in the draft; the table setting shows rows, a color picker, a select, remove and "Add row" and its edits reach the chat; the What's new card shows 2.7.0 (with only "Close", having no tour).
  - **Found and fixed here:** a tall `svg@right` scaled to the card's width and ran about 690px high (now capped at 220px beside text), and table setting rows wrapped with nothing grouping them in a narrow panel (each row is boxed).
  - **Not tried in the running app:** `terminal.registerLinks`, `agent.onDidRunTool` `edits` (needs a real Claude turn that edits a file), `projects.files` / `readFile`, `memory.search` and the approval wording for `projects:files` and `memory:read`, a mark scoped to a real chat project, how Claude writes asides and marks on its own, and Linux and macOS.
