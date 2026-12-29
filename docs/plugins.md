# Plugins

## Writing a plugin

The quickest way is to ask: "New plugin with Claude" in the Plugins panel (or just ask in any chat). Claude asks before it edits the plugins folder, in every mode, since plugin code runs inside Tinkr, and you review its changes as diffs like any other. If you'd rather auto mode didn't ask, turn on "Let auto mode edit plugins without asking" in Settings (off by default; a new plugin still needs your OK to run). Tinkr also puts a guide (`CLAUDE.md`), the typed API (`tinkr-api.d.ts`) and a Claude Code skill in that folder, for writing plugins by hand or from the CLI.

To check its work, Claude can ask to take a picture of Tinkr's window or record a few seconds of it, and it has an `inspect_ui` tool. The tool says which named parts are on screen and where, what's inside one (elements, classes and computed styles), and what a plugin has put there (its overlays, whether its canvas has drawn anything, how long each frame takes). It never includes text from the screen, such as your messages, file names or terminal output.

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

Plugins add panels, commands (with keybindings, listed in the command palette, Ctrl+Shift+P), buttons in the title bar, side bar, message box or the selection menu, and layout presets, and can float a panel in a chat or over every chat. The host API covers the open folder's files, the editor, Claude, the terminal, the list of plugins, running programs you approve (so a plugin can use your `gh` login, say), including long ones whose output streams in, that can be stopped with everything they started, and that can be written to while they run (a language server talks over its input and output), language servers for the editor (`api.editor.registerLanguageServer`, `api.editor.setDiagnostics`), drawing on the editor's text (`api.editor.registerDecorator`, including multi-line replaces and block widgets), naming folded blocks (`api.editor.registerFoldLabel`), suggestions while typing (`api.editor.registerCompletionSource`), searches in the command palette (`api.palette.registerSource`), the editor's font and ligatures (theme tokens `editor-font`, `editor-ligatures`...), settings and notifications; see [`src/plugins/api.ts`](../src/plugins/api.ts) for all of it, and [`examples/plugins/word-count`](../examples/plugins/word-count) for a working example. Save a file and the plugin reloads; errors show in the Console panel, with a button to hand them to Claude.

Since 3.0.0 plugins share a library of **components**: small interface pieces such as segmented buttons, tabs, switches and hover cards, which follow the theme, the keyboard and narrow panels. `api.components.create('tk-segmented', { options, value, onChange })` makes one and returns a handle (`el`, `update`, `slot`, `dispose`); `attach` adds a behaviour, such as a hover card, to elements a plugin already has. Events reach the plugin as `on<Event>` props and as bubbling `tk-<event>` DOM events. A plugin can add components of its own with `api.components.register` (its ids start with the plugin's name), and lists them under `"contributes": { "components": [...] }` in `plugin.json` so they can be shown while it's off. Using a component that isn't there never breaks a panel: a small placeholder names it, says why in its tooltip, and fills in when the component appears. The Components panel lists every component with a live example (in 200 to 800 pixel widths, and Tinkr's light or dark colors), its props, events, parts and tokens, and code to copy; Claude reads the same with its `list_components` tool and uses components when it writes a plugin. Themes restyle them through the `component` part (`[data-tk-part~="component"][data-tk-component="tk-segmented"]`) and each component's own tokens.

A `title` on an element your plugin draws becomes Tinkr's hover tip, in plain text. To format it (since 2.1.0), add `data-tk-tip="markdown"` or `data-tk-tip="html"` to the same element. Basic text, lists, code and tables are kept; attributes, links, pictures and scripts are removed. Escape any text in it that isn't your own, such as file names or web text. Screen readers read the title as written, so add `aria-description` where that reads badly.

With the `"pty"` permission a plugin can open terminals, type into one in particular and hear when shells start. With `"pty:startup"` it can have every new terminal run a script from its folder before the first prompt (a PowerShell script, or since 1.2.0 a shell script for Linux and macOS), and set variables in new shells.

You can also ask Claude to change how Tinkr is set up: "switch to the Dusk theme", "make the editor text bigger", "turn off the notes plugin". It follows the chat's mode (Manual asks first, Auto doesn't, Plan changes nothing), except that it always asks before turning a plugin on, changing safe mode or the settings that control what Claude may do, or changing a setting of a plugin that can run commands.

