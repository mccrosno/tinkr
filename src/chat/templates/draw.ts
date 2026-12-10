// Drawing a template's card: the box that asks before it has ever run, then its sandboxed
// frame, kept the height of its content and fed what the card around it knows.

import type { BuiltInContext } from '../blocks/nextCard'
import { el } from '../blocks/dom'
import { layoutFlow } from '../blocks/flowLayout'
import { scrollColors } from '../../app/pageView'
import { FRAME_LIMITS, frameGraph, readFrameMessage, templateDocument, themeCss, type FrameData, type FrameTheme } from './frame'
import { paramLines, paramValues, type TemplateManifest } from './manifest'

export interface CardTemplate {
  manifest: TemplateManifest
  /** card.json as it was read. */
  manifestText: string
  html: string
  fingerprint: string
  /** The plugin that ships it, which the user has already agreed to run. */
  plugin?: string
}

/** What drawing needs from the rest of the app, so it can be tried without it. */
export interface TemplateHost {
  allowed(template: CardTemplate): boolean
  /** The user allowed another version of this name before. */
  changed(template: CardTemplate): boolean
  allow(template: CardTemplate): void
  /** The user's saved defaults for this template. */
  defaults(name: string): unknown
  log(name: string, text: string): void
}

/** Frames kept running. Past this, the one seen longest ago is dropped until it's looked at again. */
const MAX_LIVE = 12
const live = new Set<{ seen: number; visible: boolean; drop(): void }>()
let clock = 0

function makeRoom() {
  while (live.size >= MAX_LIVE) {
    const idle = [...live].filter((f) => !f.visible).sort((a, b) => a.seen - b.seen)[0]
    if (!idle) return
    idle.drop()
  }
}

function approvalBox(template: CardTemplate, host: TemplateHost) {
  const { manifest } = template
  const source = el('pre', {}, el('code', {}, `card.json\n${template.manifestText.trim()}\n\ncard.html\n${template.html}`))
  source.hidden = true
  const allow = el('button', { type: 'button', class: 'tk-button primary' }, 'Allow')
  const look = el('button', { type: 'button', class: 'tk-button', 'aria-expanded': 'false' }, 'Source')
  allow.addEventListener('click', () => host.allow(template))
  look.addEventListener('click', () => {
    source.hidden = !source.hidden
    look.setAttribute('aria-expanded', String(!source.hidden))
  })
  return el(
    'div',
    { class: 'tkb-template-ask', role: 'group', 'aria-label': `Allow the ${manifest.name} card template?` },
    el('strong', {}, host.changed(template) ? `The "${manifest.name}" card template has changed` : `A new card template: "${manifest.name}"`),
    ...(manifest.description ? [el('p', { class: 'tkb-muted' }, `It says: ${manifest.description}`)] : []),
    el('p', { class: 'tkb-muted' }, 'It runs its own code in a sandbox that can’t reach your files, your chats or Tinkr. Allow it once you’re happy with it; a changed version asks again.'),
    el('div', { class: 'tkb-template-buttons' }, allow, look),
    source,
  )
}

/** The theme as the card has it now, skin and all, as plain values for the frame. */
function themeOf(element: HTMLElement, skin: string): FrameTheme {
  const computed = getComputedStyle(element)
  const tokens: Record<string, string> = {}
  for (let i = 0; i < computed.length; i++) {
    const name = computed[i]!
    if (name.startsWith('--tk-')) tokens[name] = computed.getPropertyValue(name).trim()
  }
  return { tokens, scroll: scrollColors(), skin }
}

