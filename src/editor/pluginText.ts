// What plugins draw on the text (`api.editor.registerDecorator`) and what they suggest while
// typing (`api.editor.registerCompletionSource`), as one CodeMirror extension per open file.
//
// The plugins' code is reached only through the entries in `source` (already made safe to
// call by the plugin host), so the editor never sees a throw from a plugin. The marks a
// plugin returns are checked here: a wrong position or a huge list is dropped, not drawn.

import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete'
import { EditorState, StateEffect, StateField, type Extension, type Range } from '@codemirror/state'
import { Decoration, EditorView, hoverTooltip, ViewPlugin, WidgetType, type DecorationSet, type ViewUpdate } from '@codemirror/view'
import type { CompletionOption, DecorateContext, HoverContext, TextMark } from '../plugins/api'
import type { CompleterEntry, DecoratorEntry, FoldLabelEntry, HoverEntry } from '../stores/editorExtras'
import { BUDGET, timed } from './budget'
import { cleanLabel, foldLabeler, type FoldLabeler } from './foldLabels'
import { hoveredName } from './hoverExpression'

/** The most marks drawn from one decorator call, and from all together. */
export const MAX_MARKS = 20_000
/** The most suggestions taken from one source. */
export const MAX_OPTIONS = 500

/** What the extension asks for: the plugins that apply to a file. */
export interface TextSource {
  decorators(path: string, language: string): readonly DecoratorEntry[]
  completers(path: string, language: string): readonly CompleterEntry[]
  foldLabels(path: string, language: string): readonly FoldLabelEntry[]
  /** Plugins' tooltips; a source without any (older callers, tests) can leave it out. */
  hovers?(path: string, language: string): readonly HoverEntry[]
}

/** How long a plugin has to answer a hover before the tooltip is given up on. */
export const HOVER_WAIT_MS = 1000

/** The text a hover answer shows, or null when it is empty or not an answer at all. */
export function hoverContent(result: unknown): { text: string; code: boolean; title: string | null } | null {
  const r = typeof result === 'string' ? { text: result } : result && typeof result === 'object' ? (result as { text?: unknown; code?: unknown; title?: unknown }) : null
  if (!r || typeof r.text !== 'string' || !r.text.trim()) return null
  const rest = r as { code?: unknown; title?: unknown }
  return { text: r.text.slice(0, 4000), code: rest.code === true, title: typeof rest.title === 'string' && rest.title.trim() ? rest.title.slice(0, 200) : null }
}

/** Ask the decorators again (a plugin said its marks changed). */
export const refreshText = StateEffect.define<null>()

const ATTRIBUTE = /^(data-[\w-]+|aria-[\w-]+|role|lang|title|style)$/

/** The attributes of a mark that a plugin may set: only the harmless ones. */
export function markAttributes(mark: Pick<TextMark, 'style' | 'title' | 'attributes'>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of Object.entries(mark.attributes ?? {})) {
    if (ATTRIBUTE.test(name) && typeof value === 'string') out[name] = value
  }
  if (typeof mark.style === 'string' && mark.style) out.style = mark.style
  if (typeof mark.title === 'string' && mark.title) out.title = mark.title
  return out
}

class PluginWidget extends WidgetType {
  constructor(
    private readonly make: () => HTMLElement,
    private readonly key: string | undefined,
  ) {
    super()
  }
  eq(other: PluginWidget) {
    return this.key !== undefined && this.key === other.key
  }
  toDOM() {
    try {
      const el = this.make()
      if (el instanceof HTMLElement) return el
    } catch {
      // fall through to an empty element
    }
    return document.createElement('span')
  }
  ignoreEvent() {
    return true
  }
}

/** The decoration for one mark, or null when it can't be drawn as given. */
export function decorationFor(mark: TextMark, docLength: number, newlineIn: (from: number, to: number) => boolean, scope: 'viewport' | 'document' = 'viewport'): Range<Decoration> | null {
  if (!mark || typeof mark !== 'object') return null
  const { from } = mark
  const to = mark.to ?? from
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 0 || to < from || to > docLength) return null
  const widget = mark.widget
  if (widget) {
    if (typeof widget.create !== 'function') return null
    const made = new PluginWidget(widget.create, typeof widget.key === 'string' ? widget.key : undefined)
    // What changes the lines (a replace across a line break, a block between lines) can't come from what is drawn for the lines on
    // screen: only from the whole-document kind, which the editor computes with the text.
    const whole = scope === 'document'
    const block = whole && widget.block === true
    if (widget.replace && to > from) {
      if (!whole && newlineIn(from, to)) return null
      return Decoration.replace({ widget: made, ...(block ? { block: true } : {}) }).range(from, to)
    }
    return Decoration.widget({ widget: made, side: widget.side === -1 ? -1 : 1, ...(block ? { block: true } : {}) }).range(from)
  }
  if (to === from) return null
  const attributes = markAttributes(mark)
  const className = typeof mark.className === 'string' ? mark.className : ''
  if (!className && !Object.keys(attributes).length) return null
  return Decoration.mark({ class: className || undefined, attributes }).range(from, to)
}

