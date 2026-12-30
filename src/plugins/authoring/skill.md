---
name: tinkr-plugin
description: Write or change a plugin for Tinkr, the app this chat runs in - a new panel, command, keyboard shortcut, button, selection-menu action, layout preset or theme, a change to how any part of the window looks (colors, outlines, the Send button, the message box, animations), or something drawn or moving over the window (a pet, a bouncing ball, effects that react to text or to what Claude is doing), or moving or knocking about Tinkr's own text and pieces. Use when the user asks to add to Tinkr, customize, restyle or theme it, or fix one of its plugins.
---

<!-- Written by Tinkr, and replaced when Tinkr updates it. To keep your own changes, delete this comment. -->

# What a Tinkr plugin can add

Plugins live in Tinkr's plugins folder (three folders up from this file). Read `CLAUDE.md`
there first: it has the folder layout, the rules and the reload loop. `tinkr-api.d.ts`
beside it is the full API. After any change, call `reload_plugin` with the folder name.
`inspect_ui` shows what's on screen: call it before styling or measuring something (with
`part` to look inside one), and afterwards with `name` to check what the plugin put there.

Register everything inside `export function activate(api)`.

## Panels

A dockable card the user can drag anywhere; it appears in the "+" panel list and can be
pinned to the side rail.

It can end up as a narrow column, a wide and short strip or the whole middle of the window,
whatever `location` says, so make the layout fluid in both directions: container queries
(not `@media`), rows that wrap, one part that scrolls, no fixed sizes, nothing overlapping
at 200px. Read "Panels at any size" in `CLAUDE.md` before building one.

```js
api.panels.register({
  id: 'panel',
  title: 'Build status',
  location: 'bottom', // left | right | bottom | center; only where it first appears
  icon: 'M4 6h16M4 12h16M4 18h9', // SVG path data on a 24x24 grid, or an .svg file's path
  badge: () => failed, // a dot on the rail icon
  isEnabled: () => !!api.workspace.root(), // false dims the icon
  mount(el, ctx) {
    // Build the content in `el` (a flex column). ctx.visible / ctx.onDidChangeVisibility
    // say when it's on screen: pause polling while it isn't.
    const timer = setInterval(() => ctx.visible && refresh(), 5000)
    return () => clearInterval(timer)
  },
})
```

## Shared components

For controls in a panel (segmented buttons, tabs, switches, hover cards...), call
`list_components` first and use what's there (`"minTinkr": "3.0.0"`, no permission). They
follow the theme and the keyboard. Read "Shared components" in `CLAUDE.md`.

Tinkr is icon-first: prefer icons to words. Give each `tk-tabs` tab and `tk-segmented`
option an `icon` (path data on a 24x24 grid, like a panel's) and a `title` (its tooltip and
screen reader name) instead of a text label; keep text only for a view's one main action or
when an icon can't say it. Icon buttons elsewhere are `tk-icon-button` with a `title`.
Icons may be names (`icon: 'rewind'`; `api.icons.register({...})` adds or redraws names, a
theme's `icons` does too) as well as path data, and `iconActive`, `tone` and `iconPosition`
refine them. The user's "controls show" setting may add names beside icons.

```js
const range = api.components.create('tk-segmented', {
  options: ['Today', 'Week'], value: 'Today', label: 'Range',
  onChange: (value) => show(value), // also a bubbling `tk-change` DOM event
})
el.append(range.el) // a placeholder if nothing provides it; it fills in later
range.update({ value: 'Week' })
api.components.attach('tk-hover', chart, { selector: '.bar', resolve: (bar) => bar.dataset.tip })
// A component of your own: id "<plugin>-gauge", also listed in plugin.json
// ("contributes": { "components": ["<plugin>-gauge"] }).
api.components.register({ name: 'gauge', version: '1.0.0', docs: 'A number in a box.',
  props: { value: { type: 'number', default: 0 } }, example: { value: 64 },
  create(props, ctx) {
    const el = ctx.h('div.myplugin-gauge', { text: String(props.value) })
    return { el, update: (next) => void (el.textContent = String(next.value)) }
  } })
```

## Commands

Listed in the command palette (Ctrl+Shift+P). `keybinding` is only the default: the user
can change it in Settings, so don't write the keys into your panel's text. Don't reuse
Tinkr's default shortcuts: Ctrl+N, O, B, L, S, W, comma; Ctrl+Shift+B, E, L, P;
Ctrl+backquote; Ctrl+Alt+1 to 9. In the terminal, only shortcuts with Shift or Alt (or a
function key) reach commands.

```js
api.commands.register({ id: 'refresh', title: 'Build status: refresh', keybinding: 'Ctrl+Alt+R', run: refresh })
```

## Looking at the result

`record` saves a few seconds of the window (`.webp`, `.gif`, `.mp4` or `.webm`) for something that
moves, and shows you frames from it.
`screenshot` takes a picture of Tinkr's window (or one panel with `panel`; show it first, or an exact
rectangle with `region: {x, y, width, height}` in CSS pixels, from the window's corner or the panel's) and
shows it to the user and you; `save_to: "docs/x.png"` also saves it in the project, for a
README. The user is asked each time. `show` puts a project picture or a small HTML page in the
chat for the user (no asking).