A plugin can list settings in its `plugin.json`; they appear under Settings > Plugin settings, a separate page with one screen per plugin. Since 2.6.0 a `file` setting can list `extensions` to limit what its Browse… button offers.

Plugins can also restyle Tinkr: `api.styles.add(css)` adds a stylesheet and `api.themes.override({ accent: '#0ff' })` changes colors on top of any theme. The pieces of the window have stable names (`[data-tk-part~="chat.send"]`), listed in `tinkr-parts.md` in the plugins folder; see [`examples/plugins/rgb-chat`](../examples/plugins/rgb-chat). If a plugin ever breaks the window, safe mode (Ctrl+Alt+Shift+S) turns the plugins off, and Tinkr starts that way by itself after two starts that didn't finish.

Claude's replies can contain **blocks** that Tinkr draws in place: stats, charts, tables, flow diagrams, checklists, numbered steps, calculators, diffs, pictures beside text and equations. Charts and tables can name a data file in the project and the steps to apply to it, and a plugin's block can use the same through `block.data()`. Since 2.3.0 a plugin can also add a chart type (`api.chat.registerChartType`) and a source of rows for data cards (`api.chat.registerDataSource`, which runs only when the user says so); see [`examples/plugins/release-data`](../examples/plugins/release-data). Claude writes each as a fenced code block (` ```chart `), so they cost little more than the data itself and are saved with the chat. Since 3.3.0 a reply can also arrange text and cards with a layout container (`:::beside`, `:::columns`, `:::row`, written around Markdown); a plugin adds layouts with `api.chat.registerLayout` or reshapes a reply with `api.chat.onReplyTree`. A plugin adds its own kinds with `api.chat.registerBlock`, or replaces a built-in one by registering the same name; see [`examples/plugins/rating-block`](../examples/plugins/rating-block). Themes restyle the blocks through the usual tokens, plus `--tk-chart-1` to `--tk-chart-8` for charts with several series, and the `chat.block` part.

Since 2.4.0 a plugin can also add a card look (chosen with a `skin:` line; Tinkr has no built-in ones since 2.5.0; a colour-only skin is `api.skins.register({ target: 'card:*', ... })`, below; `api.chat.registerSkin` was removed in 3.2.0) and a card template (`api.chat.registerCardTemplate`: a manifest and an HTML page, run in the same walled-off frame as templates the user keeps in their cards folder, and covered by the plugin's own approval). `card_help templates` in a chat, and [card-templates.md](card-templates.md), describe the format.

**Skins** go further than restyling: a skin draws a control (segmented buttons, tabs, switches, chips, sections, icon buttons, panel tabs), the title bar, the Stop button or reply cards with different elements, while Tinkr keeps what they do: keys, focus, names for screen readers and the words on buttons that matter. A theme lists them in `skins`, as templates (HTML-like files that can't run code or write names, links or pictures), colours only, or the id of a skin a plugin offers (`api.skins.register`; code skins need the `skins` permission, and `skins:prompts` to redraw the permission cards and Stop). Tinkr checks every skin where it is drawn and shows its own look for that control if the check fails, saying why in the Console; after three failures the whole target goes back to Tinkr's look. You pick a skin for each target with the setting `appearance.skins.<target>`, and safe mode always shows Tinkr's look. The plugin guide's "Skins" section has the template grammar.

`api.browser` (permission "browser", `"minTinkr": "1.1.0"`) opens a web page in the Browser panel (`open`, `back`, `forward`, `reload`, `state`, `onDidChange`). A plugin can't read what the page holds, and its overlays don't draw over web pages.

`api.projects` (permission "projects", `"minTinkr": "2.1.0"`) lists the user's chat projects (name, folders, chats), hears when they change, and adds sections to their overviews (`registerSection`). The `project.menu` action slot adds to an overview's ⋯ menu. About text, memories and gallery contents are not shared.

`api.memory` (permission "memory:read", `"minTinkr": "3.0.0"`) looks up the shared memory notes, read only: `search(query, limit)` finds the global notes and the open folder's. Since 3.2.0 `search(query, limit, { chatProject })` also finds the notes of one chat project (scope `"chat-project"`), but only if plugin.json lists `"memory:project:<project id>"` for that id (as well as "memory:read"); the user is shown which project in the approval card, and each project needs its own entry. A plugin can't reach any other project's notes, nor notes marked as having read outside content. Note bodies run to 20000 characters.

`api.tasks` (permission "tasks", `"minTinkr": "2.0.0"`) lists the Tasks panel's tasks across chats (`list`) and hears when one appears or changes status (`onDidChange`): kind, short title, status, chat, model and times, but no prompts or results.

Since 3.6.3 two more permissions work with sub-agents: "tasks:steps" follows each tool call and what the sub-agent writes (`steps`, `onDidStep`: time, tool, one line about it, running, done or error), "tasks:send" messages a running Claude sub-agent directly (`send`), and "tasks:stop" stops a running task (`stop`). A tool a plugin offers is told which sub-agent called it (`ctx.taskId`), and the user can choose to always allow one such tool. Also new: `api.agent.send(text, { chatId })` reaches a chat that isn't on screen, and `api.data.onDidChange` hears changes to the plugin's data folder.

`api.chat.render(el, markdown)` (permission "ui", `"minTinkr": "3.6.3"`) draws a reply inside a plugin's own element with all of the chat's cards, layouts and pictures, and tells the plugin what the user picks or answers (`onEvent`: a `next` or `form` Send, a pick, a ticked box). Nothing there reaches a chat. Cards read files only if the plugin also has "fs".

`api.capture` (permission "capture", `"minTinkr": "1.3.0"`) shows another window live, as the Window view panel does: `pickWindow()`, called from a click, opens the system's picker and gives a `MediaStream` for a `<video>`. A plugin can also add its own button to the built-in panel's header (the `capture.toolbar` action slot, `"minTinkr": "2.0.0"`), and the `capture.changeWindow` command asks for another window there.

Pictures open in a floating viewer where they can be zoomed and, since 1.4.0, marked up. A plugin's `api.ui.showImage` gets the "Mark up" button too, and `api.editor.open` on a picture file (PNG, JPEG, GIF or WebP) shows it in that viewer instead of an editor tab.

With the `"ui"` permission, a plugin can lay a transparent overlay over the window or one part of it, draw and animate there, ask where parts and lines of text are in the overlay's own coordinates, and add content above the message box. Try [`examples/plugins/pet`](../examples/plugins/pet) (a pixel cat that walks along the message box) and [`examples/plugins/bouncing-ball`](../examples/plugins/bouncing-ball) (a ball that knocks the conversation's words loose, which then drift back).

Since 2.6.0, `api.ui.showTour` walks the user through something: a spotlight on one part of the window at a time with a card beside it, as Tinkr's own "What's new" does. Themes style both through the `tour`, `tour.spotlight` and `whatsNew` parts.

Since 2.5.0 plugins can follow what chats are doing without reading agents' files. Open chats' rows, titles, tool summaries and to-dos are behind the "agent" permission, and context, tokens and cost behind "usage"; names and states from `api.app` need nothing. Reading what a terminal printed has its own permission, `"pty:read"`. Questions and permission cards are never handed out. Other additions in that release: four right-click menu slots and four more `ui.mount` slots; editor marks that follow their lines through edits, margin clicks and file viewers; terminal lists, exit and output; `color`, `file` and `folder` setting types; and swatch groups and tabs for Tinkr's own color picker (`ui.registerColorSwatches`, `ui.registerColorMode`). A plugin that opens a folder is asked about first. The contract is [`src/plugins/api.ts`](../src/plugins/api.ts), and the plugins folder's `tinkr-api.d.ts` has the same types.

Plugins can move Tinkr's own things too. `api.ui.modify` keeps styles on real elements, to shift or restyle them, and `overlay.grab` takes a word off the page and hands the plugin a copy to animate. Both put everything back when the plugin is turned off, and neither can touch the cards where Claude asks your permission.

The window can be see-through: pick the "Glass" theme, or turn on "See through the window" in the Appearance panel, with your desktop clear or blurred behind it (blur effects are Windows only). The theme's color (or picture) tints what's behind, and you set how much shows through the panels, all at once or one by one, and through the window behind them. Themes can set the same things.

A plugin can depend on others, by listing them under `dependencies` or `optionalDependencies` in its `plugin.json`. It gets what the other plugin exports and can use its files, so sprites can live in one plugin and be drawn by another, and a theme can make a pet change its look.

Plugins can make sounds and richer notifications. `api.sounds` plays built-in sounds, generated notes or a file from the plugin's folder, and a notification can have buttons, a lifetime and a sound, and be updated while it's up. Settings has a switch and a volume for sounds. Tinkr plays a sound when Claude is waiting for you, and can also play one when a reply finishes or fails; each has a switch and a choice of sound in Settings. Plugins can add sounds and events of their own, or change what Tinkr's events play, as [`examples/plugins/chimes`](../examples/plugins/chimes) does.

`api.alerts` shows dialogs and toasts, in the style of SweetAlert2: icons, buttons, a text field or list, your own HTML, nine positions, any size and a timer bar, with the answer returned to the plugin.

Themes are picked in the Appearance panel, and a theme's settings, reload, folder and delete are there too (its `···` menu); they aren't listed in the Plugins panel. A theme plugin lives in `~/.config/tinkr/themes/<name>/`, which is where installing one from git puts it; one left in `plugins` still works. A plugin that also has panels or background tasks stays a plugin.

A theme can be a plugin with no code: list JSON files in `plugin.json` (`"themes": ["mytheme.json"]`), each with a `kind` (`dark` or `light`), the colors to change (`tokens`, e.g. `"accent": "#3fb0c9"`), and optionally a background picture (PNG, JPEG, WebP, GIF or SVG, animated ones too), how see-through the panels are over it, blur, and a CSS file. Tokens set shapes as well as colors, such as `"gap": "8px"` for the space between panels, the corner radius of controls, their height, and how tabs look; `"nav": "rail"` keeps the side bar to icons. The built-in "Refined" and "Console" themes change shape using only tokens. See [`examples/plugins/harbor-theme`](../examples/plugins/harbor-theme).

Since 3.6.0 a theme can have styles: several looks under one card, picked with the circles below it. Each entry in `"styles"` has an `id`, a `name` and only what differs from the theme (`tokens`, `background`, `cssFile`, `kind` with light and dark sides...). The first is the default and keeps the theme's id; the others are `<theme id>:<style id>`.

Since 2.5.0 a theme can set the `text-scale` and `motion` tokens, give a "system" theme a light and a dark side, and use `url("./picture.png")` in its CSS for files in its own folder. Since 2.4.0 the user can give a folder, a chat project or a single chat a theme of its own (Appearance, "Use for"), so a theme shouldn't assume it is the only one.

A theme can also have its own icon (`"icon": "coin.png"`), which replaces the logo in the window and, on Windows and Linux, the taskbar icon. For pixel art add `"iconPixelated": true` to keep its edges sharp.

You don't need a plugin for a theme of your own: put the same kind of JSON file in `~/.config/tinkr/themes`, or choose "Copy this theme to a file" in the Appearance panel and edit the copy. Saving it restyles Tinkr right away.

A theme's CSS loads files only from its own folder (`./`), inline `data:` URLs and Tinkr's own files, unless it lists other hosts in `"remote"`: `"remote": ["fonts.googleapis.com", "fonts.gstatic.com"]` (`"*.example.com"` includes its subdomains). That covers its CSS and its tokens; a `background` or `icon` is one fixed picture and may come from anywhere. A URL on a host it doesn't list stops the theme from loading, with a Console line naming the host to add. The Appearance panel shows the hosts on the theme's card, and Tinkr says which they are the first time the theme is used. Without this rule a theme's CSS could send what's on screen, such as a folder's path in a button's tooltip, to a server.

**Only install plugins and themes from people you trust.** Plugins are trusted code: they run on your computer with access to your files, terminals and Claude, and a plugin from someone you don't trust can do anything you can. Tinkr asks before running a plugin it hasn't seen before and shows what it asks for, but its permissions are a record of what it says it will do, not a wall around it.

Plugins can replace the icons in the Files tree with `api.fileIcons.register`: icons by file name, extension or folder name, written like a panel's icon (SVG path data or an `.svg` file) and drawn in the theme's text color. A coloured icon is written `{ "image": "icons/ts.svg" }` (or `image` with the SVG's text) and is drawn as a picture.

## Installing a plugin

In the Plugins panel, choose "Install from Git" and enter a repository's URL and, if you want a particular one, a tag, branch or commit. The repository's top folder is the plugin (`plugin.json` and its code). Tinkr uses your own `git`, so repositories you can clone yourself work. Later, "Check for update" or "Change version" shows the new commits and changed files before anything is updated. A repository that only adds themes is installed into the themes folder and appears in Appearance. Any plugin, installed this way or not, has a switch to turn it on or off and a `···` menu with "Open folder", which shows its files in your file manager, and "Delete", which removes its folder and settings after asking.
