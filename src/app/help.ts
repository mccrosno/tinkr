// What the agent's `tinkr_help` tool answers: short articles about using Tinkr, so a
// user can ask "how do I restart the agent?" and get a right answer without the agent
// having Tinkr's source. Shortcuts are looked up as the articles are written, so they
// are the user's current ones. When the interface changes, change the article with it.

import { useKeybindings } from '../stores/keybindings'
import type { Report } from './manage'
import { RELEASES } from '../tour/releases'

interface Article {
  title: string
  /** `key` gives a command's shortcut in words: "Ctrl+N", or "no shortcut". */
  body: (key: (id: string) => string) => string[]
}

const ARTICLES: Record<string, Article> = {
  agents: {
    title: 'Using Codex, Gemini, Grok or OpenCode instead of Claude',
    body: () => [
      '- A new chat has an agent picker under the message box. Once the first message is sent, the chat keeps that agent.',
      '- Settings, Agents sets the agent new chats start with, shows which are installed, and gives each one\'s install and sign-in commands. Each uses its own account.',
      '- Chats with these agents have Manual (the default: the agent asks before it changes files or runs commands, and may read without asking), Auto and Bypass permissions.',
      '- Auto: Codex (in a chat with a folder) and Grok use their own reviewer, which approves or blocks actions. Codex does not show for review what it changes unasked. OpenCode and Gemini change files in the chat\'s folder and ordinary Tinkr settings without asking, and still ask about commands.',
      '- When an agent wants to show you a picture or sound that is outside the project (a screenshot saved in a scratch folder, say), a card names the file and asks. "Allow" shows that one file; "Allow for this chat" covers pictures and sounds in any folder for the rest of the chat, and is listed behind the double-tick button where it can be taken back. Only pictures and sounds are covered, and the agent does not get the file\'s contents back. Saving a file outside the project is still refused.',
      '- A card for a file in another folder can offer "Allow files in any folder for this chat", in Claude chats too. It never covers commands, plugins, settings folders such as .git or other sensitive files. It is listed behind the double-tick button under the message box, where it can be taken back.',
      '- A permission card may offer to allow the same thing for the rest of the chat: one exact command, edits inside the chat\'s folder, or one of Tinkr\'s tools. Network access, extra permissions, moved files, files outside the folder or in .git, .codex, .claude, .github and the like are still asked about, and so is every file change in a chat without a folder. Gemini offers it for Tinkr\'s tools only.',
      '- The double-tick button with a number under the message box lists what a chat may do without asking, and takes it back. It\'s all forgotten when the agent restarts or Tinkr closes.',
      '- Bypass permissions is in the mode picker for every agent, Claude too, marked with a warning. In it nothing is asked before commands, file changes or Tinkr\'s tools. Questions and plans still wait for you, Tinkr\'s own refusals still apply, and changing the settings that decide what chats and plugins may do is still asked about, as are replacing or deleting a shared memory and some new memories (see the memory topic). It is never the mode a new chat starts in, and lasts until Tinkr closes.',
      '- They have the same Tinkr tools as Claude, plugins\' tools, shared memory and past-chat search included. Every new memory one of them saves is asked about. In OpenCode a call to one can show a second card, OpenCode\'s own.',
      '- Model and effort are picked from one button under the message box, from the list the agent gives. Their chats are saved by Tinkr and listed with the others, where they can be reopened, renamed and deleted.',
      '- The status dot shows which agent the chat on screen uses. /plan and /mode are only for Claude. /usage shows that agent\'s limits, and the slash menu lists its own commands (such as /compact).',
      '- Settings, Account has a card for each installed agent: who is signed in, usage, sign in (types the command into a terminal) and log out.',
      '- Each card also has a button for adding usage credits: it opens the vendor\'s page in your browser (for Gemini it types agy into a terminal, where /credits is). Tinkr buys nothing itself.',
      '- Codex\'s card shows its credit balance and any free limit resets, with "Use a free reset…". It asks first, since a used reset can\'t be undone. Only you can do this: no command, plugin tool or agent has a way to.',
      '- Edits they ask about are shown for review; a file changed by a command is not. Not there for them: attachments (so a marked-up picture can be copied or saved but not added to their messages), Plan mode, handing messages to a running turn (a message sent while one runs is sent after it), forking and rewinding, /btw, and background tasks.',
      '- A local model: set the server\'s address in Settings, Agents ("Local model server"), then pick a model marked (local) in an OpenCode chat.',
      '- "Claude" in the other help topics means the Claude chats.',
    ],
  },
  agent: {
    title: 'The agent status dot, restarting the agent and the agent log',
    body: () => [
      '- The round dot at the bottom of the side bar is the agent status: green (ready), amber or red (something needs attention). While the side bar is hidden, the dot is in the title bar.',
      '- Clicking it shows the Claude Code version, which login is in use, "Show agent log" and "Restart agent".',
      '- Restart the agent when it has stopped or is stuck, or after installing, updating or signing in to Claude Code.',
      '- The agent is the background process that runs the chats. Restarting it does not close Tinkr or delete any chat.',
    ],
  },
  signin: {
    title: 'Signing in, and which account is used',
    body: () => [
      '- Tinkr uses the Claude Code installation and login on this computer, or ANTHROPIC_API_KEY if that is set. The agent status dot shows which.',
      '- Settings, Account (also "Account…" in the agent status dot\'s menu) shows every sign-in. For Claude it has "Sign in again", "Switch account" and "Log out".',
      '- Signing in opens the browser. If it shows a code, paste it into the Account page.',
      '- Logging out or switching affects every use of Claude Code on this computer, not only Tinkr.',
      '- "Free resets and usage credits" there opens claude.ai Settings, Usage in your browser. A free limit reset, if you have one, is used on that page: Tinkr can\'t see or use it. With an API key the button is "Add API credits".',
    ],
  },
  chats: {
    title: 'Chats: new, past, folders, modes, models, attachments',
    body: (key) => [
      `- New chat: ${key('chat.new')}. Past chats are in the Chats panel, where they can be reopened; the ··· button on a chat (or a right click) pins, renames, references or deletes it (a chat that is still working is stopped first). "Reference…" puts a chip for that chat in the message box, so the next message tells the agent to read it (with chats_read); that works for every agent's chats. The magnifier above searches (with more than a few chats). They are shared with the Claude Code CLI.`,
      '- Names: a Claude chat gets the short title Claude Code writes for it, soon after it starts. Until then, and for other agents, it goes by the start of the first message. Rename with the ··· button or /rename.',
      `- A chat can have a project folder or none. Open a folder: ${key('workspace.openFolder')}, or the project menu in the title bar.`,
      '- Under the message box: attach files, pick the mode, and pick the model and effort (one button) for this chat. The ring shows how full the context is, against the Autocompact size if you set one. In a narrow panel these are all behind one "…" button. Defaults for new chats are in Settings, Chat.',
      '- Settings, Chat has two cursor styles: Reply cursor (the block at the end of a reply being written) and Message box cursor. Each can Blink (the default), Pulse, fade Smooth, stay Steady or be Off.',
      '- Settings, Chat, "Content width" sets how wide the messages and the message box get (default 780 px), for large chat panels.',
      `- Dictation: the microphone button beside Attach (or ${key('voice.toggle')}) turns speaking into text in the message box. Words appear a moment after they are said, dimmed while they may still change, and turn into ordinary text when the phrase is over. Nothing is locked while it listens: pause, select and delete what was dictated, type, and keep talking (new words go in at the caret). It sends nothing: Enter sends, and sending also stops dictation. The speech model (Settings, Chat, "Dictation model": Moonshine base or tiny) runs on this computer and is downloaded once, the first time; it is freed a couple of minutes after dictation stops. It needs the microphone to be allowed by the system. Themes can restyle the button (part chat.voice) and the dimmed words (.cm-range-interim inside chat.input).`,
      '- Claude can put a chart, stats, steps, a checklist, a tree, a calculator, a map or a small picture (svg) beside the paragraph it explains, by writing @right or @left after the card name. In a narrow chat the card sits between paragraphs instead. Several in a row on the same side share one slot with arrows to page through them. It does this sparingly; tell it if you want more or fewer.',
      '- The expand button on a card (or Expand in its ··· menu) shows it large over the panels, still live. Cards in a gallery page with the arrows and thumbnails; Esc closes it. In the large view, drag to move it (hold Space or the middle button to move from anywhere, or use the arrow keys). A page Claude shows has a Move button: while it is on, scroll zooms where the pointer is and dragging scrolls the page.',
      '- Files an agent changed wait above the message box: Accept, or the undo arrow. With several, click "N files" to answer them one at a time.',
      '- While a chat is being compacted the line under the reply says "Compacting…", and afterwards a note says how many tokens it went from and to. Settings, Chat has "Autocompact size": the size at which Claude compacts a chat itself, for every model and chat (0 = whatever Claude Code picks).',
      '- Modes: Auto (Claude Code approves or blocks actions itself), Manual (asks before edits, commands and network access), Plan (nothing changes until the plan is approved), and Bypass permissions (asks nothing before commands, file changes or tools; a few things about shared memory are still asked).',
      '- A plan\'s card: "Approve (auto)" approves it and goes on in Auto ("Approve (edits)" on a model without Auto: edits go through without asking). The tick approves it and asks before each edit; the pencil sends it back with the changes you type, and Claude presents it again; the cross rejects it, and Claude waits. Both of those stay in Plan mode.',
      '- Any file can be pasted, dropped or attached. Pictures, PDFs and text files go to Claude in the message; any other file (a zip, a spreadsheet, a program) up to 20 MB is saved in a folder in the system\'s temporary folder, and Claude is told its path, so it can open it with its tools (a week later the copy is cleared). Other agents don\'t take attachments. A picture of any size is shrunk to what Claude sees (2576 px on its long side); PDFs and pictures together can be up to 18 MB a message, and text files 4 MB each. "@" suggests files; "/" lists slash commands.',
      '- Messages sent while Claude works are handed to the running turn; "Send now" interrupts it.',
      '- While a reply is being worked on, the line under it counts the time since the message was sent. When it ends, the reply shows how long it took.',
      '- When Claude asks several questions, the card shows one at a time. Settings, Chat can list them all at once instead.',
      '- Clicking a picture (one in the message box, one you sent, or one in a reply) opens it large, where it can be zoomed and marked up (see the pictures topic).',
      '- Claude and the other agents can search past chats and keep a shared memory (see the memory topic).',
      '- Projects group chats, for example every chat about one game. Make one with the + beside "Projects" in the Chats panel; click its name for its overview. Move a chat in or out by dragging it or from its ··· menu; chats nested under it go with it. A helper a chat starts joins its project, and an agent can only move a chat between projects after you allow it each time.',
      '- A project\'s overview has: About (text only you write, which every chat in it is told; Markdown is drawn, and a long one folds behind "See more"; up to 4000 characters), all its chats, its documents, a gallery, its memory notes (Markdown is drawn when one is opened), its project folder, and folders (add any folder; new chats in it, or a worktree of it, join). Nothing shown in a chat goes into the gallery by itself: use "Keep in project" in the ··· menu of a picture, page, sound or video in a chat, or ask a chat to save one there. A message sent from the overview starts a chat in the project. New ones start in the project’s main folder: the first folder added, or the one whose pin you press (press it again for none). Opening the overview switches to that folder (editor tabs and terminals stay open). An agent can write the About, add folders and files, rename files, and move chats in or out when you ask it to (see the next point); it asks you first, and always asks before adding a folder or file, deleting a file, moving a chat between projects, or deleting a project.',
      '- What a chat can change in a project, with the change_project tool, when you ask it to: the About text (set_about replaces it, append_about adds to the end), the project’s files (add_file copies a file in from any full path, remove_file deletes one, rename_file gives one another name), its name, its folders, and which project a chat is in (move_chat). It asks you first, every time for add_file, remove_file, add_folder, move_chat and delete. So an About text must not say "chats cannot edit project files": they can, through this tool. What they cannot do is edit the added copies in Tinkr’s config folder with their ordinary file tools or the shell (those are refused: to change a file’s contents, remove it and add the new version), or choose the project folder itself (only you set that).',
      '- Asking about projects: list_projects gives each project’s files (as they are on disk now, so a file you renamed outside Tinkr shows its new name), its folder’s files and its chats by id and title. chats_search can be limited to one project with `project`, shows which project each result is in, and takes `limit` up to 100 with `cursor` to go on. The project of the chat asking is free to search; another project’s is asked about, as searching every project is.',
      '- Project folder: on the overview, "Create folder" (in "Tinkr Projects" in your home folder) or "Choose folder…". Documents are the files in it and the gallery is its pictures, sound, video and pages; files you added before are moved into it. Chats in the project are told where it is and can keep its documents up to date: reading there is free, changes are asked about in Manual, go ahead in Auto and are shown for review, and are refused in Plan. Settings and instruction files in it (dot-files, CLAUDE.md, AGENTS.md) are asked about even in Auto. Other agents than Claude ask about every change there. Deleting the project leaves the folder.',
      '- Clicking anything in a project gallery opens it large, with Back and Next through the rest. A document opens in the editor, PDF and office files in their own program, and "Delete file…" in an item\'s ··· menu removes it from the project for good.',
      '- Export: a chat\'s ··· menu, or a project\'s (hover its row), has "Export…", which saves a zip. A chat\'s has a readable chat.md, the same as chat.json, and its pictures and files. A project\'s has its About, added files, memory notes and every chat in it, but not what is in its folders. An agent can export when you ask it to; it asks you first and never replaces a file (Downloads unless you say where).',
      '- Moving a chat to another folder: its ··· menu, "Move to folder…" (Claude chats, not while working). It keeps its messages and works in the new folder from the next one; earlier file edits can no longer be rewound. You can ask an agent to move a chat too; it asks you every time, and its own chat moves when the reply ends.',
      '- Chats in one project can search and read each other without asking, even across folders, and share a project memory. Deleting a project keeps its chats and folders, and deletes its memories and added files.',
      '- Replies can contain charts, stats, diagrams, checklists, steps, calculators, pictures beside text and equations. Each card has buttons to show and copy its source, and table headings sort. Cards with nothing written between them share one gallery, paged with the arrows in the card\'s heading or the arrow keys. Charts and diagrams show values and light up what you point at or reach with the keyboard. Asking for one ("show that as a chart") works.',
      '- Settings > Chat > "Reply style" tells every agent how to lay replies out: Compact (short text), Balanced (cards where they help, the default) or Visual (structure and pictures beside each item). "Load pictures automatically" (Settings > Chat, web pictures) draws a reply\'s web pictures without pressing Load; it is off by default.',
      '- Layouts: Claude can lay a reply out with a container, ":::beside" (a card or picture next to text), ":::columns" (2 to 4 columns) or ":::row" (items in a wrapping row), closed with ":::". A line of --- splits a container into sections. Plugins add their own with api.chat.registerLayout.',
      '- Flow charts: lines are slanted where they bend, break (or hop) where they cross, tall flows wrap into columns, and a retry loop is drawn back to its step. Settings > Chat > "Flow chart crossings" picks Break with ticks, Round hop, Square hop or Plain crossing. A flow with "direction: right" that is too long for the card is cut into rows, each running left to right, with a small box where a line carries on in the next row (if rows would make it much taller, it runs downwards instead). A tall flow with groups folds into columns when the card is wide enough; Expand shows a flow wider, so a big one often folds there.',
      '- A "/" command can be typed anywhere in the message, not only at the start; the list opens when the "/" starts a word (so src/app and https:// do not count).',
      '- Codex, Gemini, Grok and OpenCode now accept pictures and files in the message, and a message sent while one of them is working is steered into the running turn.',
      '- Replies can also contain options compared side by side with a button to pick one, a form of several questions with its own Send, a timeline, a folding tree, a board of columns you can drag items between, a network diagram, and a map. A map downloads nothing until you press Load map.',
      '- A card can look different: ask for it (a skin, one box in another color, bars in a column), or press Card looks in its header to pick a skin and adjust its strengths and sizes without a message. Reset puts it back.',
      '- Card templates: ask the agent to make a card of your own ("make me a card for rolling dice"). It writes it to the cards folder, you are asked first, and it runs only once you allow it, in a sandbox that can’t reach your files or the web. Card looks has the settings it offers, and the card’s menu mutes its sound. Settings, Cards lists them: preview, export, stop allowing, delete.',
      '- Charts and table cards can read a CSV, TSV, JSON or JSON Lines file in the chat\'s folder and filter, group and total it themselves, so the numbers come from the file. The line under such a card names the file and when it was read; reopening a chat reads the file as it is then. A table card has a filter box, sortable headings and pages, can fold rows into groups, and rows you click can be added to your next message with "Tell the agent". A dashboard card puts several cards under shared filters.',
      '- A card’s heading has pin (keeps it in a Card panel of its own, which redraws when its file changes), copy, and a "…" menu: show source, open the data file, tell the agent about it, save as a picture, and copy or save its data as CSV. What you pick in a card shows as a chip in the message box and goes with your next message only; remove it to send nothing.',
      '- Databases: add one in Settings, Data (a SQLite file, SQL Server through sqlcmd with your Windows sign-in, or PostgreSQL through psql). No password is stored. A card that queries one shows the query and a Run button, and nothing runs until you press it; reopening a chat runs nothing. An agent asking to query one itself is asked about every time, in every mode, and not at all in plan mode. Tinkr can’t make a server query read-only, so use a login that can only read.',
      '- When an agent finishes a piece of work and the next step is yours, it can end its reply with two to four buttons (for example "Continue with the next part" or "I\'ll review first"). Pressing one sends it as your next message; the buttons stay only on the last reply, and the one you pressed stays marked. They work with every agent. You can also ask an agent to offer choices like that.',
      '- An agent can spin off another chat that runs on its own (start_chat) rename chats (rename_chat) and, when you ask, delete them (delete_chat; one that is running is stopped first, and you are asked every time, in every mode). Starting a chat asks first, in Auto mode too. A spun-off chat starts in the same folder with the default mode, asks about its own changes as usual, and shows up in the Chats panel; at most 5 started this way run at once.',
      '- An agent can send a message to a chat it started, or one nested under it (message_chat), including while that chat is working: it is handed to the running turn (or queued, for an agent that cannot take messages mid-turn) and the chat\'s reply comes back, unless the agent asks for none. You are asked first, and can allow more for the rest of the chat. The receiving chat is told the message is from the other chat, not from you. Chats it did not start cannot be messaged, so a message can never loop back up.',
      '- Chats an agent starts are nested under it in the Chats panel. The card that asks you first shows each chat on a tab with its instructions, model and effort, with room to add instructions, and lets you choose whether they nest and whether their replies come back (all together, once they have finished). Drag a chat onto another to nest it, or between two to reorder (Alt+arrows too), in a project as well as in the ordinary list ("Sort by date" puts the ordinary list back). Drag a project\'s row to reorder the projects. A project shows its first 5 chats (plus the open one and any that need you) with a Show more button; Settings, Chat sets that number (0 shows all). Settings, Chat sets how deep they nest and has a compact layout for the card.',
      '- The Tasks panel lists sub-agents, background commands and plugin tasks by chat, with tasks started by a sub-agent under it, as nested chats are. Open one to see its result and read everything it was asked and did;from there you can widen the panel, run it again on another model, or convert it to a chat. A running command or sub-agent has a small-window icon button on its line so the agent stops waiting for it. For a plugin task you can fix its model there.',
      '- Agents can list those tasks (list_tasks) and read one (read_task), but not stop or change any. A chat\'s own tasks are read freely; a card asks you before an agent reads another chat\'s or a plugin\'s, every time and in every mode. Plugins with the "tasks" permission can list tasks and their status, not what they say.',
      '- Say "session" or "chat" for one you can watch and talk to; say "agents" for background sub-agents. The model is picked by what a mistake would cost; change it on the card. Settings, Chat has the model for sub-agents, and Settings, Agents names models for the other agents.',
      '- If you ask for a chain ("when the helper is done, start one to fix it"), the card lists what follows and allowing it covers those; each waits under the card before it, where you can cancel it. Any other chat asked for once a reply has come back is shown to you first, except in Bypass. "Do it here" on the card has the agent do the work in this chat.',
      '- You can ask an agent to run a slash command ("run /compact"). A card shows the exact command, every time, in Auto and Bypass too, and it runs when the reply ends. Commands that sign in or out or let the agent do more without asking, such as /mode auto, are refused: type those yourself.',
      '- Hovering over one of your messages shows Copy, Fork (a new chat from that point) and Rewind (go back to that point). In a Claude chat, Rewind asks whether to also put back the files Claude\'s edit tools changed since then. Changes made by shell commands are not undone, files that changed since Claude\'s edit are marked, and copies of replaced files go to ~/.config/tinkr/rewound.',
      '- Type /mcp to see how Claude Code\'s MCP servers are doing. A small amber or red dot under the message box means one needs sign-in or failed. Servers are set up with `claude mcp` in a terminal.',
    ],
  },
  worktrees: {
    title: 'Worktrees: a chat on its own branch and folder',
    body: () => [
      '- A new chat in a git project can work in a new worktree: a folder of its own beside the project, on a new branch, so several chats can change the project at once. Turn on the branch icon ("New worktree") in the message box of a new chat. It starts from the branch checked out now, as last committed.',
      '- Sending makes the worktree, opens it and runs the project\'s Setup command there. When an agent asks to start chats, the card has "In a new worktree"; only ticking it makes one.',
      '- Chats in a worktree are marked ⑂ and are listed in the project they came from as well.',
      '- Remove one with "Remove worktree…" in its chat\'s ··· menu. Tinkr refuses while there are uncommitted or untracked changes, or a chat or terminal is working there. It names the ignored files (such as .env) that would be deleted, and keeps the branch if it has commits that are on no other branch.',
    ],
  },
  scheduled: {
    title: 'Scheduled chats',
    body: () => [
      '- Open the Scheduled panel ("View: Scheduled chats") and press + to add one: a name, what to ask, a folder (or none), the agent and model, the mode (Manual, Auto or Plan; never Bypass), and when: every so many hours, days or weeks. For weeks, pick any days of the week; days and weeks run at a time you choose.',
      '- Each run starts a new chat behind the one on screen, only while Tinkr is open. A run missed while closed or asleep happens once. In Manual mode it waits for your answers like any chat.',
      '- ··· on an entry edits, runs it now, opens its last run, pauses or deletes it. Agents can\'t create or change scheduled chats. An entry changed outside this window waits until you choose Allow.',
    ],
  },
  pictures: {
    title: 'Pictures: the viewer, and marking one up',
    body: () => [
      '- Pictures, videos, pages and sounds shown one after another make one gallery in the chat, until the agent writes text or you send a message (the agent can also name a group, to keep two sets apart). Page with the arrows under the card, or in the viewer with the arrow keys and thumbnails. Several sounds alone are a playlist, with one volume.',
      '- To save memory, a shown page scrolled about two screens away is unloaded and starts afresh when scrolled back to (anything typed into it is gone); Expand opens it large, where scrolling the chat doesn\'t matter. A video is only paused.',
      '- A picture opens large in the viewer: click one in the message box or the chat, or open a PNG, JPEG, GIF or WebP file (up to 50 MB; an SVG opens as text). Pictures plugins show open there too.',
      '- In the viewer: the wheel zooms, dragging moves, double-click switches between the whole picture and a closer look. Escape or Close leaves.',
      '- "Mark up" (the pencil at the top) has these tools (key in brackets): select and move (V), pen (P), highlighter (H), line (L), arrow (A), box (B), ellipse (E), text (T), numbered pin (N), select an area as a box or lasso (S) and crop (C). There are eight colors and three widths.',
      '- Pins and areas are numbered, and each can have a note, listed beside the picture. Double-click a text or numbered mark with the select tool to edit it. Enter finishes text or a note; Shift+Enter starts a new line.',
      '- Keys while marking up: Ctrl+Z undo, Ctrl+Shift+Z or Ctrl+Y redo, Delete removes the selected mark, + and - zoom, 0 shows the whole picture, hold Space or the middle button to move, Ctrl+C copy, Ctrl+S save, Escape steps back and finally leaves. These keys are fixed, and Tinkr\'s own shortcuts wait until you leave.',
      '- "Add to message" attaches the marked picture and puts the numbered notes in the message. From a picture still waiting in the message box it is "Update attachment" and takes its place. Chats with agents that don\'t take attachments don\'t offer it.',
      '- "Copy" puts it on the clipboard and "Save as…" writes a PNG. With a selected area, "Save mask…" writes a black and white PNG of the same size, white where selected, for image tools.',
      '- Marks are kept only while Tinkr runs, for the last 12 pictures. An animated GIF is exported as one still frame.',
    ],
  },
  memory: {
    title: 'Shared memory and searching past chats',
    body: () => [
      '- Shared memory is notes any agent can save and every agent in Tinkr can read in later chats, for one project or everywhere (global). A new chat is given the list of titles, and the agent is told to read the relevant ones before it starts a task. It is separate from Claude Code\'s own memory and CLAUDE.md.',
      '- Agents can also search and read past chats: Claude\'s (Claude Code CLI and Desktop included) and the other agents\' chats made in Tinkr. Only what you and the agent wrote is searched, not tool results or attachments.',
      '- A note holds up to 20000 characters. memory_search takes `offset` to page through a long list, and `brief: true` with a large `limit` to list every note in a scope in one call (id, title, dates). memory_save with an id replaces a note; add `move_to` to move it to another scope (same id), or `merge_ids` to fold other notes into it (or into a new one) and delete them. Merging and moving are asked about like replacing, and the card shows each note that would be deleted. A note can link to another with [[its id or title]]: memory_read says which note each link means.',
      '- chats_search can be limited to one chat project with `project` (its id or name from list_projects) and shows each result’s project. It returns up to 100 chats at a time (`limit`), and `next_cursor` goes on, with a project filter too. A project other than the chat’s own is asked about first.',
      '- Both are on for every agent unless switched off in Settings, Memory. What an agent reads from them goes to that agent\'s provider; OpenCode\'s free models may keep it and train on it. Switching one off stops Tinkr offering it, but the files stay on this computer, where an agent\'s ordinary tools can still read them.',
      '- Settings, Memory also lists the saved memories: open one to read, edit or delete it. "Move to the open project" brings over the memories of a folder that was renamed or moved.',
      '- "Save memories automatically" (Settings, Memory; on by default) has agents save durable facts without being asked. Off, they save only when you ask, and every new memory is put to you first.',
      '- A line in the chat says when a memory is saved, updated or deleted, with "View".',
      '- Asked before: replacing or deleting a memory (every mode but Plan, which refuses all saves and deletes), and a new memory from a chat that has read content from outside the project (web pages, other folders, plugins, past chats, attachments and the like). Every new memory from Codex, Gemini, Grok or OpenCode is asked about, because Tinkr can\'t see everything they read.',
      '- Past chats of this project are read without asking. Another project\'s are asked about first, except in Bypass permissions.',
      '- These checks are not a sandbox: a shell command is judged only by its text, and shell commands, and some edits by other agents, can change memory files without the checks.',
    ],
  },
  review: {
    title: "Reviewing Claude's changes, and asking about selected code",
    body: (key) => [
      "- Files Claude changes are listed above the message box and shown as diffs in the editor. Each chunk has a tick (accept) and an undo arrow (reject). \"Accept\" and the arrow beside it, above the file or above the message box, do the same for the whole file or all files.",
      '- The review bar shows "Change 2 of 4" with up and down arrows to step through the changes. Small green and red marks beside the scrollbar show where the changes are; click one to jump there.',
      '- The Inline | Side by side switch in the review bar shows the changes in place, or "Before Claude" next to "Now". Both views have Accept and Reject for each change. Settings > Editor > "Review Claude\'s changes" picks which one opens first.',
      '- Changes made by shell commands are not shown for review, and neither are edits outside the project.',
      `- Select code in the editor and use the popup or right-click: "Ask Claude" (${key('editor.askClaude')}) or "Request changes" (${key('editor.requestChanges')}).`,
    ],
  },
  git: {
    title: 'Git: branches, changes, commits and merge conflicts',
    body: (key) => [
      '- The branch name in the title bar opens the branch menu: switch, with icons to make a new branch, fetch and pull. The \u22ef beside a branch merges it into yours, or rebases yours onto it.',
      `- The Changes panel (${key('view.git')}) stages, commits, pushes, stashes, and shows history with reset. Clicking a file opens its changes in the editor.`,
      '- The top row has the message, Commit (its arrow: push, sync, amend, undo) and ⋯ (pull, push, fetch, force push, stash, refresh). History is one line a commit: hover for its author and ID.',
      '- On a conflict, the file in the editor has buttons to keep either side or both. Save it, then press the tick (Mark resolved) beside the file in the Changes panel. "Ask Claude" only fills in the message box.',
      '- With a GitHub remote and `gh` signed in, a line under the Changes header shows the branch\'s pull request. Click it for checks and comments; the arrow icon puts one in the message box without sending it. With no pull request, "Create pull request" opens GitHub.',
      '- ⋯, "Compare with main" shows everything the branch changes, uncommitted work included. Click a file for its diff, press + beside a line (or on a file\'s row) to comment, then "Send N comments" puts them in the message box.',
      '- Hooks run for what you press, as in a terminal, but not while Tinkr only reads the repository. Passwords can\'t be typed in: use a saved login.',
    ],
  },
  panels: {
    title: 'Panels, the side bar and layouts',
    body: (key) => [
      '- Panels are cards. Drag a tab to move, split or stack it; drag a gap to resize. Where two gaps meet, drag the spot between them to resize both at once; or drag one gap and move the pointer off its line, and the gap it meets follows too, so a drag can turn from up and down to sideways without letting go. Right-click a tab or header for its menu, including full screen.',
      '- Cards can be grouped, so they move, size and hide as one: "Group with …" in a card\'s menu (the ⋯ button, or right-click its header), or hold Alt while you drop a tab or card on the side of another card. A group has a frame and a title strip with its name: drag the strip to move the whole group (or drop something beside the frame, not inside it), double-click the name to rename it, and use its ⋯ menu to keep its size, hide it, take it apart ("Ungroup") or close all its panels. "Remove from group" in a card\'s menu takes one card out. A group left with one card stops being one. Settings, Appearance, "Groups" switches between that frame and a compact style: only a thin border, no title strip, so the panels keep nearly all the room (drag the border to move the group, double-click it to rename, right-click it for the menu; the card menu has the same choices). Groups don\'t nest, and a floating panel can\'t be in one. A panel you open later never opens inside a group, but one you close from a group goes back into it. Showing any panel of a hidden group brings the whole group back.',
      '- The side bar (the strip on the left) holds pinned panels. Click an icon to show or hide that panel. "+" lists every panel, to open or pin it. Drag a tab onto the side bar to pin it there; drag an icon up or down to reorder, or out into the dock to put that panel where you drop it (a floating panel stays floating).',
      `- Show or hide the side bar: ${key('view.toggleRail')}. Chats and Files: ${key('layout.toggleSidebar')}. Editor: ${key('editor.toggle')}. Terminal: ${key('terminal.toggle')}. Close the panel in use: ${key('panel.close')}.`,
      `- See the theme's background: ${key('view.background')} hides every panel until a key or a click. The layout doesn't change.`,
      '- Closing the chat panel does not end the conversation.',
      '- Panels from plugins can be opened more than once unless the plugin opts out, and so can Window view. "All panels" lists each panel once, without its copies, and has a search box (just start typing): pressing a panel that is already open opens another copy, and a right-click on a row gives Open, Open another, Hide, Close and Pin. A copy stands alone in its own card. To open one: use "Open another" in the panel\'s menu, "Add view" in Window view\'s "…" menu, or "Window view: open another" in the command palette (at most 8). A copy opens beside the one it came from, is remembered with the layout, and is gone when closed.',
      '- Layout presets are in the menu in the title bar.',
      '- Opening a panel from an agent opens it in the chat that asked, as a small window there, and nowhere else; docking it for every chat (scope "window") is a separate question each time, and only the chat on screen may ask it.',
      '- An agent can record the window or one panel (record). A panel that is closed, hidden or in the background is drawn off screen and keeps running, so nothing flashes; a panel on screen is cut out of the window as it is at each moment, and the Browser panel is filmed from the own page of the asking chat (on screen or not), so a layout change meanwhile is not in the clip. An mp4 or webm recording also carries the sound Tinkr itself plays, including the Browser page, never other programs, or says there was none; webp and gif have no sound. A page that only plays after a click can be clicked or marked as used for the recording. The Browser page pushes its own frames, so it records smoothly (30 fps at 30 asked for); `region` records just a part (CSS pixels from the panel or window corner), which is cheaper still, and the answer says the frame rate reached and how long a frame and the file took.',
      "- When an agent arranges panels (list_panels, change_layout) it arranges the chat that asks, not whichever chat you are looking at. A chat that isn't on screen changes only its own view: it is given a layout of its own first if it had none, a panel floating over every chat is left alone, and what you are looking at doesn't move. The answer says which chat it was.",
      '- A chat can keep a layout of its own: "Just for this chat" in that menu (or "Layout: give this chat its own layout" in the command palette). Arrange the panels while it is ticked; that arrangement comes back whenever the chat is opened, and other chats keep the shared one. Untick it to go back. A fork gets a copy.',
      `- A panel can float, in a small window over the dock: "Float in this chat" or "Float everywhere" in its tab's menu, the window icon beside it in the "+" list, or "Float the panel in this chat, or dock it again" in the command palette (${key('panel.float')}). The chat panel itself can't float.`,
      '- "In this chat" puts it inside that conversation: it is seen only with that chat, and hides while another tab covers the chat. "Everywhere" keeps it up over every chat and layout. The pin button on its title bar switches between the two.',
      '- Drag a floating panel by its title bar and size it by its edges; it stays by the corner it is nearest. Its buttons roll it up to the title bar (double-click does too), dock it again (back where it was) and close it. Closing one that floats in a chat leaves the panel where the shared layout has it.',
    ],
  },
  browser: {
    title: 'The Browser panel: previewing apps and browsing',
    body: (key) => [
      `- Show it: ${key('view.browser')}, or "+" on the side bar. It shows the page of the chat you are in, with back, forward, reload and an address bar (a narrow panel keeps forward and reload in the "…" menu) (words that aren't an address are searched for).`,
      '- Web links in chats and the terminal open there; Ctrl or middle click on a chat link uses the system browser. Settings, Browser changes this and the search engine, and clears cookies and sign-ins.',
      '- "Console" in the "…" menu shows the page\'s errors and failed requests; a red dot on "…" means there are errors. It is on for pages on this computer; for other sites there is a switch.',
      '- The "…" menu also has Mark up page, Developer tools, Open in system browser and Clear browsing data.',
      '- Agents can open a page there, read its text and console, take a picture of it, and on Windows click, type and scroll with a cursor you can watch, or run JavaScript. Tinkr asks you before each; "Allow for this chat" covers one site. JavaScript is asked about even in Bypass permissions, and its "for this chat" is separate: it covers any script on that one site. A password field, or a value from an environment variable (which the agent isn\'t told), is asked every time, even in Bypass. "Mark up page" in the "…" menu opens a picture of the page in the viewer, to mark up and add to a message. OpenCode may ask its own question first.',
      '- Pick an element (Windows): the button in the panel\'s header. Click an element on the page to add it to your message (its selector, text, size, styles, component name and, for Claude, a picture). Esc cancels.',
      '- Downloads are not saved, and pages are refused the camera, microphone, location and notifications.',
      '- The page is laid over the panel, above the docked panels and below floating ones, menus and notifications. Moving the panel, or closing it and opening it again, no longer reloads the page.',
      "- Every chat has its own browser page. The panel shows the page of the chat on screen, and switching chats switches pages. An agent in a chat that isn't on screen opens and uses its own page unseen: it never changes the panel or the page you're looking at, and its page isn't slowed down in the background (canvas, timers and sound keep running), so it can be pictured or recorded, with sound, from there.",
      '- A page stays while its panel is closed or its chat is in the background, and ends when Tinkr closes.',
      "- The picture and the recording of a chat's browser are taken from the page itself, so the Browser panel needn't be on screen at all.",
      '- Windows and Linux are supported; macOS is untested.',
    ],
  },
  windowView: {
    title: 'The Window view panel: watching another window live',
    body: (key) => [
      `- Show it from "+" on the side bar, or "View: Window view" in the command palette (${key('commands.palette')}).`,
      "- Press \"Choose window\" and pick a window (or screen) in the system's picker. The picture is live. It is view only: clicks in it do not reach the window. Scroll to zoom, drag to move, double-click to switch between zoomed and whole; the header\'s percentage shows the whole window again. The pencil opens a snapshot for marking up, to send to the chat; the corners button fills the Tinkr window with the view (Esc returns).",
      '- It is picked afresh each time. Hiding the panel keeps watching (a dot shows on its icon); closing the panel or the stop button ends it.',
      '- While watching, the "…" menu has "Change window" (also "Window view: change window" in the command palette). Plugins can add buttons to the header.',
      '- Several can be open at once, to watch more than one window: "Add view" in the "…" menu, or "Open another Window view" in its menu. Each is picked and stopped on its own.',
      '- A minimized window may stop updating.',
      "- Claude can't choose a window. It sees what the view shows only in a picture of Tinkr's window, which you are asked about first.",
    ],
  },
  files: {
    title: 'Files, the editor, search and the terminal',
    body: (key) => [
      `- Files panel: the open folder's tree. New file: ${key('file.new')}. Save in the editor: ${key('editor.save')}.`,
      '- Find and replace in the open file: Ctrl+F finds, Ctrl+H also shows Replace. The bar looks like the Search panel: the Aa, ab and .* switches inside the field (Alt+C, Alt+W, Alt+R), "3 of 12" for where you are, arrows for the previous and next match (Shift+Enter and Enter), and Replace and Replace all (Ctrl+Alt+Enter). The match you are on is stronger than the others.',
      '- Go to line: Ctrl+G opens a bar at the top of the editor. Type 42, 42:8 (line and column), :8 (a column of this line) or +5 / -5 (lines down or up). The editor goes there as you type, Enter keeps the place, Esc goes back to where you were. Find next is on Enter and F3.',
      '- Several cursors work as in VS Code: Alt+click adds one, Ctrl+Alt+Up and Down add one above or below, Ctrl+D selects the next copy of the word, Ctrl+Shift+L all copies, Shift+Alt+drag selects a column, and Esc goes back to one cursor. The status bar says "3 cursors" or "12 selected".',
      '- Folding: the arrows in the gutter, or Ctrl+Shift+[ and ] for the block at the cursor (Ctrl+Alt+[ and ] for all). A folded block shows how many lines it hides; click it to unfold.',
      '- Brackets are colored by how deeply they are nested (three colors in turn); one that matches nothing is red. Brackets in strings and comments are left alone. Turn it off in Settings > Editor, "Color brackets by depth". Themes and plugins can change the colors with --tk-syntax-bracket-1, -2 and -3.',
      '- Code intelligence: for JavaScript, TypeScript, HTML, CSS and JSON files Tinkr runs a language server (a program that reads your project, like the one VS Code runs), bundled with the app. It adds suggestions that know the language (type `document.` and it lists what a page has), hover text with a name\'s type (hold the pointer over it), go to definition (F12, or Ctrl/Cmd and click, even into another file), Rename (F2, in every file that uses the name; the changed files are left unsaved), Find references (Shift+F12), the parameters of a call as you type it (or Ctrl+Shift+Space), Format document (Shift+Alt+F), red and yellow underlines for errors and warnings, and colors that know what a name is (a browser global like `document` or `console`, a class, a function). The chip in the status bar beside the language names the server working on the file and says if it is starting, restarting or has stopped. The server for a project is found from the nearest tsconfig.json, jsconfig.json or package.json above the file. Servers use Tinkr\'s own copy of TypeScript, not the project\'s. Settings > Editor: "Code intelligence (language servers)", "Show errors and warnings" and "Smarter colors"; with code intelligence off the editor works as before. A server\'s own messages are in the Console panel, under language-servers. Vue files (.vue) are served by the Vue language server together with the TypeScript one, so script and template errors both show. The Command palette has "Use the project\'s own TypeScript", which asks first because it runs code from the project and then restarts the servers. When you open a C#, Python, Rust or Go file, a small notice offers that language\'s server; it installs only when you press Install, with the language\'s own package manager, and "Don\'t ask again" is remembered. Settings > Editor lists the running servers, their folder and state, with a Restart button for one that stopped. Plugins can add servers with api.editor.registerLanguageServer and show their own errors with api.editor.setDiagnostics.',
      '- Customizing the editor: Settings > Editor has "Font" (a font family such as Fira Code, monospace) and "Ligatures" (=> drawn as one symbol), which win over a theme. A theme can set the same with the tokens editor-font, editor-ligatures, editor-features, editor-line-height and editor-letter-spacing. Plugins can draw on the text (api.editor.registerDecorator: rainbow indents, marks around letters, their own elements between characters), replace text across lines or draw blocks between lines (a decorator with scope document), name folded blocks (api.editor.registerFoldLabel), add suggestions to the list while typing (api.editor.registerCompletionSource, such as CSS class names inside class="...") and add searches to the command palette (api.palette.registerSource). A decorator that takes too long (over 40 ms, three calls in a row) is turned off and says so in the Console of the plugin. The examples rainbow-indent, vowel-circles, css-classes, editor-fonts and named-folds are in the plugins kit. The editor\'s text area is the part editor.text.',
      `- Running and debugging: a file with a known way to run it has a Run button above the editor (${key('run.file')}), which runs it in a Terminal tab. Which command runs each kind of file is in Settings (Run commands), never read from the project. For Python, JavaScript (Node) and C# files there is also a Debug button (${key('debug.start')}) that starts the debugger: click beside a line number, or press ${key('debug.toggleBreakpoint')}, to set a breakpoint, and the program stops there. The Run and Debug panel (${key('view.debug')}) shows the variables (double-click a value to change it), watches you type in, the call stack and all breakpoints, where the pencil adds a condition, a hit count or a log message; the Debug console shows the debugger's messages and runs an expression in the paused program. Step with ${key('debug.stepOver')} (over), ${key('debug.stepIn')} (into) and ${key('debug.stepOut')} (out), stop with ${key('debug.stop')}, and hold the pointer over a name while stopped to see its value. The first time a language's debugger is missing, Tinkr shows the exact command or download and installs only when you say so. A breakpoint stays with its line as the file is edited, and they are kept for each folder. Plugins can add languages and buttons with api.debug and the editor.toolbar slot; the parts are debug, debug.variables, debug.stack, debug.breakpoints and debug.console.`,
      '- Languages: Settings > Editor > Languages has a switch for each language the editor can color (HTML, CSS, JavaScript, TypeScript, JSON, Markdown, YAML, XML, SQL, PHP, C#, Razor, PowerShell, Python, Shell, Ruby, Lua, Java, Kotlin, C, C++, Rust, Go, TOML, Dockerfile, INI, Diff). A language that is off shows its files as plain text; each one loads only when a file needs it. Razor files are colored as HTML for now. The chip at the right of the status bar names the language of the open file; click it to color that one file as another language, or as plain text, even if that language is off in Settings.',
      `- Split view: the editor can have as many sides as you like, side by side or stacked. Split with the button at the right of a tab bar, ${key('editor.split')}, or right-click a tab for Split right and Split down; or drag a tab to the edge of a side (a box shows where it lands), or onto another side's tab bar to move it there. Each side has its own tabs, and the side you are in has an accent line under its tab. Drag the line between sides to resize; closing a side's last tab removes that side. The same file on two sides is one document: typing shows on both and there is one Save (each side keeps its own undo history). Settings > Editor: "Open files in a new side" (Same side or Beside) and "Dim the side you are not in".`,
      '- Suggestions: while you type, a list shows words already in the file, plus the language\'s own words (HTML tags, CSS properties, JavaScript keywords). Ctrl+Space opens it by hand, Enter or Tab takes the highlighted one, Esc closes it. Turn it off in Settings > Editor, "Suggest words while typing".',
      '- Minimap: a small picture of the whole file on the right edge of the editor, colored like the code. Click it to jump there, or drag the lighter box that shows what is on screen. Green and red bars beside it mark the lines Claude added or removed (the scrollbar ticks step aside while it is on), and amber bars mark Find matches. It hides itself when the editor is narrower than about 500 pixels. Settings > Editor: "Show the minimap" (on by default) and "Minimap shows" (colored code, or plain blocks for very large files).',
      '- Tabs show an icon for the kind of file (the same ones as the Files panel), and the folder after the name when two open files have the same name. A small green mark on a tab means Claude changed that file and it waits for review. Right-click a tab for Close, Close others, Close to the right, Copy path and Show in file manager.',
      '- Code colors: operators, brackets, punctuation, variables, constants, escapes and decorators have colors of their own. A theme or plugin can change any of them with the tokens --tk-syntax-operator, -punctuation, -bracket, -variable, -constant, -escape and -meta (the older ones are -keyword, -string, -number, -comment, -function, -type, -property, -heading).',
      '- Line endings: the editor keeps each file\'s own endings. A CRLF file opened and saved here stays CRLF (earlier versions turned it into LF). The bar under the editor shows Ln and Col and the file\'s ending (LF, CRLF, or Mixed); click it to save the file with the other one, which counts as an unsaved change. A file that mixes endings shows a notice with "Use CRLF" and "Use LF"; until you pick one, saving leaves the lines you did not touch as they were. Claude\'s diff and Reject ignore endings, and Reject puts the file back exactly as it was.',
      '- A Markdown file can be read as a document: the eye button at the right of the editor tabs (also a command, and Settings > Editor > Open Markdown as). The preview shows unsaved edits and Claude\'s, opens relative links and shows pictures from the folder. A file being reviewed shows its text. In chat, a code block tagged md or markdown has the same eye button beside Copy.',
      '- The buttons above the tree make a new file or folder in the selected folder (or beside the selected file): type the name and press Enter. Right-clicking a folder offers the same. The ··· button there has "Close folder". Plugins can replace the file and folder icons.',
      '- Editor tabs stay open when you switch folders or chats, unsaved edits too, and Tinkr reopens them after a restart (not new files that were never saved, or the split arrangement). A chat with its own layout that hides the editor does not hide one that has files open. Only the open folder is watched, so a tab from another folder is checked against the disk when you bring it to the front and before it is saved.',
      '- A picture file opens in the viewer instead of an editor tab (see the pictures topic).',
      '- Right-click a file or folder in Files for "Show in file manager" (Explorer, Finder or the Linux one), "Open" and "Copy path". The editor\'s right-click menu has "Show in file manager" for the open file too. In a reply, a link to a file opens it in the editor; Ctrl (or Cmd) and click shows it in the file manager.',
      `- Search in files: ${key('view.search')}. Replace in files: ${key('view.replace')}. Both need Git installed.`,
      `- Terminal: ${key('terminal.toggle')}. It can have several tabs.`,
      '- Run commands: ▷ in the title bar (with a folder open). "Edit commands…" sets the project\'s commands and its Setup command; picking one runs it in a new terminal tab. A command with several lines opens a tab for each, all started together. They are saved on your computer, not in the project, and only you can add or run them.',
      '- The Console panel (plugins\' messages and errors) has a filter box, a button showing only errors, and a "…" menu to show one plugin or clear. "Fix" on a plugin\'s error asks Claude to fix it.',
      '- Dev mode (Settings > Console, "Dev mode: show Tinkr\'s own errors") also writes errors thrown by Tinkr itself, such as a button whose click fails, a broken panel or an unhandled promise, to the Console under "tinkr". It is off by default. The same error repeated within two seconds is shown once.',
    ],
  },
  settings: {
    title: 'Settings, themes and shortcuts',
    body: (key) => [
      `- Settings: ${key('view.settings')}. Sections: General, Account, Agents, Memory, Chat, Editor, Terminal, Browser, Sound, Shortcuts, Files, About, then Plugin settings. Hover over a setting for the longer explanation.`,
      '- "Claude finished" (the sound and the desktop notification, Settings, Sound) also comes when Claude has answered but a background task it started (an agent, a command left running) is still going, so you are told without waiting for that task. If the task wakes Claude for another answer, you are told again.',
      '- Themes, see-through and Reduce effects are in the Appearance panel (command "View: Appearance"). On Windows, see-through is always blurred and needs Windows 11 22H2 or later (there is no clear see-through), so that the window can snap to screen edges. The logo and, on Windows, the taskbar icon follow the theme: its colors, or its own picture if it has an "icon" (theme files and theme plugins; "iconPixelated": true keeps pixel art sharp).',
      '- A folder, chat project or chat can have its own theme: pick it in "Use for" above the theme cards, then pick a card. It is on while a chat there is on screen; the chat theme wins over the project theme, which wins over the folder theme. "Themes by place" below the cards lists and removes them. change_setting appearance.theme only changes the one used everywhere else.',
      '- A theme\'s CSS loads only its own files, inline data and Tinkr\'s files, plus hosts it lists in "remote" (such as ["fonts.gstatic.com"]); a theme that uses another host doesn\'t load, and the Console names the host to add. Its card in Appearance says "loads from the web" and its tooltip lists the hosts; Tinkr also names them the first time it is on. Only use themes and plugins from people you trust.',
      '- Themes and plugins can also bring skins, which draw controls, cards and the title bar another way: see the skins topic.',
      '- Each of Tinkr\'s own themes has settings (gap between panels, corner rounding, button shape, spacing, side bar and some of its own): ··· on its card in Appearance, then Settings. list_settings with "themes" lists them.',
      '- Hovering over the logo in the title bar shows the version of Tinkr. A dot on it means a newer release is out; clicking it opens the releases page. Built copies check at startup, every hour, and when Settings, About comes into view ("Check for new versions" in General turns it off). About says "Up to date" and greys out "Latest release" once a check has confirmed it.',
      '- After an update to a version with new things to show, Tinkr offers "See what’s new": a short tour that points at the features in the window, without blocking clicks, so they can be tried. The card’s arrows and version list go back through every earlier release. Open the card any time with the command "What’s new in Tinkr" or Settings, About, "What’s new". Settings, About also has "Take the tour" for each release that has one (2.6.0 on). The switch "Show what’s new" in Settings, General turns the offer off.',
      `- Every command, with its shortcut, is in the command palette: ${key('commands.palette')}. Shortcuts are changed in Settings.`,
      '- You can also change settings for the user with list_settings and change_setting.',
    ],
  },
  plugins: {
    title: 'Plugins and safe mode',
    body: () => [
      '- The Plugins panel lists plugins and turns them on and off. Click a name for its details: what it can use, and updating it if it came from Git. Its ⋯ menu has Settings (if it has any), Reload, Open folder and Delete.',
      '- At the top, + asks Claude for a new plugin, ⋯ installs one from a Git repository or opens the plugins folder, and the button in the search box shows all, on or off. Tinkr asks before running a plugin it has not seen.',
      '- "Built in" unfolds Tinkr\'s own parts; the ⋯ on Chat, Editor, Terminal and Browser opens their settings.',
      '- Ask Claude to add or change something in Tinkr and it can write a plugin. For controls in a plugin\'s panel it uses the shared components (see the components topic) rather than writing its own.',
      '- Plugins can add items to the right-click menus of files, editor tabs, chat messages and chats, and content under the message box, under messages, under the Chats list and in the title bar. A plugin that wants to open a folder of its own choosing is asked about first, and reading the terminal needs a permission of its own.',
      '- A card for a plugin\'s tool can allow just that tool for the chat (double tick) or all of that plugin\'s tools (plug icon), until the plugin reloads. In Plan mode only tools that say they change nothing can run.',
      '- Plugins run only the programs the user approved for them ("run:<program>"). A program a plugin starts in the background (a build, a server) is stopped, with everything it started, when the plugin is turned off, removed or reloaded (unless it asked to survive a reload), in safe mode, when the window reloads and when Tinkr closes.',
      '- If a plugin breaks the window, press Ctrl+Alt+Shift+S for safe mode, which turns plugins off.',
    ],
  },
  components: {
    title: 'Components: the shared pieces plugins build with, and the Components panel',
    body: (key) => [
      '- Tinkr has a library of small interface pieces (segmented buttons, tabs, hover cards and more) that plugins use instead of drawing their own, so they look and behave alike and follow the theme. Plugins can add components to it for other plugins.',
      `- The Components panel lists them: Tinkr's first, then each plugin's, with a live example, the props, events, parts and tokens, and code to copy. Open it from "+" on the side bar, or "View: Components" in the command palette (${key('commands.palette')}).`,
      '- At its top, a filter box, Width (200, 400 or 800 pixels, or Fill) to see how each example fits a narrow or wide panel, and Colors (Theme, Light or Dark) to see them in Tinkr\'s light or dark colors under any theme. Examples are only made while near the part of the list on screen.',
      '- A component from a plugin that is off is listed as off, with what to turn on. Where a plugin uses a component nothing provides, it shows a small dashed placeholder with the component\'s name; hovering it says why (its plugin is off, blocked or too old). It fills in when the component appears.',
      '- Tabs, segmented controls and the small buttons on cards are icon-first. The "Controls show" setting (Appearance; change_setting appearance.controlLabels) makes them show icons only (the default), icons with their names, or names only. A plugin or theme can redraw any icon by name (api.icons.register, a theme\'s icons).',
      '- Agents see the same list with the list_components tool, which they use when writing a plugin. Themes restyle components through their part names and tokens (listed in the panel).',
    ],
  },
  skins: {
    title: 'Skins: controls, reply cards and parts of the window drawn another way',
    body: () => [
      '- A skin draws one thing another way: a control (segmented buttons, tabs, switches, chips, sections, icon buttons, panel tabs), the title bar, the side bar, the message box\'s toolbar, the chat and its messages, the Stop button, the permission and question cards, or reply cards. Tinkr keeps what it does: keys, focus, names for screen readers, and the words on the buttons that matter. A theme can bring skins, and plugins can offer them.',
      '- A colour-only skin changes the colours, font or light/dark of Tinkr\'s own look for that thing. A card asks for one with a skin: line (skin: blood); a theme or you can put one on every card (target card:*) or every card of a kind (card:chart).',
      '- Who decides, first that applies: safe mode (always Tinkr\'s look); a skin that failed three times this session; a control that asks for one by name; your choice; the theme\'s; Tinkr\'s look.',
      '- Choose in Appearance > Skins: for each thing a theme or plugin has a skin for, "Follow the theme", "Tinkr\'s look" or one of the skins, with a preview. A skin that fails its checks says why there. "Use Tinkr\'s look everywhere" (also the command "Appearance: use Tinkr\'s look") keeps Tinkr\'s look whatever the theme says; "Follow the theme" undoes it.',
      '- Your choice is the setting appearance.skins.<target> (list_settings shows the targets that have skins; "default" is Tinkr\'s look, and resetting it follows the theme again). Claude changes it as it does other settings, following the chat\'s mode.',
      '- Tinkr checks a skin where it is drawn: every button where it should be, named, big enough, and, for Stop and permission cards, visible and uncovered before it works. If a check fails, that one control is drawn in Tinkr\'s look, and the Console says which skin, which check and why; its element has data-tk-skin-fallback (inspect_ui shows it). After three failures the whole target goes back to Tinkr\'s look until Tinkr restarts, and a notice says so.',
      '- A mistake in a theme\'s skin template is reported in the Console with the file, line and column when the theme loads; the rest of the theme still works.',
      '- To write one, see the plugin guide\'s "Skins" section (CLAUDE.md in the plugins folder): templates first, which need no code and no permission. Code skins need the "skins" permission, and "skins:prompts" to redraw the permission cards and Stop.',
      '- If a look makes Tinkr hard to use, press Ctrl+Alt+Shift+S for safe mode, which shows Tinkr\'s own look everywhere.',
    ],
  },
  releases: {
    title: 'Release notes: what each version of Tinkr added, newest first',
    // The same lists as the "What\'s new" card (Settings > About), so the two can't disagree.
    body: () => [
      ...RELEASES.flatMap((r) => [
        `Tinkr ${r.version}: ${r.headline}`,
        ...r.features.map((f) => `- ${f}`),
        ...r.enhancements.map((e) => `- Also: ${e}`),
        ...r.fixes.map((f) => `- Fixed: ${f}`),
      ]),
      "These are the user-facing notes. The version you're running is under Settings > About.",
    ],
  },
}

export const HELP_TOPICS = Object.keys(ARTICLES)

/** One article, or without a topic the list of them. */
export function tinkrHelp(topic?: string): Report {
  const contents = ['Topics (call tinkr_help with one):', ...HELP_TOPICS.map((t) => `- ${t}: ${ARTICLES[t]!.title}`)].join('\n')
  if (topic === undefined) return { text: contents, isError: false }
  // hasOwn: a topic such as "constructor" mustn't find something on Object.prototype.
  const article = Object.hasOwn(ARTICLES, topic) ? ARTICLES[topic] : undefined
  if (!article) return { text: `There is no help topic "${topic}".\n${contents}`, isError: true }
  const keys = useKeybindings()
  const key = (id: string) => keys.label(id) || 'no shortcut'
  return { text: [article.title, ...article.body(key)].join('\n'), isError: false }
}
