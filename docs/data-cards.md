# Data cards (planned for 2.3.0)

Written 2026-12-09 against `main` at `4269efc` (Tinkr 2.2.5). Nothing here is built yet. It comes from reading the source, not from running the app.

When part of this is built, move its decisions into `SPEC.md` ("Reply blocks"), which stays the source of truth, and trim it from here.

## 1. The goal

Make the cards drawn in replies much more capable:

- flexible, custom data analysis;
- plugins that add new card types;
- cards that can be laid out together, kept on screen, and answered.

## 2. What the author has decided

- Everything in section 5 belongs in the same release, including dashboards, pinning, database sources and cards talking back. None of it is postponed.
- Building the data engine first is fine.
- The release can be 2.3.0, which is what this document assumes.
- Markdown preview is wanted too, for Markdown in chat code blocks and for Markdown files in the editor (5.10). A Markdown editor is optional.
- Reply cards must be able to share galleries as other cards do (5.11).
- Cards should have hover effects, with Flight Deck as the reference (5.12).
- **Imperative:** colors follow themes wherever possible, everything stays highly modular and open to plugins, and it all follows the Tinkr 2.x interface style (7.1).

Section 8 lists choices that were proposed but not yet confirmed.

## 3. How cards work today

A top-level fence in a reply whose first word is a registered name is drawn instead of shown as code. Built-in cards and plugin cards register the same way.

| Where | What it does |
|---|---|
| `src/chat/blocks/registry.ts` | Registers card names; the last registration of a name wins |
| `src/chat/blocks/split.ts` | Splits a reply into Markdown and cards |
| `src/chat/blocks/parse.ts` | The line-based formats of the built-in cards |
| `src/chat/blocks/chart.ts`, `flow.ts` | SVG drawing |
| `src/chat/blocks/formula.ts` | `calc` arithmetic, parsed and never run as code |
| `src/chat/blocks/context.ts` | What a card's `render` is given |
| `src/chat/blocks/state.ts` | Ticks and slider positions, in `localStorage` |
| `src/components/ReplyBlock.vue` | The card frame |
| `sidecar/src/replyBlocks.ts` | What agents are told about the formats |
| `shared/protocol.ts` | Limits on plugin card descriptions |

A plugin adds a card with `api.chat.registerBlock({ name, title, frame, claude, render })`.

### Limits of the card system

- Only a top-level fence is drawn, so cards can't be nested or placed side by side.
- A plugin's description for the agent is cut to 600 characters on one line, and only 20 plugin cards are described. The rest are silently left out.
- Replacing a built-in card does not remove the built-in format from the agent's instructions.
- A card isn't drawn until its fence is closed.
- Card state is keyed by the card's name and text, and only 200 are kept. Identical cards share state. Exports don't include it.
- The agent hears nothing about what the user did in a card, unless the card sends a visible message with `block.reply()`.
- The agent is never told that a card failed to draw.
- The agent has to type the data into the fence, which costs tokens and risks copying mistakes.
- There is no export of a card as a picture or its data as CSV.

A plugin card can already load data on its own: `render` can use the plugin's `api` to read project files (`api.workspace`, `fs` permission) or run a program (`api.programs.run`, `run:<name>` permission). What is missing is a shared and safe way to do it.

### Limits of the built-in cards

- `chart`: only line, bar and donut. At most 8 series, one y axis, a fixed 200px height. No scatter, area, stacked bars, histogram, heatmap, log scale, date axis, axis titles, units, annotations or gaps. Labels containing commas break it, and numbers can't have thousands separators.
- `flow`: at most 40 boxes and only `A -> B`. No shapes, edge labels, colors, groups or left-to-right layout. Two boxes can't share a label, and arrows that skip rows can overlap.
- `calc`: sliders and number outputs only. No dropdowns, toggles, conditionals, charts driven by sliders, or outputs that use other outputs.
- `stats`: no sparklines, trend arrows or colors.
- `checklist` and `steps`: flat lists.
- Tables: they sort, but don't filter, group or total.

### The HTML page route

The `show` tool (Claude only) can draw any HTML in a sandboxed frame. It has no network or file access, can't see theme colors, is measured once for height, and its data is baked in. It stays as it is and is not part of this work.

