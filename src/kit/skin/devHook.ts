// Dev only: `window.__tinkrSkins`, to try skins in the running app before themes can carry them
// (3.1.0 step 3). main.ts installs it behind `import.meta.env.DEV`, like `window.__tinkr`.
//
//   __tinkrSkins.apply('orrery')            Orrery's ring and horizon, and its colours
//   __tinkrSkins.apply('late-stop')         a broken variant (examples/themes/orrery/broken/README.md)
//   __tinkrSkins.stop()                     a synthetic Stop button (no reply needed), checked for real
//   __tinkrSkins.status() / .check()        what each skinned instance is drawn with, and its problems
//   __tinkrSkins.engine()                   @scope support, and whether inline !important wins in the top layer
//   __tinkrSkins.bench(200)                 the §5 budgets in this engine (a Markdown table)
//   __tinkrSkins.reset()                    back to Tinkr's look

import { createApp, h } from 'vue'
import { createBinder } from '../model/bundle'
import { runBench, benchTable, type BenchRow } from './bench'
import { hasCssScope } from './css'
import { hostSkin, liveHosts, type SkinHost } from './host'
import { orreryTokens, orreryVariant, ORRERY_VARIANTS, type OrreryVariantName } from './orrery'
import { skinRegistry } from './registry'
import { stopVM } from './targets/stop'
import './targets'

const PREFIX = '/examples/themes/orrery/'
const raw = import.meta.glob('/examples/themes/orrery/**/*.{html,css,json}', { query: '?raw', import: 'default', eager: true }) as Record<string, string>
const files = Object.fromEntries(Object.entries(raw).map(([path, text]) => [path.slice(PREFIX.length), text]))

let applied: (() => void)[] = []
let tokens: HTMLStyleElement | null = null
let synthetic: { host: SkinHost; abort: AbortController; box: HTMLElement } | null = null

function reset() {
  for (const off of applied.splice(0)) off()
  skinRegistry.setTheme({})
  skinRegistry.forgive()
  tokens?.remove()
  tokens = null
  stop(null)
}

function apply(name: OrreryVariantName = 'orrery', options: { colors?: boolean } = {}) {
  reset()
  try {
    const variant = orreryVariant(skinRegistry, name, files)
    applied = variant.skins.map((s) => skinRegistry.register(s))
    skinRegistry.setTheme(variant.choose)
  } catch (e) {
    return { applied: null, refused: e instanceof Error ? e.message : String(e) }
  }
  if (options.colors !== false) {
    tokens = document.createElement('style')
    tokens.setAttribute('data-tk-skins-dev', '')
    tokens.textContent = `:root { ${Object.entries(orreryTokens(files)).map(([k, v]) => `--tk-${k}: ${v} !important;`).join(' ')} }`
    document.head.append(tokens)
  }
  return { applied: name, refused: null }
}

/** A Stop button in the bottom right corner, drawn with whatever skin tk-stop has now; `null` removes it. */
function stop(variant?: OrreryVariantName | null) {
  if (synthetic) {
    synthetic.abort.abort()
    synthetic.box.remove()
    synthetic = null
  }
  if (variant === null) return null
  if (variant) {
    const r = apply(variant, { colors: false })
    if (r.refused) return r
  }
  const box = document.createElement('div')
  box.style.cssText = 'position: fixed; right: 24px; bottom: 96px; z-index: 50; padding: 8px; background: var(--tk-surface); border: 1px dashed var(--tk-border); border-radius: 8px'
  box.setAttribute('data-tk-skins-dev', 'stop')
  document.body.append(box)
  const abort = new AbortController()
  const vm = stopVM({ hint: 'Stop (synthetic: dev hook)', quiet: false }, () => console.info('[skins] synthetic Stop pressed'))
  const host = hostSkin({ registry: skinRegistry, target: 'tk-stop', vm: () => vm, binder: createBinder(), at: box, signal: abort.signal, scoped: true })
  box.append(host.el)
  synthetic = { host, abort, box }
  return new Promise((done) => setTimeout(() => done({ skin: host.skin, fallback: host.fallback, armed: host.armed }), 100))
}

function status() {
  return [...liveHosts].map(({ target, host }) => ({ target, skin: host.skin, fallback: host.fallback?.check ?? null, armed: host.armed }))
}

function check() {
  return [...liveHosts].map(({ target, host }) => ({ target, skin: host.skin, problems: host.check() }))
}

/**
 * The top-layer question (§3.2 step 3): can page CSS hide a modal <dialog> whose own style says
 * `display: block !important`? Each property is tried against both a layered and an unlayered
 * `!important` rule aimed at the dialog.
 */
function topLayerProbe() {
  const css = document.createElement('style')
  css.textContent = '@layer probe { dialog.tk-probe { display: none !important; visibility: hidden !important; opacity: 0 !important; } } dialog.tk-probe { display: none !important; visibility: hidden !important; opacity: 0 !important; }'
  document.head.append(css)
  const d = document.createElement('dialog')
  d.className = 'tk-probe'
  d.setAttribute('style', 'display: block !important; visibility: visible !important; opacity: 1 !important')
  document.body.append(d)
  let modal = false
  try {
    d.showModal()
    modal = d.matches(':modal')
  } catch {
    // No showModal: an old engine.
  }
  const s = getComputedStyle(d)
  const result = { modal, display: s.display, visibility: s.visibility, opacity: s.opacity, inlineImportantWins: s.display !== 'none' && s.visibility === 'visible' && s.opacity === '1' }
  d.close?.()
  d.remove()
  css.remove()
  return result
}

function engine() {
  return { userAgent: navigator.userAgent, cssScope: hasCssScope(), topLayer: topLayerProbe() }
}

/** 500 IconButtons mounted with Vue (the chat list's scale), `runs` times: the §6.2 gate. */
async function iconButtonRows(runs = 10): Promise<BenchRow[]> {
  const { default: IconButton } = await import('../../components/IconButton.vue')
  const samples: number[] = []
  for (let r = 0; r < runs; r++) {
    const el = document.createElement('div')
    document.body.append(el)
    const t = performance.now()
    const app = createApp({ render: () => Array.from({ length: 500 }, (_, i) => h(IconButton, { icon: 'search', label: `Button ${i}` })) })
    app.mount(el)
    samples.push(performance.now() - t)
    app.unmount()
    el.remove()
  }
  samples.sort((a, b) => a - b)
  const p = (q: number) => samples[Math.min(samples.length - 1, Math.floor(q * samples.length))]!
  return [{ op: 'mount 500 IconButtons (Vue)', budget: 15, n: runs, p50: p(0.5), p95: p(0.95), max: samples[samples.length - 1]!, ok: p(0.95) <= 15 }]
}

async function bench(n = 200) {
  const extra = await iconButtonRows()
  const rows = runBench(files, { n, extra: () => extra })
  console.table(rows)
  return benchTable(rows)
}

export function installSkinsHook() {
  Object.assign(window, {
    __tinkrSkins: {
      variants: () => [...ORRERY_VARIANTS],
      apply,
      reset,
      stop,
      status,
      check,
      engine,
      bench,
      timings: () => skinRegistry.timings.stats(),
      registry: skinRegistry,
    },
  })
}
