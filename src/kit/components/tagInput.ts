// tk-tag-input: a list of tags as chips, and a field with suggestions to add more. It is
// built from other components through the registry (`ctx.use('tk-chip')` and
// `ctx.use('tk-combobox')`), exactly as a plugin's composite would be; if either is
// missing, its placeholder shows and nothing here treats that specially.
//
// Its parts talk to it through their bubbling DOM events (`tk-remove` from a chip,
// `tk-input` and `tk-select` from the field), caught by one listener per event type on the
// root and stopped there, so a consumer listening further up hears only the tag input's own
// `tk-change` (the tags), never its parts' events of the same names.
//
// Tags are added by typing or pasting a separator, by Enter with text in the field, or by
// picking a suggestion; leaving the field keeps half-typed text rather than adding it.
// Backspace in the empty field removes the last tag. A change to the `tags` prop only adds,
// moves or removes the chips that differ.

import type { ComponentDefinition, ComponentHandle } from '../../plugins/api'
import { normalizeItems, type Item } from './combobox'

/** Strings (and numbers) only, each as given; empty ones are dropped. */
export function normalizeTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return []
  const out: string[] = []
  for (const v of raw) {
    if (typeof v === 'string' && v !== '') out.push(v)
    else if (typeof v === 'number' && Number.isFinite(v)) out.push(String(v))
  }
  return out
}

export const sameTags = (a: string[], b: string[]) => a.length === b.length && a.every((t, i) => t === b[i])

/**
 * Typed text cut at the separators: the finished pieces (trimmed, empty ones dropped) and
 * the unfinished rest after the last separator.
 */
export function splitTags(typed: string, separators: string): { done: string[]; rest: string } {
  if (!separators) return { done: [], rest: typed }
  const done: string[] = []
  let current = ''
  for (const ch of typed) {
    if (separators.includes(ch)) {
      const piece = current.trim()
      if (piece) done.push(piece)
      current = ''
    } else current += ch
  }
  return { done, rest: current }
}

export interface TagRules {
  tags: string[]
  suggestions: Item[]
  allowNew: boolean
  duplicates: boolean
  /** 0 is no limit. */
  max: number
}

/**
 * The tag typed text would add, or null if it can't be added. Text naming a suggestion
 * (its value, or its label or value in any case) adds that suggestion's value.
 */
export function resolveTag(typed: string, rules: TagRules): string | null {
  const t = typed.trim()
  if (!t) return null
  if (rules.max > 0 && rules.tags.length >= rules.max) return null
  const low = t.toLowerCase()
  const hit = rules.suggestions.find((s) => s.value === t) ?? rules.suggestions.find((s) => s.value.toLowerCase() === low || s.label.toLowerCase() === low)
  let tag = t
  if (hit) tag = hit.value
  else if (!rules.allowNew) return null
  if (!rules.duplicates && rules.tags.includes(tag)) return null
  return tag
}

interface Chip {
  tag: string
  handle: ComponentHandle
}

/** Inner events that must not reach the consumer as if they were the tag input's own. */
const INNER_EVENTS = ['tk-input', 'tk-select', 'tk-change', 'tk-remove', 'tk-click']

