# Example plugins and themes

Each folder here is a complete plugin. To try one, copy its folder into `~/.config/tinkr/plugins` (on Windows, `C:\Users\<you>\.config\tinkr\plugins`), keeping the folder's name, and allow it when Tinkr asks. A theme can go in `~/.config/tinkr/themes` instead, and is picked in the Appearance panel.

To write your own, see [docs/plugins.md](../../docs/plugins.md), or ask Claude inside Tinkr.

## Themes

### Built-in themes

Nothing to install: pick one in the Appearance panel. Shown here: Tinkr Dark, Tinkr Light, Midnight, Refined, Console, Dusk and Paper. Two more are built in but not shown: System, which follows your OS, and Glass, a see-through dark theme.

![The built-in themes, one after another](../../docs/screenshots/examples/built-in-themes.webp)

### [harbor-theme](harbor-theme)

A dark blue theme with a tiled wave pattern. It has no code: only JSON, CSS and a picture, which makes it the one to copy for a theme of your own.

![Tinkr in the Harbor theme](../../docs/screenshots/examples/harbor-theme.webp)

### [lavender-synthwave](https://github.com/mccrosno/tinkr-plugins/tree/main/lavender-synthwave)

Frosted glass over an animated synthwave sunset, with gradient borders, a status bar, a visualizer and CRT scanlines. It lives in the [tinkr-plugins](https://github.com/mccrosno/tinkr-plugins) repository.

![The Lavender Synthwave theme with its moving wallpaper](../../docs/screenshots/examples/lavender-synthwave.webp)

It has five palettes: Lavender Dusk, Neon Outrun, Miami Night, Ultraviolet and Pastel Vapor.

![Lavender Synthwave changing between its five palettes](../../docs/screenshots/examples/lavender-palettes.webp)

## Restyling and drawing over Tinkr

### [rgb-chat](rgb-chat)

An RGB fade on the message box's outline and the Send button. Its speed and color are settings.

![The message box's outline fading through colors](../../docs/screenshots/examples/rgb-chat.webp)

### [pet](pet)

A pixel cat that walks along the top of the message box, and hurries while Claude works.

![A pixel cat walking along the message box](../../docs/screenshots/examples/pet.webp)

### [bouncing-ball](bouncing-ball)

A ball that bounces around the conversation and knocks words loose, which then drift back.

![A ball knocking words loose in the conversation](../../docs/screenshots/examples/bouncing-ball.webp)

## Reply blocks

### [rating-block](rating-block)

Adds a `rating` block that Claude can use in a reply to draw scores as stars, and tells Claude when to use it.

## Data cards

### [release-data](release-data)

Adds a data source a card can read (`from: sample:releases`, run when you press Run) and a `lollipop` chart type.

## Other examples

| Example | What it shows |
|---|---|
| [word-count](word-count) | A panel, a command, an action on selected code, settings, and asking Claude from a plugin |
| [chimes](chimes) | Sounds of its own for a finished reply, an error, and Claude needing an answer |

## More plugins

[tinkr-plugins](https://github.com/mccrosno/tinkr-plugins) has larger ones, including a pet that dresses for what Claude is doing, session telemetry, a weather panel and a few games.
