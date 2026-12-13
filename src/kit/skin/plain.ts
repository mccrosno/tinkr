// The last two steps for a protected card that fails its checks even in Tinkr's own look
// (docs/design/skins-3.1.0.md §3.2, "Arming", steps 2 and 3). Then the cause isn't a skin: a
// theme's or plugin's CSS hides, shrinks or covers it, or something is drawn over it.
//
//  2. The plain look: while the card waits, the theme's stylesheet and every plugin stylesheet
//     are switched off (`media="not all"`, so nothing is removed and they come back exactly as
//     they were). Tokens stay, so the colours are still the theme's. Held by count: it ends when
//     the last card that asked for it is answered. Skins' stylesheets stay: they only reach
//     their own elements, and switching them off left skins' markup without its layout (a
//     skinned chat that no longer scrolled, found in the app). A skin drawing over the card is
//     what step 3 is for. Plugins' own elements (what `ui.mount` added, and the overlay layer)
//     are hidden while it lasts: without their stylesheets they lose their layout, and in the
//     app an unstyled usage strip grew over the whole chat and covered the card itself.
//  3. If even that fails (an overlay drawn by code, say), the card is drawn again in a modal
//     <dialog> in the browser's top layer, which no z-index can cover. Its attribute name is
//     random per session, so no stylesheet can be written against it, and its look is inline.

import { PLUGIN_STYLE } from '../../ui/styleSheets'

/** The stylesheets the plain look switches off: the theme's and plugins'. */
const LAYERED = `style#tk-theme-css, style[${PLUGIN_STYLE}]`

/** Plugins' own elements, hidden while the plain look lasts (the same set `ui/changes.ts` calls ours). */
const PLUGIN_UI = '[data-tk-overlay], [data-tk-slot]'

let holders = 0
const switchedOff = new Map<HTMLStyleElement, string | null>()
let hideUi: HTMLStyleElement | null = null

export interface PlainLook {
  /** Which theme and plugins' styles were switched off, for the Console line and the notice. */
  readonly whose: string[]
  release(): void
}

/** Switch to the plain look until `release` (counted: the last release brings the styles back). */
export function holdPlainLook(doc: Document = document): PlainLook {
  holders++
  const whose = new Set<string>()
  for (const el of doc.querySelectorAll<HTMLStyleElement>(LAYERED)) {
    if (el.id === 'tk-theme-css') whose.add('the theme')
    const plugin = el.getAttribute(PLUGIN_STYLE)
    if (plugin) whose.add(`plugin ${plugin}`)
    if (switchedOff.has(el)) continue
    switchedOff.set(el, el.getAttribute('media'))
    el.setAttribute('media', 'not all')
  }
  for (const el of doc.querySelectorAll<HTMLElement>(PLUGIN_UI)) {
    const plugin = el.dataset.tkSlot ?? el.dataset.tkOverlay
    if (plugin && plugin !== 'layer') whose.add(`plugin ${plugin}`)
  }
  if (!hideUi) {
    hideUi = doc.createElement('style')
    hideUi.setAttribute('data-tk-plain-look', '')
    hideUi.textContent = `${PLUGIN_UI} { display: none !important; }`
    doc.head.append(hideUi)
  }
  let held = true
  return {
    whose: [...whose],
    release() {
      if (!held) return
      held = false
      holders--
      if (holders > 0) return
      for (const [el, media] of switchedOff) {
        if (media === null) el.removeAttribute('media')
        else el.setAttribute('media', media)
      }
      switchedOff.clear()
      hideUi?.remove()
      hideUi = null
    },
  }
}

/** Whether the plain look is on now (for tests and the dev hook). */
export const plainLookHeld = () => holders > 0

/** A name no stylesheet can know in advance: `data-tk-guard-<random>`. */
const GUARD_ATTR = `data-tk-guard-${Math.random().toString(36).slice(2, 10)}`

/** Inline styles the dialog keeps whatever the page's CSS says (inline !important wins over author rules). */
const DIALOG_STYLE: Record<string, string> = {
  display: 'block',
  visibility: 'visible',
  opacity: '1',
  filter: 'none',
  transform: 'none',
  'clip-path': 'none',
  'pointer-events': 'auto',
  position: 'fixed',
  inset: '0',
  margin: 'auto',
  'max-width': 'min(640px, 92vw)',
  'max-height': '86vh',
  overflow: 'auto',
  padding: '16px',
  border: '1px solid var(--tk-border, #888)',
  'border-radius': '10px',
  background: 'var(--tk-surface, #1e1e1e)',
  color: 'var(--tk-text, #eee)',
  'font-size': '13px',
}

let shared: { el: HTMLDialogElement; sections: { title: string; body: HTMLElement }[] } | null = null

export interface GuardDialog {
  /** Where to draw the card. */
  readonly body: HTMLElement
  readonly el: HTMLDialogElement
  close(): void
}

/**
 * A modal dialog in the top layer for a card that can't be shown safely in the page. Every
 * card that needs one shares it, each in a section of its own (two modal dialogs would cover
 * each other, so the one underneath could never be used). `title` names the section; the
 * dialog is named by them all. Escape doesn't close it: the cards do, once answered.
 */
export function openGuardDialog(title: string, doc: Document = document): GuardDialog {
  if (!shared || shared.el.ownerDocument !== doc || !shared.el.isConnected) {
    const el = doc.createElement('dialog')
    el.setAttribute(GUARD_ATTR, '')
    el.setAttribute('data-tk-skins', 'off')
    for (const [prop, value] of Object.entries(DIALOG_STYLE)) el.style.setProperty(prop, value, 'important')
    const note = doc.createElement('p')
    note.textContent = 'Something on screen was covering this, so Tinkr shows it here.'
    note.style.setProperty('margin', '0 0 12px', 'important')
    note.style.setProperty('opacity', '0.8', 'important')
    el.append(note)
    el.addEventListener('cancel', (e) => e.preventDefault())
    doc.body.append(el)
    if (typeof el.showModal === 'function') {
      try {
        el.showModal()
      } catch {
        el.setAttribute('open', '')
      }
    } else el.setAttribute('open', '')
    shared = { el, sections: [] }
  }
  const box = shared
  const body = doc.createElement('section')
  body.setAttribute('aria-label', title)
  body.style.setProperty('display', 'block', 'important')
  body.style.setProperty('margin', '0 0 12px', 'important')
  box.el.append(body)
  box.sections.push({ title, body })
  const name = () => box.el.setAttribute('aria-label', [...new Set(box.sections.map((x) => x.title))].join(', '))
  name()
  let closed = false
  return {
    body,
    el: box.el,
    close() {
      if (closed) return
      closed = true
      body.remove()
      box.sections = box.sections.filter((x) => x.body !== body)
      if (box.sections.length) return name()
      if (typeof box.el.close === 'function' && box.el.open) box.el.close()
      box.el.remove()
      if (shared === box) shared = null
    },
  }
}
