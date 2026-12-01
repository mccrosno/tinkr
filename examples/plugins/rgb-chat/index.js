// RGB chat: fades the message box's outline and the Send button through colors.
// An example of restyling Tinkr: it names pieces of the window by their part names
// (tinkr-parts.md in the plugins folder) and adds a stylesheet through the API.

// Seconds for one full fade at speed 1. Higher speeds divide this.
const BASE_SECONDS = 8

// Bright enough that the dark arrow on the Send button stays readable on all of them.
const RAINBOW = ['#ff4d4d', '#ffd24d', '#4dff6a', '#4de8ff', '#6a7bff', '#e45cff']

const BOX = '[data-tk-part~="chat.composer"]'
const SEND = '[data-tk-part~="chat.send"]'

/** The keyframes, and the arrow color that goes with them. */
function fadeFor(rgb) {
  if (!rgb) {
    const stops = [...RAINBOW, RAINBOW[0]]
    const frames = stops.map((color, i) => `${(i / RAINBOW.length) * 100}% { --rgb-chat-color: ${color}; }`)
    return { frames: frames.join('\n  '), icon: '#111111' }
  }
  const color = `rgb(${rgb.join(' ')})`
  // A custom color fades between itself and a softer mix with the theme's surface.
  const frames = `0%, 100% { --rgb-chat-color: ${color}; }
  50% { --rgb-chat-color: color-mix(in srgb, ${color} 50%, var(--tk-surface)); }`
  return { frames, icon: iconColorFor(rgb) }
}

function stylesheet(seconds, { frames, icon }) {
  return `
/* Registering the property makes it fade between colors instead of jumping. */
@property --rgb-chat-color {
  syntax: '<color>';
  inherits: true;
  initial-value: transparent;
}

@keyframes rgb-chat-fade {
  ${frames}
}

/* The animation runs on the box, and the button (inside it) inherits the color, so
   they stay in step even though Tinkr recreates the button after every reply. */
${BOX} {
  animation: rgb-chat-fade ${seconds}s linear infinite;
  --tk-composer-border: var(--rgb-chat-color);
  --tk-composer-border-focus: var(--rgb-chat-color);
  box-shadow: 0 0 0 1px var(--rgb-chat-color);
}

/* Setting the button's tokens, not its background, keeps Tinkr's hover and
   disabled looks working. */
${SEND} {
  --tk-send-bg: var(--rgb-chat-color);
  --tk-send-bg-hover: color-mix(in srgb, var(--rgb-chat-color) 75%, white);
  --tk-send-text: ${icon};
}
`
}

/**
 * Turn whatever the user typed into [r, g, b], or null if it isn't a color.
 * Only these numbers go into the stylesheet, never the typed text.
 */
function parseColor(text) {
  // Accept a hex color typed without the "#".
  const value = /^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(text) ? `#${text}` : text

  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 1
  const ctx = canvas.getContext('2d', { willReadFrequently: true })

  // A canvas ignores a color it doesn't understand, keeping the previous one. So a
  // value that gives the same result after two different starting colors is valid.
  ctx.fillStyle = '#000000'
  ctx.fillStyle = value
  const first = ctx.fillStyle
  ctx.fillStyle = '#ffffff'
  ctx.fillStyle = value
  if (ctx.fillStyle !== first) return null

  ctx.fillRect(0, 0, 1, 1)
  const [r, g, b, alpha] = ctx.getImageData(0, 0, 1, 1).data
  return alpha === 0 ? null : [r, g, b]
}

/** Black or white, whichever is easier to read on the color. */
function iconColorFor(rgb) {
  const [r, g, b] = rgb.map((channel) => {
    const c = channel / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return luminance > 0.179 ? '#111111' : '#ffffff'
}

/** @param {import('../tinkr-api').TinkrApi} api */
export function activate(api) {
  // Removed by Tinkr when the plugin is unloaded, so there's nothing to clean up.
  const style = api.styles.add('')

  function apply() {
    const speed = Number(api.settings.get('speed')) || 1
    const typed = String(api.settings.get('color') ?? '').trim()
    const rgb = typed ? parseColor(typed) : null

    if (typed && !rgb) {
      api.log.warn(`Not a color: ${typed}`)
      api.notifications.warn(`RGB chat: "${typed}" isn't a color, so the rainbow fade is used. Try something like #00c8ff or hotpink.`)
    }

    style.set(stylesheet(BASE_SECONDS / speed, fadeFor(rgb)))
  }

  apply()
  api.settings.onDidChange((key) => {
    if (key === 'speed' || key === 'color') apply()
  })

  api.commands.register({
    id: 'settings',
    title: 'RGB chat: settings',
    run: () => api.commands.execute('view.pluginSettings', api.plugin.name),
  })
}
