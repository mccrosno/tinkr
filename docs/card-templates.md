# Cards: templates, controls, new types and readable diagrams

Written 2026-12-10 against `main` at `cc72064` (Tinkr 2.3.0). Shipped in 2.4.0 (see `SPEC.md`, "Card looks and more data steps", "Card templates" and "New cards"):
steps 1 to 6 of section 11, and the map's own tile fetching. Web access for templates and `from:` is not built.
**The four built-in skins this document describes were removed in 2.5.0.** `skin:` still works, but only for skins a plugin adds with `api.chat.registerSkin`. Where `SPEC.md` and this document differ, `SPEC.md` wins.

## 1. The goal

Cards that can look and behave however the user wants, without the agent writing them from
scratch each time.

What the author has asked for:

- Custom cards through reusable templates.
- A great deal of customization, for both looks and behaviour.
- Cards stay cheap in tokens. That is why the built-in formats are short lines.
- Diagrams stay readable: no tangles of crossing lines, no labels in the way.

Given templates, the built-in formats do not need loops or custom functions.

The 2.3.0 rules still apply (`docs/data-cards.md`, 7.1): colors follow the theme, everything
is open to plugins, and the interface looks like Tinkr 2.x.

## 2. The idea

A **card template** is a small web page the user keeps, with a name and a list of settings.
Writing it costs tokens once. Using it costs a few lines:

````
```dice-tray Round 5
quota: 100
seed: 1031
```
````

A template is drawn in a sandbox, so it can have any HTML, CSS and JavaScript without being
able to touch Tinkr or the user's files.

Plugins can already add cards with `api.chat.registerBlock`. Templates differ in one way that
matters: plugin code runs inside Tinkr with the plugin's permissions, and template code runs
with none of its own: all it can do is what `tk` offers. That makes templates something an agent can reasonably write on request.

## 3. What a template is

Templates are global: one works in every folder and chat. Each is a folder in the config folder:

```
cards/
  dice-tray/
    card.json
    card.html
```

`card.html` holds the markup, styles and script. `card.json` describes it:

```json
{
  "name": "dice-tray",
  "title": "Dice tray",
  "description": "Five tumbling dice rolled against a round's quota.",
  "version": 1,
  "height": { "min": 200, "max": 560 },
  "data": false,
  "params": [
    { "key": "quota", "type": "number", "label": "Quota", "default": 25 },
    { "key": "seed", "type": "number", "label": "Seed", "default": 1 },
    { "key": "tumble", "type": "select", "label": "Tumble", "options": ["slow", "normal", "fast"], "default": "normal", "user": true },
    { "key": "sparks", "type": "boolean", "label": "Sparks", "default": true, "user": true }
  ]
}
```

- `name` follows `BLOCK_NAME`. It cannot take the name of a built-in or plugin card.
- Params are checked before the card sees them, as plugin settings are
  (`src/plugins/settingsSchema.ts`).
- A param marked `user` appears in the card's settings menu. **Changing it costs no tokens.**
  The user can also save the choice as their default for that template.
- With `"data": true` the card accepts the usual data lines (`from:`, `rows:`, `where:` and
  so on). Tinkr loads the rows with the existing loader and hands them to the card. Database
  sources still need Run.

## 4. What the template can do

Tinkr adds a small `tk` object to the page. Everything crosses the sandbox as messages.

| Call | What it does |
|---|---|
| `tk.params`, `tk.data` | The checked settings and rows |
| `tk.on('change', fn)` | Params, theme or visibility changed |
| `tk.state.get()`, `tk.state.set(v)` | What the user did, kept as other card state is |
| `tk.tell(text)` | A removable chip in the message box |
| `tk.hover.show(...)`, `.hide()` | Tinkr's own hover card, not clipped by the frame |
| `tk.offerData(table)` | CSV items in the card's menu |
| `tk.random(seed)` | A repeatable random number source |
| `tk.diagram.layout(graph)` | The readable diagram layout from section 7 |

There is no `tk.reply`. A frame cannot prove that the user pressed something, so a template
never sends a message. A chip is visible and removable.

Everything Tinkr receives from a frame is untrusted: check the sending frame, the shape and
the size of each message, and show text only as text.

**Height.** `show` pages are measured once, because a page sized by its window would grow
without end. Templates need to resize when they change, so measure the content with a
`ResizeObserver`, clamp to the manifest's limits and ignore changes under a few pixels.

**Sound.** A template may play sound, as any `show` page can: from `data:` audio or generated
in the page. The card's menu can mute it.

