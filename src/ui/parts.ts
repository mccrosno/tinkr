// The named parts of Tinkr's interface: the public contract themes and plugins style
// by, `[data-tk-part~="chat.send"]`. Class names are internal and change freely; these
// don't. Each name is put on its element in the component that draws it.
//
// Adding a part: add it to `PartName` (src/plugins/api.ts) and here, and put the
// attribute on the element. Renaming one is a breaking change: keep the old name on the
// element too for a release (`data-tk-part="new.name old.name"`).
//
// `partsDoc` writes this list into the plugins folder as tinkr-parts.md, so plugin
// authors (Claude included) have it without Tinkr's source.

import type { PartName } from '../plugins/api'

export interface PartInfo {
  /** The exact element that carries the name. */
  element: string
  /** There can be several on screen. */
  repeats?: boolean
  /** Words that may be in `data-tk-state`. */
  states?: string[]
  /** Other `data-tk-*` attributes on the element, and what they hold. */
  attributes?: Record<string, string>
}

const PANEL_ID = { 'data-tk-panel': "the panel's id" }

export const PARTS: Record<PartName, PartInfo> = {
  window: { element: 'Everything inside the window' },
  titlebar: { element: 'The title bar' },
  'titlebar.logo': { element: "The logo button at the left of the title bar (it opens Tinkr's releases)" },
  'titlebar.actions': { element: 'The right end of the title bar: Run, plugins\' buttons, the layout menu and the window controls' },
  'titlebar.search': { element: 'The "Search commands" button in the title bar' },
  'titlebar.branch': { element: 'The branch name in the title bar, which opens the branch menu' },
  'titlebar.layout': { element: 'The layout menu button in the title bar' },
  tour: { element: "A guided tour's card (\"What's new\", or a plugin's `ui.showTour`)" },
  'tour.spotlight': { element: 'The outline around what a tour step points at; its shadow dims the rest' },
  whatsNew: { element: 'The card shown after an update, offering the tour' },
  'whatsNew.hero': { element: "The picture area at the top of the What's new card" },
  'whatsNew.block': { element: "One of the moving blocks behind the logo on the What's new card", repeats: true },
  'whatsNew.logo': { element: "The logo that puts itself together on the What's new card" },
  'whatsNew.versions': { element: "The version chooser on the What's new card, with its older and newer arrows" },
  'whatsNew.section': { element: "A list on the What's new card", repeats: true, attributes: { 'data-tk-kind': 'features, enhancements or fixes' } },
  git: { element: 'The Changes panel' },
  'git.message': { element: 'The commit message box' },
  'git.commit': { element: 'The Commit (or Sync changes) button' },
  'git.file': { element: 'A changed file in the Changes panel', repeats: true, attributes: { 'data-tk-kind': 'M (modified), A (added), D (deleted), R (renamed) or U (untracked)' } },
  'git.history': { element: 'Stashes and history, at the bottom of the Changes panel' },
  'git.history.commit': { element: 'A commit in the history, with its piece of the graph', repeats: true, states: ['open', 'unpushed'] },
  'git.stash': { element: 'A stash', repeats: true },
  'git.branches': { element: 'The branch menu' },
  'git.branch': { element: 'A branch in the branch menu', repeats: true, states: ['active'] },
  'window.controls': { element: 'The box holding minimize, maximize and close (not on macOS)' },
  rail: { element: 'The strip of pinned panels left of the dock (absent while collapsed)' },
  'rail.button': { element: "A pinned panel's button in the rail", repeats: true, states: ['active'], attributes: PANEL_ID },
  dock: { element: 'The area holding the panel cards' },
  card: { element: 'A rounded card holding one or more tabbed panels', repeats: true, attributes: { 'data-tk-panel': 'the id of the panel in front' } },
  'card.header': { element: "A card's tab bar", repeats: true },
  group: { element: 'The frame around a group of cards that move, size and hide as one (a card in a group sits inside it)', repeats: true },
  'group.header': { element: "A group's title strip: the name and the menu button. Dragging it moves the whole group", repeats: true },
  'group.edge': { element: "One of the four edges of a group's border in the compact style, which is the group's handle there (there is no title strip)", repeats: true },
  'group.name': { element: "A group's name, in its title strip", repeats: true },
  float: { element: 'A floating panel, over the dock', repeats: true, states: ['collapsed', 'dragging'], attributes: { 'data-tk-panel': "the panel's id", 'data-tk-scope': '"chat" (over one chat) or "window" (over every chat)' } },
  'float.header': { element: "A floating panel's title bar", repeats: true },
  'tab.icon': { element: "A tab's icon, shown in place of its name when a card's tabs don't all fit", repeats: true },
  tab: { element: "A panel's tab (the pill in a card's header)", repeats: true, states: ['active'], attributes: PANEL_ID },
  panel: { element: "A panel's content, built-in panels and plugins' alike", repeats: true, attributes: PANEL_ID },
  slot: { element: 'What a plugin added with ui.mount, one per plugin per place', repeats: true, attributes: { 'data-tk-slot': "the plugin's name", 'data-tk-place': 'where it is: "chat.belowMessage", "titlebar.end" and so on' } },
  chat: { element: 'The whole chat view' },
  'chat.messages': { element: 'The scrolling area with the conversation' },
  'chat.message': {
    element: 'One entry in the conversation',
    repeats: true,
    states: ['streaming'],
    attributes: { 'data-tk-role': 'user, assistant, tool, permission, notice, local, artifact or error', 'data-tk-key': "the entry's id, stable while the chat is open" },
  },
  'chat.bubble': { element: "The bubble around the user's text", repeats: true },
  'chat.code': { element: 'A code block in a message, with its Copy button', repeats: true },
  'chat.attachment': { element: 'A file or picture attached to a message, sent or about to be', repeats: true },
  'chat.tool': { element: 'The one-line row for something Claude did (read a file, ran a command)', repeats: true, states: ['running', 'done', 'error'] },
  'chat.composer': { element: 'The bordered box you type in, with its buttons', states: ['busy'] },
  'chat.escapeWarning': { element: 'The warning in the message box after Esc is pressed once while a reply runs (a second press stops it)' },
  'chat.input': { element: 'The text field inside the box (a CodeMirror editor: type with the .cm-content inside it; dictated words that may still change are .cm-range-interim)' },
  'chat.todos': { element: "Claude's live to-do list while it works", states: ['pending', 'in_progress', 'completed'] },
  'chat.todos.marker': { element: 'The round box before a to-do item (the item has data-tk-state)', repeats: true },
  'chat.toolbar': { element: "The box's row of buttons" },
  'chat.worktree': { element: 'Under the box while a new chat\'s worktree is made, or why it could not be' },
  'chat.attach': { element: 'The attach-files button' },
  'chat.voice': { element: 'The microphone (dictation) button', states: ['loading', 'listening', 'stopping', 'off'] },
  'chat.picker': { element: 'A mode, model or effort picker', repeats: true, attributes: { 'data-tk-picker': 'Agent, Mode, Model (with effort) or More (when they do not fit)' } },
  'chat.send': { element: 'The Send button (there while no reply is running)' },
  'chat.stop': { element: 'The Stop button (there while a reply is running)' },
  'chat.working': { element: 'The "Thinking..." line under the newest message', states: ['waiting'] },
  'chat.working.dots': { element: 'The three moving dots of the working line (each is an <i> inside)' },
  'chat.rewind': { element: "The popup asked before rewinding to a message" },
  'chat.toolGroup': { element: 'A run of tool calls folded into one line ("Read 3 files, ran 1 command"), which opens to the list', repeats: true, states: ['running', 'error'] },
  'chat.layout': { element: "A `:::name` container of a reply (beside, columns, row, or a plugin's layout) that the layout fills with the reply's text and cards", repeats: true, attributes: { 'data-layout': "the layout's name" } },
  'chat.aside-gallery': { element: 'Two or more cards placed on the same side with nothing between them: one slot beside the text with a pager', repeats: true },
  component: { element: "The root of any component from the shared library (`api.components`); `data-tk-component` holds its id. Each also carries `component.<id>` and its pieces `component.<id>.<piece>` (listed by the Components panel and `list_components`)", repeats: true, attributes: { 'data-tk-component': "the component's id, such as tk-segmented" } },
  'component.missing': { element: 'The placeholder shown where a component is used that nothing provides (its plugin is off, blocked or too old)', repeats: true },
  'component.layer': { element: "The layer above panels where components' popups (lists, cards) are drawn" },
  'chat.block': { element: 'A block of a reply drawn by name (a chart, a checklist…), with its card if it has one', repeats: true, states: ['drawing', 'error'], attributes: { 'data-tk-kind': "the block's name: chart, table, stats, flow, steps, checklist, calc, map, graph, compare, form, timeline, tree, board, media, math, svg or a plugin's", 'data-tk-place': '"left" or "right" for a block beside the text (written name@right), missing for one between paragraphs' } },
  'chat.render': { element: "A reply a plugin draws in its own element (`api.chat.render`); its cards are `chat.block` as in the chat", repeats: true },
  'chat.inline': { element: "A plugin's inline mark inside a sentence (written `prefix:Value`)", repeats: true, attributes: { 'data-tk-inline': 'the prefix', 'data-tk-value': 'the value', 'data-tk-<name>': "any attributes the plugin's mark gives, such as data-tk-family" } },
  'chat.block.action': { element: 'A small icon button of a card (reset the layout, clear the filters, the next rows); its name shows beside the icon when the user asks for names', repeats: true },
  'chat.block.query': { element: 'In a database card not yet run: the query and its Run button', repeats: true },
  'chat.block.source': { element: 'Under a data card: the file it read and when', repeats: true },
  'chat.block.table': { element: 'The scrolling table of a table block', repeats: true },
  'chat.block.table.group': { element: 'A heading row of a table block grouped by a column, which opens and closes', repeats: true, states: ['open'] },
  'chat.block.chart': { element: 'The drawing of a chart block, with its legend', repeats: true, attributes: { 'data-tk-kind': 'the chart type, such as line or heatmap' } },
  'chat.block.stat': { element: 'One value of a stats block read from data', repeats: true, states: ['ok', 'warn', 'danger'] },
  'chat.block.dashboard': { element: 'The inside of a dashboard block: its filters and sections', repeats: true },
  'chat.block.input': { element: 'One control of a calc or form block, with its label', repeats: true, attributes: { 'data-tk-kind': 'slider, select, toggle, or in a form text or multi' } },
  'chat.block.output': { element: 'One result of a calc block, or the message a form block will send', repeats: true },
  'chat.block.option': { element: 'One option of a compare block', repeats: true, states: ['picked'] },
  'chat.block.timeline': { element: 'The chart or list of a timeline block', repeats: true },
  'chat.block.timeline.item': { element: 'One moment or span of a timeline block (an SVG group or a list row)', repeats: true },
  'chat.block.tree': { element: "A tree block's rows", repeats: true },
  'chat.block.tree.row': { element: 'A row of a tree block, which opens and closes when rows are under it', repeats: true, states: ['open'] },
  'chat.block.node': { element: 'A box of a flow block (an SVG group)', repeats: true, attributes: { 'data-tk-kind': 'box, start, end or decision' } },
  'chat.block.group': { element: 'The titled dashed frame around a group of boxes in a flow block (an SVG group)', repeats: true },
  'chat.gallery': { element: 'Reply cards that stand together, paged one at a time (a single card is in one too)', repeats: true },
  hovercard: { element: "The card of values beside the pointer over a reply's chart or diagram" },
  'chat.artifact': { element: 'A picture or a small page Claude showed in the conversation (a screenshot, an image file, an HTML preview)', repeats: true, attributes: { 'data-tk-kind': 'image or html' } },
  browser: { element: 'The whole Browser panel' },
  'browser.toolbar': { element: "The browser's row of buttons and the address bar" },
  'browser.address': { element: 'The address bar' },
  'browser.view': { element: 'The area the web page covers. The page is drawn above Tinkr, so styles here show only while there is no page' },
  capture: { element: 'The Window view panel: another window, watched live' },
  'capture.toolbar': { element: "A Window view's header row (only while watching)" },
  'capture.view': { element: 'The area the watched window is shown in (only while watching)' },
  viewer: { element: 'The viewer: something shown large over the panels, a picture from the chat or what a plugin draws there (ui.showViewer, ui.showImage)' },
  'viewer.content': { element: 'The area inside the viewer that its content is drawn in' },
  'chat.queue': { element: 'Messages written while Claude works that are not read yet, above the message box (only while there are some)' },
  'chat.slashMenu': { element: 'The list of slash commands that opens above the message box when "/" is typed' },
  'chat.completionMenu': { element: "The list a plugin's completion opens above the message box while its trigger character is being typed" },
  'chat.fileMenu': { element: 'The list of files that opens above the message box while "@" is being typed' },
  'chat.local': { element: "A slash command's output in the conversation (never sent to Claude)", repeats: true },
  tasks: { element: 'The Tasks panel: background tasks and sub-agents' },
  'chat.permission': { element: 'A card where Claude asks permission, shows a plan or asks a question', repeats: true, states: ['pending'], attributes: { 'data-tk-kind': 'permission, plan or question' } },
  'chat.changes': { element: 'The list of files Claude changed, above the message box (only while there are some)' },
  'chat.list': { element: 'The Chats panel' },
  'chat.list.chat': { element: 'A chat in the Chats panel (data-depth says how far it is nested, data-status what it is doing)', repeats: true },
  'chat.list.chat.status': { element: "The dot saying what a chat is doing (data-status idle, waiting, running or unseen)", repeats: true },
  'chat.list.inside': { element: "The count on a folded chat row of the chats inside it (data-status the most urgent of them, unset when all are idle)", repeats: true },
  'chat.list.more': { element: "The Show more / Show fewer button under a project's chats in the Chats panel", repeats: true },
  'chat.list.project': { element: "A chat project's row in the Chats panel (data-status what its chats are doing)", repeats: true },
  'schedule.form': { element: "A scheduled chat's form in the Scheduled panel" },
  'schedule.repeat': { element: 'The "Every N hours, days or weeks" choices in the form, with the days and the next run' },
  'schedule.day': { element: 'A day of the week in the form', repeats: true, states: ['active'], attributes: { 'data-tk-day': '0 (Sunday) to 6' } },
  'schedule.time': { element: 'The button showing the time of day, which opens the list of times' },
  'schedule.time.list': { element: 'The hour, minute and AM/PM columns in the popup (the popup itself is "menu")' },
  project: { element: "A chat project's overview" },
  'project.header': { element: "The overview's name and ⋯ menu" },
  'project.section': { element: "One section of the overview (data-section says which: about, chats, gallery, memory, folders or a plugin's)", repeats: true },
  'project.gallery.item': { element: 'One thing in the gallery (data-tk-kind: image, html, audio, video or file)', repeats: true },
  'chat.list.worktree': { element: 'The ⑂ mark on a chat that works in a git worktree Tinkr made', repeats: true },
  'chat.spawn': { element: 'The card for a chat started from this one', repeats: true, states: ['waiting', 'running', 'done'] },
  'plugins.scope': { element: 'Where the Plugins panel’s switches apply: everywhere, this folder, project or chat' },
  'chat.handoff': { element: 'The divider where a handed-off chat moved to a new session', repeats: true },
  'chat.spawn.next': { element: 'A chat approved to start after that one', repeats: true },
  'chat.helperReply': { element: "A started chat's reply, passed back to the chat that started it", repeats: true },
  'chat.tasksLine': { element: "The line counting this chat's tasks, which opens the Tasks panel" },
  'chat.tool.background': { element: 'The button that sends a running command or sub-agent to the background' },
  'tasks.header': { element: 'The header of an open task: back, its name, Stop and the ⋯ menu' },
  'tasks.filters': { element: 'The buttons over the task list that narrow it by state, with their counts' },
  'tasks.summary': { element: "An open task's state and numbers, under its header" },
  'tasks.group': { element: "One chat's tasks in the Tasks panel", repeats: true },
  'tasks.row': { element: 'One task in the list', repeats: true, states: ['running', 'paused', 'completed', 'failed', 'stopped'] },
  'tasks.transcript': { element: "A sub-agent's conversation" },
  'chat.start': { element: "The chats' instructions on the card for starting them" },
  'chat.start.tab': { element: 'The tab for one of those chats', repeats: true },
  confirm: { element: 'The question asked before deleting a chat' },
  tooltip: { element: "The hover tip shown for anything with a title (only while it is up)" },
  'files.row': { element: 'A file or folder in the Files tree', repeats: true, states: ['folder', 'active', 'selected'] },
  search: { element: 'The Search panel: find and replace in the files of the open folder' },
  'search.input': { element: 'The box you type the search into' },
  'search.file': { element: "One file's name and its matching lines in the search results", repeats: true },
  'search.match': { element: 'One match in the search results (the matched text is its <mark>; while replacing, the old text is its <del> and the new its <ins>)', repeats: true },
  'search.replace': { element: 'The box you type the replacement into (only while Replace is shown)' },
  'search.option': { element: 'A switch inside one of the search boxes: match case, whole word, regular expression, preserve case, ignored files', repeats: true, states: ['active'] },
  'search.filters': { element: 'The boxes for files to include and exclude (only while shown)' },
  'search.action': { element: 'A button that replaces: all, one file, or one match', repeats: true },
  editor: { element: 'The editor panel' },
  'editor.text': { element: "The editor's text area (its lines, margin and cursor), one for each side of a split", repeats: true },
  'editor.tabs': { element: "The editor's row of open files" },
  'editor.toolbar': { element: "The editor's icon buttons at the right of its tabs: Run, Debug and a plugin's `editor.toolbar` actions" },
  debug: { element: 'The Run and Debug panel' },
  'debug.toolbar': { element: "The Run and Debug panel's top row: what the program is doing and the continue, step and stop buttons" },
  'debug.variables': { element: 'The Variables section of the Run and Debug panel' },
  'debug.variable': { element: 'One variable (or watch result) with its parts under it', repeats: true },
  'debug.watch': { element: 'The Watch section of the Run and Debug panel' },
  'debug.watch.input': { element: 'The box that adds an expression to watch' },
  'debug.stack': { element: 'The Call stack section of the Run and Debug panel' },
  'debug.breakpoints': { element: 'The Breakpoints section of the Run and Debug panel' },
  'debug.exceptions': { element: 'The exception checkboxes the running debugger offers' },
  'debug.exception': { element: 'The box that says which exception stopped the program' },
  'debug.console': { element: 'The Debug console: the program\'s output and a box to run expressions' },
  'debug.console.input': { element: 'The Debug console\'s box for expressions' },
  'editor.status': { element: "The editor's status line: position, minimap, language and line endings" },
  'editor.debug': { element: "The editor's status line item that says a program is being debugged, or is paused, and where" },
  'editor.server': { element: "The editor's status line chip saying which language server is working on the file, and how it is doing" },
  'settings.servers': { element: 'The list of running language servers in Settings > Editor' },
  'editor.rename': { element: 'The box above the text where a name is renamed' },
  'editor.references': { element: 'The list under the text of the places a name is used' },
  'editor.signature': { element: 'The box showing the parameters of the call being typed' },
  'editor.hover': { element: "The box with a language server's information about the word under the pointer", repeats: true },
  'editor.preview': { element: 'A Markdown file shown as a document, in place of its text' },
  'editor.preview.button': { element: 'The button that switches a Markdown file between text and preview' },
  'editor.view': { element: "A file shown by a plugin's own view, in place of its text", attributes: { 'data-tk-slot': "the plugin's name" } },
  'editor.view.button': { element: "The button that switches between the text and a plugin's view" },
  'editor.margin': { element: "The editor margin's column for plugins' symbols", states: ['clickable'] },
  'editor.mark': { element: "A symbol a plugin put in the editor's margin", repeats: true, states: ['clickable'] },
  terminal: { element: 'The terminal panel (its text colors come from the --tk-term-* tokens)' },
  settings: { element: 'The Settings panel' },
  'settings.nav': { element: "Settings' list of sections (a drop-down while the panel is narrow)", repeats: true },
  'settings.section': { element: "One section of Settings, with its heading (data-section says which)", repeats: true },
  'settings.row': { element: 'One setting or shortcut', repeats: true },
  color: { element: "A color setting's button, showing the color and its code", repeats: true, states: ['active'] },
  'color.popup': { element: "The color picker's contents, inside its menu" },
  'color.tabs': { element: "The picker's tabs, there when a plugin added a mode" },
  'color.tab': { element: 'One tab of the picker', repeats: true, states: ['active'] },
  'color.area': { element: 'The square for saturation and brightness' },
  'color.hue': { element: 'The hue slider' },
  'color.swatches': { element: "One group of swatches: Tinkr's, or a plugin's", repeats: true },
  'color.swatch': { element: 'One swatch', repeats: true, states: ['active'] },
  'color.code': { element: 'The box for the hex code' },
  appearance: { element: 'The Appearance panel' },
  'appearance.styles': { element: "The circles under a theme's card that pick one of its styles", repeats: true },
  'appearance.theme': { element: "A theme's card in Appearance", repeats: true, states: ['active'] },
  plugins: { element: 'The Plugins panel' },
  'plugins.row': { element: 'One plugin in the Plugins panel', repeats: true, states: ['off', 'error'] },
  console: { element: 'The Console panel' },
  'console.row': { element: 'One message in the Console', repeats: true, states: ['info', 'warn', 'error'] },
  schedule: { element: 'The Scheduled panel' },
  'schedule.row': { element: 'One scheduled chat', repeats: true, states: ['paused'] },
  dialog: { element: "The box of one of Tinkr's own dialogs: a confirmation, run commands, a database connection (alerts are \"alert\")" },
  markup: { element: 'The picture markup editor' },
  welcome: { element: 'What the Files panel shows with no folder open' },
  empty: { element: 'What the dock shows with no panel open' },
  safemode: { element: 'The bar shown in safe mode' },
  menu: { element: 'A menu or popup', repeats: true },
  'menu.item': { element: 'A choice in a menu or popup', repeats: true },
  palette: { element: 'The command palette' },
  'palette.input': { element: "The command palette's search box" },
  'palette.row': { element: 'A result in the command palette', repeats: true, states: ['active'] },
  toast: { element: 'A small alert, in the bottom-right corner unless placed elsewhere', repeats: true, states: ['info', 'success', 'warn', 'error', 'question', 'none'] },
  alert: { element: "A dialog's box", states: ['info', 'success', 'warn', 'error', 'question', 'none'] },
  'alert.backdrop': { element: 'What dims the window behind a dialog' },
  'alert.button': { element: 'A button on a toast or dialog', repeats: true },
  'alert.close': { element: 'The × of a toast or dialog', repeats: true },
  'alert.timer': { element: 'The bar that runs down as a toast or dialog nears closing', repeats: true },
}

