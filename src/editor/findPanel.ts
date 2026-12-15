// Find and replace inside one file (Ctrl+F, Ctrl+H), drawn like the Search panel: a field
// with the Aa / ab / .* switches inside it, an arrow that shows the Replace field, and
// icon buttons. CodeMirror's own panel is a plain browser form; this replaces only how it
// looks. The searching is still CodeMirror's (@codemirror/search).

import { SearchQuery, closeSearchPanel, findNext, findPrevious, getSearchQuery, openSearchPanel, replaceAll, replaceNext, search, setSearchQuery } from '@codemirror/search'
import type { EditorState, Extension } from '@codemirror/state'
import { keymap, runScopeHandlers, type EditorView, type Panel, type ViewUpdate } from '@codemirror/view'
import { UI_ICONS } from '../builtins/icons'
import { element, iconOf } from './panelDom'

/** Counting stops here, so a huge file with a one-letter query stays quick. */
export const COUNT_LIMIT = 1000

export interface MatchCount {
  /** Matches found, up to `COUNT_LIMIT`. */
  total: number
  /** Which one the selection is on (1-based); 0 if it is on none. */
  index: number
  /** There are more than `COUNT_LIMIT`. */
  more: boolean
}

/** How many matches the current search has, and which one is selected. */
export function countMatches(state: EditorState): MatchCount {
  const query = getSearchQuery(state)
  if (!query.valid) return { total: 0, index: 0, more: false }
  const { from, to } = state.selection.main
  const cursor = query.getCursor(state)
  let total = 0
  let index = 0
  for (let step = cursor.next(); !step.done; step = cursor.next()) {
    if (total === COUNT_LIMIT) return { total, index, more: true }
    total++
    if (step.value.from === from && step.value.to === to) index = total
  }
  return { total, index, more: false }
}

/** What the count says: nothing for an empty search. */
export function countText(query: { search: string; valid: boolean }, count: MatchCount): { text: string; bad: boolean } {
  if (!query.search) return { text: '', bad: false }
  if (!query.valid) return { text: 'Invalid', bad: true }
  if (!count.total) return { text: 'No results', bad: true }
  const total = count.more ? `${count.total}+` : String(count.total)
  return { text: count.index ? `${count.index} of ${total}` : `${total} found`, bad: false }
}

const OPTIONS = [
  { key: 'caseSensitive', label: 'Aa', title: 'Match case (Alt+C)', id: 'matchCase' },
  { key: 'wholeWord', label: 'ab', title: 'Match whole word (Alt+W)', id: 'wholeWord' },
  { key: 'regexp', label: '.*', title: 'Use regular expression (Alt+R)', id: 'regex' },
] as const