/** The stretches on screen, widened to whole lines and joined where they touch. */
function wholeLines(view: EditorView): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = []
  for (const r of view.visibleRanges) {
    const from = view.state.doc.lineAt(r.from).from
    const to = view.state.doc.lineAt(r.to).to
    const last = out.at(-1)
    if (last && from <= last.to + 1) last.to = Math.max(last.to, to)
    else out.push({ from, to })
  }
  return out
}

/** The marks of every decorator that applies, for the text on screen. */
export function collectMarks(state: EditorState, ranges: { from: number; to: number }[], entries: readonly DecoratorEntry[], path: string, language: string, scope: 'viewport' | 'document' = 'viewport', now?: () => number): DecorationSet {
  if (!entries.length || !ranges.length) return Decoration.none
  const doc = state.doc
  const context: DecorateContext = {
    path,
    language,
    ranges: ranges.map((r) => ({ ...r })),
    length: doc.length,
    text: (from, to) => doc.sliceString(Math.max(0, from), Math.min(doc.length, Math.max(from, to))),
    lineAt(pos) {
      const line = doc.lineAt(Math.max(0, Math.min(doc.length, pos)))
      return { number: line.number, from: line.from, to: line.to, text: line.text }
    },
  }
  const inside = (m: TextMark) => ranges.some((r) => m.from >= r.from && (m.to ?? m.from) <= r.to)
  const newlineIn = (from: number, to: number) => doc.sliceString(from, to).includes('\n')
  const out: Range<Decoration>[] = []
  for (const entry of entries) {
    let marks: unknown
    try {
      marks = timed(entry, BUDGET[scope], () => entry.decorate(context), [] as TextMark[], now)
    } catch {
      continue
    }
    if (!Array.isArray(marks)) continue
    for (const mark of marks.slice(0, MAX_MARKS) as TextMark[]) {
      if (out.length >= MAX_MARKS) break
      if (!mark || typeof mark.from !== 'number' || !inside(mark)) continue
      const made = decorationFor(mark, doc.length, newlineIn, scope)
      if (made) out.push(made)
    }
  }
  return Decoration.set(out, true)
}

/** Checks a source's answer and turns it into CodeMirror's. */
export function completionResult(response: unknown, pos: number): CompletionResult | null {
  if (!response || typeof response !== 'object') return null
  const r = response as { from?: unknown; to?: unknown; options?: unknown; validFor?: unknown }
  if (!Number.isInteger(r.from) || (r.from as number) < 0 || (r.from as number) > pos || !Array.isArray(r.options)) return null
  const options: Completion[] = []
  for (const o of r.options.slice(0, MAX_OPTIONS) as CompletionOption[]) {
    if (!o || typeof o.label !== 'string' || !o.label) continue
    options.push({
      label: o.label,
      ...(typeof o.detail === 'string' ? { detail: o.detail } : {}),
      ...(typeof o.info === 'string' ? { info: o.info } : {}),
      ...(typeof o.type === 'string' ? { type: o.type } : {}),
      ...(typeof o.apply === 'string' ? { apply: o.apply } : {}),
      ...(typeof o.boost === 'number' ? { boost: Math.max(-99, Math.min(99, o.boost)) } : {}),
    })
  }
  if (!options.length) return null
  let validFor: RegExp = /^[\w-]*$/
  if (typeof r.validFor === 'string') {
    try {
      validFor = new RegExp(r.validFor)
    } catch {
      // keep the default
    }
  }
  const to = Number.isInteger(r.to) && (r.to as number) >= (r.from as number) ? (r.to as number) : undefined
  return { from: r.from as number, ...(to === undefined ? {} : { to }), options, validFor }
}

