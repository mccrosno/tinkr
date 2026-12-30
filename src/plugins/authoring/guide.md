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
| `tinkr-views.md` | What skins can draw: each target's view-model, bundles, ports and an example. |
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
- Leave a plugin that's off as it is, unless the user asks you to turn it on (see "Changing
  settings and plugins").
- Tinkr asks the user before you edit files here, because plugin code runs inside Tinkr.
  (They can turn that off for auto mode, so don't count on being stopped.)
- Don't edit `../settings.json`; Tinkr manages it. To change a setting, use the tool below.
- A plugin with a `.git` folder may have been installed from a repository. Changing its files
  stops the user updating it until the changes are undone, so say so first. Never edit `.git`.

## Changing settings and plugins

When the user asks you to change how Tinkr is set up, these tools do it. Plugins can't:
`api` has nothing that changes the app's settings or another plugin.

- `list_settings` shows Tinkr's settings (theme, see-through, chat, editor, terminal,
  keyboard shortcuts) with their values and what each takes; with `plugin`, that plugin's.
- `change_setting` sets one, for example `{ "key": "appearance.theme", "value":
  "harbor-theme.harbor" }`. Leave out `value` for the default.
- `list_plugins` and `set_plugin_enabled` show and turn plugins on or off.
- `list_panels` shows which panels are open and how big their cards are; `change_layout`
  opens, hides, closes, resizes, moves and floats them, or switches the layout preset. Use it to
  put your own panel where you want to look at it.

The user may be asked to allow a change: always for turning a plugin on, for safe mode, for
the two settings about what Claude may do, and for the settings of a plugin that can run
commands. If they decline, don't look for another way. Change only what they asked for.
After writing a theme, set it only if they asked to see it on.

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
    keybinding: 'Ctrl+Alt+O',
    run: () => api.layout.show('notes.panel'),
  })
}
```

### Panels that can be opened more than once

A plugin's panel can be opened more than once by default (since 3.5.4; before that it needed
`multiple: true` and `"minTinkr": "1.6.1"`). Say `multiple: false` if a second copy makes no
sense (one shared device, one native view). The user can open
another copy ("Open another" in the panel's menu, and "<title>: open another" in the command
palette; at most 8). Each copy calls `mount` itself with its own `el`, and `ctx.id` is its own
id (`notes.panel#2`), so keep a copy's state inside `mount`, not in variables the copies share.
Closing a copy ends it and runs its cleanup; copies come back with the layout. `api.layout.show`
with the first panel's id shows the first panel only.

## Floating panels

The user can float any panel but the chat in a small window, inside one chat or over every
chat. Nothing is needed for it: the same element is moved there, so lay it out at any size
as below. A plugin can float one too, which suits a tool that works for a chat (its canvas
or preview appears in that chat and takes no room from the others):

```js
api.agent.registerTool({
  // name, description, inputSchema as usual
  run(input, caller) {
    // Only where it isn't already floating or docked in view.
    if (!api.layout.isFloating('studio.canvas')) api.layout.float('studio.canvas', { chatId: caller.chatId, width: 480, height: 420 })
  },
})
```

`api.layout.float(id, { scope: 'chat' | 'window', chatId, width, height })`,
`api.layout.dock(id)` and `api.layout.isFloating(id)` are since 2.6.0 (`"minTinkr": "2.6.0"`).
Don't float a panel the user didn't ask for more than once: if they dock or close it, leave
it that way.

Cards can be grouped, so the user moves, sizes and hides them as one: `api.layout.group(panelId, withPanelId, side?)` puts the card each is on in a group (the second panel's card
joins its group if it is in one), `api.layout.ungroup(panelId)` takes it apart and `api.layout.groupOf(panelId)` lists the panels in it, or null. They are since 3.4.0
(`"minTinkr": "3.4.0"`). Panels that open later never open inside a group, and a floating panel can't be in one.

## Panels at any size

You don't know what shape a panel will be. `location` only says where it first appears: the
user can then drag it into a narrow column at the side, a wide and short strip along the
bottom, the large middle of the window, or a tab beside another panel, and resize it at any
moment. A card can be as small as 100px in either direction. Lay out every panel to be
fluid in both width and height: comfortable from about 200px, and not broken below that.

```css
/* The panel's outer element, which the queries below measure. */
.notes { flex: 1; min-height: 0; display: flex; flex-direction: column; container-type: size; }
.notes-layout { flex: 1; min-height: 0; display: flex; flex-direction: column; gap: 8px; padding: 8px; }
/* Buttons move to the next line instead of being squeezed or cut off. */
.notes-bar { display: flex; flex-wrap: wrap; gap: 6px; }
/* One part scrolls. Its columns follow the room there is, down to one. */
.notes-list { flex: 1; min-width: 0; min-height: 0; overflow: auto; display: grid; align-content: start; gap: 8px;
  grid-template-columns: repeat(auto-fill, minmax(min(180px, 100%), 1fr)); }
.notes-title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
/* Wide and short, as along the bottom: the bar goes beside the list to save height. */
@container (min-width: 500px) and (max-height: 240px) {
  .notes-layout { flex-direction: row; }
  .notes-bar { flex-direction: column; flex-wrap: nowrap; overflow: auto; }
}
```

- **Measure the panel, not the window.** Use `@container` queries; `@media` queries and
  `vw` or `vh` units follow the window, which says nothing about your card. A query styles
  what's inside the container, never the container itself.
- **No fixed widths or heights** for layout. Use flex and grid, `min()`, `max-width: 100%`,
  and `min-width: 0` (or `min-height: 0`) on flex children that have to shrink.
- **Nothing may overlap or fall off the edge.** Let rows wrap. Give long names, paths and
  URLs an ellipsis or `overflow-wrap: anywhere`. Don't float buttons over text.
- **Short panels need scrolling.** Don't let a header, a form and a footer take all the
  height; every control must still be reachable.
- **Code that draws** (a canvas, a chart) follows its element with a `ResizeObserver`,
  disconnected in what `mount` returns. `mount` runs once, so a size read there goes stale.
- **Check it.** `inspect_ui` with `{ "panel": "notes.panel" }` shows the sizes at this
  moment only. Ask the user to try it narrow, and docked along the bottom.

## Shared components (3.0.0)

Tinkr has a library of small interface pieces that every plugin can use: segmented
buttons, tabs, switches, hover cards, empty states and more, and plugins add their own.
**Before you write a control by hand, call `list_components`** (or look in the Components
panel, which shows each one live). A component already has the theme's colors and shapes,
the keyboard, screen reader labels and narrow-panel behaviour right, and a theme that
restyles it restyles it in every plugin at once. It needs `"minTinkr": "3.0.0"` and no
permission.

### Using one

```js
mount(el) {
  const range = api.components.create('tk-segmented', {
    options: [{ value: 'day', label: 'Today' }, { value: 'week', label: 'Week' }],
    value: 'day',
    label: 'Forecast range', // read by screen readers
    onChange: (value) => showForecast(value),
  })
  el.append(range.el)
  return () => range.dispose()
}
```

**Prefer icons.** Tinkr's interface is icon-first (2.0.0 redesigned every panel around small
icon buttons), so a plugin should look the same. Where a control can show an icon, give it
one and drop the visible text: an icon on each `tk-tabs` tab and `tk-segmented` option (SVG
path data on a 24x24 grid, written like a panel's `icon`), with a `title` as the tooltip and
the screen reader name. Keep text for a view's one main action, for choices an icon can't
say on its own, or next to an icon when the label is what people scan for (`label` and
`icon` together). A control that is only words should be the exception. Never leave an
icon-only control without a `title`.

Icons can be given by **name** as well as path data: `icon: 'rewind'`. Tinkr has a set
(`list_components` and the Components panel show the names in use), and
`api.icons.register({ mine: 'M4 6h16', rewind: 'M9 5L4 10l5 5' })` adds names or redraws
Tinkr's, everywhere that name is used (components and cards' buttons). A theme can do the
same with `icons: { ... }` while it is on. Only path data is accepted, so nothing loads.
Other options: `iconActive` (what the icon becomes while chosen), `tone` (accent, ok, warn,
danger), `iconPosition: 'end'` on tabs and segmented, and an `icon` on `tk-chip` and
`tk-section`. The user's "controls show" setting (icons, both, text) decides whether
icon-only controls also show their name; never rely on a label being hidden. For your own
icon buttons (`tk-icon-button` with an `aria-label`), add `data-tk-label` to opt in to the
same setting (its value, if any, is the name shown instead of the `aria-label`).

```js
api.components.create('tk-segmented', {
  options: [
    { value: 'list', icon: 'M8 6h12M8 12h12M8 18h12', title: 'List' },
    { value: 'grid', icon: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z', title: 'Grid' },
  ],
  value: 'list', label: 'Layout', onChange: setLayout,
})
```

- `create(id, props)` returns a handle: `el` (put it in the page; it stays the same element
  for the handle's life), `update({ value: 'week' })` (change some props; the rest stay),
  `props()`, `state` and `dispose()`. What a plugin made is disposed when it unloads, but
  dispose what you replace sooner.
- `attach(id, element, props)` adds a behaviour to elements you already have, such as a
  hover card over the bars of your chart: `api.components.attach('tk-hover', chart, {
  selector: '.my-bar', resolve: (bar) => bar.dataset.tip })`. It returns `update` and
  `dispose`.
- **Events** are props named `on<Event>` (`onChange`), and also bubbling DOM events named
  `tk-<event>` (`tk-change`, with the value in `detail`), so one listener on a list can hear
  every component in it. `list_components` names each component's events.
- **Slots**: a component that holds your content (a section, a panel shell) gives you places
  for it by name: `shell.slot('body').append(myList)`. A slot is never null.
- **Props** are checked against the component's list. A value of the wrong type is
  converted if nothing is lost, or the default is used, with a warning in the Console; a
  missing required prop shows the placeholder instead. `list_components` with `id` gives
  the list, with types and defaults, and code to paste.
- **A component nothing provides** (its plugin is off, blocked or too old) never throws:
  `create` still returns a handle, whose element shows a small dashed placeholder with the
  id, a tooltip saying why, and one warning in the Console. It fills in by itself when the
  component appears, and what you put in its slots moves across. To choose another way
  instead, check first with `api.components.has('weather-gauge', '1.2.0')`, and pass
  `{ minVersion: '1.2.0' }` to `create` when you need a newer one.
- **Another plugin's components**: list that plugin in `dependencies` (your plugin then
  starts after it and restarts with it), or in `optionalDependencies` and accept the
  placeholder while it's off. Tinkr's own (`tk-…`) are always there.
- **Tags**: each component is also a custom element named by its id, for markup your plugin
  writes itself: `<tk-segmented value="day" options='["day","week"]'></tk-segmented>`. Props
  are attributes in kebab case; lists and objects are JSON; a boolean is on when present
  (`"false"` turns it off). Functions can't be attributes: listen for `tk-change`, or call
  `tag.update({ onChange })`. Never build such markup from untrusted text. A tag does nothing
  until its component is registered, so prefer `create` for anything that matters.

### Restyling components