/** The frame itself. Returns how to remove it. */
function runFrame(host: HTMLElement, template: CardTemplate, block: BuiltInContext, data: FrameData | null, written: Record<string, string>, app: TemplateHost) {
  const { manifest } = template
  const looks = () => block.frame?.get() ?? { skin: '', css: '', params: {}, muted: false }
  const params = () => paramValues(manifest, written, app.defaults(manifest.name), looks().params)

  const box = el('div', { class: 'tkb-template' })
  const note = el('div', { class: 'tkb-template-note tkb-muted', role: 'status' })
  note.hidden = true
  host.append(box, note)
  let height = manifest.height.min
  box.style.height = `${height}px`

  let frame: HTMLIFrameElement | null = null
  /** The card's `css:` goes into the page when it is built, so a change to it builds a new one. */
  let builtCss = ''
  const entry = { seen: 0, visible: false, drop: stop }

  const post = (message: Record<string, unknown>) => frame?.contentWindow?.postMessage({ tkPage: 'tk', ...message }, '*')

  function start() {
    if (frame) return
    makeRoom()
    const { skin, css, muted } = looks()
    const kept = block.state.get() as { v?: unknown; s?: unknown } | null
    builtCss = css
    frame = document.createElement('iframe')
    frame.setAttribute('sandbox', 'allow-scripts')
    frame.setAttribute('referrerpolicy', 'no-referrer')
    frame.title = block.title || manifest.title
    frame.srcdoc = templateDocument(
      template.html,
      // What was kept by another version of the template may not mean the same thing.
      { params: params(), data, state: kept && kept.v === manifest.version ? kept.s : null, muted, visible: entry.visible, max: manifest.height.max },
      themeOf(box, skin),
      css,
    )
    box.replaceChildren(frame)
    frame.addEventListener('mouseleave', () => block.hoverCard.hide())
    live.add(entry)
  }

  function stop() {
    frame?.remove()
    frame = null
    live.delete(entry)
  }

  /** Tell the page the card's looks or the theme changed. */
  function refresh() {
    if (!frame) return
    const { skin, css, muted } = looks()
    if (css !== builtCss) {
      stop()
      return start()
    }
    post({ type: 'change', params: params(), theme: { css: themeCss(themeOf(box, skin)), skin }, muted })
  }

  function heard(event: MessageEvent) {
    if (!frame || event.source !== frame.contentWindow) return
    const message = readFrameMessage(event.data)
    if (!message) return
    switch (message.type) {
      case 'height': {
        const next = Math.round(Math.min(manifest.height.max, Math.max(manifest.height.min, message.value)))
        if (Math.abs(next - height) < 4) return
        height = next
        box.style.height = `${height}px`
        return
      }
      case 'state':
        return block.state.set({ v: manifest.version, s: message.value })
      case 'tell':
        return block.tell(message.text)
      case 'data':
        return block.offerData(message.table)
      case 'hover': {
        const at = frame.getBoundingClientRect()
        const within = (v: number, size: number) => Math.min(size, Math.max(0, v))
        return block.hoverCard.show({ x: at.left + within(message.x, at.width), y: at.top + within(message.y, at.height) }, message.content)
      }
      case 'hide':
        return block.hoverCard.hide()
      case 'layout':
        try {
          const { flow, width } = frameGraph(message.graph)
          return post({ type: 'layout', id: message.id, result: layoutFlow(flow, width) })
        } catch (e) {
          return post({ type: 'layout', id: message.id, error: (e as Error).message })
        }
      case 'error':
        app.log(manifest.name, message.text)
        note.textContent = `The card's script reported: ${message.text}`
        note.hidden = false
        return
    }
  }
  window.addEventListener('message', heard)

  // Run when it's near the screen, and say when it isn't, so it can stop animating.
  const seen = new IntersectionObserver(
    (entries) => {
      const visible = entries.at(-1)!.isIntersecting
      if (visible) entry.seen = ++clock
      if (visible === entry.visible) return
      entry.visible = visible
      if (visible && !frame) start()
      else post({ type: 'change', visible })
    },
    { rootMargin: '300px' },
  )
  seen.observe(box)
  const forget = block.frame?.onChange(refresh)
  block.onThemeChange(refresh)

  return () => {
    seen.disconnect()
    forget?.()
    window.removeEventListener('message', heard)
    stop()
  }
}

export function drawTemplate(host: HTMLElement, template: CardTemplate, block: BuiltInContext, app: TemplateHost): () => void {
  const { manifest } = template
  if (!block.inside && block.looks?.length) {
    throw new Error(`A card template takes its own settings, not style lines. "skin:" and "css:" work too.`)
  }
  if (!app.allowed(template)) {
    host.append(approvalBox(template, app))
    return () => {}
  }
  if (!manifest.data) {
    const written = paramLines(block.source, manifest)
    // Throws for a line with the wrong kind of value, before anything is drawn.
    paramValues(manifest, written, undefined, undefined)
    return runFrame(host, template, block, null, written, app)
  }
  let stopped = false
  let stop = () => {}
  void block.data(manifest.params.map((p) => p.key)).then(
    (table) => {
      if (stopped) return
      try {
        paramValues(manifest, table.options, undefined, undefined)
        const data: FrameData = {
          columns: table.columns.map(({ name, type }) => ({ name, type })),
          rows: table.rows.slice(0, FRAME_LIMITS.dataRows),
        }
        block.offerData({ columns: data.columns.map((c) => c.name), rows: data.rows })
        stop = runFrame(host, template, block, data, table.options, app)
        if (table.rows.length > FRAME_LIMITS.dataRows) {
          host.append(el('div', { class: 'tkb-muted' }, `Only the first ${FRAME_LIMITS.dataRows} of ${table.rows.length} rows are given to the card.`))
        }
      } catch (e) {
        block.fail(e)
      }
    },
    (error) => block.fail(error),
  )
  return () => {
    stopped = true
    stop()
  }
}
