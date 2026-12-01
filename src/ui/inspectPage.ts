// The real page for the plugin tools (plugins/report.ts): what's on screen, and what one
// plugin has put there or changed. The text is made in inspect.ts, which says what may be reported;
// nothing here may read an element's text either.

import type { Target } from '../plugins/api'
import { usePluginStyles } from '../stores/pluginStyles'
import { usePlugins } from '../stores/plugins'
import { useUiSlots } from '../stores/uiSlots'
import { cleanValue, count, describeParts, describeTree, drawnArea, framesText, modificationText, rectText, targetText, type Measure } from './inspect'
import { uiHost, type OverlayState } from './overlays'
import { PARTS } from './parts'
import { checkSelectors, selectorsIn } from './selectors'
import { findElements, parseTarget } from './targets'
import { visibleRect } from './visible'

/** What the plugin tools can see of the window (tests pass their own). */
export interface PageView {
  /**
   * The stylesheets, overlays, modifications and slots one plugin has, as lines of text;
   * none if it has nothing. `problem`: something there can't work. `detail` also lists the contents.
   */
  plugin(name: string, detail: boolean): { lines: string[]; problem: boolean }
  /** The named parts on screen, or what's inside one. Throws for an unknown part name. */
  window(query: { part?: string; panel?: string }): string[]
}

/** Elements described inside one part, and inside one overlay or slot. */
const PART_BUDGET = 60
const CONTENT_BUDGET = 20
/** Selectors listed as matching nothing. */
const MAX_UNMATCHED = 10

/** What's drawn on a canvas, in CSS pixels from its top-left. */
function canvasNote(canvas: HTMLCanvasElement) {
  const { width, height } = canvas
  if (!width || !height) return 'canvas of size 0, nothing drawn'
  // Read from a copy: reading a canvas itself can make the browser draw it more slowly.
  const copy = document.createElement('canvas')
  copy.width = width
  copy.height = height
  const context = copy.getContext('2d', { willReadFrequently: true })!
  let drawn
  try {
    context.drawImage(canvas, 0, 0)
    drawn = drawnArea(context.getImageData(0, 0, width, height).data, width, height)
  } catch {
    return "canvas can't be read (it holds a picture from another address)"
  }
  if (!drawn) return 'canvas is blank'
  const shown = canvas.getBoundingClientRect().width
  const scale = shown ? width / shown : devicePixelRatio
  return `canvas drawn on within ${rectText({ x: drawn.x / scale, y: drawn.y / scale, width: drawn.width / scale, height: drawn.height / scale })} of it`
}

const measure: Measure<Element> = {
  box(el) {
    const own = el.getBoundingClientRect()
    return { seen: visibleRect(el), empty: !own.width || !own.height }
  },
  style(el) {
    const style = getComputedStyle(el)
    return (property) => style.getPropertyValue(property)
  },
  note: (el) => (el instanceof HTMLCanvasElement ? canvasNote(el) : null),
}

const indent = (lines: string[]) => lines.map((l) => `    ${l}`)

function styleReport(name: string) {
  const styles = usePluginStyles()
  const sheets = styles.sheetsOf(name)
  const tokens = Object.entries(styles.tokensOf(name))
  const lines: string[] = []
  let problem = false
  if (sheets.length) {
    const selectors = sheets.flatMap((s) => (s.sheet ? selectorsIn(s.sheet.cssRules) : []))
    const { unknown, unmatched } = checkSelectors(selectors, (q) => !!document.querySelector(q))
    lines.push(`Stylesheets: ${sheets.length}, with ${count(selectors.length, 'selector')}`)
    if (!selectors.length) lines.push('  No rule in them could be read: check the CSS for a syntax error.')
    if (unknown.length) {
      problem = true
      lines.push(`  Error: there's no part called ${unknown.map((n) => `"${n}"`).join(', ')}, so rules naming it match nothing. The parts are in tinkr-parts.md.`)
    }
    if (unmatched.length) {
      lines.push('  Note: these match nothing right now. That is fine for something only sometimes there (a menu; the Send button while a reply, like yours, is running):')
      lines.push(...indent(unmatched.slice(0, MAX_UNMATCHED)))
      if (unmatched.length > MAX_UNMATCHED) lines.push(`    … and ${unmatched.length - MAX_UNMATCHED} more`)
    }
  }
  if (tokens.length) lines.push(`Token overrides: ${tokens.map(([k, v]) => `${k}: ${cleanValue(v)}`).join('; ')}`)
  return { lines, problem }
}