/** The panel CodeMirror shows at the top of the editor on Ctrl+F. */
export function createFindPanel(view: EditorView): Panel {
  const first = getSearchQuery(view.state)
  const readOnly = view.state.readOnly
  let replacing = !readOnly && !!first.replace
  let timer: ReturnType<typeof setTimeout> | undefined

  const searchField = element('input', '', { type: 'text', placeholder: 'Find', 'aria-label': 'Find', spellcheck: 'false', 'main-field': 'true', 'data-testid': 'find-input' })
  const replaceField = element('input', '', { type: 'text', placeholder: 'Replace', 'aria-label': 'Replace with', spellcheck: 'false', 'data-testid': 'replace-input' })
  searchField.value = first.search
  replaceField.value = first.replace

  const toggles = OPTIONS.map((o) => {
    const button = element('button', 'tk-find-toggle', { type: 'button', title: o.title, 'aria-label': o.title, 'aria-pressed': String(first[o.key]), 'data-testid': `find-${o.id}` }, o.label)
    button.classList.add(o.id)
    button.addEventListener('click', () => flip(o.key))
    return { ...o, button }
  })

  const countEl = element('span', 'tk-find-count', { role: 'status', 'data-testid': 'find-count' })
  const iconButton = (label: string, path: string, testid: string, run: () => void) => {
    const button = element('button', 'tk-icon-button', { type: 'button', title: label, 'aria-label': label, 'data-testid': testid }, iconOf(path))
    button.addEventListener('click', run)
    return button
  }
  const previous = iconButton('Previous match (Shift+Enter)', UI_ICONS.chevronUp, 'find-previous', () => findPrevious(view))
  const next = iconButton('Next match (Enter)', UI_ICONS.chevronDown, 'find-next', () => findNext(view))
  const replaceOne = iconButton('Replace this match (Enter in Replace)', UI_ICONS.replace, 'find-replace', () => replaceNext(view))
  const replaceEvery = iconButton('Replace every match (Ctrl+Alt+Enter)', UI_ICONS.replaceAll, 'find-replace-all', () => replaceAll(view))
  const close = iconButton('Close (Esc)', UI_ICONS.close, 'find-close', () => closeSearchPanel(view))

  const expand = element('button', 'tk-find-expand', { type: 'button', title: 'Show or hide Replace', 'aria-label': 'Show or hide Replace', 'data-testid': 'find-expand' })
  const searchBox = element('div', 'tk-find-box', {}, searchField, element('span', 'tk-find-toggles', {}, ...toggles.map((t) => t.button)))
  const replaceBox = element('div', 'tk-find-box', {}, replaceField)
  const fields = element('div', 'tk-find-fields', {}, searchBox, replaceBox)
  const side = element('div', 'tk-find-side', {}, countEl, previous, next, replaceOne, replaceEvery, close)
  const dom = element('div', 'tk-find', { 'data-testid': 'find-panel', 'data-tk-part': 'editor.find' }, expand, fields, side)

  /** Show or hide what depends on the Replace row. */
  function layout() {
    expand.textContent = replacing ? '▾' : '▸'
    expand.setAttribute('aria-expanded', String(replacing))
    expand.hidden = readOnly
    replaceBox.hidden = !replacing
    replaceOne.hidden = !replacing
    replaceEvery.hidden = !replacing
  }

  function current(over: Partial<{ search: string; replace: string; caseSensitive: boolean; wholeWord: boolean; regexp: boolean }> = {}) {
    const q = getSearchQuery(view.state)
    return new SearchQuery({ search: searchField.value, replace: replaceField.value, caseSensitive: q.caseSensitive, wholeWord: q.wholeWord, regexp: q.regexp, literal: q.literal, ...over })
  }

  /** The boxes were typed in: tell CodeMirror, which marks the matches. */
  function commit(over?: Parameters<typeof current>[0]) {
    const query = current(over)
    if (!query.eq(getSearchQuery(view.state))) view.dispatch({ effects: setSearchQuery.of(query) })
  }

  function flip(key: (typeof OPTIONS)[number]['key']) {
    commit({ [key]: !getSearchQuery(view.state)[key] })
  }

  /** Redraw the switches and the count from the state. */
  function draw(state: EditorState) {
    const query = getSearchQuery(state)
    for (const t of toggles) t.button.setAttribute('aria-pressed', String(query[t.key]))
    if (document.activeElement !== searchField && searchField.value !== query.search) searchField.value = query.search
    if (document.activeElement !== replaceField && replaceField.value !== query.replace) replaceField.value = query.replace
    const { text, bad } = countText(query, countMatches(state))
    countEl.textContent = text
    countEl.classList.toggle('bad', bad)
    searchBox.classList.toggle('bad', bad && !!query.search)
  }

  expand.addEventListener('click', () => {
    replacing = !replacing
    layout()
    // With something to find already typed, the next thing to type is what to replace it with.
    ;(replacing && searchField.value ? replaceField : searchField).focus()
  })
  searchField.addEventListener('input', () => commit())
  replaceField.addEventListener('input', () => commit())
  searchField.addEventListener('change', () => commit())
  replaceField.addEventListener('change', () => commit())
  dom.addEventListener('keydown', (e) => {
    // Esc, Ctrl+F again, F3 and the rest that CodeMirror's keymaps give the panel.
    if (runScopeHandlers(view, e, 'search-panel')) return void e.preventDefault()
    if (e.altKey && !e.ctrlKey && !e.metaKey) {
      const toggle = toggles.find((t) => e.code === ({ matchCase: 'KeyC', wholeWord: 'KeyW', regex: 'KeyR' } as const)[t.id])
      if (toggle) {
        e.preventDefault()
        return flip(toggle.key)
      }
    }
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (e.ctrlKey && e.altKey && !readOnly) return void replaceAll(view)
    if (e.target === replaceField && !readOnly) return void replaceNext(view)
    ;(e.shiftKey ? findPrevious : findNext)(view)
  })

  layout()
  draw(view.state)
  return {
    dom,
    top: true,
    mount() {
      searchField.focus()
      searchField.select()
    },
    update(u: ViewUpdate) {
      const asked = u.transactions.some((tr) => tr.effects.some((e) => e.is(setSearchQuery)))
      if (!asked && !u.docChanged && !u.selectionSet) return
      // Counting reads the whole file: wait a moment while typing or moving fast.
      clearTimeout(timer)
      timer = setTimeout(() => draw(view.state), asked ? 0 : 80)
    },
    destroy() {
      clearTimeout(timer)
    },
  }
}

/** CodeMirror's search, with this panel. Goes before the editor's setup (setup.ts), so its settings win. */
export const findPanel: Extension = search({ top: true, createPanel: createFindPanel })

/** Ctrl+H: the same panel, with the Replace field showing. */
export const findReplaceKey: Extension = keymap.of([
  {
    key: 'Mod-h',
    scope: 'editor search-panel',
    preventDefault: true,
    run(view) {
      openSearchPanel(view)
      queueMicrotask(() => {
        const expand = view.dom.querySelector<HTMLButtonElement>('[data-testid=find-expand]')
        if (expand && expand.getAttribute('aria-expanded') === 'false') expand.click()
      })
      return true
    },
  },
])