**Cost on screen.** A frame is heavier than a built-in card. Create it when the card is near
the viewport, tell it when it is hidden so it can stop animating, and drop the least recently
seen frames past a limit. State survives in `tk.state`.

### Reaching the web

The frame keeps no network. It asks Tinkr, and Tinkr fetches, so one place holds the rules.

| Call or line | What it does |
|---|---|
| `tk.fetch(url)` | Text or JSON from an allowed site |
| `from: https://…` | The same for built-in data cards (CSV, JSON, JSON Lines), with no template |
| `tk.openPage(url)` | On a click, opens the page in the Browser panel |

A whole page is shown in the Browser panel, not inside a card: many sites refuse to be
framed, and a live page in a reply is much harder to hold in.

Rules for fetching:

- A template names its sites in `card.json` (`"sites": ["api.example.com"]`). It can reach no
  others.
- **Drawing a card fetches nothing the user has not allowed.** The card shows the address and
  a Load button, with a choice to always allow that site for that template. Reopening an old
  chat follows the same rule. This matches web pictures in `media` blocks
  (`src/chat/blocks/sites.ts`).
- Allowing a site means the card can send it anything the card holds, in the address. The
  question says so.
- `https` only, `GET` only, no cookies, logins or stored keys.
- Addresses on this machine or the local network are refused, checked after the name is
  looked up and again on every redirect. A redirect to a site not allowed stops.
- Limits on size, time and how often.
- What comes back is outside content: shown as text, never run, and marked as such if it
  reaches the agent through `tk.tell`.
- Scripts, styles and fonts are never loaded from the web. A template that needs a library
  keeps a copy in its folder.

Sites that need a login, and requests that change something, are left out until each has its
own design.

None of this holds if a frame can reach the network by another route, so the checks in
section 10 come first.

## 5. Looks and data

The user says how a card should look or what it should show, and the agent has a way to do
it. Nobody needs to write CSS for an ordinary request, and nothing stops it being used for an
unusual one.

### Levels

1. **Skin:** `skin: <name>` changes a whole look. A skin is a set of token overrides, and
   optionally CSS, scoped to one card. Only plugins add them; Tinkr has none of its own.
2. **Style lines:** any single piece of any card.
3. **Custom CSS:** a `css:` section on any card, for what style lines do not cover.
4. **A template:** for new structure or behaviour.

The default is the user's theme.

### Style lines

One syntax on every card, `style <target>: <settings>`:

```
style card: background #1a1008, border gold, glow
style box "Roll": shape hexagon, fill accent, icon dice
style line "Quota met?" -> "Shop": dashed, color ok, animate
style series Errors: color #e0b04a, width 3, points off
style column quota: align right, bar, format 0,0
style rows where quota > 1000: fill danger soft
```

| Group | Settings |
|---|---|
| Color and surface | fill, text, border, background, gradient, glow, shadow, opacity |
| Shape and space | shape, corner, width, height, padding, gap, align, order, position |
| Lines | solid, dashed or dotted, curved or square, thickness, arrowheads |
| Type | font (installed), size, weight, italic, icon (built-in set) |
| Motion | enter, pulse, animate along a line, count up |
| Labels and legend | show, hide, on hover, position, wording |

- **Settings take amounts, not just on and off.** `glow soft`, `glow strong`, or an exact
  strength from 0 to 100 (`glow 20`); `glow` alone is a gentle default. The same goes for
  shadow, opacity, motion speed, thickness and spacing. Anything with an amount also gets a
  slider in the card's settings menu, so the user can tune it without a message.
- Targets can be chosen by name or by a `where` condition, so styling follows the data.
- Colors are theme tokens by name, or any color the user asks for.
- Each setting is parsed and applied by Tinkr.
- A style never overrides the readability rules in section 7. A hidden label still shows on
  hover, and text keeps its minimum size.

### Custom CSS

```
css:
  [data-node="Roll"] { transform-box: fill-box; transform-origin: center; animation: pulse 1.2s infinite; }
  @keyframes pulse { 50% { scale: 1.12; } }
```

CSS can do anything to the card it is on. The agent may be writing it after reading a web
page or someone else's file, so three limits apply. Ordinary styling never meets them.

- **Rules stay in the card.** Parse with `CSSStyleSheet` and put each selector under the
  card's own element. Rename keyframes per card.
- **Drawing stays in the card.** The card's body gets `contain: layout paint !important` in
  Tinkr's CSS layer, so nothing can cover a permission prompt.