function overlayLines(overlay: OverlayState, number: number, detail: boolean) {
  const { area } = overlay
  const where = area ? `at ${rectText(area)} in the window` : 'not on screen now'
  const lines = [`  ${number}. over ${targetText(overlay.over)}${overlay.clip ? '' : ' (not clipped to it)'}: ${where}; onDidChange listeners: ${overlay.changeListeners}`]
  lines.push(...indent(overlay.frames.length ? overlay.frames.map(framesText) : ['no onFrame listener']))
  if (overlay.grabs) lines.push(`    holding ${count(overlay.grabs, 'grabbed word')} (the real ones are hidden, with copies in the overlay)`)
  const contents = Array.from(overlay.el.children)
  if (!detail) {
    for (const canvas of overlay.el.querySelectorAll('canvas')) lines.push(`    ${canvasNote(canvas)}`)
    // The copies of grabbed words are Tinkr's, and are counted above.
    const own = contents.some((el) => !(el instanceof HTMLCanvasElement) && !el.hasAttribute('data-tk-grab'))
    if (own) lines.push('    it has elements of its own (inspect_ui with the plugin name lists them)')
  } else if (contents.length) {
    lines.push("    contents, positions in the overlay's coordinates:")
    const options = { origin: area ?? undefined, budget: CONTENT_BUDGET, parent: measure.style(overlay.el) }
    lines.push(...indent(describeTree(contents, measure, options)))
  } else lines.push('    nothing in it (no canvas, no elements)')
  return lines
}

function modificationReport(name: string) {
  const changes = uiHost().modifications.of(name)
  if (!changes.length) return []
  return [`Elements changed with ui.modify: ${changes.length}`, ...changes.map((c, i) => `  ${i + 1}. ${modificationText(c)}`)]
}

function slotReport(name: string, detail: boolean) {
  const entries = useUiSlots().entries.filter((e) => e.plugin === name)
  if (!entries.length) return []
  const lines = [`Slots: ${entries.map((e) => e.slot).join(', ')}`]
  const holders = [...document.querySelectorAll(`[data-tk-slot=${JSON.stringify(name)}]`)]
  if (!holders.some((el) => Array.from(el.children).some((c) => visibleRect(c)))) {
    lines.push('  Nothing of it is on screen now (its panel may be hidden, or the content has no size).')
  }
  if (detail && holders.length) {
    const around = holders[0].parentElement
    const options = { budget: CONTENT_BUDGET, parent: around ? measure.style(around) : undefined }
    lines.push('  Contents, positions in window coordinates:', ...indent(describeTree(holders, measure, options)))
  }
  return lines
}

export const livePage: PageView = {
  plugin(name, detail) {
    const styles = styleReport(name)
    const overlays = uiHost().overlaysOf(name)
    return {
      lines: [
        ...styles.lines,
        ...(overlays.length ? [`Overlays: ${overlays.length}`, ...overlays.flatMap((o, i) => overlayLines(o, i + 1, detail))] : []),
        ...modificationReport(name),
        ...slotReport(name, detail),
      ],
      problem: styles.problem || overlays.some((o) => o.frames.some((f) => f.stopped)),
    }
  },

  window({ part, panel }) {
    if (part !== undefined || panel !== undefined) {
      // parseTarget checks the name, whatever Claude sent.
      const target = (panel === undefined ? part : { part: part ?? 'panel', panel }) as Target
      const found = findElements(parseTarget(target), document)
      if (!found.length) return [`There's no ${targetText(target)} in the window right now.`]
      return [
        `Inside ${targetText(target)}. Positions are the visible area in window coordinates: left,top width×height.`,
        "Class names (.like-this) are internal and change without notice: don't style or look things up by them. Text is never included.",
        ...describeTree(found, measure, { budget: PART_BUDGET }),
      ]
    }
    const root = document.documentElement
    const scheme = root.getAttribute('data-tk-scheme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
    const drawing = uiHost().overlayPlugins()
    const changing = uiHost().modifications.plugins()
    return [
      `Window ${window.innerWidth}×${window.innerHeight} CSS pixels, display scale ${devicePixelRatio}, ${scheme} colors, data-tk-activity="${root.getAttribute('data-tk-activity') ?? 'idle'}".`,
      ...(usePlugins().safeMode ? ['Safe mode is on, so plugins in the folder are off.'] : []),
      'Named parts on screen (visible area: left,top width×height):',
      ...describeParts(Object.keys(PARTS), (part) => findElements(parseTarget(part as Target), document), measure),
      ...(drawing.length ? [`Plugins with an overlay: ${drawing.join(', ')} (pass \`name\` to look at one)`] : []),
      ...(changing.length ? [`Plugins changing elements: ${changing.join(', ')}`] : []),
    ]
  },
}
