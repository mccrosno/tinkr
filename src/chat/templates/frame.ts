// The page a template runs in, and what it may say to Tinkr. The page is held as `show`
// pages are (pageView.ts): sandboxed, with no network, inside a frame of Tinkr's. All it can
// do is send messages, and each one is checked here for shape and size before it is used.
// The pure parts are tested in test/cardTemplates.test.ts.

import type { HoverContent } from '../../plugins/api'
import { sandboxDocument, type ScrollColors, scrollStyle } from '../../app/pageView'
import { FLOW_LIMITS, rankFlow, type Flow, type FlowLink, type FlowShape } from '../blocks/flowModel'
import type { ParamValues } from './manifest'

/** The theme as a template's page gets it. */
export interface FrameTheme {
  /** The `--tk-…` tokens as the card has them, a skin's included. */
  tokens: Record<string, string>
  scroll: ScrollColors
  skin: string
}

export interface FrameData {
  columns: { name: string; type: string }[]
  rows: unknown[][]
}

export interface FrameInit {
  params: ParamValues
  data: FrameData | null
  state: unknown
  muted: boolean
  visible: boolean
  /** The tallest the card can be: only past this does the page scroll. */
  max?: number
}

export const FRAME_LIMITS = { state: 50_000, tell: 2000, text: 200, rows: 12, tableColumns: 50, tableCells: 100_000, nodes: 200, links: 400, error: 500, dataRows: 5000 }

// The `tk` object. Plain old JavaScript in a string: it runs in the page, before the
// template's own markup.
const TK = `(function(init){
var listeners=[],waiting={},asked=0
function send(type,body){var m={tkPage:'tk',type:type};for(var k in body)m[k]=body[k];parent.postMessage(m,'*')}
function failed(e){send('error',{text:String(e&&e.message||e)})}
function random(seed){var s=String(seed),h=0x811c9dc5
for(var i=0;i<s.length;i++)h=Math.imul(h^s.charCodeAt(i),0x01000193)
var a=h>>>0
return function(){a=a+0x6D2B79F5|0;var t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
var tk=window.tk={
params:init.params,data:init.data,visible:init.visible,
on:function(name,fn){if(name==='change'&&typeof fn==='function')listeners.push(fn)},
state:{get:function(){return init.state},set:function(v){init.state=v;send('state',{value:v})}},
tell:function(text){send('tell',{text:String(text==null?'':text)})},
hover:{show:function(c){c=c||{};send('hover',{x:c.x,y:c.y,title:c.title,rows:c.rows})},hide:function(){send('hide',{})}},
offerData:function(table){send('data',{table:table})},
random:random,
diagram:{layout:function(graph){return new Promise(function(done,fail){var id=++asked;waiting[id]=[done,fail];send('layout',{id:id,graph:graph})})}}
}
var muted=init.muted,sounds=[],media=[]
var Audio0=window.AudioContext
if(Audio0){window.AudioContext=window.webkitAudioContext=function(o){var c=new Audio0(o),resume=c.resume.bind(c)
c.resume=function(){return muted?Promise.resolve():resume()}
sounds.push([c,resume]);if(muted)c.suspend()
return c}}
var play=HTMLMediaElement.prototype.play
HTMLMediaElement.prototype.play=function(){if(media.indexOf(this)<0)media.push(this);if(muted)this.muted=true;return play.call(this)}
function mute(v){if(v===muted)return;muted=v
sounds.forEach(function(s){if(v)s[0].suspend();else s[1]()})
media.concat([].slice.call(document.querySelectorAll('audio,video'))).forEach(function(m){m.muted=v})}
addEventListener('message',function(e){var m=e.data
if(e.source!==parent||!m||m.tkPage!=='tk')return
if(m.type==='layout'){var w=waiting[m.id];delete waiting[m.id];if(w){if(m.error)w[1](new Error(m.error));else w[0](m.result)}return}
if(m.type!=='change')return
if(m.params)tk.params=m.params
if(m.theme){var style=document.getElementById('tk-theme');if(style)style.textContent=m.theme.css;document.documentElement.dataset.tkSkin=m.theme.skin}
if(typeof m.visible==='boolean')tk.visible=m.visible
if(typeof m.muted==='boolean')mute(m.muted)
listeners.forEach(function(fn){try{fn({params:tk.params,visible:tk.visible,theme:!!m.theme})}catch(err){failed(err)}})})
// The browser's note that a resize was handled a frame late isn't the template failing.
addEventListener('error',function(e){if(String(e.message).indexOf('ResizeObserver loop')<0)failed(e.message||'something failed to load')})
addEventListener('unhandledrejection',function(e){failed(e.reason)})
var last=0
function measure(){var h=Math.ceil(document.body.getBoundingClientRect().height)
// A scroll bar while the frame is still growing would narrow the page, and a drawing that
// scales with its width would then settle one bar too short.
document.documentElement.style.overflowY=init.max&&h>init.max?'auto':'hidden'
if(Math.abs(h-last)<3)return;last=h;send('height',{value:h})}
addEventListener('DOMContentLoaded',function(){if(window.ResizeObserver)new ResizeObserver(measure).observe(document.body);measure()})
addEventListener('load',function(){measure();send('ready',{})})
})`