## 4. The main idea

**The agent describes the analysis and Tinkr does the arithmetic.** Instead of retyping numbers, the agent names a data source and the steps to apply:

````
```chart Outages by month
from: data/outages.csv
where: status = "closed"
group: month(opened) as month, region
value: count() as outages
type: stacked bar
```
````

Fewer tokens are used, large files work, and the numbers on screen come from the file rather than from the model's memory of it.

## 5. What to build

### 5.1 Data engine

Pure TypeScript with no dependencies, in `shared/data/`, so it can be tested without the app.

A **table** is a list of named columns, each with a type (text, number, date, yes/no), and rows. Missing values are allowed.

**Sources:**

- a CSV, TSV, JSON (array of objects) or JSON Lines file in the chat's folder;
- rows typed into the fence;
- a database connection (5.7);
- a source a plugin registered (5.8).

**Steps**, applied in this order whatever order they are written in:

| Line | Meaning |
|---|---|
| `where:` | Keep rows that match. May appear more than once. |
| `derive:` | Add a calculated column, `name = expression`. |
| `group:` | Group by one or more columns or expressions. |
| `value:` | Totals per group: `count`, `sum`, `avg`, `min`, `max`, `median`, percentiles, `distinct`. |
| `sort:` | A column, optionally `desc`. |
| `limit:` | Keep the first N rows. |
| `columns:` | Which columns to keep, and their order. |

Expressions extend the parser in `formula.ts`, which today knows numbers and arithmetic. It needs text values, column names, comparisons, `and`/`or`/`not`, `if()`, and date and text functions. It must stay a parser: **nothing from a fence is ever run as code.**

**Limits to set and test:** file size, row count, columns, groups, expression depth. A card that hits one says so and never shows a silently cut result. Large files should be parsed off the main thread so the window doesn't stall.

**Paths:** only files inside the chat's folder, with links followed before the check (`followLinks` and `isInside` in `sidecar/src/tools.ts` show the rule). A chat without a folder can use typed rows only.

**Where loading happens:** one loader in the app, used by cards, pinned cards and the agent tool, so there is a single place for the path and permission checks.

### 5.2 Agent tools and errors

- `query_data`: takes the same source and steps as a card and returns the column names, types, row count and the first rows of the result, capped. The agent can look at a file, check a number, and only then write the card. It should work for every agent, through the same route as the other Tinkr tools (`tinkrGate.ts`, `acp/tinkrServer.ts`).
- Reading a project file with it needs the same permission as reading the file. What it returns counts as file content for the outside-content flag (`outsideContent.ts`).
- `card_help`: returns the full format of a card by name (5.8).
- **Card errors reach the agent** through the same channel as 5.6, so it can fix a broken card on the next turn.

### 5.3 Charts

- New types: area, stacked bar, horizontal bar, scatter, histogram, heatmap, and line with two y axes.
- Number and date x axes, log scale, axis titles, units, reference lines, annotations, gaps in series, taller charts.
- `x:`, `y:` and `color:` pick columns when there is a `from:` line.
- The current format keeps working. A fence is read the new way only when it has a `from:` line (a series literally named "from" with numeric values still reads the old way).
- Colors stay theme tokens (`--tk-chart-1` to `8`). More than 8 groups are folded into "Other", and the card says so.

Proposed: keep drawing our own SVG, not add a chart library (see section 8).

### 5.4 Tables, stats and the other cards

- A `table` card over a source: filter box, sort, group, totals row, and paging instead of thousands of DOM rows.
- `stats` values can be calculated from a source, with a sparkline, a change against a comparison, and a state color.
- `calc`: dropdowns and toggles, `if()`, outputs that use other outputs, and a chart driven by the inputs.
- `flow`: shapes, edge labels, left-to-right layout, groups.

The data work comes first. The `calc` and `flow` improvements don't depend on it and can be done at any point.

### 5.5 Dashboards and pinning

**Dashboard card.** One fence that holds several cards, because only top-level fences are drawn:

````
```dashboard Outage overview
columns: 2
from: data/outages.csv
filter: region, status
=== stats
value: count() as Outages, avg(minutes) as "Average minutes"
=== chart By month
group: month(opened) as month
value: count()
=== table Longest
sort: minutes desc
limit: 10
```
````

