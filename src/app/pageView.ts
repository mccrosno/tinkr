// A small page Claude shows (ArtifactCard.vue): what is put around it, and the large view
// of it. The page stays sandboxed with no network, so Tinkr can't reach into it: a short
// script of Tinkr's reports its height and applies zoom by messages. The page could send
// the same messages itself, which can only resize, zoom or close its own view.
//
// The page sits in a frame inside a frame of Tinkr's. A content policy can't stop a page
// navigating itself, which would carry whatever it holds out in the address; the policy of
// the frame around it does, since that decides what may be loaded inside it. Neither covers
// WebRTC, so electron/src/effects.cjs takes it away from sandboxed frames. (A `preconnect`
// link still opens a connection.) The pure parts are tested in test/pageView.test.ts.

/** Inline scripts and styles, and pictures and fonts embedded as data: nothing else loads, in the page or in place of it. */
export const PAGE_POLICY = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data:"

export const PAGE_HEIGHTS = { min: 80, usual: 360, fit: 560, tall: 900 }
export const ZOOM = { min: 0.25, max: 4, step: 1.2 }

export const clampZoom = (z: number) => Math.min(ZOOM.max, Math.max(ZOOM.min, z))
/** The frame's height for what the page said it needs; the usual one until it says. */
export const pageHeight = (wanted: number, tall: boolean) =>
  wanted > 0 ? Math.round(Math.min(tall ? PAGE_HEIGHTS.tall : PAGE_HEIGHTS.fit, Math.max(PAGE_HEIGHTS.min, wanted))) : PAGE_HEIGHTS.usual

export interface ScrollColors {
  thumb: string
  hover: string
  /** The theme's color scheme. */
  scheme?: string
  /** The theme's `--tk-…` variables, for a page that wants to use them. */
  tokens?: Record<string, string>
}