- **Nothing loads from the web** (`url()`, `image-set()` and escaped spellings). `data:`
  pictures are fine.

Cards need stable names to style. `flow` has `data-node` and `data-tk-part` today; every card
needs the same for each of its pieces, documented in `card_help`. Reduced motion still turns animation off. CSS the user likes can be saved as part
of a skin.

### Data controls

2.3.0 has `where`, `derive`, `group`, `value`, `sort`, `limit` and `columns`. To add:

| Line | What it does |
|---|---|
| `rename:` | New column names |
| `replace:` | Map values to other values |
| `add:` | Extra rows typed beside a file's |
| `join:` | Match rows from a second source |
| `pivot:` | Turn a column's values into columns |
| `running:`, `rank:`, `change:` | Running totals, positions, differences from the row before |
| `format:` | Number, date and unit display |

These change what the card shows. The source file is never written.

### Reading these lines

Today's formats treat a line they do not know as data: a box in `flow`, a series in a typed
`chart`. So `skin:`, `style …:` and `css:` have to be recognized first, the same way on every
card, and each parser must be tested with them.

`css:` takes the **indented** lines under it and ends at the first line that is not indented.
That matters because `rows:` and `query:` already have to come last.

### Which choice wins

From strongest: what the user set in the card's settings menu, then the fence (`css:` over
style lines over `skin:`), then the template's defaults, then the theme. The menu has a Reset.
It is one `tk-icon-button` in the card header.

### Templates

`skin:` and `css:` are handed into the frame. Style lines name pieces of built-in cards, so a
template offers params instead.

### Keeping it cheap

None of this is in the instructions sent with each message. `card_help` returns the controls
for a card when the agent needs them. A setting that does not exist is reported as a card
error, so the agent can correct it. A control that is asked for and missing is worth adding.

## 6. Making, trusting and finding templates

- The agent writes the two files. Writes to `cards/` are asked about in every mode, as plugin
  files are (`decide` and the `PreToolUse` hook).
- A template the user has not allowed draws a box with its name, a Source button and Allow.
  The approval is for that exact content, so a changed file asks again. As with other
  permissions, the question also offers to allow all template changes for this chat. That covers
  both writing the files and running the new version. It does not allow new web sites, which are
  asked about separately.
- `reload_card` loads one and returns script errors, so the agent can fix them.
- A gallery in Settings lists templates with preview, delete and export.
- `card_help` lists them and returns each one's params. The descriptions are labelled as the
  template's words, not instructions. Chats are told only the names, so the cost stays small.
- A plugin can ship templates, which is how they are shared.
- Old chats draw with the current template. State is stored with the template's `version`,
  and is ignored when the version differs.

## 7. Readable diagrams

These are requirements for the built-in `flow` card and for `tk.diagram.layout`.

### What goes wrong today

From `src/chat/blocks/flowModel.ts`:

- Every arrow that skips a rank or goes back runs along **one shared margin line**, so
  several of them lie on top of each other.
- Arrows between neighbouring ranks all turn at the same height, so their middle parts merge.
- Boxes in a rank are ordered by when they were first mentioned. Nothing tries to reduce
  crossings.
- Long names and labels are cut short.

### Rules

1. A line never passes through a box.
2. Order boxes to minimize crossings. Where one cannot be avoided, one line hops the other,
   so it does not read as a junction.
3. Each line has its own attach point and its own lane. Lines share a stretch only when they
   share a source or a target.
4. A label never covers a box, another label or a different line. If there is no room, it
   moves to hover.
5. A label repeated three or more times becomes a line style with a legend. A decision's
   answers are the exception: "yes" and "no" stay as words beside the diamond.
6. Color is never the only difference between two kinds of line.
7. Names wrap to two lines before they are cut, and text is never under 11px.
8. If the diagram cannot meet these at the card's width, change direction, or show the links
   as a list, then scroll. Never shrink or overlap.
9. Pointing at a box traces its connections (this exists today).
10. The user can drag a box, and reset the layout. Positions are kept in card state.

### Looking right, not only correct

Added 2026-12-10, after the first build met the rules above and still drew a game loop badly,
with one return line running the height of the chart.

- **One spine.** A diagram with a loop or a skip draws its longest way through as a straight
  line, with side branches to the right. A plain tree stays symmetrical.
- **Long lines become markers.** A line that would pass more than three ranks is replaced by a
  small marker naming where it goes (`↻ Round start`). Pointing at it lights up the target.
- **A decision's side branch leaves from the diamond's side** and turns once.

