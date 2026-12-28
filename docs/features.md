# Tinkr features

The full list of what Tinkr does, grouped by area. [The README](../README.md) has the short version.

**Chat**
- Past chats in a list that you can reopen, continue, rename and delete. Claude's are shared with the Claude Code CLI and Claude Desktop's Code tab.
- Other agents: start a chat with Codex, Gemini, Grok or OpenCode instead of Claude, or a local model through OpenCode. See [Agents and memory](agents.md#other-agents).
- Chats with or without a project folder. Paste, drop or attach images, PDFs and text files.
- Mark up any picture in the chat or project: draw, point, select areas, add numbered notes and crop, then add it to your message, copy it or save it, with a mask of the selected areas for image tools.
- Agents can search your past chats, and keep a shared memory that all of them read. See [Agents and memory](agents.md#memory-and-past-chats).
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
- Language servers in the editor: bundled JavaScript, TypeScript, HTML, CSS, JSON and Vue servers give suggestions, hover text, go to definition, rename, find references, parameter hints, formatting, error underlines and semantic colors; plugins can add servers for other languages.
- A file tree with file and folder icons (which icon-theme plugins can replace), a CodeMirror editor, project-wide search and replace, and a built-in terminal.
- Git: switch, create, merge and rebase branches from the title bar, and stage, commit, push, stash and reset in the Changes panel. Diffs and merge conflicts open in the editor, and Claude can help resolve a conflict.
- See the branch's pull request, checks and comments in the Changes panel (needs `gh`), and review the whole branch against main with line comments you hand to the agent.
- Pick an element on a page in the Browser panel and it goes into your message, with a picture of it (Windows).
- Save each project's dev, test and setup commands and run them from the title bar.

**Make it yours**
- Dock, split, stack and resize panels, and save layouts to switch between.
- Group panels so they move, size and hide as one, under a name: "Group with…" in a card's menu, or hold Alt while dropping a tab on a card's side. A group can be a frame with a name or, in Settings, Appearance, just a thin border.
- Float a panel inside a chat (so it is there when you open that chat and nowhere else) or over every chat, and give a chat a layout of its own.
- Built-in themes, each with its own settings, see-through windows (on Windows the desktop is always blurred, which needs Windows 11), animated backgrounds, and your own themes as JSON files. A folder, chat project or chat can have its own theme.
- Plugins with hot reload and no build step. Install them from a Git repository, or ask Claude to write one.
- Remappable keyboard shortcuts.
- After an update, a short tour points out what is new in the window itself.
- Pictures, recordings, pages and sounds shown together make one gallery to page through, with thumbnails in the large view. Several sounds are a playlist.
- Ask Claude for a screenshot or a short recording of the window, shown in the chat or saved into your project. Recordings can be WebP, GIF, MP4 or WebM. (Recording has only been tested on Windows.)

## Shortcuts

| Keys | Action |
|---|---|
| Ctrl+Shift+P | Command palette: commands, files and past chats |
| Ctrl+N | New chat |
| Esc, then Esc | Stop the running reply (from the message box) |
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