/** The extension for one file: marks from decorators, and suggestions from sources. */
export function pluginText(at: { path: string }, source: TextSource, languageOf: (path: string) => string): Extension {
  const language = () => languageOf(at.path)

  const marks = ViewPlugin.fromClass(
    class {
      decorations: DecorationSet
      constructor(view: EditorView) {
        this.decorations = this.build(view)
      }
      update(u: ViewUpdate) {
        if (u.docChanged || u.viewportChanged || u.transactions.some((tr) => tr.effects.some((e) => e.is(refreshText)))) this.decorations = this.build(u.view)
      }
      build(view: EditorView) {
        const lang = language()
        const entries = source.decorators(at.path, lang).filter((e) => e.scope !== 'document')
        return collectMarks(view.state, wholeLines(view), entries, at.path, lang)
      }
    },
    { decorations: (v) => v.decorations },
  )

  // One function for each source for as long as it is registered: CodeMirror tells its active sources apart by identity,
  // and a new function on every call would throw away each answer and ask again.
  const made = new WeakMap<CompleterEntry, (ctx: CompletionContext) => Promise<CompletionResult | null>>()
  const sourceFor = (entry: CompleterEntry) => {
    let fn = made.get(entry)
    if (!fn) {
      fn = async (ctx) => {
        const line = ctx.state.doc.lineAt(ctx.pos)
        const response = await entry.complete({
          path: at.path,
          language: language(),
          pos: ctx.pos,
          explicit: ctx.explicit,
          line: { number: line.number, from: line.from, to: line.to, text: line.text },
          textBefore: line.text.slice(0, ctx.pos - line.from),
          text: (from, to) => ctx.state.doc.sliceString(Math.max(0, from), Math.min(ctx.state.doc.length, Math.max(from, to))),
        })
        return ctx.aborted ? null : completionResult(response, ctx.pos)
      }
      made.set(entry, fn)
    }
    return fn
  }
  const suggestions = EditorState.languageData.of(() => source.completers(at.path, language()).map((entry) => ({ autocomplete: sourceFor(entry) })))

  // The whole-document kind: a state field, so it may change the lines (multi-line replaces, block widgets). Computed on each edit and
  // when a plugin asks again, not on scroll.
  const wholeDocument = (state: EditorState) => {
    const lang = language()
    const entries = source.decorators(at.path, lang).filter((e) => e.scope === 'document')
    return collectMarks(state, [{ from: 0, to: state.doc.length }], entries, at.path, lang, 'document')
  }
  const documentMarks = StateField.define<DecorationSet>({
    create: wholeDocument,
    update: (value, tr) => (tr.docChanged || tr.effects.some((e) => e.is(refreshText)) ? wholeDocument(tr.state) : value),
    provide: (field) => EditorView.decorations.from(field),
  })

  // Names for folded blocks: the first plugin that has one wins.
  const labeler: FoldLabeler = (state, range, lines) => {
    const lang = language()
    const fold = {
      path: at.path,
      language: lang,
      from: range.from,
      to: range.to,
      lines,
      text: (from: number, to: number) => state.doc.sliceString(Math.max(0, from), Math.min(state.doc.length, Math.max(from, to))),
    }
    for (const entry of source.foldLabels(at.path, lang)) {
      const label = cleanLabel(timed(entry, BUDGET.fold, () => entry.label(fold), null))
      if (label) return label
    }
    return null
  }

  // Tooltips: each provider is asked once the pointer has rested, and a slow one is not waited for.
  const tooltips = hoverTooltip(
    async (view, pos) => {
      const entries = source.hovers?.(at.path, language()) ?? []
      if (!entries.length) return null
      const doc = view.state.doc
      const line = doc.lineAt(pos)
      const column = pos - line.from
      const name = hoveredName(line.text, column)
      const context: HoverContext = {
        path: at.path,
        language: language(),
        line: line.number,
        column: column + 1,
        word: name?.word ?? null,
        expression: name?.expression ?? null,
        text: (from, to) => doc.sliceString(Math.max(0, from), Math.min(doc.length, Math.max(from, to))),
      }
      const answers = await Promise.all(
        entries.map((entry) => Promise.race([entry.hover(context), new Promise<null>((resolve) => setTimeout(() => resolve(null), HOVER_WAIT_MS))]).catch(() => null)),
      )
      const shown = answers.map(hoverContent).filter((a): a is NonNullable<typeof a> => a !== null)
      if (!shown.length) return null
      return {
        pos: name ? line.from + name.wordFrom : pos,
        end: name ? line.from + name.wordTo : pos,
        above: true,
        create: () => {
          const box = document.createElement('div')
          box.className = 'tk-lsp-hover tk-plugin-hover'
          box.dataset.tkPart = 'editor.hover'
          for (const item of shown) {
            const part = document.createElement('div')
            if (item.title) {
              const title = document.createElement('strong')
              title.textContent = item.title
              part.append(title)
            }
            const body = document.createElement(item.code ? 'pre' : 'p')
            body.textContent = item.text
            part.append(body)
            box.append(part)
          }
          return { dom: box }
        },
      }
    },
    { hideOnChange: true },
  )

  return [marks, documentMarks, suggestions, foldLabeler.of(labeler), tooltips]
}