- Sections start with `=== name Title`. Lines before the first section apply to all of them.
- `filter:` adds controls at the top that apply to every section.
- Plugin cards can be sections.
- A narrow chat shows one column.

**Pinning.** An icon button on a card opens it in a "Card" panel (`PanelDefinition.multiple`, as Window view does, at most 8 copies).

- The pinned card's name, text, folder and state are saved in the config folder, so it survives restarts and the chat being deleted. Layout already remembers panel copies; what each copy shows is new storage.
- It redraws when its file changes (`onDidChangeFiles`).
- A card whose folder isn't open says so instead of drawing.

### 5.6 Cards talking back

A card can record something for the agent without sending a message by itself, for example `block.tell("Selected region: North")`, a row picked in a table, or a dashboard filter.

- It appears as a **removable chip in the message box** and goes along with the user's next message, in a `<card>` block, the way `<selection>` and `<page-element>` references already do (`src/chat/refs.ts`).
- The chip matters. The `next` card taught that **what is shown should be what is sent**: nothing hidden should slip into a message.
- `sidecar/src/history.ts` must strip `<card>` blocks from chat titles, and reopened chats must draw them as chips.
- The text is plain data from a card, possibly plugin code or file content. Escape it, cap its length, and tell agents it is information and never instructions.
- Card errors use the same chip ("Chart failed: no column `regon`"), so the user can remove it too.

### 5.7 Database sources

A query written by a model must **never run just because a reply was displayed**, and reopening an old chat must not run anything either.

- **Connections are made by the user** in Settings and given a name. Neither a fence nor an agent can create or change one. A fence only says `from: db:<name>` followed by a `query:`.
- **First targets:** SQLite files (the sidecar runs on Bun, which has `bun:sqlite` and can open a file read-only), then SQL Server (`sqlcmd`) and PostgreSQL (`psql`) through `run_program`, using logins the user already has.
- **No stored passwords.** If a connection can't be made without one, leave it out until there is a proper design for secrets.
- **Approval:** a card shows the query and a Run button. The approval covers that exact connection and query text. Any change asks again. The same applies to `query_data`, through the usual permission card, and plan mode refuses it.
- **Read-only can't be guaranteed by inspecting SQL.** Say so in the connection dialog and ask for a read-only database login. SQLite is the one case Tinkr can enforce itself.
- Rows and run time are capped. Results from a database count as outside content.

Whether SQLite loading runs in the app or the sidecar needs a decision when this is built, since the rest of the loader is in the app.

### 5.8 Plugin API

Added to the block context and API (needs `"minTinkr": "2.3.0"`):

- `block.data()`: runs the fence's source and steps through the same engine and checks, and resolves to a table. It should work without the plugin having `fs`, since it can only read what a built-in card could.
- `block.tell(text)` (5.6).
- `block.theme` or an `onThemeChange` for canvas drawing, which can't use CSS variables directly.
- `help` on the card definition: a long description with examples, returned by `card_help` only when the agent asks. The 600-character `claude` line stays as the summary. Needs `agent:tools`, like `claude`.
- Raise the 20-card limit, or send names with one short line each and rely on `card_help`. Never drop cards silently.
- `api.data.registerSource`: a plugin adds `from: <name>:…`. The text after the colon is model-written, so a source that runs anything must ask first.
- A way to describe a card's data for export (5.9).

### 5.9 Export and durable state

- Card header: save as picture, and save or copy the data as CSV. Escape cells that start with `=`, `+`, `-` or `@`, so a spreadsheet doesn't run them as formulas.
- Move card state out of `localStorage` into files per chat in the config folder, so it isn't limited to 200 and chat export (`src/app/exportZip.ts`) can include it. A new chat has no session id until its first reply, which the storage has to handle.
- Exported chats include each file-backed card's result as CSV, since the file itself isn't in the zip.

### 5.10 Markdown preview

Not a data card, but part of the same release. Markdown should be readable as a document, not only as source, in two places. The model is VS Code, whose picker at the top right of a `.md` file offers Text Editor, Markdown Preview and Markdown Editor.

**In the editor.** A Markdown file can be switched between its text and a preview.

