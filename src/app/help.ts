// What the agent's `tinkr_help` tool answers: short articles about using Tinkr, so a
// user can ask "how do I restart the agent?" and get a right answer without the agent
// having Tinkr's source. Shortcuts are looked up as the articles are written, so they
// are the user's current ones. When the interface changes, change the article with it.

import { useKeybindings } from '../stores/keybindings'
import type { Report } from './manage'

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
      '- A card for a file in another folder can offer "Allow files in any folder for this chat", in Claude chats too. It never covers commands, plugins, settings folders such as .git or other sensitive files. It is listed under "Allowed", where it can be taken back.',
      '- A permission card may offer to allow the same thing for the rest of the chat: one exact command, edits inside the chat\'s folder, or one of Tinkr\'s tools. Network access, extra permissions, moved files, files outside the folder or in .git, .codex, .claude, .github and the like are still asked about, and so is every file change in a chat without a folder. Gemini offers it for Tinkr\'s tools only.',
      '- "Allowed: N" under the message box lists what a chat may do without asking, and takes it back. It\'s all forgotten when the agent restarts or Tinkr closes.',
      '- Bypass permissions is in the mode picker for every agent, Claude too, marked with a warning. In it nothing is asked before commands, file changes or Tinkr\'s tools. Questions and plans still wait for you, Tinkr\'s own refusals still apply, and changing the settings that decide what chats and plugins may do is still asked about. It is never the mode a new chat starts in, and lasts until Tinkr closes.',
      '- They have the same Tinkr tools as Claude, plugins\' tools included. In OpenCode a call to one can show a second card, OpenCode\'s own.',
      '- Model and effort are picked under the message box, from the list the agent gives. Their chats are saved by Tinkr and listed with the others, where they can be reopened, renamed and deleted.',
      '- The status dot shows which agent the chat on screen uses. /plan and /mode are only for Claude. /usage shows that agent\'s limits, and the slash menu lists its own commands (such as /compact).',
      '- Settings, Account has a card for each installed agent: who is signed in, usage, sign in (types the command into a terminal) and log out.',
      '- Each card also has a button for adding usage credits: it opens the vendor\'s page in your browser (for Gemini it types agy into a terminal, where /credits is). Tinkr buys nothing itself.',
      '- Codex\'s card shows its credit balance and any free limit resets, with "Use a free reset…". It asks first, since a used reset can\'t be undone. Only you can do this: no command, plugin tool or agent has a way to.',
      '- Edits they ask about are shown for review; a file changed by a command is not. Not there for them: attachments, Plan mode, handing messages to a running turn (a message sent while one runs is sent after it), forking and rewinding, /btw, and background tasks.',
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
      `- New chat: ${key('chat.new')}. Past chats are in the Chats panel, where they can be reopened, renamed and deleted. They are shared with the Claude Code CLI.`,
      `- A chat can have a project folder or none. Open a folder: ${key('workspace.openFolder')}, or the project menu in the title bar.`,
      '- Under the message box: attach files, and pick the mode, model and effort for this chat. Defaults for new chats are in Settings, Chat.',
      '- Modes: Auto (Claude Code approves or blocks actions itself), Manual (asks before edits, commands and network access), Plan (nothing changes until the plan is approved), and Bypass permissions (asks nothing).',
      '- Pictures, PDFs and text files can be pasted, dropped or attached. A picture of any size is shrunk to what Claude sees (2576 px on its long side); PDFs and pictures together can be up to 18 MB a message, and text files 4 MB each. "@" suggests files; "/" lists slash commands.',
      '- Messages sent while Claude works are handed to the running turn; "Send now" interrupts it.',
      '- When Claude asks several questions, the card shows one at a time. Settings, Chat can list them all at once instead.',
      '- Clicking a picture you sent, or a picture card in a reply, opens it large.',
      '- Replies can contain charts, stats, diagrams, checklists, steps, calculators, pictures beside text and equations. Each card has Source and Copy buttons, and table headings sort. Asking for one ("show that as a chart") works.',
      '- Hovering over one of your messages shows Copy, Fork (a new chat from that point) and Rewind (go back to that point).',
    ],
  },
  review: {
    title: "Reviewing Claude's changes, and asking about selected code",
    body: (key) => [
      "- Files Claude changes are listed above the message box and shown as diffs in the editor. Accept or reject each chunk.",
      '- Changes made by shell commands are not shown for review, and neither are edits outside the project.',
      `- Select code in the editor and use the popup or right-click: "Ask Claude" (${key('editor.askClaude')}) or "Request changes" (${key('editor.requestChanges')}).`,
    ],
  },
  panels: {
    title: 'Panels, the side bar and layouts',
    body: (key) => [
      '- Panels are cards. Drag a tab to move, split or stack it; drag the gaps to resize. Right-click a tab or header for its menu, including full screen.',
      '- The side bar (the strip on the left) holds pinned panels. Click an icon to show or hide that panel. "+" lists every panel, to open or pin it.',
      `- Show or hide the side bar: ${key('view.toggleRail')}. Chats and Files: ${key('layout.toggleSidebar')}. Editor: ${key('editor.toggle')}. Terminal: ${key('terminal.toggle')}. Close the panel in use: ${key('panel.close')}.`,
      '- Closing the chat panel does not end the conversation.',
      '- Layout presets are in the menu in the title bar.',
    ],
  },
  browser: {
    title: 'The Browser panel: previewing apps and browsing',
    body: (key) => [
      `- Show it: ${key('view.browser')}, or "+" on the side bar. It has one page, with back, forward, reload and an address bar (words that aren't an address are searched for).`,
      '- Web links in chats and the terminal open there; Ctrl or middle click on a chat link uses the system browser. Settings, Browser changes this and the search engine, and clears cookies and sign-ins.',
      '- "Console" shows the page\'s errors and failed requests. It is on for pages on this computer; for other sites there is a switch.',
      '- The "…" menu has Developer tools, Open in system browser and Clear browsing data.',
      '- Agents can open a page there, read its text and console, and take a picture of it (never click or type). Tinkr asks you before each, in every mode; "Allow for this chat" covers one site. OpenCode may ask its own question first.',
      '- Downloads are not saved, and pages are refused the camera, microphone, location and notifications.',
      '- Windows is supported. macOS is untested; Linux has no Browser panel.',
    ],
  },
  windowView: {
    title: 'The Window view panel: watching another window live',
    body: (key) => [
      `- Show it from "+" on the side bar, or "View: Window view" in the command palette (${key('commands.palette')}).`,
      "- Press \"Choose window\" and pick a window (or screen) in the system's picker. The picture is live and view only: clicks in it do nothing.",
      '- It is picked afresh each time. Hiding the panel keeps watching (a dot shows on its icon); closing the panel or "Stop" ends it.',
      '- A minimized window may stop updating.',
      "- Claude can't see what it shows, and can't choose a window.",
    ],
  },
  files: {
    title: 'Files, the editor, search and the terminal',
    body: (key) => [
      `- Files panel: the open folder's tree. New file: ${key('file.new')}. Save in the editor: ${key('editor.save')}.`,
      `- Search in files: ${key('view.search')}. Replace in files: ${key('view.replace')}. Both need Git installed.`,
      `- Terminal: ${key('terminal.toggle')}. It can have several tabs.`,
    ],
  },
  settings: {
    title: 'Settings, themes and shortcuts',
    body: (key) => [
      `- Settings: ${key('view.settings')}. Sections: General, Account, Agents, Chat, Editor, Terminal, Browser, Sound, Appearance, Shortcuts, Files, About. Plugins have their own page there.`,
      '- Themes and see-through are in the Appearance panel. The logo and, on Windows, the taskbar icon follow the theme.',
      '- Hovering over the logo in the title bar shows the version of Tinkr. A dot on it means a newer release is out; clicking it opens the releases page.',
      `- Every command, with its shortcut, is in the command palette: ${key('commands.palette')}. Shortcuts are changed in Settings.`,
      '- You can also change settings for the user with list_settings and change_setting.',
    ],
  },
  plugins: {
    title: 'Plugins and safe mode',
    body: () => [
      '- The Plugins panel lists plugins, turns them on and off, and installs them from a Git repository. Tinkr asks before running one it has not seen.',
      '- Ask Claude to add or change something in Tinkr and it can write a plugin.',
      '- If a plugin breaks the window, press Ctrl+Alt+Shift+S for safe mode, which turns plugins off.',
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