These follow common flowchart practice (on-page connectors for long jumps, a straight main
path with exceptions to one side) and studies finding that crossings, then bends, cost the
most readability.

### How

Keep the layout in a pure module, as now. Add ordering within ranks (the barycenter method),
placeholder points for long arrows so they get lanes of their own, and one lane per back
arrow.

Test it without a page: count crossings, line overlaps and label collisions on fixture
diagrams, including the Lutrosis game loop and Growth engine that prompted this.

## 8. New card types

All are built in, use short line formats, and take skins, style lines and CSS. The formats
below are first drafts.

| Card | Shows | A line looks like |
|---|---|---|
| `compare` | Options side by side, with a button to pick one | `=== Name`, then `+ pro`, `- con`, `Cost: 8` |
| `graph` | A free network, with no top or bottom | `A -> B: label`, `A -- B` |
| `form` | Several questions answered together | `select id "label" A \| B`, `slider …`, `text id "label"` |
| `timeline` | Dated items and spans | `name \| start \| end (optional) \| note` |
| `tree` | Hierarchies, folding open and shut | Indented lines |
| `board` | Columns of items that can be dragged | `## Column`, then one item a line |
| `map` | Places and routes | `name \| latitude, longitude \| note` |

- `graph` and `tree` follow the readability rules in section 7. `graph` needs its own layout,
  since ranks make no sense without a direction.
- `compare`, `form` and `board` talk back. As with `next`, **what will be sent is what is
  shown**: a pick or a moved item makes a chip, and `form` has a Send button that sends the
  answers as the user's message.