`api.ui.showTour({ steps: [{ title, text, target?, image?, before?, action? }] })` (permission "ui", since 2.6.0) walks the user through something with a spotlight and a card with Back and Next; it returns `{ end, onDidEnd }`. Use it for a first-run walk-through of a plugin, once, not at every launch.

`api.ui.showViewer({ title, size?, mount(el, viewer) })` (permission "ui") opens a floating viewer over the panels that the plugin draws into, like a panel that floats (a small graph opened large); it returns `{ close, onDidClose }`, and `mount` may return a cleanup. `api.ui.showImage({ src, title? })` is the same for one picture (`src` is a `data:image/...;base64,` or `blob:` URL); since 1.4.0 the user can also mark it up there.

## Slash commands

`api.slashCommands.register({ name, description?, argumentHint?, aliases?, run?(args, ctx), prompt?(args) })`:
the user types "/name arguments" in the message box. `run` does something in the app
(`ctx.reply(markdown)` shows output in the chat; a returned string does too); nothing goes
to Claude. `prompt` returns the message to send to Claude (needs "agent" in permissions).
Give exactly one. Panels are commands automatically, and Claude Code's skills are listed by
themselves.

`api.usage.get()` gives the plan limits of the agent on screen ("usage" permission, `"minTinkr": "0.5.0"`; Claude's only before 1.1.0),
and `api.slashCommands.run('usage')` the same as Markdown. See "Plan usage limits" in the
guide.
`api.usage.chat()` has a chat's exact context tokens (`context`) and the `/context` breakdown (`breakdown`), `"minTinkr": "3.7.3"`.

`api.pointer` ("pointer" permission, `"minTinkr": "0.6.0"`, Windows only) moves the mouse
pointer (`moveTo`), and `overlay.confinePointer(rect)` holds it in an area while the user
drags your element, reporting the movement they attempt (`onPush`). Check
`api.pointer?.available()` and keep working without it. See "Holding and moving the mouse
pointer" in the guide.

`api.agent.registerTool({ name, description, input, run })` ("agent:tools" permission,
`"minTinkr": "0.7.0"`) offers the chat's agent a tool in your plugin. `run` returns
`{ ok, message }`. The user is asked before each call. See "Offering Claude tools" in the
guide.

`api.chat.render(el, markdown, { key, onEvent })` ("ui" permission, `"minTinkr": "3.7.0"`) draws a
reply with all its cards in your own element and reports what the user picks or answers. See
"Drawing a reply in your panel" in the guide.

`api.projects` ("projects" permission, `"minTinkr": "2.1.0"`) lists the user's chat projects and adds sections to their overviews.
`api.tasks` ("tasks" permission, `"minTinkr": "2.0.0"`) lists the Tasks panel's tasks and
watches their status, without their prompts or results. Since 3.7.0, `steps` / `onDidStep`
("tasks:steps") follow a sub-agent's tool calls and text, `send` ("tasks:send") messages a
running one and `stop` ("tasks:stop") stops a running task. `api.data.onDidChange` and
`api.agent.send(text, { chatId })` are new in 3.7.0 too; a tool's `run` gets the calling sub-agent as `ctx.taskId`. See "Tasks" in the guide.

`api.browser` ("browser" permission, `"minTinkr": "1.1.0"`) opens web pages in the
Browser panel and navigates it; it can't read them. See "The Browser panel" in the guide.

`api.capture` ("capture" permission, `"minTinkr": "1.3.0"`) shows another window live:
`pickWindow()` from a click. See "Watching another window" in the guide.

## Background tasks
Declared in `plugin.json` as `backgroundTasks`, run with `api.agent.background`
(`"minTinkr": "0.8.0"`): a Claude session apart from the chat that reads another plugin and
answers with data. The user allows each task. See "Running Claude in the background" in the
guide.

## Actions (buttons and menu items)

`slot` is `titlebar`, `statusbar` (bottom of the rail), `chat-toolbar` (in the message
box) or `selection` (the menu on selected code, whose `run` gets the selection). Since
2.5.0 also the right-click menus `files.menu`, `editor.tab.menu`, `chat.message.menu` and
`chat.list.menu`, whose `run` gets a target. For chat events, messages, new slots, the
editor and terminal additions and new theme tokens, read the guide's "(2.5.0)" sections.

```js
api.actions.register({
  id: 'explain',
  slot: 'selection',
  title: 'Explain like I am new',
  icon: 'M12 3v18M3 12h18',
  // selection: { path, fromLine, toLine, text }
  run(selection) {
    api.agent.addReference({ ...selection, purpose: 'question' }) // needs "agent"
    api.agent.setDraft('Explain this as if I have never seen the codebase.')
  },
})
```

`isActive`, `isEnabled` and `isVisible` are read on every redraw, so keep them cheap.

## Restyling Tinkr

Style pieces of the window by part name (`tinkr-parts.md` in the plugins folder lists
them), through `api.styles`. This fades the message box's outline and the Send button
between two colors:

```js
export function activate(api) {
  api.styles.add(`
    /* Registered, so the color fades instead of jumping. */
    @property --glow-color { syntax: '<color>'; inherits: true; initial-value: transparent; }
    @keyframes glow-fade { 0%, 100% { --glow-color: #ff4d4d; } 50% { --glow-color: #4de8ff; } }

    [data-tk-part~="chat.composer"] {
      animation: glow-fade 6s linear infinite;
      --tk-composer-border: var(--glow-color);
      --tk-composer-border-focus: var(--glow-color);
    }
    /* The button is inside the box, so it inherits the color. Setting its tokens keeps
       Tinkr's hover and disabled looks. */
    [data-tk-part~="chat.send"] {
      --tk-send-bg: var(--glow-color);
      --tk-send-bg-hover: color-mix(in srgb, var(--glow-color) 75%, white);
      --tk-send-text: #111;
    }
  `)
}
```

To change colors everywhere, lay tokens over the current theme instead:

```js
const colors = api.themes.override({ accent: '#3fb0c9', 'accent-hover': '#62c3d8' })
// colors.set({ ... }) replaces them; colors.dispose() undoes them.
```

Read "Changing how Tinkr looks" in `CLAUDE.md` before styling states, the terminal or the
editor: they need more than a plain rule.

## Overlays, widgets and animation

`api.ui` (needs `"ui"` in `permissions`, and `"minTinkr": "0.2.0"`) draws over Tinkr and
says where its parts and visible text are. Read "Drawing over Tinkr" in `CLAUDE.md`, and
start from the whole plugins in `examples.md` beside this file: a pet that walks on the
message box, and a ball that knocks the chat's words loose.

```js
export function activate(api) {
  const overlay = api.ui.overlay({ over: 'chat' })
  let lines = []
  overlay.onDidChange(() => (lines = overlay.textRects('chat.messages')))
  overlay.onFrame((seconds) => {
    const ctx = overlay.canvas()
    ctx.clearRect(0, 0, overlay.width, overlay.height)
    // Draw in the same coordinates the rectangles are in.
    ctx.strokeStyle = api.themes.token('accent')
    for (const line of lines) ctx.strokeRect(line.x, line.y, line.width, line.height)
  })

  // Content that takes up room, above the message box.
  api.ui.mount('chat.aboveComposer', (el) => {
    el.textContent = 'Hello'
  })

  api.app.onDidChangeActivity(({ kind, tool }) => api.log.info(kind, tool ?? ''))
}
```

## Moving Tinkr's own things

`api.ui` too, with `"minTinkr": "0.3.0"`. Read "Moving Tinkr's own things" in `CLAUDE.md`.

```js
// Keep styles on real elements; dispose() puts back what they had.
const shake = api.ui.modify('chat.composer', { translate: '4px 0', transition: 'translate 0.1s' })

// Take one word off the page: `grab.el` is a copy to move with `style.translate`.
const overlay = api.ui.overlay({ over: 'chat.messages' })
overlay.onDidChange(() => {
  const word = overlay.textRects('chat.messages', { by: 'word' }).find((w) => w.text === 'bug')
  const grab = word && overlay.grab(word)
  if (grab) grab.el.style.translate = '0 6px'
})
```

## Themes

A theme needs no code. List JSON files in `plugin.json` and leave `main` out:

```json
{ "name": "harbor-theme", "displayName": "Harbor", "themes": ["harbor.json"] }
```

```json
{
  "id": "harbor",
  "name": "Harbor",
  "kind": "dark",
  "tokens": { "bg": "#0b1a24", "surface": "#10232f", "surface-2": "#163040", "border": "#21445a", "accent": "#3fb0c9", "accent-hover": "#62c3d8", "on-accent": "#04161d" },
  "background": { "image": "img/waves.svg", "size": "tile" },
  "translucency": 0.3,
  "blur": 8,
  "cssFile": "harbor.css"
}
```

The desktop can show through the window too, with `"backdrop"`: `"clear"`, `"blur"`
(keeps the theme's colors, may lag while the window moves), `"acrylic"` or `"mica"`
(Windows adds grey to these two; effects are Windows only, Linux shows it clear). Then
`translucency` is how see-through the panels and bars are, `windowTranslucency` the window
color behind them (it tints the desktop, as the `window` token), and `panelTranslucency` sets single panels by id, for example
`{ "editor": 0.1, "terminal": 0.4, "notes.panel": 0 }`. No picture is needed.

Tokens also set shapes: `"gap"` is the space between and around the panel cards (`"0px"`
to `"24px"`, default `"3px"`), and `"radius-card"` rounds their corners (by default 8px less the gap, at least 5px, which
follows the window's own corners).

`kind` picks the base colors the tokens override (names are in `tinkr-tokens.css`, with or
without `--tk-`). `background`, `translucency` (0 to 0.9, needs a picture), `blur` and
`cssFile` are optional. Backgrounds may be PNG, JPEG, WebP, GIF or SVG, animated ones too.
In that CSS, style
parts by name, as under "Restyling Tinkr". From code, use `api.themes.register` with `css`
instead of `cssFile`. The user picks the
theme in the Appearance panel.

A theme can replace Tinkr's logo and taskbar icon with `"icon": "img/coin.png"` (since
2.6.0): square, readable at 16px, with a transparent background or a tile of its own. For
pixel art add `"iconPixelated": true` and draw it small (16 by 16), so it stays sharp.

To draw a control or part of the window differently, not just recolour it, give the theme
`skins` (the guide's "Skins"): by target, a template file with its CSS, colours only, or the id
of a skin a plugin offers. Templates need no code; `api.skins.targets()` lists what can be
skinned and what each template is given.

```json
"skins": {
  "tk-segmented": { "contract": "1", "templateFile": "ring.html", "cssFile": "ring.css" },
  "card:*": { "colors": { "accent": "#d9a441" } }
}
```

Tinkr checks a skin where it's drawn and falls back to its own look for that control if it
fails, saying why in the Console: check `plugin_status` after reloading.

From code, the same call returns a handle, so a theme built from settings can change in
place (`"minTinkr": "0.4.0"`):

```js
const theme = api.themes.register(build())
api.settings.onDidChange(() => theme.set(build())) // same id
const on = api.themes.current() === `${api.plugin.name}.mine`
```

## The terminal

`"pty"` to open and type into terminals; `"pty:startup"` to have each new one run a script
of the plugin's. Both with `"minTinkr": "0.4.0"` for what's shown here. Read "The terminal"
in `CLAUDE.md`.

```js
const terminal = await api.terminal.create() // its shell has started
await terminal.sendText('npm test\r')
api.terminal.onDidStart((t) => api.log.info(t.shell))

// Instead of typing into new terminals: a .ps1 (PowerShell) and/or a .sh (Linux and macOS
// shells, since 1.2.0) in this folder, run before the first prompt.
api.terminal.registerStartup({ powershell: 'startup.ps1', sh: 'startup.sh', env: { MYPLUGIN_ON: '1' } })
```

## Layout presets

An arrangement offered in the Layout menu. Write the JSON yourself, or ask the user to
arrange the panels, run "Layout: copy as JSON" and paste it.

```js
api.layout.registerPreset({
  id: 'writing',
  name: 'Writing',
  layout: {
    tinkrLayout: 1,
    root: {
      direction: 'row', // side by side; 'column' stacks
      children: [
        { tabs: ['chats', 'files'], px: 240 }, // a fixed width
        { tabs: ['editor'], weight: 2 }, // two thirds of what's left
        { tabs: ['chat'], weight: 1 },
      ],
    },
  },
})
```

`px` is a fixed length along the row and `weight` a part of the room left (default 1).
A card may also have `front` (the tab showing) and `hidden: true`. A row may have
`group: { name: 'Work' }`, which makes it a group: its cards move, size and hide as one, in a
frame with a title strip (since 3.4.0; groups don't nest, and a group of one card is no group).
Use full panel ids (`my-plugin.panel`); ones that aren't registered are left out.

## Settings

List them under `settings` in `plugin.json` (types `boolean`, `text`, `number`, `select`,
`color`, `file`, `folder`; see `CLAUDE.md` for an example). A `file` setting takes
`extensions`, e.g. `["mp3", "wav"]`, to limit what Browse… offers (since 2.6.0). The user
changes them in Settings > Plugin settings.

```js
let seconds = api.settings.get('refresh') // the user's choice, or the listed default
api.settings.onDidChange((key) => {
  if (key === 'refresh') restartTimer(api.settings.get('refresh'))
})
```

## Running programs

`plugin.json` needs one `"run:<program>"` entry for each, e.g. `"permissions": ["run:gh"]`.

```js
const r = await api.programs.run('gh', ['api', 'user'])
if (r.code !== 0) throw new Error(r.stderr.trim() || `gh exited with ${r.code}`)
const user = JSON.parse(r.stdout)
```

There's no shell: each array item is one argument exactly as written. It runs in the home
folder unless you pass `{ cwd: api.workspace.root() }`; `input` and `timeoutMs` are the
other options. It rejects if the program isn't installed or takes too long.

For something long (a build, a server, a simulation), `spawn` streams the output and can
stop the program with everything it started (`"minTinkr": "3.0.0"`, same permission). It's
stopped when the plugin unloads unless `surviveReload: true`; then `api.programs.list()` and
`attach(id)` find it after a reload. Read "Long-running programs" in `CLAUDE.md`.

```js
const job = api.programs.spawn('godot', ['--headless'], { cwd: 'game' })
job.onOutput(({ stream, text }) => show(text))
job.onExit(({ code, cancelled }) => done(code, cancelled))
// later: await job.cancel()
```

## Changing the editor (3.4.0)

Theme tokens `editor-font`, `editor-line-height`, `editor-letter-spacing`, `editor-ligatures` and `editor-features` set the editor's font and ligatures
(the user's Settings win). With "ui": `api.editor.registerDecorator({ id, languages?, extensions?, decorate({ ranges, text, lineAt, path, language }) })`
returns marks `{ from, to?, className?, style?, title?, attributes?, widget?: { create, key?, side?, replace? } }` for the lines on screen (rainbow indents,
circles around letters, swatches); `.refresh()` on the handle redraws (and re-enables a decorator turned off for taking over 40 ms three times; 150 ms for `scope: "document"`, which asks about the whole file on each edit and allows `widget.replace` across line breaks and `widget.block` between lines). `api.editor.registerFoldLabel({ id, languages?, extensions?, label({ from, to, lines, text }) })` returns `string | { text, title?, className? } | null` for the chip on a folded block. `api.editor.registerCompletionSource({ id, languages?, extensions?, complete({ pos,
textBefore, line, explicit, text }) })` returns `{ from, options: [{ label, detail?, info?, type?, apply?, boost? }] }`. `api.palette.registerSource({ id,
title, prefix?, search(query), run(item) })` adds searchable items to the command palette. Part: `editor.text`. Examples: rainbow-indent, vowel-circles,
css-classes, editor-fonts, named-folds. Read "Changing what the editor looks like and offers" in `CLAUDE.md`.

## Programs you talk to, and language servers

`api.programs.spawn(..., { stdin: 'open', bytes: true })` keeps the program's input open (`await job.write(textOrBytes)`, `job.closeStdin()`) and
gives `onOutput` a `bytes` Uint8Array. `api.editor.registerLanguageServer({ id, name, languages, rootMarkers?, start })` (needs "ui", `"minTinkr": "3.4.0"`)
adds a Language Server Protocol server to the editor; `start` returns the spawned job (with `stdin: 'open', bytes: true, keepOutput: false`). Optional: `alsoOpenIn`, `forwardTsserverTo`, async `initializationOptions`. `api.editor.setDiagnostics(path, [{ line, column?, message, severity? }])` shows a plugin's own problems.
Read "Talking to a program, and language servers" in `CLAUDE.md`.

## Running and debugging

`api.debug` (needs "debug", `"minTinkr": "3.5.0"`): `registerAdapter({ id, name, extensions, problem?, start, launch })` teaches the debugger a language over the Debug Adapter
Protocol (`start` returns the spawned adapter, with `stdin: 'open', bytes: true, keepOutput: false`, or `{ connect, stop }` for one that takes several connections;
`launch` returns the launch request's body). Drive a run with `start / stop / restart / continue / stepOver / stepIn / stepOut / pause`; read it with `state()`,
`stopped()`, `stack()`, `scopes()`, `variables(ref)`, `evaluate(expr)`; listen with `onDidChangeState / onDidStop / onDidEnd / onDidOutput`; `api.debug.breakpoints`
has `list / add / toggle / update / remove / clear / onDidChange`. `api.actions.register({ slot: 'editor.toolbar' })` adds a button above the editor;
`api.editor.registerHoverProvider({ id, languages?, extensions?, hover({ path, line, column, word, expression }) })` shows text under the pointer. Parts `debug`,
`debug.variables`, `debug.stack`, `debug.breakpoints`, `debug.console` and others; tokens `--tk-breakpoint`, `--tk-debug-line`. Read "Running and debugging" in `CLAUDE.md`.

## Using the app

```js
const root = api.workspace.root() // the open folder, or null
const text = await api.workspace.readText('README.md') // "fs"; only inside the open folder
api.workspace.onDidChangeFiles((paths) => {})
await api.editor.open('src/main.ts') // since 1.4.0 a picture file opens in the floating viewer, not a tab
await api.agent.send('Run the tests') // "agent"; false if Claude is busy
api.agent.onDidReceive((e) => {}) // { type: 'text', text } or { type: 'done', outcome }
api.plugins.list() // [{ name, displayName, state, ... }], read only
api.settings.set('key', value) // the plugin's own data, per plugin, survives restarts
api.notifications.info('Done') // options (duration, actions, sound) with "minTinkr": "0.10.0"
api.alerts.fire({ title: 'Sure?', cancelButton: 'No' }) // dialog, or toast: true; "0.11.0"
api.sounds.play('done') // or 'error', 'attention', 'info', { notes }, { file }; "0.10.0"
// "0.12.0": Tinkr has its own sounds for 'done', 'error' and 'attention' (Settings > Sound)
api.sounds.register({ id: 'bell', title: 'Bell', source: { file: 'bell.wav' } })
api.sounds.setEventSound('done', 'bell') // don't also play your own on api.app events
api.sounds.registerEvent({ id: 'built', title: 'A build finishes', sound: 'info' }).play()
api.log.warn('details for the Console panel')
api.plugin.url('img/logo.png') // a URL for a file in this plugin
```

## Using other plugins

`"dependencies"` (required) and `"optionalDependencies"` in `plugin.json`, e.g.
`{ "pet-sprites": "*" }`, with `"minTinkr": "0.9.0"`. What the other plugin's `activate`
returns is `api.dependencies.get(name).exports`, and `.url(path)` reaches its files. See
"Plugins that use other plugins" in `CLAUDE.md`.
