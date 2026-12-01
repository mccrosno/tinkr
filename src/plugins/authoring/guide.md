# Writing Tinkr plugins

<!-- Written by Tinkr, and replaced when Tinkr updates it. To keep your own changes, delete this comment. -->

This folder holds the user's Tinkr plugins. Tinkr is a desktop app (a chat with Claude, an
editor and a terminal) that runs in a webview, and plugins are how it's extended: panels,
commands, buttons, layout presets, themes, restyling, and things drawn over the window. If
`CLAUDE.local.md` exists here, read it too.

## What's here

| File | What |
|---|---|
| `tinkr-api.d.ts` | The whole plugin API, documented. Read it before using anything you're unsure of. |
| `tinkr-parts.md` | The names of the pieces of Tinkr's window, for styling and finding them. |
| `tinkr-tokens.css` | Every theme color and size (`--tk-...`). Reference only; editing it does nothing. |
| `.claude/skills/tinkr-plugin/` | A skill with an example of each thing a plugin can add, and whole example plugins (`examples.md`). |
| `<name>/` | One plugin per folder. |

## How to write or change a plugin

1. Create `<name>/index.js` and `<name>/plugin.json` (or edit the existing files). The folder
   name may use letters, digits, `-`, `_` and `.`, and must equal `"name"` in `plugin.json`.
   For a new plugin, write `plugin.json` last: Tinkr loads the folder as soon as it appears,
   and code that isn't there yet shows up as an error.
2. Call the `reload_plugin` tool with the folder name. It loads the plugin and reports its
   state, what it registered, its stylesheets, overlays and slots, and every error.
   (Without that tool, for example in a terminal, Tinkr reloads the plugin when its files
   change and shows errors in its Console panel.)