/** Text for inside a <style>: nothing in it may close the element. */
const inStyle = (css: string) => css.replace(/<\//g, '<\\/')
const tokenValue = (value: string) => value.replace(/[<>{};]/g, '')

/** The theme as a style sheet, replaced when the theme or the card's skin changes. */
export function themeCss(theme: Pick<FrameTheme, 'tokens' | 'scroll'>) {
  const tokens = Object.entries(theme.tokens)
    .filter(([name]) => /^--tk-[a-z0-9-]+$/i.test(name))
    .map(([name, value]) => `${name}:${tokenValue(value)}`)
    .join(';')
  const scheme = theme.scroll.scheme === 'light' ? 'light' : 'dark'
  return inStyle(`:root{color-scheme:${scheme};${tokens}}`)
}

// Tinkr's own button (base.css), so a template's `class="tk-button"` looks like the app's.
const BASE =
  `html{background:transparent;overflow-x:auto;overflow-y:hidden}body{margin:0;display:flow-root;color:var(--tk-text);font:13px/1.45 var(--tk-font)}` +
  `.tk-button{font:inherit;color:inherit;cursor:pointer;border:1px solid var(--tk-border);background:var(--tk-surface-2);border-radius:var(--tk-radius-control);min-height:var(--tk-control-height);padding:3px 14px}` +
  `.tk-button:hover:not(:disabled){border-color:var(--tk-text-muted)}.tk-button:disabled{opacity:.5;cursor:default}` +
  `.tk-button.primary{background:var(--tk-accent);border-color:var(--tk-accent);color:var(--tk-on-accent)}.tk-button.primary:hover:not(:disabled){background:var(--tk-accent-hover)}`

/**
 * The document for a template's frame. `css` is the card's own `css:` lines, put after the
 * template so they win.
 */
export function templateDocument(html: string, init: FrameInit, theme: FrameTheme, css = '') {
  // "<" can't be written inside the script, or data holding "</script>" would end it.
  const json = JSON.stringify(init).replace(/</g, '\\u003c')
  const skin = theme.skin.replace(/[^a-z0-9-]/gi, '')
  const page =
    `<!doctype html><html data-tk-skin="${skin}"><head><meta charset="utf-8">${scrollStyle(theme.scroll)}` +
    `<style id="tk-theme">${themeCss(theme)}</style><style>${BASE}</style><script>${TK}(${json})</script>${html}` +
    (css ? `<style>${inStyle(css)}</style>` : '')
  return sandboxDocument(page, theme.scroll)
}

export type FrameMessage =
  | { type: 'ready' }
  | { type: 'height'; value: number }
  | { type: 'state'; value: unknown }
  | { type: 'tell'; text: string }
  | { type: 'hover'; x: number; y: number; content: HoverContent }
  | { type: 'hide' }
  | { type: 'data'; table: { columns: string[]; rows: unknown[][] } }
  | { type: 'layout'; id: number; graph: unknown }
  | { type: 'error'; text: string }

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const finite = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)
const short = (v: unknown, max = FRAME_LIMITS.text) => (typeof v === 'string' || typeof v === 'number' ? String(v).slice(0, max) : '')
const cell = (v: unknown) => (v === null || finite(v) || typeof v === 'boolean' ? v : short(v, 2000))