- `form` reuses `calc`'s inputs.
- `map` uses OpenStreetMap's tiles, which are free
  ([tile usage policy](https://operations.osmfoundation.org/policies/tiles/), read 2026-12-10).
  Nothing loads until the user allows it, as in section 4. The policy requires: attribution
  always visible on the map; a User-Agent naming Tinkr (never the user); tiles cached as the
  server says, or for 7 days; and no downloading ahead or offline copies. Access can be
  withdrawn without notice, so the tile address is a setting. Tinkr draws the map itself.
  Tinkr must fetch the tiles itself: in a mockup, images asked for by the page with no
  referrer were refused (403).
- Every card works from the keyboard, including moving items on a `board`.
- `compare`, `timeline`, `tree` and `board` take data lines too.

Each new card adds only its name and a few words to the instructions sent with every chat, with
the rest behind `card_help` (`sidecar/src/replyBlocks.ts`, `cardHelp.ts`). The other agents
need the same. Bump `PROTOCOL_VERSION` if messages change.

### Dashboards without gaps

Today (`src/chat/blocks/dashboard.ts`, `.tkb-dash-grid` in `src/styles/blocks.css`) sections go
into a fixed grid in the order written. A short card beside a tall one is stretched and left
mostly blank, and an odd card before a full-width one leaves an empty cell.

Rules:

1. **Pack by size, not by count.** Each card says how much room it needs: small (`stats`), medium
   (a chart), or wide (a table).
2. Small cards form a compact strip, or stack beside a tall card until the heights match.
3. Every row is filled. A card left alone in a row takes the whole width.
4. Cards in a row share a height, and what can grow does: charts, maps and graphs fill it, and
   tables scroll inside it.
5. The written order is kept as far as the rules above allow. `order: fixed` keeps it exactly.
6. `size:` and `span:` set one card's room by hand.

The packing is a pure function, tested for empty cells at several widths.

### Hovering

The author likes how the Flight Deck plugin does it, and asked for that here.

- **Along a series**, a vertical line and a dot snap to the nearest point, and a card beside the
  pointer gives a title, then labelled values. Offer the related ones too (the change from the
  point before, say), not only the value pointed at. 2.3.0's line charts already draw the line
  and dot (`src/chat/blocks/chart.ts`); new cards and templates do the same.
- **The hover card mirrors to the other side of the pointer** where it would pass the edge of
  its card. Today it flips only at the edge of the window (`placeCard` in
  `src/chat/blocks/hover.ts`).
- It floats above every panel, the Browser panel included, so a card too narrow to hold it
  never cuts it off.
- The keyboard gets the same: a focused chart steps through its points with the arrow keys.

### Tree lines

`tree` draws its connectors as the nested chats in the chat list do
(`src/components/TreeLines.vue`): a rail runs down from the parent's dot and curves into each
child's dot, in `--tk-tree-line` at `--tk-tree-width`. Every row has a dot, whose filling or
colour can show a state, always with words or a title to match. The indent shrinks in a narrow
pane, as the chat list's does.

### Narrow panes

**Every card works down to about 250px**, built-in, plugin and template alike. A panel can be
that narrow, and wider panes are no guarantee for an old chat.

- Nothing sticks out of its card, and nothing needs sideways scrolling that could have been
  rearranged.
- **A drawing that would only shrink changes its layout instead.** In the mockups the engine map
  became a list of items and their links, the timeline turned vertical, and the graph stood
  upright.
- Columns stack: a board's lanes, a comparison's options, a form's labels and inputs, a
  dashboard's panels.
- Rows of buttons wrap. Menus and prompts stay inside the card.
- What is dropped for room (a tree row's status word) stays available on hover.
- A card responds to **its own** width (container queries or a `ResizeObserver`), never the
  window's. A template learns its width the same way, inside the frame.
- Test each card at 250px, 400px and full width: nothing outside the card, no text under 9px.

## 9. Shared values (later)

Cards inside one dashboard share named values: a click or slider sets one, and others read it
in `calc`'s formulas or through `tk`. Keeping it to one fence avoids state spread across
messages. This is worth designing once templates exist.

## 10. The sandbox

A `show` page is `sandbox="allow-scripts"` with a policy of `default-src 'none'`
(`src/app/pageView.ts`). Templates would be handed data, so this was tested on 2026-12-10 in
Tinkr 2.3.0 on Windows, with a probe that talked only to a listener on the same machine.
**Linux and macOS are not tested.**

| Question | Result |
|---|---|
| Can the page send requests (fetch, pictures, links, beacons, sockets, child frames, popups)? | No |
| Can it navigate Tinkr's window? | No |
| Can it navigate **itself** to a web address, carrying data? | **Yes.** `show` had this gap |
| Can it run Tauri's commands, before or after navigating? | No. `invoke` exists in the frame, but a test event sent through it never ran, and a navigated page is refused for its origin |
| Can WebRTC get out? | **Yes.** Its packets reach any server named |
| Can a `preconnect` link open a connection? | **Yes** |

**Navigation is closed** by holding every page in a frame inside a frame of Tinkr's: the outer
policy decides what may be loaded inside it. This leaves frames that plugins make as they were,
which a window-wide `frame-src` rule would not. Template frames must be built the same way.

**WebRTC is closed** by `src-tauri/src/sandbox.js`, which runs in every frame before its page
and removes `RTCPeerConnection` where the frame has no origin of its own. It was tried in a
throwaway Tauri app with attacks from the page itself, a frame nested in it and a
`javascript:` frame: all got out without it, and none with it. The WebView2 argument
`--force-webrtc-ip-handling-policy` and the `webrtc 'block'` directive do nothing.

**`preconnect` is still open.** `<link rel="preconnect">` opens a connection whatever the page's
policy says, and `--disable-preconnect` and `--dns-prefetch-disable` did not stop it. No data
goes in the connection, but a page could put some in the server's *name*, which that name's
owner sees looked up. This is a known limit of content policies. So a page or template is not a
safe place for a secret, and templates keep their approval step.

## 11. Order of work (2.4.0)

This is a large release. Each step works without the later ones, so it can ship at any point.

1. The two sandbox checks.
2. Diagram layout, dashboard packing, hovering and narrow panes for today's cards, with their
   tests. These stand alone and improve what exists at once.
3. Skins, style lines, `css:`, the new data lines and the settings menu.
4. Templates: loading, approval, the frame, `tk`, params, the gallery, `card_help`.
5. The three mockups (dice tray, descent map, engine map) rebuilt as templates, as the test
   that templates are capable enough.
6. New cards: `compare`, `form`, `graph`, then `timeline`, `tree` and `board`.
7. Fetching from the web, then `map`, which depends on it.

Shared values follow in a later release. `SPEC.md`, the plugin guide and `src/app/help.ts`
are updated with each step.

## 12. Decided

By the author on 2026-12-10:

- Templates work everywhere.
- A changed template asks again, with an option to allow all changes in the chat.
- Diagram layout is written for Tinkr, with no library, so it stays easy to extend.
- Templates may play sound, like any other HTML page.
- `map` uses something free.
- Hovering follows Flight Deck, and `tree` follows the chat list's nested lines.
- Every card is responsive, down to very narrow panes.
- Everything for 2.4.0 ships in the one release.

Still open:

| Question | Proposed |
|---|---|
| Saving a template card as a picture? | Through the window capture, since Tinkr cannot read inside the frame |