const row = (name: string, p: PartInfo) => {
  const attributes = Object.entries(p.attributes ?? {}).map(([k, v]) => `\`${k}\`: ${v}`)
  const extra = [...(p.states ? [`states: ${p.states.join(', ')}`] : []), ...attributes]
  return `| \`${name}\` | ${p.element}${p.repeats ? ' (repeats)' : ''} | ${extra.join('; ')} |`
}

/** tinkr-parts.md for the plugins folder. `notice` says Tinkr wrote it (see authoring/write.ts). */
export function partsDoc(notice: string) {
  return `# Parts of Tinkr's interface

<!-- ${notice} -->

Style or find a piece of Tinkr by its part name, never by its class names (those change
between versions without notice):

\`\`\`css
[data-tk-part~="chat.send"] { border-radius: 4px; }
[data-tk-part~="chat.composer"][data-tk-state~="busy"] { border-color: var(--tk-warn); }
[data-tk-part~="chat.message"][data-tk-role="user"] { opacity: 0.8; }
[data-tk-part~="panel"][data-tk-panel="files"] { font-size: 15px; }
\`\`\`

Use \`~=\` (a word in the list), not \`=\`: an element can carry more than one name.

\`<html data-tk-activity>\` says what Claude is doing, for styles that react to it:
\`idle\`, \`thinking\`, \`replying\`, \`tool\` or \`waiting\` (for the user's answer).

\`<html data-tk-project>\` is the id of the chat project the chat on screen is in, and is
missing for a chat that is in none (\`list_projects\`, or \`api.projects.list()\`, gives the
ids). Limit a stylesheet to one project's chats with \`html[data-tk-project="<id>"] …\`.

Components from the shared library (\`api.components\`) name their own parts, so they
aren't all in the table. Every component's root carries \`component\` and
\`component.<id>\` (\`component.tk-segmented\`), and \`data-tk-component\` holds the id; its
pieces carry \`component.<id>.<piece>\` (\`component.tk-segmented.option\`). Plugins add
components, so the list changes: \`list_components\` with an \`id\`, or the Components
panel, gives a component's parts and the tokens it reads. Setting those tokens on
\`[data-tk-part~="component"][data-tk-component="<id>"]\` is the gentlest way to restyle one.

| Part | Element | States and attributes |
|---|---|---|
${Object.entries(PARTS).map(([name, p]) => row(name, p)).join('\n')}
`
}
