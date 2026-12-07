# Picking up 2.0 on another machine

Written 2026-12-07. Delete this file before 2.0 is merged.

## Where things are

- All the 2.0 work is on the `browser-control` branch. It is not merged into `main` and not released (the latest release is 1.6.7).
- 2.0.0 is what was going to be 1.7.0, which was never published.
- `SPEC.md` describes each feature. Typecheck and tests passed when this was written (1581 tests).

## Setting up

```bash
git clone https://github.com/mccrosno/tinkr.git
cd tinkr
git switch browser-control
bun install
bun run app
```

You need Rust, Bun, the Tauri prerequisites for your OS, and Claude Code signed in (see "Building from source" in the README). The 2.0 work was only built and tried on Windows.

Plugins are in `https://github.com/mccrosno/tinkr-plugins`: copy the folders you want into Tinkr's plugins folder. Two things there are not on its `main` branch: Voxel Valley 0.16.2 (branch `voxel-valley-performance`) and the removal of Chimes (branch `remove-chimes`).

## Not yet checked with a real agent

Everything below was only checked with tests and fake events:

- Whether Claude follows the model-tier rules and the "chat" versus "agents" wording.
- Whether the sub-agent model hook's changed input takes effect.
- Sending a running command or sub-agent to the background.
- Reading a reopened chat's saved sub-agents.
- Whether Codex, Gemini, Grok or OpenCode send ACP sub-agents.

## Next: UI overhaul (in a new chat)

Show mock-ups first and wait for a choice before building.

The style to follow is the open task's header in `src/components/TasksPanel.vue` (part `tasks.header`):

- One row: back, status dot, title, at most one small main action that reads clearly (a square and the word "Stop", not a bare icon), then a ⋯ menu that plugins can add to.
- Room between the row and the line under it.
- Footer actions as quiet text. No rows of equal-looking buttons.
- Theme tokens and `data-tk-part` names, no emoji.

Where to apply it, biggest improvement first:

1. Browser panel: the toolbar wraps onto two rows when narrow.
2. Plugins panel: search, filters and buttons stack into three rows.
3. Permission and start-chat cards: rows of equal buttons.
4. Search panel: scattered toggles.
5. Settings panel: two rows of tabs and search.

Not yet judged: the Changes panel with a repository, the chat list, the editor.

## Open question

Plugins and agents can't list or read tasks. The offer: a plugin API to list tasks and watch their status (no conversation content), and a read-only agent tool listing tasks across chats that asks before reading another chat's sub-agent. Neither could stop a task. Not decided.