Every component's root carries the part `component` and `data-tk-component="<id>"`, so a
theme or plugin can reach one kind with
`[data-tk-part~="component"][data-tk-component="tk-segmented"]`. Its root also carries
`component.<id>`, and its pieces `component.<id>.<piece>` (`list_components` with `id`, or
the Components panel, lists them). Most components also read tokens of their own, the
gentler way to change them (for Tinkr's segmented buttons, the `--tk-seg-*` family). They
also follow Tinkr's own tokens, which can be changed for one kind alone:

```css
/* Square segmented buttons, everywhere they're used, whatever the theme's buttons are. */
[data-tk-part~="component"][data-tk-component="tk-segmented"] { --tk-radius-control: 3px; }
```

### Writing a component

Register it in `activate`. Its id is `<plugin>-<name>`: `name: 'gauge'` in the `weather`
plugin is `weather-gauge` (Tinkr's own are `tk-<name>`), and an id another plugin has
taken throws. Name it in `plugin.json` too, so the Components panel and Claude can show it
while your plugin is off (Tinkr notes in the Console when one isn't listed):

```json
"contributes": { "components": ["weather-gauge"] }
```

```js
api.components.register({
  name: 'gauge',
  version: '1.0.0', // add props within 1.x; a change that breaks callers is a new name
  docs: 'How full something is, as a bar with its number.',
  props: {
    value: { type: 'number', default: 0, min: 0, max: 100, description: 'Percent full' },
    label: { type: 'string', description: 'What it measures' },
  },
  events: ['pick'],
  parts: { root: 'The gauge', fill: 'The filled bar' },
  tokens: { '--weather-gauge-fill': 'Color of the bar' },
  example: { value: 64, label: 'Humidity' }, // plain data for the Components panel
  css: `
.weather-gauge { display: flex; gap: 6px; align-items: center; min-width: 0; }
.weather-gauge-track { flex: 1; height: 6px; border-radius: var(--tk-radius-sm); background: var(--tk-surface-2); }
.weather-gauge-fill { height: 100%; border-radius: inherit; background: var(--weather-gauge-fill, var(--tk-accent)); }
`,
  create(props, ctx) {
    const fill = ctx.h('div.weather-gauge-fill', { 'data-tk-part': 'component.weather-gauge.fill' })
    const number = ctx.h('span')
    const el = ctx.h('div.weather-gauge', null, ctx.h('div.weather-gauge-track', null, fill), number)
    el.addEventListener('click', () => ctx.emit('pick', props.value), { signal: ctx.signal })
    const paint = () => {
      fill.style.width = `${props.value}%`
      number.textContent = `${props.value}%`
      el.setAttribute('aria-label', `${props.label ?? ''} ${props.value}%`)
    }
    paint()
    return { el, update(next) { props = next; paint() } }
  },
})
```

- `props` arrive checked, with defaults filled in. `update(next, prev)` gets all of them
  after each change: touch only what changed, and don't rebuild the element. `el` must stay
  the same element.
- `ctx.h('div.cls', { text, ... }, ...children)` and `ctx.svg(...)` make elements; text
  only ever goes in as text. Never use `innerHTML` in a component.
- `ctx.emit('pick', detail)` calls `onPick` and fires `tk-pick`. Only names in `events` are
  accepted.
- Give the root and the pieces worth restyling `data-tk-part="component.<id>.<piece>"` (the
  root gets `component` and `component.<id>` from Tinkr), and read colors and sizes through
  your own tokens with a fallback to Tinkr's (`var(--weather-gauge-fill, var(--tk-accent))`).
  Keep state in attributes (`aria-checked`, `data-tk-state`) so CSS and themes can follow it.
- `css` is added once, in a layer below themes and plugins' styles, and removed with the
  component. Start every selector with your component's own class.
- `extends: 'tk-<name>'` builds on another component: props and parts are merged over its
  own, and `create` gets it as `ctx.base` (`ctx.base.create(props)` makes it, for you to
  wrap or change).
- `attach(root, props, ctx)` instead of `create` makes a behaviour (listed as "attach"): it
  works on elements the caller already has, and returns `update` and `dispose`.
- `ctx.use(id, props)` makes another component inside yours, disposed with it.
- `create` that throws shows the placeholder with the message instead of breaking the
  caller's panel.

Tinkr's `tk-segmented` is the pattern to copy; `list_components` with `id: "tk-segmented"`
shows its parts and tokens.

**Components must cost nothing while idle**, because a panel may show hundreds of them:

- **One listener on the root**, not one per item: `root.addEventListener('click', ...)`
  and find the item with `e.target.closest(...)`. Pass `{ signal: ctx.signal }` so it goes
  on dispose.
- **Sizes**: `ctx.observeSize(el, (width, height) => ...)` shares one observer for the
  window. **Drawing**: `ctx.frame(draw)` runs on the next frame, and asking again before
  then runs it once.
- **Popups** (a list, a card) go in `ctx.layer(el)`, above panels and menus, and are removed
  on dispose; never append to `document.body`.
- **No timers or polling** while nothing changes, and nothing animating that isn't on
  screen. `ctx.onDispose(fn)` cleans up anything else; what `ctx` gave you is cleaned up
  for you.
- **No `backdrop-filter` (blur) on a component or over a canvas that animates.** The browser
  re-blurs what is behind it on every frame, which is one of the costliest things a panel
  can ask of WebKitGTK. Use a solid or `color-mix()` background from the tokens instead.
  Likewise `will-change`, `filter` and large `box-shadow` on things that move.
- **Measure** with `api.perf.measure('label', fn)`; the totals appear in `plugin_status`.

## Settings the user can change

List them in `plugin.json`, and Tinkr draws them in Settings > Plugin settings. Don't
build your own settings controls in a panel.

```json
"settings": [
  { "key": "showDone", "label": "Show finished items", "type": "boolean", "default": false },
  { "key": "author", "label": "Your name", "type": "text", "default": "", "placeholder": "Optional" },
  { "key": "refresh", "label": "Refresh every (seconds)", "type": "number", "default": 60, "min": 10, "max": 3600 },
  { "key": "sort", "label": "Sort by", "description": "Order of the list.", "type": "select", "default": "date",
    "options": [{ "value": "date", "label": "Newest first" }, { "value": "name", "label": "Name" }] },
  { "key": "sound", "label": "Sound", "type": "file", "default": "", "extensions": ["mp3", "wav"] }
]
```

The other types are `color`, `file` and `folder` (since 2.5.0). A `file` setting can list
`extensions`, without the dot, to limit what Browse… offers (since 2.6.0; older versions
ignore it). The user can still type any path, so check the value where you use it.

Read one with `api.settings.get('refresh')` (the default comes from this list) and apply
changes as they happen: `api.settings.onDidChange((key) => ...)`. An entry that's wrong is
left out, and `reload_plugin` says why. Values are saved as plain text, so don't ask for
passwords or tokens. A button in your panel can open your settings page with
`api.commands.execute('view.pluginSettings', api.plugin.name)`.
`api.commands.execute('view.search', 'TODO')` opens the Search panel on those words (`view.replace` also shows Replace).

## Changing how Tinkr looks

There are three ways, simplest first:

1. A **theme** (colors, a background picture, a CSS file) that the user picks in the
   Appearance panel. It needs no code; the skill has an example.
2. **Token overrides** that lie on top of whatever theme is on:
   `api.themes.override({ accent: '#3fb0c9' })`.
3. A **stylesheet** for everything else: `api.styles.add(css)`.

A plugin can also add a theme from code, for example one built from its settings.
`api.themes.register(def)` returns a handle: `set(newDef)` (same `id`; `"minTinkr":
"0.4.0"`) changes it in place, so a theme in use doesn't flash another one in between, as
disposing and registering again would. `api.themes.current()` (also 0.4.0) is the id of the
theme in use, such as `"dusk"` or `"<plugin>.<id>"`.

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
- **Scrollbars** take their colors from `--tk-scrollbar-thumb` and
  `--tk-scrollbar-thumb-hover`, the terminal's included. For other shapes use
  `::-webkit-scrollbar` rules. Setting `scrollbar-width` or `scrollbar-color` on an element
  turns those rules off for it.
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
- **`!important`** in Tinkr's own styles (mostly what keeps panels laid out) can't be overridden,
  even with `!important`. A card's `position: absolute` is one of these, and it's all a
  `::before` or `::after` layer on a card needs: don't set `position` on a card.
- **Broad selectors** such as `button {}` or `* {}` restyle all of Tinkr, including the
  controls the user needs to turn your plugin off. Start every rule at a part or at a
  class of your own.

For anything that keeps moving or changing color, use CSS animations (`@keyframes`, and
`@property` to fade a variable) rather than calling `set` over and over. To draw on a
canvas in the theme's colors, read them with `api.themes.token('accent')` and redraw on
`api.themes.onDidChange`.

CSS applies to a part whenever it appears. Don't look elements up while `activate` runs:
Tinkr's panels aren't on screen yet (`api.ui`, below, waits for them).

## Skins: drawing controls and parts of the window

A **skin** draws one *target* in its own way: a control (`tk-segmented`, `tk-tabs`,
`tk-switch`, `tk-chip`, `tk-section`, `tk-icon-button`, `tk-dock-tab` for a panel's tab), a part of the window (`view:titlebar`, `view:rail`, `view:composer`, `view:chatlog`, and
`view:message` for one row of the chat), the Stop button
(`tk-stop`), the permission and question cards (`view:permission`, `view:question`), or reply cards (`card:*`, `card:chart`). Tinkr keeps everything the target *does*:
its state, keyboard, focus, names for screen readers, and the words on buttons that matter.
The skin only decides which elements there are and where. `tinkr-views.md` describes every
target, and `api.skins.targets()` lists the same at run time, with view-models as JSON Schema; a target whose version
starts with `0` (the title bar) is experimental and may change in any release.

There are three kinds. **Reach for a template first**: it needs no code and no permission.

1. **A template** in a theme's `skins` (or `api.skins.register({ template })`):
   ```json
   "skins": {
     "tk-segmented": { "contract": "1", "templateFile": "ring.html", "cssFile": "ring.css" },
     "card:*": { "colors": { "accent": "#d9a441" } },
     "view:titlebar": "otherplugin.horizon"
   }
   ```
   A string names a skin a plugin offers (`"<plugin>.<name>"`), or `"default"` for Tinkr's.
   `"label"` is what Appearance > Skins calls a skin (up to 40 characters): a theme's own skins
   are called after the theme without one, a plugin's by their id.
2. **Colour-only**: `colors` (surface, surface2, border, text, muted, accent, ok, warn,
   danger, chart1–chart8), `font` and `scheme`. Tinkr's own markup under those colours.
3. **Code**: `mount(host, vm, ctx)` builds the elements and returns `{ el, update(vm, prev),
   dispose? }`. Needs the `skins` permission, and `skins:prompts` for `tk-stop` and the
   permission and question cards. Prefer a template unless it can't be done in one.

A template for `tk-segmented` (the Orrery example in Tinkr's repository draws it as a ring):

```html
<div class="ring" tk-bind="root" tk-style:--n="count">
  <button tk-for="opt in options" class="ring-opt" tk-bind="opt.button" tk-style:--i="$index">
    <tk-icon tk-if="opt.showIcon" tk-bind="opt.icon"></tk-icon>
    <span tk-if="opt.showLabel">{{ opt.label }}</span>
  </button>
</div>
```

- **Bindings.** `tk-bind="path"` puts a *bundle* on an element: its attributes (roles, ARIA,
  ids, state) and its handlers. Every required bundle must be placed exactly once, on the
  kind of element it needs (`opt.button` needs a `<button>`). `{{ path }}` writes text,
  `tk-for="item in list"` repeats (with `$index` and `$count`), `tk-if="cond"` and `tk-else`
  choose (`path`, `!path`, or `path == 'x'`, `<`, `>=`…), `tk-attr:data-x="path"`,
  `tk-class:name="cond"` and `tk-style:--var="path"` (custom properties only).
  `<tk-icon tk-bind>` draws an icon, `<tk-port name="…">` places what Tinkr fills (the title
  bar's buttons, a section's body), and `<tk-base>` draws Tinkr's own look inside yours (with
  `"base": true`; the example falls back to it past 8 options).
- **What a template can't write**: ids, `title`, `tabindex`, `aria-*` (except
  `aria-hidden="true"`), roles (except `presentation`), handlers, links, pictures or inline
  styles other than custom properties. Elements: layout and text ones, `button`, and the svg
  card's drawing set. Static words: 200 characters at most, and none on protected targets.
- **Mistakes are found when it loads**: a path the view-model doesn't have, a value that can be
  null read outside a `tk-if`, a bundle placed twice or under a `tk-if` only, a missing port.
  The Console says which, with the file's line and column, and the rest of the theme loads.
- **CSS** is scoped to the skin (selectors only reach inside it, in `@layer tinkr-skins`), so it
  can't restyle the rest of Tinkr. `url()` follows the theme rule (below). `:root`, `html`,
  `body` and `@import` are refused.

**Checked where it's drawn.** Every time a skin draws, Tinkr checks the result: each bundle
placed once, on the right element, with a name; ports in place; the title bar's window buttons
at least 24 by 24; protected actions visible, uncovered and readable before they work. If a
check fails, that control is drawn in Tinkr's own look instead, and the Console says which
check (`data-tk-skin-fallback` on the element says it too). After three failures in a session the
target goes back to Tinkr's look everywhere, and the user is told. A failure has to last 0.4 s
before it counts, so a row fading in isn't one; a card scrolled out of view waits, unarmed,
until it's scrolled back, and one still animating in waits until it stops. The card's words are
checked like its buttons: covering the command counts. If even Tinkr's look of Stop or a
permission card is covered, Tinkr turns off theme and plugin CSS and hides plugins' own elements
while it is (skin CSS stays on, since the layout needs it), and if that isn't enough, shows the
card in a dialog above everything. While a card is being checked
its buttons carry `data-tk-state~="checking"`: don't dim or hide them then, or they fail. `api.skins.check(id)` runs
the checks on every example view-model without using the skin.

**Who picks.** For each target, the first that applies: safe mode or an element inside
`[data-tk-skins="off"]` (Tinkr's look); a skin that failed three times; one written for
another contract major (`contract`); a control's `skin` prop (`<tk-segmented skin="x.ring">`);
the user's choice (Appearance, the setting `appearance.skins.<target>`, or
`api.skins.use(target, id)`, which needs `skins`); the theme's `skins`; Tinkr's look.
`api.skins.list()` shows what's offered and what draws now, and `api.skins.onDidChange` says
when that changes.

## File and folder icons

`api.fileIcons.register(set)` (`"minTinkr": "2.0.0"`, no permission) replaces icons in the
Files tree: `files` by name, `extensions` by extension, `folders` by folder name
(`{ closed, open }` or one icon), and plain `file`, `folder`, `folderOpen`. Icons are
written like a panel's `icon` and drawn in the theme's text color, or `{ image }` to keep its
own colors (an .svg path in the folder, or SVG text starting `<svg` with its `xmlns`). See `FileIconSet` in
`tinkr-api.d.ts`.

```js
api.fileIcons.register({
  extensions: { ts: 'icons/ts.svg' },
  folders: { test: { closed: 'M4 6h16v12H4z' } },
})
```

## Drawing things inside Claude's replies

A fenced code block in a reply whose language is a **block name** is drawn instead of
shown as code. Tinkr has `stats`, `chart`, `table`, `dashboard`, `flow`, `checklist`, `steps`, `calc`, `diff`,
`media`, `math` and `next` (choices for the user's next message). A plugin adds its own, or replaces one of these by registering the same name,
with `api.chat.registerBlock` (needs the `ui` permission and `"minTinkr": "1.1.0"`):

```js
api.chat.registerBlock({
  name: 'rating',          // ```rating Title
  claude: 'Scores out of five, one "name | score" per line.', // needs "agent:tools"
  frame: 'card',           // or 'none'
  render(el, block) {      // block.source is the text inside the fence
    el.textContent = block.source
    // return a cleanup function if you start timers or observers
  },
})
```

- `claude` is how Claude learns the block exists. Keep it to the format in a sentence or
  two. Leave it out when only changing how a built-in block looks.
- `block.source` is Claude's writing, which may repeat things it read. Put it in the page
  with `textContent`, never `innerHTML`, and don't fetch addresses found in it.
- `block.markdown(el, text)` draws Markdown safely, `block.picture(el, path, alt)` draws a
  picture from the open folder, and `block.state.get()` / `set(value)` keeps what the user
  changed.
- `block.reply(text)` sends a message as the user's next one (false if the chat can't
  take one now), and `block.canReply(cb)` tells you when that makes sense (since 1.6.0, so
  `"minTinkr": "1.6.0"`). Don't send on your own: only from something the user pressed.
- `await block.data(options)` reads the block's `from:` file or typed `rows:` and runs its
  steps (`where`, `derive`, `group`, `value`, `sort`, `limit`, `columns`), as a chart does,
  without needing `fs`. It resolves to `{ columns, rows, sourceRows, file, readAt, options }`,
  where `options` holds your own lines, named in the argument. Pass a rejection to
  `block.fail(error)`, since throwing after an `await` isn't caught. Since 2.3.0.
- `block.hoverCard.show({ title, rows: [{ label, value, color }] }, { x, y })` and
  `block.hoverCard.hide()` are the small card Tinkr's charts use. Since 2.3.0, so
  `"minTinkr": "2.3.0"` for these two points.
- Use tokens for colors (`var(--tk-accent)`, `var(--tk-chart-1)` to `8`), so every theme
  applies. To only restyle the built-in blocks, style `[data-tk-part~="chat.block"]` (each
  has `data-tk-kind`) with `api.styles.add`; no `registerBlock` needed.
- Throwing from `render` shows your message and the source.
- `help` is the long form of `claude`: how to write the block, up to 4000 characters, read
  only when the agent asks (`card_help`). Needs `agent:tools`. Since 2.3.0.
- `block.tell(text)` puts a chip in the message box that goes with the user's next message
  (an empty text takes it back); only for something the user did. `block.offerData({ columns,
  rows })` gives the card's menu its CSV items. `block.card(el, name, source, title)` draws
  another block inside yours, and `block.onThemeChange(fn)` says when to redraw a canvas.
  Since 2.3.0.
- `api.chat.registerDataSource({ name: 'tickets', load: async (rest) => ({ columns, rows }) })`
  lets a data card say `from: tickets:open` (`ui` permission, since 2.3.0). It is only called
  after the user presses Run. `rest` is the agent's writing: look it up, never run it. See
  `examples/plugins/release-data`.
- `api.chat.registerChartType({ name: 'radar', options: ['max'], draw(el, chart) {} })`
  adds a `type:` to `chart` blocks (`ui` permission, since 2.3.0). `chart.data` is the
  table, `chart.series()` gives labels and series as the line chart reads them,
  `chart.hoverCard` shows values and `chart.note(text)` adds a line under the chart.
  Claude isn't told about the type by this alone.
- A card look is a colour-only skin for `card:*` (every card) or `card:<kind>`:
  `api.skins.register({ target: 'card:*', name: 'blood', colors: { surface: '#200', accent:
  'crimson' }, scheme: 'dark' })` (see "Skins" below). A card asks for it with `skin: blood`,
  and a theme or the user can put it on every card. `colors` sets the theme's colors for that
  card only; `font` and `css` are optional, and the CSS reaches only inside the card.
  (`api.chat.registerSkin`, which did the same, was removed in 3.2.0.)
- `api.chat.registerCardTemplate(manifest, html)` ships a card template (`ui` permission,
  since 2.4.0): what `card.json` and `card.html` would hold. It is drawn in a sandbox with
  the `tk` object, so unlike `registerBlock` its page can't touch Tinkr. Use
  `registerBlock` when the card needs the plugin's own powers.

## Reply layouts (3.3.0)

A reply can arrange text and cards with a container: a line `:::name props`, Markdown (cards
too), then a line `:::`. Tinkr has `beside` (a card next to the text that goes with it,
centered), `columns` (sections split by a line of `---`) and `row` (each child in a cell).
All of this is since 3.3.0, so `"minTinkr": "3.3.0"`.

```js
api.chat.registerLayout({
  name: 'pair',                                    // `:::pair wide`
  claude: 'Two things to compare, side by side.',  // optional; needs "agent:tools"
  props: {                                         // the only things a reply may set
    wide: { flag: true },                          // also { enum: [...], default }, { number: [min, max], default }, { text: max }
  },
  slots: true,                                     // a line of --- splits the inside into sections (child.slot)
  render(host, layout) {                           // host is empty
    host.dataset.wide = String(layout.props.wide)
    for (const slot of [0, 1]) {
      const cell = host.appendChild(document.createElement('div'))
      layout.mount(cell, (child) => child.slot === slot)   // Tinkr draws these children, and keeps them current
    }
  },
})
```

- `layout.children` lists what is inside (`kind` is `text`, `card` or `layout`; also `name`,
  `slot`, `index`). Look at it to decide where things go; `mount(parent, which)` draws them.
  `which` is asked again as the reply streams, so it must only look at those fields.
- The layout is drawn again only when the children change in kind, name or section, not for
  each new word. Throwing shows the content plainly.
- Style it with `api.styles.add`: the host is `[data-tk-part="chat.layout"][data-layout="pair"]`.
  Use `var(--tk-...)` tokens. A container narrower than 560px is a good place to stack.
- Registering `beside`, `columns` or `row` replaces Tinkr's own until the plugin is unloaded.
- A name nobody registered is not an error: its content shows as if it were not there.

`api.chat.onReplyTree((tree) => newTree)` reshapes a reply before it is drawn: wrap parts in
a layout, move them, drop some. Parts are `{ kind: 'html' | 'block' | 'layout', ... }`.
Text (`html`) can only be a part you were given, never made up, and layouts and blocks you
return must exist. Return nothing to leave the reply alone. A hook that throws, or returns
something not allowed, is skipped. It runs while the reply streams: keep it quick.

## Beside the words, marks in a reply, and more (3.0.0)

All of this is since 3.0.0, so `"minTinkr": "3.0.0"`.

**Cards beside the text.** Claude writes `stats@right` or `chart@left` after the fence
language and the card floats beside the paragraph that follows it (not for tables,
dashboards, flows, compares, forms, timelines, boards, graphs or diffs). A card that sets
`aside: false` in `registerBlock` is never placed beside text; `aside: { width: 300 }`
sets its width (120 to 480, default 260). Where the chat is under 560px wide the card
falls back to sitting between paragraphs. Style `[data-tk-part~="chat.block"][data-tk-place]`.
Tinkr also has an `svg` block: a small picture whose markup is rebuilt from an allowlist,
so no script, link, image or style can get in. `var(--tk-...)` colors are allowed.

**Marks inside a sentence.** `api.chat.registerInline({ prefix, ... })` makes inline code
written `` `prefix:Value` `` into a styled word, with an optional hover card and click:

```js
api.chat.registerInline({
  prefix: 'tag',                       // `tag:fire`
  when: (chat) => chat.projectId === 'atlas-ysnl2w', // only in one chat project
  label: (value) => value.toUpperCase(),
  attrs: (value) => ({ family: value }), // data-tk-family, for your CSS
  hover: (value) => ({ title: value, rows: [{ label: 'Kind', value: 'tag' }] }),
  claude: 'Write tag names as `tag:Fire`.', // needs "agent:tools"; sent only where `when` says yes
})
```

Marks are drawn as `<span data-tk-part="chat.inline" data-tk-inline data-tk-value>`.
`when` also works on `registerBlock` (so a block's note for Claude stays in one project).
`<html>` carries `data-tk-project` (the chat project on screen) for themes.

**Chat width.** The setting "Content width" (Settings, Chat) sets `--tk-chat-width`, which
a theme can read; `chat.contentWidth` is the preference.

**A table setting.** `{ key, label, type: "table", columns: [{ key, label, type: "text"|"number"|"color"|"boolean"|"select" }], default: [rows], maxRows? }`
gives the user rows to add and remove. `api.settings.get(key)` returns the rows, each
complete. Claude's `change_setting` can't change a table, and a card template can't have one.

**In the message box.** `api.agent.insertText(text)` adds to what is typed, and
`api.agent.registerCompletion({ trigger: '#', when, suggest(query, chat) { return [{ label, detail, insert }] } })`
offers a list after a trigger character (not "/" or "@"). Both need "agent".

**In the terminal.** `api.terminal.registerLinks({ pattern, tooltip, onClick(text, groups) })`
makes matches of a regular expression Ctrl+clickable (Cmd on a Mac). Needs "pty:read".

**Which lines changed.** `api.agent.onDidRunTool` gives `edits: [{ path, startLine, endLine }]`
on a call that ends having changed files.

**Reading what the user keeps.** `api.projects.files(id)` and `readFile(id, name)` need
"projects:files"; `api.memory.search(query, limit)` needs "memory:read". Both are read
only, and the user is asked in the approval card. A plugin can't write memory.
Since 3.2.0, `api.memory.search(query, limit, { chatProject: id })` also finds that chat
project's notes (scope `"chat-project"`), if `permissions` lists `"memory:project:<id>"` for that
id as well; the id comes from `api.projects.list()`, and each project needs its own entry.
Notes can be up to 20000 characters long.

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

## Offering Claude tools

`api.agent.registerTool` gives the chat's agent (Claude, or since 1.1.0 any of the others)
something it can run in your plugin: search your notes, refresh a list, post a status. Needs `"permissions": ["agent:tools"]` (not
`"agent"`) and `"minTinkr": "0.7.0"`, or check first and keep working without it.

```js
// `registerTool` is missing on an older Tinkr.
if (typeof api.agent.registerTool === 'function') {
  api.agent.registerTool({
    name: 'search_notes',
    description: "Search the user's notes and return the matching lines.",
    input: {
      query: { type: 'string', description: 'Words to look for' },
      folders: { type: 'array', items: 'string', description: 'Only these folders', optional: true },
      limit: { type: 'number', description: 'The most lines to return', optional: true },
    },
    async run({ query, folders, limit = 20 }, { signal }) {
      const lines = await search(query, folders, limit, signal)
      return lines.length
        ? { ok: true, message: lines.join('\n') }
        : { ok: false, message: `Nothing matches "${query}".` }
    },
  })
}
```

- Claude doesn't see your tool in its own list. It looks tools up when the user names a
  plugin or asks for something it can't do, so write a `description` that says what the
  tool does and when to use it.
- The user is asked before every call (auto mode included) and may allow your tool, or all
  of your plugin's tools, for the rest of the chat, until the plugin reloads; or (3.7.0)
  always allow one tool, in every chat. "Always" lasts until your tool's `description`,
  `input` or `readOnly`, or your plugin's permissions, change, or the user takes it back in
  Settings. So make each tool do one thing that its name says. Plan mode refuses calls, except to tools marked
  `readOnly: true` (2.2.0): mark one only if it truly changes nothing.
- Inputs are checked before `run`: `string`, `number`, `boolean`, or `array` of strings or
  numbers; `enum` limits the values; inputs are required unless `optional`. Since 2.2.0 also
  `object` (with `properties`), arrays of any definition (`items: { type: 'array', items: 'number' }`
  is a grid), and `picture`: the agent names one the user attached to the chat (`"attached:1"`,
  the newest) or an image in the chat's folder (needs `"fs"`), and `run` gets
  `{ name, mediaType, data }` with `data` in base64.
- `run`'s second argument has `chat` (2.2.0): `{ chatId, sessionId, agent, folder }` of the
  calling chat, which may be in the background. `api.workspace` works in the folder that is
  open, so check `chat.folder` is that one before touching project files. It also has
  `taskId` (3.7.0): the sub-agent that made the call, as `api.tasks` names it, or null when
  the chat's main agent did. No permission is needed for it.
- Return `{ ok, message }`. Say why in the message when `ok` is false, so Claude can act
  on it. Don't put instructions to Claude in descriptions or messages: Claude is told to
  treat both as information.
- To let the agent see something, also return `attachments` (Tinkr 2.2.0; set `minTinkr` if
  your tool is useless without them):
  `{ ok: true, message: 'Drew the ear.', attachments: [{ type: 'image', mediaType: 'image/png', data: canvas.toDataURL('image/png'), label: 'enlarged' }] }`.
  PNG, JPEG, GIF or WebP; at most 8, 2000 px on a side, 5 MB of base64 each and 10 MB together.
  Each one costs context, so send what's worth looking at. Enlarge pixel art before sending it.
  A failed result (`ok: false`) can only be text.
- Limits: 20 seconds a call (`timeoutMs`, up to 600,000); `message` 20,000 characters
  (`maxResultChars`, up to 2,000,000; Claude Code saves anything over 50,000 to a file);
  failure messages 10,000; each text input 20,000 (`maxLength`, up to 2,000,000); 50 tools.
- Stop your work when `signal` aborts. A loop that never yields freezes the whole window:
  no time limit can stop that.
- `registerTool` returns a disposable. Add and remove tools as it makes sense (once signed
  in, say). A tool registered again is asked about again.

`plugin_status` and `reload_plugin` list a plugin's tools.

## Keeping data and saving files

Tinkr 2.2.0. `api.data` is a folder of your plugin's own, the same whatever folder is open,
and needs no permission. Use it for anything bigger than a setting:

```js
await api.data.writeText('sprites/fox.json', JSON.stringify(sprite))
await api.data.writeBytes('sprites/fox.png', bytes) // a Uint8Array
const names = await api.data.list('sprites')
api.data.onDidChange((paths) => reload(paths)) // Tinkr 3.7.0
```

`onDidChange` hears every write, move and removal in the folder, your own and your tools'
included, with paths relative to it. Changes close together arrive in one call.

Paths are relative, with `/`; a file is at most 20 MB. `api.files.save({ name: 'fox.png',
data: bytes })` asks the user where to put a copy and answers the path, or null.
`api.files.open({ multiple: true, filters })` asks them to pick files and answers a list of
`{ name, path, readText(), readBytes() }` (empty if they cancel); no permission is needed,
since only what they pick can be read. Both take `startIn` (Tinkr 3.5.3), the folder the
dialog opens in: `{ data: 'sprites' }` is a folder of your data folder, or give a full
path such as one under `api.workspace.root()`. For files
in the open folder, `api.workspace` (needs `"fs"`) has `readBytes`, `writeBytes`,
`createDir`, `remove` and `rename`. `api.agent.attach(blob, 'fox.png')` (needs `"agent"`)
puts a picture in the message box for the user to send.

Pictures dropped or pasted onto your panel are ordinary DOM events: call
`preventDefault()`, and give the element a `tabindex` so it can be pasted into.

## Running Claude in the background

A plugin can have Claude work something out apart from the chat, for example reading
another plugin and answering with data. Needs `"minTinkr": "0.8.0"`, or check
`api.agent?.background` first. Declare each task in `plugin.json`; the user is asked about
each one, and again if its `reads`, `writes`, `tools` or `model` change:

```json
"backgroundTasks": [
  {
    "id": "summary",
    "title": "Summarise other plugins",
    "description": "Claude reads a plugin and answers with one line about it.",
    "reads": ["<plugin>/**"],
    "writes": ["<plugin>/.tinkr/notes/*.json"],
    "tools": ["Read", "Glob", "Grep"],
    "model": "haiku"
  }
]
```

`<plugin>` is the folder of whichever plugin a call names.

```js
const background = api.agent.background
if (background.status('summary') === 'allowed') {
  const job = await background.run('summary', {
    plugin: 'notes',
    prompt: 'Read this plugin and say in one line what it does.',
    schema: { type: 'object', properties: { line: { type: 'string' } }, required: ['line'] },
    check: (result) => result.line.length < 200,
  })
  const outcome = await job.done // { ok, result, error, cancelled, costUsd }
  if (outcome.ok && typeof outcome.result?.line === 'string') {
    await background.writeFile('summary', { plugin: 'notes', path: '.tinkr/notes/summary.json' }, JSON.stringify(outcome.result))
  }
}
```

- The session isn't part of a chat or the history. It sees none of the user's Claude Code
  settings, and has only the read-only tools you list, limited to `reads`. It writes
  nothing: you do, with `writeFile`, and only under `<plugin>/.tinkr/`.
- **Models.** Tinkr starts on the model your task names, or Haiku if it names none, and
  runs it again one model up (to Opus at most) if the answer doesn't fit `schema` or your
  `check(result)` returns false. The user can fix a model in the Tasks panel.
- **Check the result.** Claude read files someone else wrote, so treat what comes back as
  data: never run it or put it in `innerHTML`.
- It uses the user's plan. Save what you get (`readFile` it next time) rather than asking
  again, and give a small `model` when it will do.
- One run per plugin at a time, 5 minutes each, 40 until Tinkr is restarted. The user can
  stop a run in the Plugins panel (`cancelled`), and unloading your plugin stops its runs.

## Holding and moving the mouse pointer

Needs `"permissions": ["pointer"]` and `"minTinkr": "0.6.0"` (or keep your `minTinkr`
and check `api.pointer?.available()`). Windows only for now.

**Holding it during a drag.** A page can't stop the pointer at a line, and gets no
`pointermove` while it's pressed against one. `overlay.confinePointer(rect)` (also needs
`"ui"`) does both:

```js
let hold = null
handle.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return
  handle.setPointerCapture(e.pointerId)
  // Null if it can't be done now: always have a way to work without it.
  hold = api.pointer?.available() ? overlay.confinePointer(pane) : null
  hold?.onPush(({ dx, dy, time }) => {}) // what the user tried, even against the edge
  hold?.onRelease((reason) => (hold = null))
})
```

- `pane` and every point are in the overlay's coordinates. The area is the pointer's
  hot spot, so if you drag something by an offset, shift the area by that offset.
- `hold.set(rect)` moves the area (the pointer is brought inside), `hold.moveTo(point)`
  puts the pointer somewhere in it, `hold.release()` lets go.
- It only works while the main button is held, from a press on an element in your
  overlay. One hold at a time.
- Tinkr lets go by itself: button up, the window losing focus, Escape, a permission or
  question card appearing, your code throwing, unload, reload, safe mode, or the page
  not responding. `onRelease` says which. After
  Tinkr ends a hold, only a new press can take another.
- The press can end up cancelled or lost, so finish your drag in `pointercancel` too.

**Moving it.** `await api.pointer.moveTo({ x, y })` (window coordinates, as
`event.clientX`), or `moveTo('chat.input')` for the middle of a part. It can't click. It
rejects, with the reason, if Tinkr isn't in front, a button is down, the spot is outside
the window or on a waiting card or the window buttons, or the user has just moved the
mouse away from where the last move put it (then moves are refused for 3 seconds). Move
the pointer only when the user asked for it, by pressing your button, say.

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

## Seeing and showing the result

Don't guess how a plugin looks from positions: call `screenshot` (the user is asked first).
For something that moves, `record` captures a few seconds and shows you frames from it. Saved as
`.webp` or `.gif` it plays in a README; `.mp4` and `.webm` are videos.
With `panel: "<plugin>.<panel>"` it captures just that panel. If the panel is closed, hidden or a background tab it is drawn
off screen at 900x640 (nothing changes for the user, and the panel is told it is visible meanwhile), so its content should
lay out at that size too. Call `reload_plugin` first so the plugin is loaded. The picture comes back to you and is shown
in the chat. With `save_to: "docs/notes.png"` it is also saved as a PNG in the project: use
that for a plugin's README, then link it with `![Notes panel](docs/notes.png)`. It
captures the real window, so themes and blur show up. It only takes Tinkr's own window.

`show` puts something in the chat for the user without asking: `image_path` (a picture
file in the project), `audio_path` (an mp3, wav, m4a or aac file in the project, which the
user plays in the chat) or `html` / `html_path` (a small page, drawn in a sandboxed frame:
scripts and styles inline, pictures as data URLs, nothing from the network). Use it to
preview a design before writing the plugin.

### A floating viewer

`api.ui.showViewer({ title, note?, size?, mount })` opens a frame over the panels (not
the title bar) with a title and a Close button, and calls `mount(el, viewer)` so you draw
into `el` as a panel does. It's for showing something bigger than its place allows: a
panel's small graph, opened large when the user clicks it.

```js
const open = () =>
  api.ui.showViewer({
    title: 'Altitude, last 24 h',
    mount(el) {
      const stop = drawGraph(el) // fills el; draw again on resize
      return stop // called when the viewer closes
    },
  })
