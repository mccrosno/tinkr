// tk-markdown: Markdown drawn by the renderer replies use (chat/markdown.ts), so a panel's
// text looks and behaves like a reply's: code in the editor's colours, tables that sort by
// a heading, only data: pictures drawn (any other is a link to press), and HTML in the text
// shown as text.
//
// The one place in the kit that sets innerHTML, as `block.markdown` does for reply blocks:
// the renderer escapes all HTML in the text (markdown-it with `html: false`), so what is
// set is only markup the renderer itself made.
//
// Links: a reply's links are followed by the chat (into the editor, the Browser panel or
// the system's browser), and a component has no way to reach that. A link followed by the
// webview itself would replace Tinkr with the page. So links lose their `href` (nothing can
// navigate, even a middle click or a drag) and pressing one fires `link` with the address,
// for the consumer to open with its own API. The address is the link's tooltip.

import type { ComponentDefinition } from '../../../plugins/api'
import { componentMarkdownHtml } from '../../../chat/markdown'
import { highlighterReady, highlighterState } from '../../../chat/highlight'
import { sortByHeading } from '../../../chat/tables'

export const MARKDOWN_MAX_CHARS = 200_000
const COPIED_MS = 1500

/** `text` cut to `max` characters (0 or less: no limit beyond the hard one). */
export function capText(text: string, max: number, hard = MARKDOWN_MAX_CHARS): { shown: string; cut: boolean } {
  const limit = max > 0 ? Math.min(max, hard) : hard
  return text.length > limit ? { shown: text.slice(0, limit), cut: true } : { shown: text, cut: false }
}

/** Links that can't navigate: `href` becomes `data-href`, and the element stays reachable as a link. */
export function disarmLinks(root: Element) {
  for (const a of root.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href') ?? ''
    a.removeAttribute('href')
    a.setAttribute('data-href', href)
    a.setAttribute('role', 'link')
    a.setAttribute('tabindex', '0')
    if (!a.hasAttribute('title')) a.setAttribute('title', href)
  }
}

/** The languages of the code blocks drawn in `root`, as markdown-it names them (`language-ts`). */
export function codeLanguages(root: Element): string[] {
  const found = new Set<string>()
  for (const code of root.querySelectorAll('pre > code[class]')) {
    const m = /(?:^|\s)language-(\S+)/.exec(code.getAttribute('class') ?? '')
    if (m) found.add(m[1]!.toLowerCase())
  }
  return [...found]
}

const part = (piece: string) => `component.tk-markdown.${piece}`

