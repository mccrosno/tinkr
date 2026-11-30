import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { bindingProblem, formatKeybinding, keybindingOf, normalizeKeybinding, type KeyEvent } from '../src/app/keys'
import { useKeybindings } from '../src/stores/keybindings'
import { usePlugins } from '../src/stores/plugins'
import { useSettings } from '../src/stores/settings'

const press = (key: string, code: string, mods: Partial<KeyEvent> = {}): KeyEvent => ({
  key, code, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, ...mods,
})
const ctrl = (letter: string, mods: Partial<KeyEvent> = {}) => press(letter, `Key${letter.toUpperCase()}`, { ctrlKey: true, ...mods })

describe('key names', () => {
  test('punctuation keeps its name with Shift; space and plus are spelled out', () => {
    expect(keybindingOf(press('?', 'Slash', { ctrlKey: true, shiftKey: true }))).toBe('ctrl+shift+/')
    expect(keybindingOf(press(',', 'Comma', { ctrlKey: true }))).toBe('ctrl+,')
    expect(keybindingOf(press(' ', 'Space', { ctrlKey: true }))).toBe('ctrl+space')
    expect(keybindingOf(press('+', 'NumpadAdd', { ctrlKey: true }))).toBe('ctrl+plus')
  })

  test('what is shown reads back as the same binding', () => {
    for (const b of ['ctrl+shift+p', 'ctrl+`', 'alt+arrowup', 'f5', 'ctrl+alt+pagedown', 'ctrl+space'])
      expect(normalizeKeybinding(formatKeybinding(b))).toBe(b)
    expect(formatKeybinding('alt+arrowup')).toBe('Alt+ArrowUp')
  })

  test('bindings that would get in the way of typing are refused', () => {
    expect(bindingProblem('a')).not.toBeNull()
    expect(bindingProblem('shift+a')).not.toBeNull()
    expect(bindingProblem('ctrl+c')).not.toBeNull()
    expect(bindingProblem('f5')).toBeNull()
    expect(bindingProblem('alt+n')).toBeNull()
    expect(bindingProblem('ctrl+shift+c')).toBeNull()
  })
})

describe('keybindings', () => {
  let keys: ReturnType<typeof useKeybindings>
  const stored = () => useSettings().appValue<Record<string, string | null> | null>('keybindings', null)
  const runs = (e: KeyEvent) => keys.commandForKey(e)?.id ?? null

  beforeEach(() => {
    setActivePinia(createPinia())
    const registry = usePlugins()
    const command = (id: string, keybinding?: string, hidden = false) => registry.registerCommand('core', id, { id, title: id, keybinding, hidden, run() {} })
    command('chat.new', 'Ctrl+N')
    command('folder.open', 'Ctrl+O')
    command('layout.reset')
    command('layout.preset1', 'Ctrl+Alt+1', true)
    command('chat.open', undefined, true)
    keys = useKeybindings()
  })

  test('lists commands and the editor’s shortcuts, without commands that need arguments', () => {
    const ids = keys.shortcuts.map((s) => s.id)
    expect(ids).toContain('layout.reset')
    expect(ids).toContain('layout.preset1')
    expect(ids).toContain('editor.save')
    expect(ids).not.toContain('chat.open')
    expect(keys.label('chat.new')).toBe('Ctrl+N')
    expect(keys.hint('New chat', 'chat.new')).toBe('New chat (Ctrl+N)')
    expect(keys.hint('Reset', 'layout.reset')).toBe('Reset')
  })

  test('a new binding replaces the default', () => {
    keys.assign('chat.new', 'Ctrl+Shift+N')
    expect(runs(ctrl('n'))).toBeNull()
    expect(runs(ctrl('n', { shiftKey: true }))).toBe('chat.new')
    expect(stored()).toEqual({ 'chat.new': 'Ctrl+Shift+N' })
    keys.reset('chat.new')
    expect(runs(ctrl('n'))).toBe('chat.new')
    expect(stored()).toBeNull()
  })

  test('taking a used binding leaves the other without one; resetting takes it back', () => {
    keys.assign('layout.reset', 'Ctrl+N')
    expect(runs(ctrl('n'))).toBe('layout.reset')
    expect(keys.label('chat.new')).toBe('')
    expect(stored()).toEqual({ 'chat.new': null, 'layout.reset': 'Ctrl+N' })
    keys.reset('chat.new')
    expect(runs(ctrl('n'))).toBe('chat.new')
    expect(keys.label('layout.reset')).toBe('')
    expect(stored()).toBeNull()
  })

  test('removing a shortcut', () => {
    keys.assign('folder.open', null)
    expect(runs(ctrl('o'))).toBeNull()
    expect(stored()).toEqual({ 'folder.open': null })
    keys.resetAll()
    expect(runs(ctrl('o'))).toBe('folder.open')
  })

  test('editor shortcuts only match in the editor, and can move', () => {
    expect(runs(ctrl('s'))).toBeNull()
    expect(keys.editorShortcutForKey(ctrl('s'))).toBe('editor.save')
    keys.assign('editor.save', 'Ctrl+Alt+S')
    expect(keys.editorShortcutForKey(ctrl('s'))).toBeNull()
    expect(keys.editorShortcutForKey(ctrl('s', { altKey: true }))).toBe('editor.save')
  })

  test('hand edits: the user’s choice wins a clash, nonsense is ignored, unknown ids are kept', () => {
    useSettings().setAppValue('keybindings', { 'folder.open': 'ctrl+n', 'chat.new': 12, 'gone.command': 'Ctrl+J' })
    expect(runs(ctrl('n'))).toBe('folder.open')
    expect(keys.usersOf('Ctrl+N', 'folder.open').map((s) => s.id)).toEqual(['chat.new'])
    keys.assign('layout.reset', 'Ctrl+K')
    expect(stored()).toEqual({ 'folder.open': 'Ctrl+N', 'gone.command': 'Ctrl+J', 'layout.reset': 'Ctrl+K' })
  })
})