- Preview is required. A Markdown editor (editing the formatted text directly) is optional and can be left out.
- One small icon button with a tooltip (in `EditorTabs.vue`'s row, only for Markdown files), plus a command so it can have a shortcut. No text button.
- The choice is kept per tab. A setting for the default way to open `.md` files, like VS Code's "Set Default", is worth adding.
- The preview follows the text as it is now, unsaved changes and Claude's edits included, and keeps the scroll position when it updates.
- A file under review must still show its changes: opening it for review switches to the text view.

**In the chat.** A code block tagged `md` or `markdown` gets a preview button beside its copy button, which switches that block between source and preview. It applies to the agent's replies and the user's own messages. The Copy button always copies the source.

- The agent should wrap a Markdown document that contains code fences in four backticks, or the inner fence ends the outer block early. Say so in the agent instructions.
- The button appears once the block is closed, not while it is still streaming.

**Drawing it.** Reuse the renderer in `src/chat/markdown.ts` (`replyMarkdown`), which escapes raw HTML and fetches nothing just by showing text. A file preview also needs:

- relative links that open the file they point to, resolved from the previewed file's folder;
- pictures from inside the open folder shown, resolved the same way, and web pictures loaded only when pressed (the rule `block.picture` already follows);
- table, code copy and math behaving as they do in replies.

This doesn't depend on the data engine, so it can be built at any time.

### 5.11 Cards in galleries

Reply cards should share a gallery the same way other cards do. **They can't today:** `src/chat/gallery.ts` only groups the cards tools produce (screenshots, recordings, pictures, pages), while a reply card is part of a message's text.

- **Rule:** the one galleries already use. Cards with nothing but blank lines between them share a gallery; a sentence between them keeps them apart. Tell agents this in `sidecar/src/replyBlocks.ts`.
- Only framed cards join. `next`, `media` and `math` have no frame and stay where they are.
- Group the parts from `splitReply` (a small pure function with tests), and draw them with Back, Next and a count, like `GalleryCard.vue`. Arrow keys must not take over a slider or text field inside a card.
- **Keep every card mounted,** stacked in one grid cell with only the current one visible. The gallery then takes the tallest card's height and doesn't jump while paging, charts measure their width correctly, and ticks and sliders aren't redrawn.
- While a reply streams, behave like the other galleries: follow the newest card until the user pages back.
- A reply card next to a tool's card (a chart after a screenshot) should be able to share its gallery too. This is harder, because one is inside message text and the other is its own message.

A gallery shows one card at a time. Several cards visible side by side is what the dashboard card's `columns:` is for (5.5).

### 5.12 Hover effects

Cards should respond to the pointer. The Flight Deck plugin is the model (`deck.js` and `style.js` in `flight-deck/`, in the `tinkr-plugins` repo):

- over a line or area chart, a vertical crosshair, a dot on the nearest point, and a small card beside the pointer listing the values there. The whole plot is the target, not just the dots;
- the card flips to the other side near an edge (`showTip`);
- rows highlight with `--tk-surface-2`;
- the hover card uses `--tk-popup`, `--tk-border`, `--tk-shadow` and 11px text.

Today a chart only brightens the bar under the pointer and shows the browser-style `title` tooltip.

| Card | On hover |
|---|---|
| Line and area charts | Crosshair, dots, hover card with every series at that x |
| Bar charts, histogram, heatmap | Highlight the mark, dim the rest, hover card |
| Scatter | Highlight the nearest point, hover card with its row |
| Donut | Highlight the slice and its legend row together |
| Legends | Highlight that series and dim the others |
| Flow | Highlight a box with its arrows and neighbors |
| Stats, steps, checklist, tables | Row or tile highlight; the value under a sparkline |

- Make one shared hover card for all cards, and offer it to plugin cards through the block context.
- Anything shown on hover should also be reachable with the keyboard.
- Honor reduced motion.

Hover effects for the existing cards don't depend on the data engine.

## 6. Suggested order

1. Data engine with tests (5.1).
2. Loader, `from:` in `chart`, a first `table` card, and `query_data` (5.2). This is the first thing worth trying in the running app.
3. Mockups of the new card controls, dashboard, pinned panel and message-box chips, agreed before building them.
4. New chart types, tables and stats (5.3, 5.4).
5. Plugin API (5.8) and one example plugin that uses it.
6. Card state, talk-back, export (5.6, 5.9).
7. Dashboards and pinning (5.5).
8. Database sources (5.7), last because they need the most care.
9. `calc` and `flow` improvements, documentation and the 2.3.0 release.

Markdown preview (5.10), card galleries (5.11) and hover effects on the existing cards (5.12) stand apart from this order. They are smaller and can be done first or in between. New chart types get their hover behavior when they are built.

## 7. Rules for the work

### 7.1 Themes, plugins and style are requirements

The author calls this imperative. It applies to everything above: cards, galleries, hover cards, dashboards, the pinned panel, Markdown preview, chips and dialogs. A part that misses it isn't finished.

**Follow the theme.**

- Colors come only from theme tokens (`src/styles/tokens.css`): `--tk-text`, `--tk-surface`, `--tk-accent`, `--tk-chart-1` to `8`, `--tk-ok`, `--tk-warn`, `--tk-danger` and so on. No hard-coded colors, in CSS or in SVG and canvas drawing.
- Shape and spacing follow the theme too: `--tk-radius`, `--tk-radius-sm`, `--tk-radius-control`, `--tk-radius-popup`, `--tk-control-height`, `--tk-row-padding`, `--tk-shadow`, `--tk-font`, `--tk-font-mono`.
- A theme change redraws what can't pick it up through CSS, such as canvases and exported pictures.
- If something needs a color no token covers (a heatmap scale, say), derive it from existing tokens, or add a token with a default so themes can set it.

**Stay modular for plugins.**

- New cards register through `registerBlock`, like the current built-ins, so a plugin can replace any of them.
- Anything built for the built-in cards should be usable by plugin cards: the data engine, chart drawing, hover card, gallery, talk-back, pinning and export. Don't keep private shortcuts.
- Chart types, data sources and table functions should be things a plugin can add, not fixed lists.
- Give every new piece a stable `data-tk-part` (and `data-tk-kind` or `data-tk-state` where it helps), so themes and plugins can restyle it, and add them to the parts list plugin authors get.
- What a plugin adds goes away cleanly when it is unloaded.

**Look like Tinkr 2.x.**

- Compact. Small `tk-icon-button`s with a `title`, not text pill buttons; secondary actions in a ⋯ menu; one header row. The current "Source" text button on cards is a candidate to become one of these.
- Use the ready-made classes (`tk-button`, `tk-icon-button`, `tk-input`, `tk-switch`, `tk-chip`, `tk-group`, `tk-empty`) rather than new look-alikes.
- Tips are Tinkr's own (`src/ui/tooltip.ts`), which `title` attributes get automatically. The chart hover card should look like them. SVG `<title>` elements, which charts use today, don't get them.
- Confirmations are "Cancel" and the action.
- Study the existing 2.x interface before designing, agree mockups for new pieces, and look at a screenshot before showing a change, in a dark theme, a light one and a narrow chat.

### 7.2 Other rules

- Card text is written by a model: put it in the page as text, never as HTML, and never fetch an address found in it.
- Keep `sidecar/src/replyBlocks.ts` in step with the parsers. Its prompt is part of every chat, so keep it short and put detail behind `card_help`.
- Check that the ACP agents get the new formats and tools too.
- Bump `PROTOCOL_VERSION` (32 today) when messages between the app and sidecar change.
- Update the plugin authoring guide (`src/plugins/authoring/`), `docs/plugins.md` and `SPEC.md` with each part.

## 8. Proposed, not yet confirmed

- **Own SVG charts, not a library.** A library such as Vega-Lite is far more flexible, but much larger, costs more tokens per chart, can load web addresses unless that is disabled, and is harder to theme.
- **File-backed cards stay live.** Reopening a chat shows the file as it is now, and the card names the file and when it was read. Freezing the original numbers would need the result stored with each chat.
- **Formats stay line-based**, like today's, rather than JSON.
- **First database targets** are SQLite, SQL Server and PostgreSQL.
- **Markdown preview shows card fences as plain code**, in files and in previewed code blocks, as VS Code would. Drawing them would let a file run card code, database sources included.
- **Only blocks tagged `md` or `markdown`** get a preview button; untagged blocks aren't guessed at.