export const tagInput: ComponentDefinition = {
  name: 'tag-input',
  version: '1.0.0',
  docs: 'Tags as removable chips, with a field that suggests more. Enter, a separator or picking a suggestion adds one; Backspace in the empty field removes the last.',
  props: {
    tags: { type: 'array', default: [], description: 'The tags (strings).' },
    suggestions: { type: 'array', default: [], description: 'Strings, or { value, label?, detail? }, offered while typing.' },
    allowNew: { type: 'boolean', default: true, description: 'Tags that aren\'t suggestions can be added.' },
    duplicates: { type: 'boolean', default: false, description: 'The same tag can be added twice.' },
    max: { type: 'number', default: 0, min: 0, description: 'Tags allowed at most; 0 for no limit.' },
    separators: { type: 'string', default: ',', description: 'Characters that finish a tag when typed or pasted.' },
    placeholder: { type: 'string', description: 'Shown in the field while there are no tags.' },
    label: { type: 'string', description: 'What the tags are, read by screen readers.' },
    disabled: { type: 'boolean', default: false },
  },
  events: ['change', 'add', 'remove'],
  vmodel: { prop: 'tags', event: 'change' },
  parts: {
    root: 'The box around the chips and the field (data-full when `max` is reached); the chips are tk-chip and the field tk-combobox, with their own parts',
  },
  tokens: {
    '--tk-tags-bg': 'Background of the box',
    '--tk-tags-gap': 'Space between chips',
    '--tk-tags-radius': 'Corner radius of the box',
  },
  example: { tags: ['ui', 'performance'], suggestions: ['ui', 'performance', 'docs', 'tests', 'plugins', 'themes'], placeholder: 'Add a label', label: 'Labels' },
  // The field inside the box loses its own border and background (those of tk-combobox),
  // so the box looks like one field.
  css: `
.tk-tags { display: flex; flex-wrap: wrap; align-items: center; gap: var(--tk-tags-gap, 4px); min-width: 0; min-height: var(--tk-control-height); padding: 3px 4px 3px 5px; border: 1px solid var(--tk-border); border-radius: var(--tk-tags-radius, min(min(var(--tk-radius-control), 16px), 15px)); background: var(--tk-tags-bg, var(--tk-surface)); color: var(--tk-text); font-size: calc(13px * var(--tk-text-scale)); cursor: text; transition: border-color calc(0.1s * var(--tk-motion)); }
.tk-tags:hover:not([data-disabled]) { border-color: var(--tk-text-muted); }
.tk-tags:focus-within { border-color: var(--tk-accent); }
.tk-tags[data-disabled] { cursor: default; opacity: 0.6; }
.tk-tags .tk-combo { flex: 1 1 80px; min-width: 64px; }
.tk-tags .tk-combo-input { min-height: calc(var(--tk-control-height) - 10px); padding: 0 6px; border-color: transparent; border-radius: var(--tk-radius-sm); background: transparent; }
.tk-tags .tk-combo-input:hover:not(:disabled), .tk-tags .tk-combo-input:focus { border-color: transparent; }
.tk-tags .tk-combo-input:disabled { opacity: 1; }
`,
  create(props, ctx) {
    let tags = normalizeTags(props.tags)
    let suggestions = normalizeItems(props.suggestions)
    /** The `value` last handed to the field (see setText). */
    let fieldValue = ''
    let chips: Chip[] = []
    const byHost = new Map<Element, Chip>()

    const disabled = () => props.disabled === true
    const max = () => (typeof props.max === 'number' ? props.max : 0)
    const rules = (): TagRules => ({ tags, suggestions, allowNew: props.allowNew !== false, duplicates: props.duplicates === true, max: max() })

    const root = ctx.h('div.tk-tags', { role: 'group', 'data-tk-part': 'component.tk-tag-input.root' })
    const field = ctx.use('tk-combobox', { ...fieldProps(), value: '' })
    root.append(field.el)

    function fieldProps() {
      const full = max() > 0 && tags.length >= max()
      const taken = new Set(tags)
      // Suggestions already taken (or any, when full) aren't offered.
      const items = full ? [] : props.duplicates === true ? suggestions : suggestions.filter((s) => !taken.has(s.value))
      return {
        items,
        placeholder: tags.length ? '' : typeof props.placeholder === 'string' ? props.placeholder : '',
        label: typeof props.label === 'string' && props.label ? props.label : 'Add a tag',
        disabled: disabled(),
      }
    }

    /**
     * Put `next` in the field. A component only hears about props that changed, so the field
     * is first told what it holds now (`now`, from its last event) and then the new text:
     * without that, emptying it twice in a row would be the "same" '' and do nothing.
     */
    function setText(now: string, next: string) {
      for (const v of [now, next]) {
        if (v === fieldValue) continue
        fieldValue = v
        field.update({ value: v })
      }
    }

    function chipProps(tag: string) {
      return { label: tag, removable: !disabled(), disabled: disabled(), title: tag.length > 24 ? tag : undefined }
    }

    function makeChip(tag: string): Chip {
      const chip = { tag, handle: ctx.use('tk-chip', chipProps(tag)) }
      byHost.set(chip.handle.el, chip)
      return chip
    }

    function dropChip(chip: Chip) {
      byHost.delete(chip.handle.el)
      chip.handle.dispose()
      chip.handle.el.remove()
    }

    /** Chips for `tags`: those that stay are kept (and moved only if out of place). */
    function reconcile() {
      const spare = new Map<string, Chip[]>()
      for (const chip of chips) {
        const list = spare.get(chip.tag)
        if (list) list.push(chip)
        else spare.set(chip.tag, [chip])
      }
      const next = tags.map((tag) => spare.get(tag)?.shift() ?? makeChip(tag))
      for (const list of spare.values()) for (const chip of list) dropChip(chip)
      let cursor: ChildNode | null = root.firstChild
      for (const chip of next) {
        if (chip.handle.el === cursor) cursor = cursor.nextSibling
        else root.insertBefore(chip.handle.el, cursor)
      }
      chips = next
    }

    function head() {
      const label = typeof props.label === 'string' ? props.label : ''
      if (label) root.setAttribute('aria-label', label)
      else root.removeAttribute('aria-label')
      root.toggleAttribute('data-disabled', disabled())
      root.toggleAttribute('data-full', max() > 0 && tags.length >= max())
      field.update(fieldProps())
    }

    function focusField() {
      field.el.querySelector<HTMLElement>('[role="combobox"]')?.focus()
    }

    /** Add what was typed; true if a tag was added. */
    function add(typed: string): boolean {
      const tag = resolveTag(typed, rules())
      if (tag === null) return false
      tags = [...tags, tag]
      const chip = makeChip(tag)
      chips.push(chip)
      root.insertBefore(chip.handle.el, field.el)
      ctx.emit('add', tag)
      return true
    }

    function changed() {
      head()
      if (!ctx.signal.aborted) ctx.emit('change', [...tags])
    }

    function removeChip(chip: Chip) {
      const at = chips.indexOf(chip)
      if (at < 0) return
      const hadFocus = chip.handle.el.contains(document.activeElement)
      dropChip(chip)
      chips.splice(at, 1)
      tags = tags.filter((_t, i) => i !== at)
      if (hadFocus) focusField()
      ctx.emit('remove', chip.tag)
      changed()
    }

    /** Add `typed` and empty the field; the field keeps the text if it can't be added. */
    function addFromField(now: string, typed: string) {
      if (disabled() || !add(typed)) return
      setText(now, '')
      changed()
    }

    // Typing or pasting: a separator finishes the tags before it.
    root.addEventListener('tk-input', (e) => {
      if (e.target !== field.el || disabled()) return
      const now = String((e as CustomEvent).detail ?? '')
      const { done, rest } = splitTags(now, typeof props.separators === 'string' ? props.separators : '')
      if (rest === now) return // no separator in it
      let any = false
      for (const piece of done) if (add(piece)) any = true
      setText(now, rest.trimStart())
      if (any) changed()
    }, { signal: ctx.signal })

    // A picked suggestion is added at once.
    root.addEventListener('tk-select', (e) => {
      if (e.target !== field.el) return
      const value = String((e as CustomEvent).detail ?? '')
      addFromField(value, value)
    }, { signal: ctx.signal })

    root.addEventListener('tk-remove', (e) => {
      const chip = byHost.get(e.target as Element)
      if (chip && !disabled()) removeChip(chip)
    }, { signal: ctx.signal })

    // The parts' own events stop here (the tag input's are fired on its host, above). The
    // field's `change` (on Enter or leaving it) isn't used: Enter is handled below, and
    // leaving the field keeps half-typed text rather than adding it.
    for (const type of INNER_EVENTS) root.addEventListener(type, (e) => e.stopPropagation(), { signal: ctx.signal })

    // Keys in the field, after the field has handled them (a highlighted suggestion is
    // picked by the field itself, which empties it, so Enter here finds nothing to add).
    root.addEventListener('keydown', (e) => {
      const k = e as KeyboardEvent
      const target = k.target as HTMLInputElement
      if (k.isComposing || disabled() || target.getAttribute?.('role') !== 'combobox' || !field.el.contains(target)) return
      if (k.key === 'Enter' && target.value.trim()) {
        e.preventDefault()
        addFromField(target.value, target.value)
      } else if (k.key === 'Backspace' && target.value === '' && chips.length) {
        // Backspace in the empty field removes the last tag.
        e.preventDefault()
        removeChip(chips[chips.length - 1]!)
      }
    }, { signal: ctx.signal })

    // Pressing the box itself (not a chip or the field) goes to the field, keeping focus.
    root.addEventListener('mousedown', (e) => {
      if (e.target !== root || disabled()) return
      e.preventDefault()
      focusField()
    }, { signal: ctx.signal })

    reconcile()
    head()

    return {
      el: root,
      update(next, prev) {
        props = next
        if (next.suggestions !== prev.suggestions) suggestions = normalizeItems(next.suggestions)
        if (next.tags !== prev.tags) {
          const fresh = normalizeTags(next.tags)
          if (!sameTags(fresh, tags)) {
            tags = fresh
            reconcile()
          }
        }
        if (next.disabled !== prev.disabled) for (const chip of chips) chip.handle.update(chipProps(chip.tag))
        head()
      },
    }
  },
}