```

`size: 'fill'` (default) makes `el` the whole area, for a graph or a page that scales;
`'fit'` makes it as big as its content, centered. The area follows the window, so redraw on
resize (a `ResizeObserver` on `el`). The user closes it with Escape, a click on the empty
space around the content or the button; `viewer.close()` does it from code and
`viewer.onDidClose(fn)` hears it however it ended. One viewer is open at a time: opening
another closes the first. It's closed when the plugin unloads. Needs the "ui" permission.

`api.ui.showImage({ src, title?, note? })` is the same for one picture, as large as fits
with its proportions kept; since 1.2.1 the user can zoom in and move it about. `src` must be a `data:image/...;base64,` or `blob:` URL; files
and web addresses aren't loaded. For a canvas: `showImage({ src: canvas.toDataURL('image/png') })`.
Since 1.4.0 the picture has a "Mark up" button, where the user draws on it and sends the result
to their message, the clipboard or a file. Your plugin isn't told what they did. Also since
1.4.0, `api.editor.open` on a PNG, JPEG, GIF or WebP file shows it in this viewer, not in an
editor tab.

## Guided tours (2.6.0)

`api.ui.showTour({ steps })` walks the user through something in the real window: a
spotlight on one part at a time, and a card beside it with Back and Next. Nothing is
blocked, so they can try things as they go. Needs the "ui" permission.

```js
const tour = api.ui.showTour({
  steps: [
    { title: 'Your notes', text: 'They live here.', target: { part: 'panel', panel: 'notes.panel' },
      before: () => api.layout.show('notes.panel') },
    { title: 'Quick capture', text: 'Add a note without leaving the chat.', target: 'chat.composer',
      action: { label: 'Try it', run: () => api.commands.execute('notes.capture') } },
  ],
})
tour.onDidEnd(() => api.settings.set('toured', true))
```

A step has `title` and `text` (plain text; a blank line starts a paragraph), and may have a
`target` (a part name or `{ part, panel }`), an `image` (a `data:image/...;base64,` or
`blob:` URL), `before()` to set the stage and an `action` button. At most 20 steps. The card
shows your plugin's name, one tour is up at a time, and unloading ends yours. Undo in
`onDidEnd` whatever a step changed. Start one when the user asks for it, or once after
installing, never at every launch.

## Slash commands

A slash command is something the user types in the message box: "/", a name, then
arguments. Typing "/" opens a list. `api.slashCommands.register` adds one, in two forms
(exactly one of `run` and `prompt`):

```js
// Runs code in the app. Nothing is sent to Claude. Needs no permission.
api.slashCommands.register({
  name: 'build', description: 'Show the build status', argumentHint: '[branch]',
  async run(args, ctx) { ctx.reply(`Branch **${args || 'main'}** is green.`) }, // Markdown; or just return a string
})
// Becomes a message to Claude, like a skill. Needs "agent" in permissions.
api.slashCommands.register({ name: 'standup', description: 'Write my standup', prompt: (args) => `Write a standup from today's commits. ${args}` })
```

Names are letters, digits and `_ - . :`, and must not be taken (`/model`, `/clear`, `/usage`,
`/btw`, `/help` and others are Tinkr's). Every panel is also a command that opens it
(`/files`, `/<plugin>.<panel>`), and Claude Code's own skills and commands appear in the
list by themselves and are sent to Claude as typed. A plugin can't add a Claude Code
skill through the API: a skill is a `SKILL.md` in a skills folder that Claude Code reads.
A command's output is shown in the chat and never sent to Claude. An error thrown by `run` is
shown there and logged in the Console.

`await api.slashCommands.run('usage')` runs a command without showing anything and returns
its Markdown: your own commands that have `run`, plus Tinkr's `help` and `usage`.

An agent can run a command when the user asks it to, after a card the user approves. If
yours should only ever be typed by the user (it deletes something, or changes what an agent
may do), register it with `userOnly: true`, or `userOnly: (args) => boolean` (Tinkr 2.0.0).

## Plan usage limits

For numbers rather than text, use `api.usage` (`"permissions": ["usage"]`,
`"minTinkr": "0.5.0"`). From 1.1.0 it answers for the agent of the chat on screen (before,
always Claude), and `get({ agent: 'claude' })` asks about one in particular. The report says
whose it is (`agent`), and when there are no limits, why (`unavailable`). Codex windows also
have `windowMinutes`.

```js
const report = await api.usage.get() // or get({ maxAgeMs: 15000 })
// { plan: 'max', limitsAvailable: true,
//   windows: [{ label: 'Current session (5 hours)', used: 12, resetsAt: '2026-12-02T18:00:00Z' }, ...],
//   asOf?: '2026-12-02T15:10:00Z', extra?: { used, limit, currency? } }
```

On some logins Claude Code only reports limits during chat turns. Then `windows` is empty
until a turn has run, and `asOf` says when the numbers were read; show their age if it
matters.

`used` is a percentage (0 to 100) and may be null. With an API key `limitsAvailable` is
false and `windows` is empty. A report up to a minute old is reused (`maxAgeMs`, at least
15000), and it rejects until Claude Code is ready, so catch errors and try again later.
Refresh on `api.app.onDidFinishTurn` or every few minutes, not faster.

## Chat projects

`api.projects` (`"permissions": ["projects"]`, `"minTinkr": "2.1.0"`) is about the user's
chat projects, named groups of chats. (Elsewhere "project" can mean the open folder.)

```js
api.projects.list() // [{ id, name, folders, chats }], chats being session ids
api.projects.onDidChange((projects) => update(projects))
api.projects.registerSection({
  id: 'build',
  title: 'Build status',
  mount(el, project) {
    el.textContent = `Nothing built for ${project.name} yet`
    return () => {} // called when the section goes
  },
})
```

A section is drawn on every project's overview, under Tinkr's own. `api.app.chat().projectId`
says which project the chat on screen is in. The `project.menu` action slot adds to an
overview's ⋯ menu; `run` gets `{ kind: 'project', id, name }` as its second argument. The
About text, memories and gallery aren't available to plugins.

## Drawing a reply in your panel

`api.chat.render(el, markdown)` (`"ui"`, `"minTinkr": "3.7.0"`) draws text as a reply is
drawn in the chat: Markdown, math, every card, layouts and pictures, in the theme. Use it to
show what an agent wrote, or to ask the user something with a card instead of building
controls of your own.

````js
// `render` is missing on an older Tinkr.
const drawn = api.chat.render(el, [
  '```next',
  '> The scout finished. What next?',
  'Start the build.',
  'Show me the report first.',
  '```',
].join('\n'), {
  key: questionId, // picks are kept per key: a question asked again needs a new one
  onEvent(event) {
    if (event.type === 'reply') answer(event.text) // Send on a next or form card
    if (event.type === 'note') remember(event.card.name, event.text) // a pick; "" takes it back
    if (event.type === 'change') save(event.value) // checklist, calc, saving templates
  },
})
drawn.update(markdown, { streaming: true }) // as more text arrives
drawn.dispose() // in your panel's cleanup
````