// Colors come from the theme; anything that could end the style block is dropped.
const color = (c: string) => c.replace(/[^\w#(),.%/ -]/g, '')

export const scrollStyle = ({ thumb, hover }: ScrollColors) =>
  `<style>::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}` +
  `::-webkit-scrollbar-thumb{border:2px solid transparent;border-radius:min(999px,var(--tk-radius-control,999px));background:${color(thumb)} padding-box}` +
  `::-webkit-scrollbar-thumb:hover{background-color:${color(hover)}}</style>`

/** The theme's variables as declarations; anything that could end the rule is dropped. */
export const tokenDeclarations = (tokens: Record<string, string>) =>
  Object.entries(tokens)
    .filter(([name]) => /^--tk-[a-z0-9-]+$/i.test(name))
    .map(([name, value]) => `${name}:${value.replace(/[<>{};]/g, '')}`)
    .join(';')

// Only variables: nothing here changes how the page looks unless the page uses one.
const tokenStyle = ({ tokens }: ScrollColors) => (tokens ? `<style>:root{${tokenDeclarations(tokens)}}</style>` : '')

// Height is told once, on load: a page sized by the window would otherwise grow without end.
const MEASURE = `addEventListener('load',function(){var b=document.body,h=0;for(var e of b.children){var r=e.getBoundingClientRect();if(r.height)h=Math.max(h,r.bottom+scrollY)}h=h?h+parseFloat(getComputedStyle(b).marginBottom):b.scrollHeight;parent.postMessage({tkPage:'height',value:Math.ceil(h)},'*')})`

// Wrapped in a function of its own: top-level names here would be the page's globals, and a
// page script that declares `let set` or `const z` would fail with "already declared".
const ZOOMING = `(function(){var z=1;function set(v,px,py){var n=Math.min(${ZOOM.max},Math.max(${ZOOM.min},v));if(px==null){px=innerWidth/2;py=innerHeight/2}var k=n/z;var sx=(scrollX+px)*k-px,sy=(scrollY+py)*k-py;z=n;document.documentElement.style.zoom=z;scrollTo(sx,sy);parent.postMessage({tkPage:'zoom',value:z},'*')}
addEventListener('message',function(e){var d=e.source===parent&&e.data;if(!d)return;if(d.tkPage==='setZoom')set(d.value,d.x,d.y);else if(d.tkPage==='scrollBy')scrollBy(d.dx,d.dy)})
addEventListener('wheel',function(e){if(!e.ctrlKey)return;e.preventDefault();set(e.deltaY<0?z*${ZOOM.step}:z/${ZOOM.step},e.clientX,e.clientY)},{passive:false})
addEventListener('keydown',function(e){if(e.key==='Escape')parent.postMessage({tkPage:'close'},'*')})})()`

// Messages pass through the outer frame: the page's own to Tinkr, and Tinkr's to the page.
const RELAY = `var f=document.querySelector('iframe')
addEventListener('message',function(e){if(e.source===f.contentWindow){if(e.data&&typeof e.data.tkPage==='string')parent.postMessage(e.data,'*')}else if(e.source===parent)f.contentWindow.postMessage(e.data,'*')})`

const policy = `<meta http-equiv="Content-Security-Policy" content="${PAGE_POLICY}">`
const attribute = (text: string) => text.replace(/&/g, '&amp;').replace(/"/g, '&quot;')

/**
 * The document for the frame: Tinkr's outer page, holding the page itself. In both the
 * policy comes first, so the page can't loosen it; its own styles come after Tinkr's and win.
 */
export function pageDocument(html: string, colors: ScrollColors, large = false) {
  return sandboxDocument(`${tokenStyle(colors)}${scrollStyle(colors)}<script>${large ? ZOOMING : MEASURE}</script>${html}`, colors)
}

/** `page` under the policy, in a sandboxed frame of its own inside Tinkr's. Also used for card templates. */
export function sandboxDocument(page: string, colors: ScrollColors) {
  // The outer page takes the theme's color scheme: where a frame's differs from what
  // holds it, the browser paints a backing behind it.
  const scheme = colors.scheme === 'light' ? 'light' : 'dark'
  return (
    `${policy}<style>:root{color-scheme:${scheme}}html,body{margin:0;height:100%;overflow:hidden}iframe{display:block;width:100%;height:100%;border:0}</style>` +
    `<iframe sandbox="allow-scripts" referrerpolicy="no-referrer" srcdoc="${attribute(`${policy}${page}`)}"></iframe><script>${RELAY}</script>`
  )
}

/** The `--tk-…` variables an element has. */
export function themeTokens(element: Element) {
  const computed = getComputedStyle(element)
  const tokens: Record<string, string> = {}
  for (let i = 0; i < computed.length; i++) {
    const name = computed[i]!
    if (name.startsWith('--tk-')) tokens[name] = computed.getPropertyValue(name).trim()
  }
  return tokens
}

/** The theme's scroll bar colors and variables as plain values, since the frame can't see Tinkr's. */
export function scrollColors(): ScrollColors {
  const probe = document.body.appendChild(document.createElement('span'))
  const read = (name: string) => {
    probe.style.color = `var(${name})`
    return getComputedStyle(probe).color
  }
  const colors = { thumb: read('--tk-scrollbar-thumb'), hover: read('--tk-scrollbar-thumb-hover'), scheme: getComputedStyle(document.documentElement).colorScheme, tokens: themeTokens(document.documentElement) }
  probe.remove()
  return colors
}

/** Fill `el` with the page and zoom buttons. Returns what undoes it. */
export function mountPage(el: HTMLElement, html: string, title: string, close: () => void) {
  el.classList.add('tk-page-view')
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.setAttribute('referrerpolicy', 'no-referrer')
  frame.title = title
  frame.srcdoc = pageDocument(html, scrollColors(), true)
  const bar = document.createElement('div')
  bar.className = 'tk-page-zoom'
  let zoom = 1
  const button = (text: string, label: string, to: () => number) => {
    const b = bar.appendChild(document.createElement('button'))
    b.type = 'button'
    b.className = 'tk-icon-button'
    b.textContent = text
    b.title = label
    b.setAttribute('aria-label', label)
    b.onclick = () => frame.contentWindow?.postMessage({ tkPage: 'setZoom', value: clampZoom(to()) }, '*')
    return b
  }
  // The page swallows the wheel and drags, so "Move" lays a clear sheet over it: the wheel
  // then zooms where the pointer is and a drag scrolls the page, as with a picture.
  const sheet = document.createElement('div')
  sheet.className = 'tk-page-sheet'
  sheet.hidden = true
  const move = bar.appendChild(document.createElement('button'))
  move.type = 'button'
  move.className = 'tk-icon-button'
  move.innerHTML =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3v18M3 12h18M9 6l3-3 3 3M9 18l3 3 3-3M6 9l-3 3 3 3M18 9l3 3-3 3"/></svg>'
  move.setAttribute('aria-label', 'Move: drag to pan, scroll to zoom, instead of using the page')
  move.title = 'Move: drag to pan, scroll to zoom, instead of using the page'
  move.setAttribute('aria-pressed', 'false')
  move.onclick = () => {
    sheet.hidden = !sheet.hidden
    move.setAttribute('aria-pressed', String(!sheet.hidden))
    sheet.style.cursor = 'grab'
  }
  const tell = (m: object) => frame.contentWindow?.postMessage({ tkPage: '', ...m }, '*')
  sheet.addEventListener('wheel', (e) => {
    e.preventDefault()
    const box = sheet.getBoundingClientRect()
    const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0016))
    tell({ tkPage: 'setZoom', value: clampZoom(zoom * factor), x: e.clientX - box.left, y: e.clientY - box.top })
  }, { passive: false })
  let last: { x: number; y: number } | null = null
  sheet.addEventListener('pointerdown', (e) => {
    last = { x: e.clientX, y: e.clientY }
    sheet.setPointerCapture(e.pointerId)
    sheet.style.cursor = 'grabbing'
  })
  sheet.addEventListener('pointermove', (e) => {
    if (!last) return
    tell({ tkPage: 'scrollBy', dx: (last.x - e.clientX) / zoom, dy: (last.y - e.clientY) / zoom })
    last = { x: e.clientX, y: e.clientY }
  })
  const drop = () => {
    last = null
    sheet.style.cursor = 'grab'
  }
  sheet.addEventListener('pointerup', drop)
  sheet.addEventListener('pointercancel', drop)
  button('−', 'Zoom out', () => zoom / ZOOM.step)
  const level = button('100%', 'Actual size', () => 1)
  button('+', 'Zoom in', () => zoom * ZOOM.step)
  const heard = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow) return
    if (e.data?.tkPage === 'close') close()
    else if (e.data?.tkPage === 'zoom' && Number.isFinite(e.data.value)) {
      zoom = clampZoom(e.data.value)
      level.textContent = `${Math.round(zoom * 100)}%`
    }
  }
  window.addEventListener('message', heard)
  el.append(frame, sheet, bar)
  return () => {
    window.removeEventListener('message', heard)
    el.replaceChildren()
  }
}