export const markdown: ComponentDefinition = {
  name: 'markdown',
  version: '1.0.0',
  display: 'block',
  docs: 'Markdown drawn safely, as replies draw it (HTML stays text, only data: pictures). Links fire `link` with the address instead of navigating; long text is cut with a note.',
  props: {
    text: { type: 'string', default: '', description: 'The Markdown.' },
    maxChars: { type: 'number', default: 20_000, min: 1, max: MARKDOWN_MAX_CHARS, description: `Longer text is cut here, with a note (at most ${MARKDOWN_MAX_CHARS.toLocaleString('en-US')}).` },
    inline: { type: 'boolean', default: false, description: 'One line of text: emphasis, code and links, no paragraphs, lists or blocks.' },
  },
  events: ['link'],
  parts: { root: 'The text', body: 'The drawn Markdown', note: 'Says the text was cut' },
  tokens: {
    '--tk-markdown-link': 'Colour of links',
    '--tk-markdown-code-bg': 'Background of code',
    '--tk-markdown-gap': 'Space between paragraphs and blocks',
  },
  example: {
    text: '## Release notes\n\nThis build **speeds up** search and fixes `null` handling. See [the guide](https://example.com/guide).\n\n- Faster indexing\n- Smaller memory use\n\n| Step | Time |\n| --- | --- |\n| Parse | 12 ms |\n| Index | 40 ms |\n\n```ts\nconst hits = search(index, query)\n```',
  },
  css: `
.tk-md { --tkc-gap: var(--tk-markdown-gap, 0.6em); min-width: 0; color: var(--tk-text); font-size: calc(13px * var(--tk-text-scale)); line-height: 1.55; overflow-wrap: anywhere; user-select: text; }
.tk-md [hidden] { display: none; }
.tk-md-body > :first-child { margin-top: 0; }
.tk-md-body > :last-child { margin-bottom: 0; }
.tk-md-body :is(p, ul, ol, blockquote, .code-block, table, .math-block) { margin: var(--tkc-gap) 0; }
.tk-md-body :is(h1, h2, h3, h4, h5, h6) { margin: calc(var(--tkc-gap) * 1.6) 0 var(--tkc-gap); line-height: 1.3; }
.tk-md-body h1 { font-size: 1.45em; }
.tk-md-body h2 { font-size: 1.25em; }
.tk-md-body h3 { font-size: 1.1em; }
.tk-md-body :is(h4, h5, h6) { font-size: 1em; }
.tk-md-body :is(ul, ol) { padding-left: 1.4em; }
.tk-md-body li + li { margin-top: 0.2em; }
.tk-md-body hr { border: 0; border-top: 1px solid var(--tk-border); margin: calc(var(--tkc-gap) * 1.5) 0; }
.tk-md-body blockquote { padding-left: 12px; border-left: 3px solid var(--tk-border); color: var(--tk-text-muted); }
.tk-md-body a[data-href] { color: var(--tk-markdown-link, var(--tk-accent)); text-decoration: underline; text-underline-offset: 2px; cursor: pointer; }
.tk-md-body a[data-href]:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 1px; border-radius: var(--tk-radius-sm); }
.tk-md-body img { max-width: 100%; height: auto; }
.tk-md-body :not(pre) > code { padding: 1px 5px; border-radius: min(4px, var(--tk-radius-sm)); background: var(--tk-markdown-code-bg, var(--tk-code-bg, var(--tk-surface-2))); }
.tk-md-body .code-block { display: flex; flex-direction: column; min-width: 0; }
.tk-md-body .code-block pre { margin: 0; padding: 8px 10px; overflow: auto; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: var(--tk-markdown-code-bg, var(--tk-code-bg, var(--tk-surface-2))); line-height: 1.5; }
/* The copy button sits above the code, never over it. The Markdown preview button needs the chat. */
.tk-md-body .code-copy { align-self: flex-end; display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 22px; margin-bottom: 2px; padding: 0; border: 1px solid transparent; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); cursor: pointer; }
.tk-md-body .code-copy:hover { border-color: var(--tk-border); color: var(--tk-text); }
.tk-md-body .code-copy:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 1px; }
.tk-md-body .code-copy svg { width: 14px; height: 14px; fill: none; stroke: currentColor; stroke-width: 1.6; stroke-linecap: round; stroke-linejoin: round; pointer-events: none; }
.tk-md-body .code-copy .check, .tk-md-body .code-copy[data-copied] .copy { display: none; }
.tk-md-body .code-copy[data-copied] .check { display: block; }
.tk-md-body .code-preview { display: none; }
.tk-md-body table { display: block; width: fit-content; max-width: 100%; overflow-x: auto; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); border-spacing: 0; background: var(--tk-surface); }
.tk-md-body :is(th, td) { padding: 5px 10px; border-bottom: 1px solid var(--tk-border); text-align: left; overflow-wrap: normal; }
.tk-md-body tbody tr:last-child td { border-bottom: 0; }
.tk-md-body th { cursor: pointer; user-select: none; }
.tk-md-body th:hover { background: var(--tk-surface-2); }
.tk-md-body th[aria-sort='ascending']::after { content: ' \\2191'; color: var(--tk-accent); }
.tk-md-body th[aria-sort='descending']::after { content: ' \\2193'; color: var(--tk-accent); }
.tk-md-body .math-block { overflow-x: auto; overflow-y: hidden; }
.tk-md-note { margin-top: var(--tkc-gap); color: var(--tk-text-muted); font-size: calc(11.5px * var(--tk-text-scale)); font-style: italic; }
`,
  create(props, ctx) {
    const body = ctx.h('div.tk-md-body', { 'data-tk-part': part('body') })
    const note = ctx.h('div.tk-md-note', { 'data-tk-part': part('note'), hidden: true })
    const root = ctx.h('div.tk-md', { 'data-tk-part': part('root') }, body, note)
    /** What is drawn, so an update that changes nothing about it draws nothing. */
    let drawn = ''
    let copiedTimer: ReturnType<typeof setTimeout> | undefined
    ctx.onDispose(() => clearTimeout(copiedTimer))

    function draw(force = false) {
      const text = String(props.text ?? '')
      const max = Number(props.maxChars) || 0
      const inline = props.inline === true
      const key = `${inline ? 1 : 0}:${max}:${text}`
      if (key === drawn && !force) return
      drawn = key
      const { shown, cut } = capText(text, max)
      // Safe: the reply renderer escapes HTML in the text (see the top of this file).
      body.innerHTML = componentMarkdownHtml(shown, inline)
      disarmLinks(body)
      note.hidden = !cut
      note.textContent = cut ? `Showing the first ${shown.length.toLocaleString('en-US')} of ${text.length.toLocaleString('en-US')} characters.` : ''
      recolorWhenLoaded(key)
    }

    /** Code in a language whose parser is still loading is drawn plain; draw again once it's there. */
    function recolorWhenLoaded(key: string) {
      const waiting = codeLanguages(body).filter((l) => highlighterState(l) === 'loading')
      if (!waiting.length) return
      void Promise.all(waiting.map((l) => highlighterReady(l))).then((ready) => {
        if (ready.some(Boolean) && drawn === key && !ctx.signal.aborted) ctx.frame(() => drawn === key && draw(true))
      })
    }

    async function copy(button: HTMLButtonElement) {
      const code = button.parentElement?.querySelector(':scope > pre code')?.textContent
      if (code === null || code === undefined) return
      try {
        // Markdown ends a block with a line break, which pasting into a terminal would run.
        await navigator.clipboard.writeText(code.replace(/\n$/, ''))
      } catch {
        return
      }
      if (ctx.signal.aborted) return
      button.setAttribute('data-copied', '')
      button.setAttribute('aria-label', 'Copied')
      clearTimeout(copiedTimer)
      copiedTimer = setTimeout(() => {
        button.removeAttribute('data-copied')
        button.setAttribute('aria-label', 'Copy code')
      }, COPIED_MS)
    }

    function follow(a: Element) {
      ctx.emit('link', { href: a.getAttribute('data-href') ?? '', text: a.textContent ?? '' })
    }

    root.addEventListener('click', (e) => {
      const target = e.target as Element
      const link = target.closest('a[data-href]')
      if (link && body.contains(link)) {
        e.preventDefault()
        return follow(link)
      }
      const button = target.closest<HTMLButtonElement>('.code-copy')
      if (button && body.contains(button)) return void copy(button)
      const heading = target.closest<HTMLTableCellElement>('th')
      if (heading && body.contains(heading)) sortByHeading(heading)
    }, { signal: ctx.signal })
    root.addEventListener('keydown', (e: Event) => {
      const key = (e as KeyboardEvent).key
      if (key !== 'Enter' && key !== ' ') return
      const target = e.target as Element
      if (target.matches('a[data-href]') && key === 'Enter') {
        e.preventDefault()
        return follow(target)
      }
      if (target.matches('th') && body.contains(target)) {
        e.preventDefault()
        sortByHeading(target as HTMLTableCellElement)
      }
    }, { signal: ctx.signal })

    draw()
    return {
      el: root,
      update(next) {
        props = next
        draw()
      },
    }
  },
}