/** The message as something safe to use, or null for anything else. */
export function readFrameMessage(data: unknown): FrameMessage | null {
  if (!isRecord(data) || data.tkPage !== 'tk') return null
  switch (data.type) {
    case 'ready':
    case 'hide':
      return { type: data.type }
    case 'height':
      return finite(data.value) && data.value >= 0 ? { type: 'height', value: data.value } : null
    case 'state': {
      let json: string | undefined
      try {
        json = JSON.stringify(data.value)
      } catch {
        return null
      }
      return json !== undefined && json.length <= FRAME_LIMITS.state ? { type: 'state', value: JSON.parse(json) } : null
    }
    case 'tell':
      return typeof data.text === 'string' ? { type: 'tell', text: data.text.slice(0, FRAME_LIMITS.tell) } : null
    case 'error':
      return { type: 'error', text: short(data.text, FRAME_LIMITS.error) }
    case 'hover': {
      if (!finite(data.x) || !finite(data.y) || !Array.isArray(data.rows)) return null
      const rows = data.rows.slice(0, FRAME_LIMITS.rows).flatMap((row) => {
        if (!isRecord(row)) return []
        const color = short(row.color, 60)
        const value = row.value === undefined ? undefined : short(row.value)
        return [{ label: short(row.label), ...(value === undefined ? {} : { value }), ...(color ? { color } : {}) }]
      })
      const title = short(data.title)
      return { type: 'hover', x: data.x, y: data.y, content: { ...(title ? { title } : {}), rows } }
    }
    case 'data': {
      const table = data.table
      if (!isRecord(table) || !Array.isArray(table.columns) || !Array.isArray(table.rows)) return null
      const columns = table.columns.map((c) => short(isRecord(c) ? c.name : c))
      if (!columns.length || columns.length > FRAME_LIMITS.tableColumns || table.rows.length * columns.length > FRAME_LIMITS.tableCells) return null
      const rows = table.rows.flatMap((row) => (Array.isArray(row) ? [columns.map((_, i) => cell(row[i] ?? null))] : []))
      return { type: 'data', table: { columns, rows } }
    }
    case 'layout':
      return finite(data.id) ? { type: 'layout', id: data.id, graph: data.graph } : null
    default:
      return null
  }
}

/** A template's graph for the diagram layout: { links: [{ from, to, label? }], nodes?, direction?, shapes? }. */
export function frameGraph(graph: unknown): { flow: Flow; width: number } {
  if (!isRecord(graph)) throw new Error('a graph is { links: [{ from, to, label }] }')
  const listed = Array.isArray(graph.links) ? graph.links : []
  const nodes = Array.isArray(graph.nodes) ? graph.nodes : []
  if (listed.length > FRAME_LIMITS.links || nodes.length > FRAME_LIMITS.nodes) throw new Error('that graph is too big')
  const names = new Set<string>()
  for (const node of nodes) if (short(node)) names.add(short(node))
  const links: FlowLink[] = []
  for (const link of listed) {
    const from = isRecord(link) ? short(link.from) : ''
    const to = isRecord(link) ? short(link.to) : ''
    if (!from || !to) throw new Error('every link needs a "from" and a "to"')
    names.add(from).add(to)
    const label = short((link as Record<string, unknown>).label, FLOW_LIMITS.label)
    if (from !== to && !links.some((l) => l.from === from && l.to === to)) links.push({ from, to, ...(label ? { label } : {}) })
  }
  if (!names.size) throw new Error('there are no boxes')
  if (names.size > FLOW_LIMITS.boxes) throw new Error(`a diagram takes at most ${FLOW_LIMITS.boxes} boxes`)
  const shapes = new Map<string, FlowShape>()
  if (isRecord(graph.shapes)) {
    for (const [name, shape] of Object.entries(graph.shapes)) {
      if (names.has(name) && (shape === 'box' || shape === 'start' || shape === 'end' || shape === 'decision')) shapes.set(name, shape)
    }
  }
  const width = finite(graph.width) ? Math.min(2000, Math.max(200, graph.width)) : 600
  return { flow: rankFlow(names, links, graph.direction === 'right' ? 'right' : 'down', shapes, []), width }
}