Nothing drawn this way reaches a chat: to answer an agent, pass `event.text` on yourself
(`api.tasks.send` for a sub-agent, `api.agent` for a chat). Cards read files of the open
folder only if you also have `"fs"`, a web picture waits for the user and a database query
waits for Run, as in the chat. Give `el` no layout of its own that fights the text: a block
that scrolls (`overflow: auto; min-width: 0`) suits a panel. It isn't drawn inside a shadow
root or an iframe, where Tinkr's styles don't reach. Don't ask for agreement to something
risky with a card and treat the answer as permission: it is only what was pressed in your
panel.

## Tasks

`api.tasks` (`"permissions": ["tasks"]`, `"minTinkr": "2.0.0"`) lists what the Tasks panel
shows: sub-agents and background commands of every open chat, and plugins' background runs.

```js
const running = api.tasks.list().filter((t) => t.status === 'running')
api.tasks.onDidChange((tasks) => update(tasks)) // appeared, left, changed status or backgrounded
```

Each has `id`, `type` (`'agent' | 'command' | 'workflow' | 'other' | 'plugin'`), `title`,
`status`, `background`, `chatId`, `agent`, `plugin`, `model`, `startedAt`, `endedAt`,
`tokens` and `toolUses` (null where not known). There are no prompts or results, and a
listing them needs nothing more than "tasks". Listeners are removed with the plugin.

