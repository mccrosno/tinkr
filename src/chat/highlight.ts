// Colors for code blocks in replies, from the same parsers and the same token colors as the
// editor. Parsers load when a reply first needs one; until then the code is shown plain, and
// `highlightRevision` says when to draw it again.

import { shallowRef } from 'vue'
import { StreamLanguage, type Language } from '@codemirror/language'
import { highlightCode } from '@lezer/highlight'
import { StyleModule } from 'style-mod'
import { loadLanguage } from '../editor/languages'
import { highlight } from '../editor/theme'

/** Grows each time a parser finishes loading. */
export const highlightRevision = shallowRef(0)

/** Past this, a block stays plain: coloring it would stall a streaming reply. */
const MAX_CHARS = 20_000

type Parser = Language['parser']
type Load = () => Promise<Parser>

/** One of the editor's languages, by a file ending it knows. */
const editor = (ending: string): Load => async () => (await loadLanguage(`x.${ending}`))!.language.parser
/** Languages the editor has no grammar for, which replies often show. */
const clike = (name: 'csharp' | 'c' | 'cpp' | 'java'): Load => async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/clike'))[name]).parser
const sql: Load = async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/sql')).msSQL).parser
const shell: Load = async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/shell')).shell).parser
const powershell: Load = async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/powershell')).powerShell).parser
const xml: Load = async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/xml')).xml).parser
const toml: Load = async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/toml')).toml).parser
const diff: Load = async () => StreamLanguage.define((await import('@codemirror/legacy-modes/mode/diff')).diff).parser

const LANGUAGES: Record<string, Load> = {
  js: editor('js'), javascript: editor('js'), jsx: editor('jsx'), ts: editor('ts'), typescript: editor('ts'), tsx: editor('tsx'),
  json: editor('json'), css: editor('css'), html: editor('html'), vue: editor('vue'), md: editor('md'), markdown: editor('md'),
  py: editor('py'), python: editor('py'), rs: editor('rs'), rust: editor('rs'), yml: editor('yml'), yaml: editor('yaml'),
  cs: clike('csharp'), csharp: clike('csharp'), 'c#': clike('csharp'), c: clike('c'), cpp: clike('cpp'), 'c++': clike('cpp'), java: clike('java'),
  sql, tsql: sql, sh: shell, bash: shell, shell, powershell, ps1: powershell, pwsh: powershell,
  xml, svg: xml, csproj: xml, toml, diff, patch: diff,
}

const parsers = new Map<string, Parser | 'loading'>()
/** The parsers being loaded, so code drawn outside Vue can wait for one (`highlighterReady`). */
const loads = new Map<string, Promise<void>>()
let mounted = false

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

/** `code` as HTML with colored spans, or '' to leave it plain (Markdown-it's `highlight` shape). */
export function highlightHtml(code: string, language: string): string {
  const name = language.toLowerCase()
  if (!Object.hasOwn(LANGUAGES, name) || code.length > MAX_CHARS) return ''
  const parser = parsers.get(name)
  if (parser === undefined) {
    parsers.set(name, 'loading')
    const load = LANGUAGES[name]!().then(
      (loaded) => {
        parsers.set(name, loaded)
        highlightRevision.value++
      },
      () => {},
    )
    loads.set(name, load)
  }
  if (!parser || parser === 'loading') return ''
  // The style's classes are only in the page once an editor has opened; put them there.
  if (!mounted && highlight.module && typeof document !== 'undefined') StyleModule.mount(document, highlight.module)
  mounted = true
  let html = ''
  highlightCode(
    code,
    parser.parse(code),
    highlight,
    (text, classes) => (html += classes ? `<span class="${classes}">${escapeHtml(text)}</span>` : escapeHtml(text)),
    () => (html += '\n'),
  )
  return html
}

// ---- for components (src/kit), which draw with textContent and don't use Vue ----------

/** Whether code in `language` can be coloured now, is waiting for its parser, or never can be. */
export function highlighterState(language: string): 'ready' | 'loading' | 'none' {
  const name = language.toLowerCase()
  if (!Object.hasOwn(LANGUAGES, name)) return 'none'
  const parser = parsers.get(name)
  return parser && parser !== 'loading' ? 'ready' : 'loading'
}

/**
 * Start loading `language`'s parser if it isn't yet, and settle when it is there (true) or
 * can't be (false: no parser, or it failed to load).
 */
export async function highlighterReady(language: string): Promise<boolean> {
  const name = language.toLowerCase()
  if (!Object.hasOwn(LANGUAGES, name)) return false
  if (!parsers.has(name)) highlightHtml('', name)
  await loads.get(name)
  return highlighterState(name) === 'ready'
}

/**
 * The colouring `highlightHtml` gives, as pieces of text and their classes, so it can be
 * drawn with `textContent` instead of as HTML. `piece` gets each run of text on a line
 * (`classes` is '' for uncoloured text) and `lineBreak` each line break. False, with
 * nothing called, when the code stays plain: an unknown language, longer than replies
 * colour, or a parser still loading (see `highlighterReady`).
 */
export function highlightPieces(code: string, language: string, piece: (text: string, classes: string) => void, lineBreak: () => void): boolean {
  const name = language.toLowerCase()
  if (code.length > MAX_CHARS || highlighterState(name) !== 'ready') return false
  const parser = parsers.get(name) as Parser
  if (!mounted && highlight.module && typeof document !== 'undefined') StyleModule.mount(document, highlight.module)
  mounted = true
  highlightCode(code, parser.parse(code), highlight, piece, lineBreak)
  return true
}