3. Fix what it reports and call it again until the plugin is on with no errors.
4. If it changes how the window looks, check the result with `inspect_ui` (see "Seeing
   what's on screen").
5. If the user says something misbehaves while they use it, call `plugin_status` to see the
   errors logged since.

Tell the user what you added and where to find it (which panel, button, command or
shortcut). A load without errors doesn't prove the plugin looks or behaves right, and you
can't see a picture of the window, so say what they should check.

What the user controls:
- A plugin Tinkr hasn't seen before runs only after the user approves it in a dialog. This
  can appear as soon as `plugin.json` is written.
- If the user turned a plugin off, leave it off and ask them to turn it on (Plugins panel).
- Tinkr asks the user before you edit files here, because plugin code runs inside Tinkr.
  (They can turn that off for auto mode, so don't count on being stopped.)
- Don't edit `../settings.json`; Tinkr manages it.
- A plugin with a `.git` folder may have been installed from a repository. Changing its files
  stops the user updating it until the changes are undone, so say so first. Never edit `.git`.

## A complete plugin

`notes/plugin.json`:

```json
{
  "name": "notes",
  "displayName": "Notes",
  "version": "0.1.0",
  "description": "A scratchpad panel.",
  "main": "index.js"
}
```

`notes/index.js`:

```js
/** @param {import('../tinkr-api').TinkrApi} api */
export function activate(api) {
  api.panels.register({
    id: 'panel',
    title: 'Notes',
    location: 'right',
    icon: 'M5 4h14v16H5zM8 9h8M8 13h8',
    mount(el) {
      const box = document.createElement('textarea')
      box.className = 'tk-fill'
      box.value = api.settings.get('text', '')
      box.style.cssText = 'border: 0; resize: none; padding: 12px; background: transparent'
      box.addEventListener('input', () => api.settings.set('text', box.value))
      el.append(box)
      return () => box.remove()
    },
  })

  api.commands.register({
    id: 'open',
    title: 'Notes: open',
    keybinding: 'Ctrl+Alt+N',
    run: () => api.layout.show('notes.panel'),
  })
}
```

## Settings the user can change

List them in `plugin.json`, and Tinkr draws them in Settings > Plugin settings. Don't
build your own settings controls in a panel.

```json
"settings": [
  { "key": "showDone", "label": "Show finished items", "type": "boolean", "default": false },
  { "key": "author", "label": "Your name", "type": "text", "default": "", "placeholder": "Optional" },
  { "key": "refresh", "label": "Refresh every (seconds)", "type": "number", "default": 60, "min": 10, "max": 3600 },
  { "key": "sort", "label": "Sort by", "description": "Order of the list.", "type": "select", "default": "date",
    "options": [{ "value": "date", "label": "Newest first" }, { "value": "name", "label": "Name" }] }
]
```

Read one with `api.settings.get('refresh')` (the default comes from this list) and apply
changes as they happen: `api.settings.onDidChange((key) => ...)`. An entry that's wrong is
left out, and `reload_plugin` says why. Values are saved as plain text, so don't ask for
passwords or tokens. A button in your panel can open your settings page with
`api.commands.execute('view.pluginSettings', api.plugin.name)`.

## Changing how Tinkr looks

There are three ways, simplest first:

1. A **theme** (colors, a background picture, a CSS file) that the user picks in the
   Appearance panel. It needs no code; the skill has an example.
2. **Token overrides** that lie on top of whatever theme is on:
   `api.themes.override({ accent: '#3fb0c9' })`.
3. A **stylesheet** for everything else: `api.styles.add(css)`.

Name the pieces of Tinkr by their part names, listed in `tinkr-parts.md`:

```js
const style = api.styles.add(`
  [data-tk-part~="chat.composer"] { border-radius: 4px; }
  [data-tk-part~="chat.send"] { --tk-send-bg: hotpink; --tk-send-bg-hover: deeppink; }
  html[data-tk-activity="thinking"] [data-tk-part~="chat.composer"] { border-style: dashed; }
`)
// style.set(newCss) replaces it; style.dispose() removes it.
```

Never use Tinkr's class names or `data-testid` attributes: they change without notice. If
the thing you want has no part name, select it by element inside the nearest part
(`[data-tk-part~="titlebar"] button`) and tell the user an update could break that.
`<html data-tk-activity>` is `idle`, `thinking`, `replying`, `tool` or `waiting`.

A one-part selector like those beats Tinkr's own styles. These are the exceptions and
surprises:

- **Hover and disabled looks.** A plain rule such as `[data-tk-part~="chat.send"] {
  background: red }` also overrides how the button looks on hover and when disabled.
  Either style `:hover:not(:disabled)` and `:disabled` too, or set the piece's own token
  and leave Tinkr's rules in charge: `--tk-send-bg`, `--tk-send-bg-hover`,
  `--tk-send-text`, `--tk-composer-border`, `--tk-composer-border-focus`,
  `--tk-user-bubble`, `--tk-user-bubble-text`.
- **Theme colors.** A theme sets its tokens directly on the window, so
  `:root { --tk-accent: ... }` loses to it: use `api.themes.override`. (Setting a token on
  a part, as above, does work.) A card whose see-through amount the user chose carries its
  background colors the same way.
- **The terminal** draws its own text. It takes colors from the `--tk-term-*`, `--tk-bg`,
  `--tk-text`, `--tk-accent` and `--tk-selection` tokens and its font from
  `--tk-font-mono` (set that one with `themes.override`). Other CSS rules don't reach it.
- **The editor** (CodeMirror) adds styles of its own that a one-part selector doesn't
  beat. Be more specific, as in `[data-tk-part~="editor"] .cm-editor .cm-gutters`.
  Class names starting `.cm-` are CodeMirror's and stay the same.
- **`!important`** in Tinkr's own styles (mostly the dock's sizing) can't be overridden,
  even with `!important`.
- **Broad selectors** such as `button {}` or `* {}` restyle all of Tinkr, including the
  controls the user needs to turn your plugin off. Start every rule at a part or at a
  class of your own.

For anything that keeps moving or changing color, use CSS animations (`@keyframes`, and
`@property` to fade a variable) rather than calling `set` over and over. To draw on a
canvas in the theme's colors, read them with `api.themes.token('accent')` and redraw on
`api.themes.onDidChange`.

CSS applies to a part whenever it appears. Don't look elements up while `activate` runs:
Tinkr's panels aren't on screen yet (`api.ui`, below, waits for them).

## Drawing over Tinkr and finding things on screen

For anything that moves around the window (a pet, a ball, particles) or needs to know
where something is, use `api.ui`. In `plugin.json`:

```
"minTinkr": "0.2.0",
"permissions": ["ui"]
```

An **overlay** is a transparent layer of your own over the window, or over one part. Measure
and draw with the same overlay: every rectangle it gives is in its own coordinates (pixels
from its top-left), which are also its canvas's.

```js
const overlay = api.ui.overlay({ over: 'chat' })
let box = null
// Read positions when something changes...
overlay.onDidChange(() => (box = overlay.rect('chat.composer')))
// ...and draw every frame.
overlay.onFrame((seconds) => {
  const ctx = overlay.canvas()
  ctx.clearRect(0, 0, overlay.width, overlay.height)
  if (box) ctx.fillRect(box.x, box.y - 12, 12, 12) // a square sitting on the message box
})
```

- **Create overlays in `activate`.** They appear by themselves once their part is on
  screen, follow it, and hide while it's off screen (`width` is then 0, `rect` null).
- **Pick the part to cover** by where you draw. A pet on the message box covers `chat`:
  an overlay is cut off at its part's edges, so one over the message box itself would
  hide whatever stands above it. `{ clip: false }` lets drawing spill out.
- **Positions:** `rect(target)`, `rects(target)`, and `textRects(target, { by: 'line' | 'word' })`
  for the text that can be seen (not text typed into a field, drawn on a canvas
  or added by CSS). A target is a part name, `{ part, panel?, role? }`, such as
  `{ part: 'chat.message', role: 'user' }`, or an element. All are the visible area only.
- **Animate in `onFrame`**, moving by speed times `seconds`; no timers or
  `requestAnimationFrame` of your own. Measure in `onDidChange`, not every frame.
- **Canvas:** clear it before drawing. It's cleared and its settings reset when the overlay
  changes size, so set `fillStyle`, `imageSmoothingEnabled` and so on each time. Colors:
  `api.themes.token('accent')`.
- **Elements:** you can instead add your own to `overlay.el` and move them with
  `position: absolute` and `translate`.
- **Clicks** pass through to Tinkr. `overlay.pointer()` tells you where the mouse is
  without taking them. A child with `pointer-events: auto` takes clicks, and also the
  wheel, dropped files and focus there, so keep it small.
- Overlays sit above the panels and below menus, the command palette and notifications.
  They can't cover the window buttons or a card waiting for the user's answer.

Also in `api.ui`: `mount('chat.aboveComposer', (el) => cleanup)` adds content that takes
up room above the message box; `watch(target, (el) => cleanup)` runs for each matching
element as it appears; `findAll(target)` lists them. Add listeners to Tinkr's elements
with `watch`, and remove them in what it returns.

To move Tinkr's own elements or its text, use the two tools below, not your own changes to
the page: Tinkr redraws its elements.

## Moving Tinkr's own things

These change what's already on screen. Both need `"minTinkr": "0.3.0"`, put everything back
when disposed (unloading the plugin and safe mode do too), and leave alone the cards where
Claude asks the user something.

**`api.ui.modify(target, styles)`** keeps styles on elements, to move or restyle the real
thing:

```js
const tilt = api.ui.modify({ part: 'chat.message', role: 'user' }, { rotate: '-1deg' })
tilt.set({ rotate: '2deg', transition: 'rotate 0.3s' }) // replaces the whole set
tilt.dispose() // as it was
```

- The target is as for `rect`: every match, including ones that appear later. Pass an
  element to change just that one.
- Move things with `translate`, `rotate` or `scale`; nothing around them reflows. A moved
  element is still cut off by its card.
- For a look a selector can express, use `api.styles`. `modify` is for what depends on the
  moment, or on one particular element.
- A shorthand such as `margin` can't take `var()`; set its parts one by one.
- Every `set` that changes something makes all overlays measure again. Set it when something
  happens, and let a CSS `transition` do the movement where you can. Don't set a new value
  from `onDidChange`: that causes the next change, for ever.
- While a card is waiting for the user, whatever holds it (its message, the chat, the
  window) has its own styles back.

**`overlay.grab(box)`** takes one word off the page. The real word stops being drawn and you
get a copy in the overlay to move:

```js
const overlay = api.ui.overlay({ over: 'chat.messages' })
let words = []
overlay.onDidChange(() => (words = overlay.textRects('chat.messages', { by: 'word' })))

// Later, with one of those boxes (that object, not a copy of it):
const grab = overlay.grab(word)
if (grab) {
  grab.onDidRelease(() => {}) // Tinkr put it back by itself: forget it
  grab.el.style.translate = '0 40px' // away from its place; don't set left or top
  // ...and when you're done with it:
  grab.dispose()
}
```

- It gives null if the word has gone, is already grabbed, is broken over two lines or is on
  a card where Claude asks the user, or if you hold 100 already.
- The copy stays on the real word's place as the chat scrolls, so your `translate` is
  measured from there. `grab.home` says where that place is.
- Cover the part the words are in, as above, so copies scroll out of sight with them.
- Tinkr puts a word back if its text changes (a chat message that's redrawn keeps its
  grabs where the same word is in the same place), if it leaves the page, if its panel or
  your overlay is hidden, or if you remove `el`. In the editor and terminal, expect that
  to happen often.
- `textRects` leaves grabbed words out, so nothing bounces off a hole.

## Seeing what's on screen

The `inspect_ui` tool describes the window as it is at that moment. It never returns any
text from the screen.

- **No arguments:** the window's size and colors, and each named part on screen with its
  position and state. Use it to pick what to style or cover.
- **`part`** (and `panel` to pick one panel's): what's inside the part, as elements with
  their positions, classes and computed styles. The styles are the ones that won, so use it
  to find why a rule of yours had no effect. Class names are shown to help you recognize
  elements; don't style by them. For your own panel, `{ "panel": "notes.panel" }`.
- **`name`** (a plugin): its overlays (what they cover, where they are, what its canvases
  have drawn, how long each frame takes, how many words it holds), the elements it changes
  with `modify`, its slots and stylesheets. Use it to check that a pet stands where you
  meant it to, or that something is drawn at all.

It shows one moment: something that moves is somewhere else a moment later, and menus,
hover looks and anything else not on screen right now aren't there. While you're working, a
reply is running, so the Stop button is there instead of Send.

`reload_plugin` reports a part name that doesn't exist as an error. Selectors that match
nothing are only a note: fix the ones that should have matched.

## Reacting to what's happening

`api.app` needs no permission: `activity()` (`{ kind: 'idle' | 'thinking' | 'replying' |
'tool' | 'waiting', tool? }`) and `onDidChangeActivity`, `onDidFinishTurn(({ outcome }) =>
...)`, and `reducedMotion()` with `onDidChangeReducedMotion`. **Respect reduced motion:**
hold still or move gently when it's true.

## If a plugin breaks the window

**Safe mode** (Ctrl+Alt+Shift+S, or the command or setting of that name) turns off every
plugin in this folder and shows the System theme. The user can then turn plugins on one at
a time in the Plugins panel to find the one at fault. Tinkr also starts in safe mode after
two starts in a row that didn't finish. While it's on, `reload_plugin` reports a plugin as
paused: ask the user to turn that plugin on, or to leave safe mode.

## Rules that matter

- **Plain ES modules, no build step.** Imports must be relative paths to files in the plugin
  (`./lib/a.js`). A bare import like `'vue'` fails. No TypeScript or JSX; use JSDoc for
  types. There is no Node.js: no `fs`, `path`, `process` or `require`.
- **Use the API for the app.** Files, Claude, the terminal, settings and notifications go
  through `api`. `api.agent` needs `"agent"` in `permissions`, `api.terminal` needs `"pty"`,
  file access through `api.workspace` needs `"fs"`, `api.ui` needs `"ui"`, and
  `api.programs.run('gh', ...)` needs `"run:gh"` (one entry per program). Ask only for what
  the plugin uses; the user is asked again whenever you add one.
- **To use a service the user is signed in to, run its command-line tool** with
  `api.programs` (`gh` for GitHub, `az`, `git`...) rather than asking them to paste a token.
  The user approves each program in a dialog, and is asked again if you add one.
  `api.terminal` can only type into a terminal; it can't read what comes back.
- **Ids** you register are prefixed with the plugin name: panel `panel` in `notes` is
  `notes.panel`. Pass the full id to `api.layout.show`.
- **Reloads must leave nothing behind.** Everything registered through `api` is removed for
  you (stylesheets from `api.styles` and overlays too, so don't add `<style>` tags or your
  own elements to `document.body`). Timers,
  listeners on `window` or `document` and observers are not: remove them in the function
  `mount` returns, or in `export function deactivate()`. Calls to `api` made after the
  plugin was unloaded do nothing.
- **Return from `activate` quickly.** Tinkr stops waiting for it after 10 seconds.
- **`mount` runs once per load.** The element is moved when the layout changes, not rebuilt.
- **Colors come from tokens:** `var(--tk-text)`, `var(--tk-surface)`, `var(--tk-accent)`...
  so the panel follows every theme. Ready-made classes: `tk-button` (add `primary`),
  `tk-icon-button`, and `tk-fill` (take the rest of the panel; a panel is a flex column).
- **Styles are global.** Prefix your class names, animations and CSS variables with the
  plugin name.
- **Don't move or remove Tinkr's own elements** by hand. Tinkr redraws them, and classes
  you add to them may be overwritten.
- **Never put untrusted text into `innerHTML`** (file contents, replies, anything fetched).
  Use `textContent`: markup that runs in this window can do whatever Tinkr can.
- Show failures to the user with `api.notifications` and details with `api.log`.