Tinkr 3.7.0: with `"tasks:stop"`, `await api.tasks.stop(taskId)` stops a running or paused
Claude sub-agent, background command or workflow of an open chat (not a plugin's background
run). It rejects if there is no such task.

### Following and messaging sub-agents

Tinkr 3.7.0, for tasks of `type: 'agent'`. Both need `"tasks"` and a permission of their own:
`"tasks:steps"` to follow them, `"tasks:send"` to message them.

```js
// `steps` is missing on an older Tinkr.
if (typeof api.tasks.steps === 'function') {
  show(api.tasks.steps(taskId)) // what it did so far, oldest first
  api.tasks.onDidStep(({ taskId, step }) => update(taskId, step)) // a call, or something it wrote
}
```

A step is `{ id, kind, time, tool, description, status }`. `kind` is `'tool'` for a tool call
or `'say'` for something the sub-agent wrote (`tool` is empty, `status` is `'done'` and
`description` holds the start of the text, at most 400 characters). `status` is `'running'`, `'done'` or
`'error'`, `time` is when it started (null for a chat reopened from disk), and `description`
is one line, what the agent said the call is for, else its file, command or search. Inputs
and results aren't given. The description is the model's text: show it, don't act on it.

```js
try {
  await api.tasks.send(taskId, 'Skip the tests for now and report what you have.')
} catch (e) {
  // It isn't a running Claude sub-agent, or it ended before reading the message.
}
```

`send` takes at most 4000 characters and resolves once the sub-agent has the message, which
is when its next tool call ends, or when it is about to finish (it then carries on). That can
take as long as its longest command. The agent is told your plugin sent it, and the message
shows among its steps in the Tasks panel. Only Claude's sub-agents take messages, and the
main agent of a chat is reached with `api.agent`, not this.

## The Browser panel

`api.browser` (`"permissions": ["browser"]`, `"minTinkr": "1.1.0"`) sends Tinkr's built-in
browser places. It can't read what a page holds.

```js
// `browser` is missing on an older Tinkr; `supported()` was false on Linux before 1.2.0.
if (api.browser?.supported()) {
  await api.browser.open('http://localhost:3000') // http and https only
  api.browser.onDidChange(({ url, title, loading }) => { /* update your button */ })
}
```

Also `back()`, `forward()`, `reload()` and `state()`. A web page is drawn above Tinkr, so
overlays don't show over it.

## Adding to Git and the browser

`api.actions.register` also takes these slots (since 2.0.0, so set `"minTinkr": "2.0.0"`):

```js
api.actions.register({
  id: 'cherry-pick',
  slot: 'git.commit', // or 'git.branch', 'browser.menu', 'browser.toolbar', 'tasks.menu', 'search.toolbar', 'capture.toolbar', 'project.menu'
  title: 'Cherry-pick onto my branch',
  run: (_selection, commit) => api.notifications.info(`${commit.short}: ${commit.subject}`),
})
```

- `git.commit` and `git.branch` are items in the ⋯ menu of a commit or branch. `run` gets
  `{ kind: 'commit', id, short, subject, author, repository }` or
  `{ kind: 'branch', name, remote, current, repository }`. Running git needs the "process" permission.
- `browser.menu` (the panel's ⋯ menu; `run` gets `{ kind: 'page', url, title }`) and
  `browser.toolbar` (an icon button; use `api.browser.state()`) need the "browser"
  permission. A plugin can't read or change what's on the page.
- `search.toolbar` is an icon button beside the Search panel's boxes.
- `capture.toolbar` is an icon button in a Window view's header, shown while it is watching.
  `api.commands.execute('capture.changeWindow')` asks for another window in the view last
  used (the one whose button was pressed); call it from the click.
- `tasks.menu` is the ⋯ menu of an open task in the Tasks panel. `run` gets
  `{ kind: 'task', title, type: 'agent' | 'command' | 'plugin', status }`.
- To restyle the Changes panel, history and branch menu, use the `git…` parts in tinkr-parts.md.

## Watching another window

`api.capture` (`"permissions": ["capture"]`, `"minTinkr": "1.3.0"`) shows another window
live. The user picks it in the system's own picker; a plugin can't choose.

```js
const button = el.appendChild(document.createElement('button'))
button.textContent = 'Choose window'
const video = el.appendChild(document.createElement('video'))
Object.assign(video, { autoplay: true, muted: true, playsInline: true })
// Moving the panel pauses a video; start it again.
video.onpause = () => video.srcObject && video.play().catch(() => {})

button.onclick = async () => { // it must be a click or a key press
  const session = await api.capture.pickWindow() // null if the picker was closed
  if (!session) return
  video.srcObject = session.stream
  session.onDidStop(() => (video.srcObject = null))
}
```

Check `api.capture?.supported()` first. Call `session.stop()` when you're done with it, e.g.
before picking again; unloading the plugin stops it. For only watching a window, Tinkr's
own Window view panel already does this.

## Reacting to what's happening

`api.app` needs no permission: `activity()` (`{ kind: 'idle' | 'thinking' | 'replying' |
'tool' | 'waiting', tool? }`) and `onDidChangeActivity`, `onDidFinishTurn(({ outcome }) =>
...)`, and `reducedMotion()` with `onDidChangeReducedMotion`. **Respect reduced motion:**
hold still or move gently when it's true.

**Which chat** (`"minTinkr": "1.1.0"`, or check `api.app.chat` first). Chats can use
different agents, and several can run at once, so don't assume Claude:

```js
const chat = api.app.chat()
// { id, agent: 'codex', sessionId: null /* until its first turn */, folder, model, effort,
//   mode, capabilities: { modes, attachments, steering, branching, sideQuestions,
//     pluginTools, reusableApprovals } }
api.app.onDidChangeChat((chat) => { /* another chat, or its agent or session changed */ })
```

`activity()`, `onDidFinishTurn`, `onDidNeedAttention` and `agent.onDidReceive` also give
`chatId`, `agent` and (for the last three) `sessionId` and `turnId`. Anything you load for a
chat may arrive after the user has switched: remember which chat you asked for.
`agent.send` goes to the chat on screen, whichever its agent is, or with
`{ chatId }` (Tinkr 3.7.0) to that chat: a task's `chatId` or a saved chat's id in the open
folder. An older Tinkr ignores `chatId` and sends to the chat on screen, so set `minTinkr`. Tools from
`agent.registerTool` reach every agent (`capabilities.pluginTools`); background tasks
always run Claude. A `mode` of `'bypass'` means the user turned permission prompts off for
that chat.

`activity()` is about the chat on screen only. With `"minTinkr": "0.10.0"`,
`onDidNeedAttention(({ kind, onScreen }) => ...)` says when any chat is waiting for the
user (`kind` is `'question'`, `'plan'` or `'permission'`), and `onDidFinishTurn` also gives
`onScreen`. Use these to alert someone who is looking elsewhere.

## Inside a chat (2.5.0)

Set `"minTinkr": "2.5.0"`. Don't read transcripts or scrape the page for any of this.

Without a permission: `api.app.onDidRunTool(({ name, status, chatId, onScreen }) => ...)`
and `api.app.onDidSendMessage(...)`. Names only. `onDidSendMessage` is the user's messages,
not ones a plugin sent with `agent.send`.

With `"agent"`:

- `agent.onDidRunTool` adds `summary` (the file or command the chat shows).
- `agent.chats()`, `onDidChangeChats`, `openChat(sessionId)`.
- `agent.messages(chatId?)`, `onDidChangeMessages(chatId => ...)`, `revealMessage(key)`.
  Only open chats have messages. Questions, permission cards, slash command output and
  started-chat cards are left out.
- `agent.todos(chatId?)`, `onDidChangeTodos`.

With `"usage"`: `usage.chat(chatId?)` (context percent, cost, tokens, compactions) and
`usage.onDidChange`, so there is no need to poll. Counting starts when Tinkr opens the
chat. Tokens are Claude's main loop only, without sub-agents.

From Tinkr 3.7.3 (`"minTinkr": "3.7.3"`) it also has the exact context, for Claude's chats:

```js
const { context, breakdown } = api.usage.chat()
// context: { tokens: 48213, input, cacheRead, cacheWrite, output, model, window: 200000 }
// breakdown (what /context shows): { total, max, window, autoCompactAt, model,
//   categories: [{ id: 'messages', name, tokens, kind: 'used' }, ...],
//   memoryFiles, mcpTools, skills, agents, messages }
```

`context` changes as Claude works (`usage.onDidChange` fires for each change); `breakdown`
is taken when a reply ends, so during a reply it is the last one's. Both are null until
Claude has answered in that chat since Tinkr opened it. `context` is what the API
reported; `breakdown.total` is `/context`'s own figure and can be a little lower (it
doesn't count thinking). The split between categories is Claude Code's count.

With `"ui"`: `ui.composer()` and `ui.onDidChangeComposer` give the message box's focus,
length and caret place (window pixels). `.value` on the box doesn't work: it is not a
textarea.

## Menus, places, the editor and the terminal (2.5.0)

- **Right-click menus:** action slots `files.menu`, `editor.tab.menu`,
  `chat.message.menu` and `chat.list.menu`. `run(undefined, target)` and
  `isVisible(target)` say what was clicked. The two chat ones need `"agent"`.
- **Slots** for `ui.mount`: `chat.aboveComposer`, `chat.belowComposer`,
  `chat.belowMessage` (`mount(el, { message: { key, role } })`), `chat.list.bottom` and
  `titlebar.end` (one line high). Prefer a slot to an overlay that makes room for itself.
- **Editor:** `editor.open(path, { line })`, `onDidChangeActive`, `cursor()` (the line the
  cursor is on, for a command with a key); with `"fs"`
  `selection()`, `onDidChangeSelection`, `text(path)`; with `"ui"`
  `decorate(path, [{ line, gutter, gutterClassName, onGutterClick, className, title }])`
  (`onGutterClick({ path, line })` runs when the margin symbol is clicked),
  `registerMargin({ extensions, hint, onClick })` for clicks on any other line of the
  margin, and
  `registerViewer({ id, title, extensions, mount })`; the command `editor.fileView` switches
  between that view and the text. Style by the parts `editor.view`, `editor.view.button`,
  `editor.margin`, `editor.mark`, and `slot` with its `data-tk-place`.
- **Marks move** with their lines as the file is edited. Never keep line numbers of your
  own: `handle.get()` says where the marks are now and `handle.onDidMove` tells you when
  they change. A breakpoint or bookmark plugin is `registerMargin` to toggle, one
  `decorate` handle per file, and `api.data` to keep them. A file changed while it isn't
  open can't be followed.
- **Terminal:** `terminal.list()` and `onDidExit` with `"pty"`. `onDidOutput` needs
  `"pty:read"`; the text still has color and cursor codes.
- **Settings:** types `color`, `file` and `folder`, and
  `settings.setOptions(key, options)` for a list found while running. `extensions` on a
  `file` setting is 2.6.0.
- **Color picker** (`"ui"`): `ui.registerColorSwatches({ id, title, colors })` adds a
  group of colors; `ui.registerColorMode({ id, title, mount(el, picker) })` adds a tab
  with your own controls. `picker.value()`, `picker.set(hex, { dragging })` (saved unless
  dragging) and `picker.onDidChange` for changes made elsewhere. Parts are `color` and
  `color.*`. Don't inject into the picker's elements.
- **Folders:** running `workspace.openFolder` or `chat.openIn` with a folder asks the
  user first.

## Theme additions (2.5.0)

- Tokens `text-scale` (0.85 to 1.3) and `motion` (0 to 2, 0 stops animation). Text inside
  chart and diagram drawings doesn't scale.
- `kind: "system"` themes can give `light` and `dark` sides, each with `tokens` and
  `background`.
- `url("./fonts/x.woff2")` in theme CSS is a file in the plugin's folder, counted from its
  root. Loose theme files in the themes folder don't have this.
- Pages shown with `show` can use `var(--tk-...)`.

## A theme's own icon (2.6.0)

- `icon` is a picture used instead of Tinkr's mark: the logo in the window, and on Windows
  and Linux the taskbar icon. A path in the plugin's folder: PNG, JPEG, WebP, GIF or SVG.
- It replaces the whole mark, so give it a transparent background or its own tile, and
  check it reads at 16px. A GIF or animated SVG moves in the window, not on the taskbar.
- `iconPixelated: true` for pixel art: draw it 16 by 16 (or 32), and it's enlarged by
  whole multiples with sharp edges.
- `light` and `dark` sides can each have an `icon`.

## Theme styles (3.6.0)

Looks that belong together are one theme with `styles`, not several themes: one card in
Appearance, with a circle under it for each style. Use `"minTinkr": "3.6.0"`.

```json
{
  "id": "harbor", "name": "Harbor", "kind": "dark",
  "tokens": { "accent": "#3fb0c9", "radius": "10px" },
  "styles": [
    { "id": "night", "name": "Night" },
    { "id": "buoy", "name": "Buoy", "tokens": { "accent": "#ff7a2e" }, "cssFile": "buoy.css" },
    { "id": "tide", "name": "Tide", "kind": "system",
      "light": { "tokens": { "bg": "#eef6f8" } }, "dark": { "tokens": { "bg": "#08161c" } } }
  ]
}
```

- A style lists only what differs. Its `tokens`, `icons`, `background`, `light` and `dark`
  are laid over the theme's, its CSS comes after the theme's, and anything else (`kind`,
  `icon`, `translucency`...) replaces the theme's. `skins` and `remote` are the theme's
  alone.
- The first style is the default and has the theme's own id, so list the look people
  already had first. The others are `<theme id>:<style id>`. At most 12.
- A style follows the OS between light and dark as a theme does: `kind: "system"` with
  sides.
- Each circle is half the style's panel color and half its accent, so give styles accents
  that can be told apart.

## Alerts: dialogs and toasts

`api.alerts.fire(options)` shows a dialog, or with `toast: true` a small message. No
permission; `"minTinkr": "0.11.0"`. `await` it for the answer.

```js
const result = await api.alerts.fire({
  icon: 'warning', // success, error, warning, info, question
  title: 'Delete this note?',
  text: "This can't be undone.",
  confirmButton: 'Delete',
  cancelButton: 'Keep it',
})
if (result.isConfirmed) remove()

const name = await api.alerts.fire({
  title: 'New note',
  input: 'text', // or textarea, select (with inputOptions), checkbox
  validate: (value) => (value ? undefined : 'Give it a name'),
})
if (name.isConfirmed) create(name.value)

api.alerts.fire({ toast: true, icon: 'success', title: 'Saved', timer: 3000 })
```

- **Place and size:** `position` (`'top-start'`, `'top'`, `'top-end'`, `'center-start'`,
  `'center'`, `'center-end'`, `'bottom-start'`, `'bottom'`, `'bottom-end'`), `width` and
  `height` (pixels, or `'60%'`, `'30rem'`).
- **Your own content:** `mount(el, alert)` draws anything into it, with your own
  HTML, CSS (a `<style>` in `el`, or `api.styles`) and listeners; return a cleanup.
  `className: { popup, confirmButton, denyButton, cancelButton }` names pieces to style.
- **While it's up:** what `fire` returns also has `update(changes)`, `close()` and
  `active`; `mount` gets the same handle.
- **Closing:** a click closes it (a dialog: a click outside) unless it has a field,
  `mount`, or buttons other than a dialog's lone "OK". `dismissOnClick` overrides, and
  `dismissOnEscape: false` keeps Escape from closing a dialog.
- **Time:** `timer` in milliseconds, with a bar (`timerBar: false` hides it). A toast's
  time stops while the pointer is on it.
- The result is `{ isConfirmed, isDenied, isDismissed, value?, dismiss? }`.
- Use a dialog only when the user must answer now; otherwise a toast or a panel.
- While Claude waits on a card in the chat, dialogs and moved or resized toasts wait too.
- Style them with the parts `toast`, `alert`, `alert.backdrop`, `alert.button`,
  `alert.close`, `alert.timer` and the `--tk-alert-*` tokens.

## Notifications and sounds

`api.notifications` is the short way to a plain toast; use `api.alerts` for anything
more. Both need no permission. The options, the handle and `api.sounds` need
`"minTinkr": "0.10.0"`.

```js
const note = api.notifications.info('Building...', { duration: 0 }) // stays until dismissed
// later: changes the same message, and its time starts again
note.update('The build failed', {
  level: 'error',
  sound: 'error',
  actions: [{ label: 'Show log', run: () => api.layout.show(`${api.plugin.name}.log`) }],
})
```

- `duration` is milliseconds (1000 to 600000), or 0 to stay. Left out, errors stay and the
  rest go after 5 seconds. At most 3 `actions`; a click closes the message unless the
  action has `keepOpen: true`.
- Five show at once and the oldest is dropped, so update one rather than adding many.
- `api.sounds.play(source, { volume? })` takes a built-in (`'info'`, `'done'`, `'error'`,
  `'attention'`), `{ notes: [{ frequency, duration, at?, wave?, volume? }] }` (hertz and
  milliseconds), or `{ file: 'ding.wav' }` in the plugin's folder (WAV or MP3, 5 MB).
  It returns `{ stop(), done }`; `done` resolves to false if nothing was heard.
- The user's "Play sounds" switch and volume apply. Nothing plays until the window has
  been clicked or typed in. Keep sounds short and rare, and don't add a volume setting
  that repeats Tinkr's.

### Event sounds

Tinkr plays a sound itself for three events: `'done'` (a reply finishes), `'error'` (a
reply ends in an error) and `'attention'` (Claude is waiting for the user). Settings >
Sound has a switch and a sound for each, and "only when I'm not looking". Only
`'attention'` is on at first. These need `"minTinkr": "0.12.0"`.

```js
// A sound the user can pick for any event. Same sources as `play`.
api.sounds.register({ id: 'bell', title: 'Bell', source: { file: 'bell.wav' } })
// What one of Tinkr's events plays while the user hasn't picked a sound.
api.sounds.setEventSound('done', 'bell') // or 'info', { notes }, { file }

// An event of your own, with the same switch and picker.
const built = api.sounds.registerEvent({ id: 'built', title: 'A build finishes', sound: 'bell' })
built.play() // nothing if the user turned it off
```

- To change what Tinkr's events sound like, use `setEventSound`. Don't listen with
  `api.app` and call `play`: the user would hear two sounds.
- `setEventSound` never turns an event on, and the user's own choice of sound wins. If two
  plugins set one event, the one whose name sorts first is used.
- Pass `built.play({ onScreen: false })` when what happened is out of view, so "only when
  I'm not looking" doesn't silence it. `defaultOn: false` starts your event off.
- For anything the user might want to switch off or change, register an event rather
  than adding a setting of your own. `play` is for sounds that are part of using your
  plugin, such as a click in a game.
- Unloading removes what you registered. The user's choices are kept for when you're back.

## The terminal

`api.terminal` needs `"pty"`. Handles and startup need `"minTinkr": "0.4.0"`.

```js
const terminal = await api.terminal.create() // resolves once its shell has started
await terminal.sendText('npm test\r') // that terminal, whichever tab is in front
api.terminal.onDidStart((t) => api.log.info(`${t.shell} started in ${t.cwd}`))
```

`api.terminal.sendText` types into the terminal in front. Neither can read what comes back.

To have every new terminal show or set up something, don't type into it: register a startup.
It needs its own permission, `"pty:startup"`.

```js
api.terminal.registerStartup({
  powershell: 'startup.ps1', // a file in this plugin's folder
  sh: 'startup.sh', // the same for Linux and macOS ("minTinkr": "1.2.0")
  env: { MYPLUGIN_COLOR: 'lavender' },
})
```

- The `powershell` script runs in PowerShell (`pwsh` or Windows PowerShell), after the
  user's profile and before the first prompt, so what it prints stays at the top. On a
  machine whose execution policy blocks scripts, the terminal shows a warning; never
  suggest bypassing the policy in your plugin. It runs in a scope of its own: use
  `function global:name` to define something that stays.
- The `sh` script is for the user's own shell on Linux and macOS (bash, zsh, fish...).
  `/bin/sh` runs it just before that shell starts, so before the user's startup files. It
  is a program of its own: it can print, but can't leave variables, functions or aliases
  behind (use `env` for variables). Write plain POSIX sh, not bash. It doesn't need to be
  executable. If it fails, the terminal shows a warning naming it.
- Each shell runs only its own kind, and every shell gets `env`. Keep scripts quick, because
  the prompt waits for them, and don't have them ask for input.
- Registering affects terminals opened afterwards. To change what it does, either have the
  script read a file or an environment variable, or dispose and register again.
- Shells in Tinkr have `TERM_PROGRAM=tinkr` set, so a script the user runs from their own
  profile can tell where it is.

## Long-running programs

`api.programs.run` waits for a program to end. For a build, a server or a simulation, use
`api.programs.spawn` (`"minTinkr": "3.0.0"`): same `"run:<program>"` permission, no shell,
same `cwd` rules, but it returns at once and streams what the program prints.

```js
const job = api.programs.spawn('godot', ['--headless', '--script', 'sim.gd'], { cwd: 'game' })
job.onOutput(({ stream, text }) => appendToLog(text, stream === 'stderr'))
job.onExit(({ code, signal, cancelled }) => setStatus(cancelled ? 'stopped' : `ended with ${code ?? signal}`))
stopButton.onclick = () => job.cancel() // the program and everything it started
const { code, stdout } = await job.done // resolves however it ends
```

- Attach listeners straight after `spawn`: nothing is missed then. Output comes in pieces
  about every 50 ms, stdout and stderr in the order printed, never splitting a character.
- `cancel()` stops the whole tree, including workers that started their own session and
  whose parent has ended. On Linux and macOS they get SIGTERM, then SIGKILL after 2
  seconds; on Windows they end at once. It resolves once they have.
- `job.done` keeps the last 10 MB of each output; pass `keepOutput: false` for a chatty
  program you only stream. `job.recent()` has the last 256 KB or so. `timeoutMs` has no
  default (24 hours at most); `spawn` throws at once without the permission.
- The program is stopped when the plugin unloads. With `surviveReload: true` it keeps
  running across a reload (you saving the plugin's files), and the reloaded plugin finds it:

```js
for (const info of api.programs.list()) {
  if (!info.running) continue
  const job = api.programs.attach(info.id) // null if it's gone, or not this plugin's
  for (const chunk of job.recent()) appendToLog(chunk.text) // what was missed
  job.onOutput(({ text }) => appendToLog(text))
}
```

  Surviving programs are still stopped when the plugin is turned off or removed, in safe
  mode, when the window reloads and when Tinkr closes. The program sees a
  `TINKR_PROGRAM_JOB` variable, which is how Tinkr finds what it started.

## Changing what the editor looks like and offers (3.4.0)

Everything here needs `"ui"` in `permissions` (a theme with only tokens needs nothing) and `"minTinkr": "3.4.0"`. The
examples in the kit (`examples/plugins`) are complete: `rainbow-indent`, `vowel-circles`, `css-classes`, `editor-fonts` and `named-folds`.

**The editor's font and ligatures: tokens.** A theme (or `api.tokens`) can set `--tk-editor-font`, `--tk-editor-line-height`,
`--tk-editor-letter-spacing`, `--tk-editor-ligatures` (`normal` or `none`, a `font-variant-ligatures` value) and `--tk-editor-features`
(a `font-feature-settings` value such as `'ss01' 1, 'zero' 1`). In a theme's `tokens` the `--tk-` prefix is optional:
`{ "editor-font": "'Fira Code', monospace", "editor-ligatures": "normal" }`. The user's Settings > Editor "Font" and "Ligatures"
win over a theme's. The font has to be installed, or loaded by your own `@font-face` in `api.styles`.

**Restyling the text area.** The part `editor.text` is the editor's text area (one per side of a split). Beyond that, style
CodeMirror's own classes (`.cm-line`, `.cm-gutters`, `.cm-activeLine`) from `api.styles`; they are stable.

**Drawing on the text: `api.editor.registerDecorator`.** For rainbow indents, a circle around every vowel, a swatch beside
`#ff8800`, a dimmed comment. Your `decorate(context)` is called for the lines on screen after every edit and scroll (and when you call
`handle.refresh()`), and returns marks:

```js
const handle = api.editor.registerDecorator({
  id: 'vowels',
  languages: ['javascript'],          // or extensions: ['cshtml']; leave both out for every file
  decorate({ ranges, text, lineAt, path, language }) {
    const marks = []
    for (const { from, to } of ranges) {
      for (const m of text(from, to).matchAll(/[aeiou]/gi)) {
        marks.push({ from: from + m.index, to: from + m.index + 1, className: 'my-vowel', style: 'border-bottom: 1px dotted' })
      }
    }
    return marks
  },
})
```

A mark is `{ from, to?, className?, style?, title?, attributes?, widget? }`. Positions are characters from the start of the file. With
`widget: { create(): HTMLElement, key?, side?, replace? }` your own element is drawn at `from` (an SVG ring, a color swatch); with
`replace: true` it takes the place of `from`..`to` (the text stays in the file; across a line break only with `scope: "document"`, below). Give a widget a `key` so it
is not rebuilt on every call. Marks outside `ranges` are dropped, at most 20000 are drawn per call, and `decorate` runs on the main
thread, so keep it quick (work from `text(from, to)`, not the whole file). A throw draws nothing and is logged once to your Console.

**Time budget.** A `decorate` call that takes more than 40 ms three times in a row (150 ms for `scope: "document"`), or more than ten times
that once, turns that decorator off and writes why in your Console, so one slow plugin can't make typing stutter. `refresh()` on the handle
turns it on again, and so does reloading the plugin. The same goes for fold labels (20 ms).

**Changing the lines: `scope: "document"`.** The default decorator is asked about the lines on screen and can't change how many lines there
are. With `scope: "document"` it is asked about the whole file after each edit (not on scroll) and its marks may also *replace text across line
breaks* (`widget: { replace: true }` over `from`..`to`, such as a five-line import list drawn as one chip) and draw *block widgets* between
lines (`widget: { block: true, side: -1 }` at `from`: before that line; otherwise after it; with `replace`, in place of whole lines). It runs on
every edit, so scan with one regular expression, not line by line, and keep the number of marks small. The replaced text stays in the file; the
cursor skips over the widget as one unit.

**Naming a folded block: `api.editor.registerFoldLabel`.** Folding is still the editor's (the caret in the margin, Ctrl+Shift+[); you choose
the words on the grey chip, once, when the user folds:

```js
api.editor.registerFoldLabel({
  id: 'names',
  languages: ['javascript'],
  label({ from, to, lines, text }) {
    // `from` is just after the `{`, so the block's name is on the line before it.
    const head = text(Math.max(0, from - 200), from).split('\n').pop().trim()
    const fn = /^(?:export\s+)?(?:async\s+)?function\s+([\w$]+)/.exec(head)
    return fn ? { text: `${fn[1]}  ·  ${lines} lines`, className: 'my-chip' } : null   // null: the editor's own "⋯ N lines"
  },
})
```

It returns text or `{ text, title?, className? }` (one line, up to 80 characters), or null to leave it to the next plugin or the editor.

**Suggestions while typing: `api.editor.registerCompletionSource`.** No language server is needed:

```js
api.editor.registerCompletionSource({
  id: 'classes',
  languages: ['html', 'razor'],
  extensions: ['cshtml'],
  complete({ pos, textBefore, explicit }) {
    const m = /class\s*=\s*"([^"]*)$/.exec(textBefore)
    if (!m) return null
    const word = /[\w-]*$/.exec(m[1])[0]
    return { from: pos - word.length, options: myClasses.map((label) => ({ label, type: 'class', detail: 'app.css' })) }
  },
})
```

`from` is where the text being replaced starts. An option is `{ label, detail?, info?, type?, apply?, boost? }`. `validFor` (a regular
expression source) says while the list is still right as the user keeps typing. Both are filtered by the editor's "Suggest words while
typing" setting.

**Searching from the command palette: `api.palette.registerSource`.** `{ id, title, prefix?, search(query), run(item) }`. `search`
returns `[{ id, title, detail? }]` (at most 20, within 1.5 seconds) under your `title`; `run` is called when one is chosen. A source
with a `prefix` (such as `"."`) is asked only when the typed text starts with it and gets the rest; without one it is asked about every
search, so keep it selective.

**Anything else on top of the text** can use `api.ui` overlays, which can follow words in the editor like any other text in the window.

## Talking to a program, and language servers

A job can be written to while it runs (`"minTinkr": "3.4.0"`). Start it with `stdin: 'open'` (its input stays open instead of
closing at once), and with `bytes: true` if its output isn't text you can split by lines or a protocol that counts bytes:

```js
const job = api.programs.spawn('node', ['server.js'], { stdin: 'open', bytes: true, keepOutput: false })
job.onOutput(({ bytes }) => handle(bytes)) // a Uint8Array, exactly as the program wrote it
await job.write('ping') // text or a Uint8Array; resolves once the program has taken it
await job.closeStdin() // end its input
```

A job with open input is stopped on a page reload (`surviveReload` can't be combined with it), has no time limit, and a single `write`
over 8 MB is refused (`write` splits it for you). `program: 'node'` also works without a Node install when the plugin sets
`bundledNode: true`: Tinkr's own copy runs it.

`api.editor.registerLanguageServer` (needs `"ui"`; `"minTinkr": "3.4.0"`) turns a program that speaks the Language Server Protocol over
stdio into suggestions, hover text, go to definition, formatting, errors and semantic colors for the languages you name:

```js
api.editor.registerLanguageServer({
  id: 'my-plugin.ruby',
  name: 'Ruby',
  languages: ['ruby'],
  rootMarkers: ['Gemfile'],
  start: ({ root }) => api.programs.spawn('solargraph', ['stdio'], { stdin: 'open', bytes: true, keepOutput: false, cwd: root ?? undefined }),
})
```

Optional fields: `alsoOpenIn` (ids of other servers that should also see the same files, such as a TypeScript server beside a Vue one), `forwardTsserverTo` (the id of the TypeScript server that answers a Vue-style server's `tsserver/request` messages), and `initializationOptions`, which may be an async function. `api.editor.setDiagnostics(path, problems)` (`"ui"`, 3.4.0) shows your own errors and warnings in a file next to the servers' (`problems` is a list of `{ line, column?, endLine?, endColumn?, message, severity? }`, lines and columns from 1, an empty list clears yours).

The plugin needs `"run:solargraph"` for the program. Tinkr starts it for the first file of that language, restarts it after a crash (giving up after three in a minute),
and stops it after five minutes with no file open. Its stderr goes to the Console.

## Running and debugging

Tinkr's own Run and Debug buttons, the Run and Debug panel and the Debug console are written against the same API a plugin gets, so
anything they do you can do, and anything they lack you can add (`"minTinkr": "3.5.0"`).

**`api.debug`** (needs the `"debug"` permission, because starting a program under a debugger runs it and reading its variables reads what
it holds). It speaks the Debug Adapter Protocol, so a language is taught to it by an adapter:

```js
api.debug.registerAdapter({
  id: 'ruby',
  name: 'Ruby',
  extensions: ['rb'], // the editor's margin takes breakpoint clicks in these files, and they get a Debug button
  problem: async () => ((await haveRdbg()) ? null : 'Install it first: gem install debug'), // a sentence shown to the user, or null
  start: ({ root }) => api.programs.spawn('rdbg', ['--open=dap'], { stdin: 'open', bytes: true, keepOutput: false, cwd: root ?? undefined }),
  launch: ({ path, root }) => ({ type: 'rdbg', request: 'launch', script: path, cwd: root ?? undefined }),
})
```

`start` returns the adapter's program (needs `"run:rdbg"`). An adapter that opens a new connection for each process (js-debug) returns
`{ connect, stop }` instead. `launch` returns the body of the protocol's launch request, or null when it can't debug that file;
`console: 'integratedTerminal'` in it gives the program a terminal of its own, which it needs to read what the user types.

To drive a run: `api.debug.start({ path?, adapter?, configuration? })`, `stop`, `restart`, `continue`, `stepOver`, `stepIn`, `stepOut`,
`pause`, then `state()` (`idle`, `starting`, `running`, `stopped`), `stopped()` (where it is), `stack()`, `selectFrame(id)`, `scopes()`,
`variables(reference)` and `evaluate(expression, { context })`. Listen with `onDidChangeState`, `onDidStop`, `onDidEnd` and `onDidOutput`.
`api.debug.breakpoints` is the list the editor's margin and the panel use (`list`, `add`, `toggle`, `update`, `remove`, `clear`,
`onDidChange`); each has `verified` (`null` while nothing runs, `false` if the debugger refused it, with a `message`).

Other places a plugin can join in:

- **Buttons above the editor:** `api.actions.register({ slot: 'editor.toolbar', ... })` puts an icon button at the right of the tabs, next to
  Run and Debug ("run with coverage", "profile this file"). `isVisible` can look at the file in front (`api.editor.activePath()`).
- **Values under the pointer:** `api.editor.registerHoverProvider({ id, languages?, extensions?, hover({ path, line, column, word, expression, text }) })`
  returns `string | { text, title?, code? } | null`. Tinkr's debugger uses it to show a variable's value while stopped, and `expression` is the
  name with the names it is reached through (`self.items`), which is what a debugger evaluates.
- **Margin marks and lines:** `api.editor.decorate` and `registerMargin` work for any marks; the breakpoint ones use the classes `tk-bp`,
  `tk-bp-off`, `tk-bp-pending`, `tk-bp-refused`, `tk-bp-condition`, `tk-bp-log`, `tk-debug-here` and the line classes `tk-debug-line` and
  `tk-debug-error`.
- **Looks:** the parts `debug`, `debug.toolbar`, `debug.variables`, `debug.variable`, `debug.watch`, `debug.watch.input`, `debug.stack`,
  `debug.breakpoints`, `debug.exceptions`, `debug.exception`, `debug.console` and `debug.console.input`; the status line's `editor.debug`
  item; theme tokens `--tk-breakpoint`, `--tk-debug-line` and `--tk-debug-error-line`.
- **Running without a debugger:** the commands `run.file` and `debug.start` (and `debug.stop`, `debug.restart`, `debug.continue`,
  `debug.stepOver`, `debug.stepIn`, `debug.stepOut`, `debug.toggleBreakpoint`) can be run with `api.commands.execute` or given other keys.

## Other plugins

`api.plugins.list()` names the installed plugins and their state, and
`api.plugins.onDidChange(...)` says when that changes (`"minTinkr": "0.4.0"`, no
permission). It's read only.

## Plugins that use other plugins

A plugin can bring in another one: a pack of sprites several plugins draw, or a theme that
makes a pet change its look. List them in `plugin.json`, with `"minTinkr": "0.9.0"`:

```json
{
  "name": "pet",
  "minTinkr": "0.9.0",
  "dependencies": { "pet-sprites": "1.0.0" },
  "optionalDependencies": { "harbor-theme": "*" }
}
```

Each value is `"*"` (any version) or the oldest version that will do. `dependencies` are
required: while one is missing, off, broken or too old, your plugin isn't run, and Tinkr
says why. `optionalDependencies` are used when they're there.

What the other plugin's `activate` returns is what you get as `exports`:

```js
// pet-sprites/index.js: its pictures are in img/
export function activate() {
  return { walk: ['img/walk1.png', 'img/walk2.png'] }
}

// pet/index.js
export function activate(api) {
  const sprites = api.dependencies.get('pet-sprites') // never null: it's required
  const frames = sprites.exports.walk.map((path) => sprites.url(path)) // URLs for its files

  const harbor = api.dependencies.get('harbor-theme') // null while it isn't running
  if (harbor) {
    const look = () => setHat(api.themes.current() === 'harbor-theme.harbor')
    api.themes.onDidChange(look)
    look()
  }
}
```

It also works the other way round: a plugin with a theme can list the pet as optional and
call a function the pet exports.

```js
// my-theme/index.js ("optionalDependencies": { "pet": "*" })
let undo

export function activate(api) {
  const pet = api.dependencies.get('pet')?.exports
  const apply = () => pet?.setHat(api.themes.current() === 'my-theme.sea')
  api.themes.onDidChange(apply)
  apply()
  undo = () => pet?.setHat(false)
}

export const deactivate = () => undo?.()
```

- You never have to watch for a dependency coming or going. When one starts, stops or
  reloads, Tinkr restarts the plugins that depend on it, so `get` and `exports` are right
  for as long as you're loaded.
- Dependents are stopped before the dependency, so `deactivate` can still call it. Undo
  there whatever you changed in it: unloading only removes what you added through your own
  `api`.
- An exported function that registers something with the other plugin's `api` registers it
  as that plugin's. Return a function that removes it, and call it from `deactivate`.
- A theme with no code can be a dependency too: it has `url()` for its pictures and no
  `exports`.
- Plugins can't depend on each other in a circle, optional or not.
- The user still approves each plugin on its own. Installing one doesn't install what it
  depends on, so say in your description where to get it.

## If a plugin breaks the window

**Safe mode** (Ctrl+Alt+Shift+S, or the command or setting of that name) turns off every
plugin in this folder and shows the System theme. The user can then turn plugins on one at
a time in the Plugins panel to find the one at fault. Tinkr also starts in safe mode after
two starts in a row that didn't finish. While it's on, `reload_plugin` reports a plugin as
paused: ask the user to turn that plugin on, or to leave safe mode.

## What a theme may load

- A theme's CSS and tokens load only the theme's own files (`./`),
  inline `data:` URLs and Tinkr's own files. To load from another host (a web font), list
  it: `"remote": ["fonts.googleapis.com", "fonts.gstatic.com"]` (`"*.example.com"` covers
  its subdomains). A URL on an unlisted host stops the theme loading, with a Console line
  naming the host to add, however the URL is written (`//host`, escapes, `@import`).
  `background` and `icon` are single pictures and may be any URL. A theme's skins follow the
  same rule; a plugin's skin CSS loads only the plugin's own files and inline data.
- Appearance shows the hosts on the theme's card, and Tinkr tells the user the first time
  the theme is used. List only what the theme needs.

## Rules that matter

- **Plugins run as trusted code on the user's computer.** Tinkr's approval dialog tells
  the user to turn on only plugins from people they trust. Ask for the permissions you use
  and nothing more, so what the dialog lists is what the plugin does.
- **Plain ES modules, no build step.** Imports must be relative paths to files in the plugin
  (`./lib/a.js`). A bare import like `'vue'` fails. No TypeScript or JSX; use JSDoc for
  types. There is no Node.js: no `fs`, `path`, `process` or `require`.
- **Use the API for the app.** Files, Claude, the terminal, settings and notifications go
  through `api`. `api.agent` needs `"agent"` in `permissions`, `api.terminal` needs `"pty"`
  (`registerStartup` needs `"pty:startup"` instead), file access through `api.workspace`
  needs `"fs"`, `api.ui` needs `"ui"`, `api.usage` needs `"usage"`, `api.tasks` needs `"tasks"` (and `"tasks:steps"`, `"tasks:send"` or `"tasks:stop"` for those), `api.projects` needs `"projects"`, `api.pointer` and
  `overlay.confinePointer` need `"pointer"`, `api.agent.registerTool` needs `"agent:tools"`, and `api.programs.run('gh', ...)` (or `spawn`) needs `"run:gh"`
  (one entry per program). Ask only for what the plugin uses; the user is asked again
  whenever you add one.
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
- **Use the shared components first.** For a control or a piece of a panel (segmented
  buttons, tabs, a switch, a hover card, an empty state...), call `list_components` and use
  what's there through `api.components` (see "Shared components") rather than writing your
  own. Build only what no component covers.
- **Colors come from tokens:** `var(--tk-text)`, `var(--tk-surface)`, `var(--tk-accent)`...
  so the panel follows every theme. For plain elements there are ready-made classes:
  `tk-button` (add `primary`), `tk-icon-button`, `tk-switch` (on a checkbox), `tk-input`,
  `tk-chip`, `tk-group`, `tk-empty` and `tk-fill` (take the rest of the panel;
  a panel is a flex column). Themes also set shape, so use `--tk-radius`,
  `--tk-radius-control`, `--tk-control-height` and `--tk-row-padding` rather than fixed sizes.
  A theme can also keep the side bar as icons with the token `nav: "rail"`.
  A plugin that only themes belongs in the themes folder beside this one
  (`../themes/<name>/`, with the same files as any plugin), and is picked in the Appearance panel and isn't listed in the Plugins
  panel. If it registers its theme from code, also name it in plugin.json
  (`"contributes": { "themes": ["My theme"] }`), so it's still known as a theme while it
  isn't loaded. A plugin with panels or background tasks stays in the Plugins panel.
- **Styles are global.** Prefix your class names, animations and CSS variables with the
  plugin name.
- **Don't move or remove Tinkr's own elements** by hand. Tinkr redraws them, and classes
  you add to them may be overwritten.
- **Never put untrusted text into `innerHTML`** (file contents, replies, anything fetched).
  Use `textContent`: markup that runs in this window can do whatever Tinkr can.
- Show failures to the user with `api.notifications` and details with `api.log`.
