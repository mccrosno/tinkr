// Plugins' menus, slots, editor, terminal and settings additions (2.5.0): what each does,
// what needs which permission, and that unloading takes it all away.

import { beforeEach, describe, expect, test } from 'bun:test'
import { EditorState, Text } from '@codemirror/state'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'
import { listSettings, changeSetting } from '../src/app/manage'
import { leavesMenuAlone, messageMenu } from '../src/chat/messageMenu'
import { checkDecorations, lineAfterEdit, lineAfterReload, lineMarks, pluginMarks } from '../src/editor/decorations'
import { pluginFileView, toggleFileView } from '../src/editor/fileView'
import { markdownPreview } from '../src/editor/markdownPreview'
import { provideSelection, selectionMaybeChanged } from '../src/editor/selectionBridge'
import type { ActionTarget, Permission, PluginSetting, SelectionInfo, TerminalHandle } from '../src/plugins/api'
import { approvalPrompt, permissionsOf } from '../src/plugins/approval'
import { createApi } from '../src/plugins/host'
import { pluginOnlyItems, slotItems } from '../src/plugins/menuActions'
import { browseOptions, declaredSettings, settingValue } from '../src/plugins/settingsSchema'
import { useEditor } from '../src/stores/editor'
import { useEditorExtras } from '../src/stores/editorExtras'
import { usePlugins } from '../src/stores/plugins'
import { useSettingOptions } from '../src/stores/settingOptions'
import { useSettings } from '../src/stores/settings'
import { useTerminal } from '../src/stores/terminal'
import { useUiSlots } from '../src/stores/uiSlots'
import { useViewer } from '../src/stores/viewer'
import { useWorkspace } from '../src/stores/workspace'
import type { PtyHandlers, PtyOptions } from '../src/terminal/pty'
import { FakeFs, FakeHost } from './fakeFs'

const SETTINGS: PluginSetting[] = [
  { key: 'tint', label: 'Tint', type: 'color', default: '#336699' },
  { key: 'program', label: 'Program', type: 'file', default: '' },
  { key: 'out', label: 'Output', type: 'folder', default: '' },
  { key: 'font', label: 'Font', type: 'select', default: 'mono', options: ['mono'] },
]

const apiFor = (permissions: Permission[], settings: PluginSetting[] = SETTINGS) =>
  createApi({ name: 'p', manifest: { name: 'p', permissions, settings }, dir: '/plugins/p', builtIn: false })

const tick = async () => {
  for (let i = 0; i < 5; i++) await Bun.sleep(0)
}

let fs: FakeFs

beforeEach(async () => {
  setActivePinia(createPinia())
  fs = new FakeFs({ '/home/me/.config/tinkr': null, '/p/a.ts': 'one\ntwo\nthree\n', '/p/t.csv': 'a,b\n', '/p/n.md': '# N\n', '/p/x.png': 'PNG\u0000', '/other/o.ts': 'secret\n' })
  await useSettings().load(fs, '/home/me/.config/tinkr/settings.json')
  const ws = useWorkspace()
  ws.configure({ fs, host: new FakeHost(fs) })
  await ws.openFolder('/p')
})

describe('menu slots', () => {
  const file: ActionTarget = { kind: 'file', path: '/p/a.ts', isDir: false }
  const message: Extract<ActionTarget, { kind: 'message' }> = { kind: 'message', key: '7', role: 'assistant', text: 'hello', chatId: 'c1' }

  test('the chat’s menus need "agent"; the file menus need nothing', () => {
    const { api } = apiFor([])
    for (const slot of ['chat.message.menu', 'chat.list.menu'] as const) {
      expect(() => api.actions.register({ id: 'a', slot, title: 'A', run() {} })).toThrow('needs the "agent" permission')
    }
    api.actions.register({ id: 'f', slot: 'files.menu', title: 'F', run() {} })
    api.actions.register({ id: 't', slot: 'editor.tab.menu', title: 'T', run() {} })
    apiFor(['agent']).api.actions.register({ id: 'm', slot: 'chat.message.menu', title: 'M', run() {} })
  })

  test('isVisible and run are given what the menu is about, and unloading removes the item', async () => {
    const handle = apiFor([])
    const seen: unknown[] = []
    handle.api.actions.register({ id: 'f', slot: 'files.menu', title: 'On TS', isVisible: (t) => t?.kind === 'file' && t.path.endsWith('.ts'), run: (_s, t) => void seen.push(t) })
    handle.api.actions.register({ id: 'broken', slot: 'files.menu', title: 'Broken', isVisible: () => { throw new Error('x') }, run() {} })
    expect(slotItems('files.menu', { kind: 'file', path: '/p/t.csv', isDir: false })).toEqual([])
    const [item, ...rest] = pluginOnlyItems('files.menu', file)
    expect(rest).toEqual([])
    expect(item).toMatchObject({ label: 'On TS', separator: false })
    item!.run()
    await tick()
    expect(seen).toEqual([file])
    handle.disposeAll()
    expect(slotItems('files.menu', file)).toEqual([])
  })

  test('a message only gets a menu when a plugin has an item for it, and it has Copy', () => {
    expect(messageMenu(message, () => {})).toBeNull()
    apiFor(['agent']).api.actions.register({ id: 'm', slot: 'chat.message.menu', title: 'Pin it', isVisible: (t) => t?.kind === 'message' && t.role === 'assistant', run() {} })
    const copied: string[] = []
    const items = messageMenu(message, (t) => copied.push(t))!
    expect(items.map((i) => i.label)).toEqual(['Copy', 'Pin it'])
    items[0]!.run()
    expect(copied).toEqual(['hello'])
    expect(messageMenu({ ...message, role: 'user' }, () => {})).toBeNull()
  })

  test('right-clicks that are someone else’s are left alone', () => {
    const on = (match: boolean) => ({ defaultPrevented: false, target: { closest: () => (match ? {} : null) } })
    expect(leavesMenuAlone(on(false), '')).toBe(false)
    expect(leavesMenuAlone(on(false), 'selected words')).toBe(true)
    expect(leavesMenuAlone(on(true), '')).toBe(true)
    expect(leavesMenuAlone({ ...on(false), defaultPrevented: true }, '')).toBe(true)
    // A text node: its element decides.
    expect(leavesMenuAlone({ defaultPrevented: false, target: { parentElement: { closest: () => ({}) } } }, '')).toBe(true)
  })
})

describe('slots', () => {
  test('each new slot takes content, is told its message, and is emptied on unload', () => {
    const handle = apiFor(['ui'])
    const told: unknown[] = []
    for (const slot of ['chat.belowComposer', 'chat.belowMessage', 'chat.list.bottom', 'titlebar.end'] as const) {
      handle.api.ui.mount(slot, (_el, context) => void told.push(context))
    }
    const slots = useUiSlots()
    expect(slots.used('chat.belowMessage')).toBe(true)
    expect(slots.used('chat.aboveComposer')).toBe(false)
    const entry = slots.entries.find((e) => e.slot === 'chat.belowMessage')!
    entry.mount({ replaceChildren() {} } as unknown as HTMLElement, { message: { key: '3', role: 'user' } })
    expect(told).toEqual([{ message: { key: '3', role: 'user' } }])
    handle.disposeAll()
    expect(slots.entries).toEqual([])
  })
})

describe('the editor for plugins', () => {
  test('what gives a file’s text needs "fs"; marking and viewers need "ui"', () => {
    const { api } = apiFor([])
    expect(() => api.editor.selection()).toThrow('needs "fs"')
    expect(() => api.editor.onDidChangeSelection(() => {})).toThrow('needs "fs"')
    expect(() => api.editor.text('a.ts')).toThrow('needs "fs"')
    expect(() => api.editor.decorate('a.ts', [])).toThrow('needs "ui"')
    expect(() => api.editor.registerViewer({ id: 'v', title: 'V', extensions: ['csv'], mount() {} })).toThrow('needs "ui"')
    // These need nothing.
    expect(api.editor.activePath()).toBeNull()
    api.editor.onDidChangeActive(() => {})
  })

  test('open at a line, the file in front, and an open file’s text', async () => {
    const { api } = apiFor(['fs'])
    const fronts: (string | null)[] = []
    api.editor.onDidChangeActive((p) => fronts.push(p))
    await api.editor.open('a.ts', { line: 2 })
    await nextTick()
    expect(fronts).toEqual(['/p/a.ts'])
    expect(useEditor().reveal).toEqual({ path: '/p/a.ts', line: 2 })
    useEditor().updateText('/p/a.ts', 'unsaved')
    expect(api.editor.text('a.ts')).toBe('unsaved')
    expect(api.editor.text('t.csv')).toBeNull()
    expect(() => api.editor.text('/other/o.ts')).toThrow('outside the open folder')
    await expect(api.editor.open('a.ts', { line: 0 })).rejects.toThrow('line')
  })

  test('the selection is told when it changes, and never for a file outside the folder', async () => {
    const { api, disposeAll } = apiFor(['fs'])
    let selection: SelectionInfo | null = null
    const stop = provideSelection(() => selection)
    const told: (SelectionInfo | null)[] = []
    api.editor.onDidChangeSelection((s) => told.push(s))
    const change = async (next: SelectionInfo | null) => {
      selection = next
      selectionMaybeChanged()
      await tick()
    }
    const inside = { path: '/p/a.ts', fromLine: 1, toLine: 1, text: 'one' }
    await change(inside)
    await change(inside) // the same again
    expect(api.editor.selection()).toEqual(inside)
    await change({ path: '/other/o.ts', fromLine: 1, toLine: 1, text: 'secret' })
    expect(api.editor.selection()).toBeNull()
    expect(told).toEqual([inside, null])
    disposeAll()
    await change(inside)
    expect(told).toHaveLength(2)
    stop()
  })

  test('decorations are checked, kept by file, replaced and removed', () => {
    const handle = apiFor(['ui'])
    const marks = handle.api.editor.decorate('a.ts', [{ line: 2, gutter: 'abc', title: 'Two' }])
    const extras = useEditorExtras()
    expect(extras.decorationsFor('/p/a.ts')[0]!.list).toEqual([{ line: 2, gutter: 'ab', title: 'Two' }])
    marks.set([{ line: 1, toLine: 3, className: 'hot' }])
    expect(extras.decorationsFor('/p/a.ts')[0]!.list).toEqual([{ line: 1, toLine: 3, className: 'hot' }])
    expect(() => marks.set([{ line: 0 }])).toThrow('"line"')
    expect(() => handle.api.editor.decorate('a.ts', [{ line: 3, toLine: 1 }])).toThrow('"toLine"')
    expect(() => checkDecorations('nope')).toThrow('takes a list')
    handle.disposeAll()
    expect(extras.decorations).toEqual([])
  })

  test('marks are put together by line, within the document, and move with edits', () => {
    const marks = lineMarks([{ line: 2, toLine: 999, className: 'a', gutter: '!', gutterClassName: 'hot' }, { line: 2, className: 'b', gutter: '?', gutterClassName: 'cold', title: 't' }, { line: 50 }], 3)
    expect([...marks]).toEqual([
      // The margin's classes go with the symbol that won it.
      [2, { className: 'a b', gutter: '!', gutterClassName: 'hot', title: 't' }],
      [3, { className: 'a', gutter: '', gutterClassName: '', title: '' }],
    ])
    const state = EditorState.create({ doc: 'one\ntwo\nthree', extensions: pluginMarks([{ line: 2, className: 'x', gutter: '!' }]) })
    state.update({ changes: { from: 0, insert: 'zero\n' } }).state
    expect(pluginMarks([])).toEqual([])
  })

  test("a margin mark's click goes with the symbol that is shown, on the line it has moved to", () => {
    const first = () => {}
    const list = checkDecorations([
      { line: 2, gutter: '!', onGutterClick: first },
      { line: 2, gutter: '?', onGutterClick: () => {} },
      { line: 3, gutter: '.' },
    ])
    const marks = lineMarks(list, 3)
    expect(marks.get(2)!.onGutterClick).toBe(first)
    expect(marks.get(3)!.onGutterClick).toBeUndefined()
    expect(() => checkDecorations([{ line: 1, onGutterClick: first }])).toThrow('gutter')
    expect(() => checkDecorations([{ line: 1, gutter: '!', onGutterClick: 'x' }])).toThrow('function')
  })

  test('a viewer takes over its file types, with the text one switch away', async () => {
    const handle = apiFor(['ui'])
    handle.api.editor.registerViewer({ id: 'v', title: 'Table', extensions: ['.CSV', 'md', 'png'], mount() {} })
    const editor = useEditor()
    await editor.open('/p/t.csv')
    expect(pluginFileView()).toMatchObject({ showing: true, hasText: true })
    toggleFileView()
    expect(pluginFileView().showing).toBe(false)
    await editor.open('/p/n.md')
    expect(markdownPreview().available).toBe(false)
    // A line is in the text, not in a view of it.
    await editor.open('/p/n.md', 1)
    expect(pluginFileView().showing).toBe(false)
    // A picture of a type it takes opens in a tab, not Tinkr's picture viewer.
    await editor.open('/p/x.png')
    expect(editor.active?.name).toBe('x.png')
    expect(useViewer().current).toBeFalsy()
    expect(pluginFileView()).toMatchObject({ showing: true, hasText: false })
    handle.disposeAll()
    expect(pluginFileView().viewer).toBeNull()
  })

  test('a viewer that throws is shown and logged, and its listeners’ errors too', () => {
    const handle = apiFor(['ui'])
    expect(() => handle.api.editor.registerViewer({ id: 'v', title: 'V', extensions: [], mount() {} })).toThrow('extensions')
    handle.api.editor.registerViewer({
      id: 'v',
      title: 'V',
      extensions: ['csv'],
      mount(_el, file) {
        file.onDidChange(() => {
          throw new Error('on change')
        })
        throw new Error('on mount')
      },
    })
    const el = { textContent: '', replaceChildren() {} }
    let changed = () => {}
    const cleanup = useEditorExtras()
      .viewerFor('/p/t.csv')!
      .mount(el as unknown as HTMLElement, { path: '/p/t.csv', onDidChange: (l) => ((changed = l), { dispose() {} }) })
    expect(el.textContent).toBe('This view failed: on mount')
    changed()
    cleanup()
    const logged = usePlugins().log.filter((l) => l.plugin === 'p').map((l) => l.text).join('\n')
    expect(logged).toContain('on mount')
    expect(logged).toContain('on change')
  })
})

describe('terminals for plugins', () => {
  let shell: PtyHandlers
  let gate: Promise<void> | null
  const written: string[] = []

  function terminals() {
    const term = useTerminal()
    written.length = 0
    gate = null
    term.configure({
      pty: {
        async spawn(_options: PtyOptions, handlers: PtyHandlers) {
          shell = handlers
          if (gate) await gate
          return { id: 1, pid: 2, shellName: 'pwsh', write: async (data) => void written.push(data), resize: async () => {}, kill: async () => {} }
        },
      },
    })
    return term
  }
  const start = (key: number) => useTerminal().start(key, { cols: 80, rows: 24 }, { onData() {}, onExit() {} })

  test('"pty" doesn’t read output, and "pty:read" doesn’t run anything', () => {
    const pty = apiFor(['pty']).api
    expect(() => pty.terminal.onDidOutput(() => {})).toThrow('needs "pty:read"')
    const reader = apiFor(['pty:read']).api
    for (const call of [() => reader.terminal.list(), () => reader.terminal.onDidExit(() => {}), () => reader.terminal.sendText('x')]) {
      expect(call).toThrow('needs "pty"')
    }
    reader.terminal.onDidOutput(() => {})
  })

  test('the approval question says what reading output means', () => {
    const manifest = { name: 'p', permissions: ['pty:read'] as Permission[] }
    expect(permissionsOf(manifest)).toEqual(['pty:read'])
    expect(approvalPrompt(manifest, '/p', { permissions: ['pty:read'], again: false }).message).toContain('read everything that appears in your terminals')
  })

  test('output is decoded across reads, from the first bytes, and can’t be typed back without "pty"', async () => {
    const term = terminals()
    const { api, disposeAll } = apiFor(['pty:read'])
    const heard: string[] = []
    let handle: TerminalHandle | null = null
    api.terminal.onDidOutput((t, data) => ((handle = t), void heard.push(data)))
    let open = () => {}
    gate = new Promise((r) => (open = r))
    const starting = start(term.create('/p'))
    // Printed before the spawn call has returned.
    shell.onData(new TextEncoder().encode('early '))
    expect(heard).toEqual([])
    open()
    await starting
    const euro = new TextEncoder().encode('€')
    shell.onData(euro.slice(0, 1))
    shell.onData(euro.slice(1))
    expect(heard).toEqual(['early ', '€'])
    await expect(handle!.sendText('rm')).rejects.toThrow('needs "pty"')
    expect(written).toEqual([])
    disposeAll()
    shell.onData(new TextEncoder().encode('more'))
    expect(heard).toHaveLength(2)
  })

  test('list has the running shells; exit is told once, with the code if there is one', async () => {
    const term = terminals()
    const { api } = apiFor(['pty'])
    const ended: [number, number | null][] = []
    api.terminal.onDidExit((t, code) => ended.push([t.id, code]))
    const first = term.create('/p')
    await start(first)
    expect(api.terminal.list().map((t) => [t.id, t.shell])).toEqual([[first, 'pwsh']])
    shell.onExit(3)
    expect(api.terminal.list()).toEqual([])
    term.close(first) // the tab of an exited shell: already told
    const second = term.create('/p')
    await start(second)
    term.close(second)
    shell.onExit(1) // the kill arriving afterwards
    const third = term.create('/p')
    await start(third)
    shell.onExit(0) // closes its own tab
    expect(ended).toEqual([
      [first, 3],
      [second, null],
      [third, 0],
    ])
  })
})

describe('plugin settings: color, file, folder and replaced options', () => {
  const [tint, program] = SETTINGS as [PluginSetting, PluginSetting]

  test('the new types are checked', () => {
    expect(declaredSettings({ name: 'p', settings: SETTINGS })).toEqual({ settings: SETTINGS, problems: [] })
    expect(settingValue(tint, '#ABCDEF')).toBe('#ABCDEF')
    expect(settingValue(tint, 'red')).toBe('#336699')
    expect(settingValue(program, 'C:\\x.exe')).toBe('C:\\x.exe')
    expect(settingValue(program, 4)).toBe('')
    const bad = declaredSettings({ name: 'p', settings: [{ key: 'c', label: 'C', type: 'color', default: '#fff' }] as PluginSetting[] })
    expect(bad.problems[0]).toContain('#3366cc')
  })

  test('a file setting’s extensions are kept and given to the dialog', () => {
    const sound: PluginSetting = { key: 'sound', label: 'Sound', type: 'file', default: '', extensions: ['mp3', 'WAV', 'm4a'] }
    expect(declaredSettings({ name: 'p', settings: [sound] })).toEqual({ settings: [sound], problems: [] })
    expect(browseOptions(sound)).toEqual({ title: 'Sound', directory: false, multiple: false, filters: [{ name: 'Allowed files', extensions: ['mp3', 'WAV', 'm4a'] }] })
  })

  test('without extensions the dialog has no filter, and a folder never has one', () => {
    expect(browseOptions({ key: 'f', label: 'F', type: 'file', default: '' })).toEqual({ title: 'F', directory: false, multiple: false })
    const folder = { key: 'd', label: 'D', type: 'folder', default: '', extensions: ['mp3'] } as const
    expect(browseOptions(folder)).toEqual({ title: 'D', directory: true, multiple: false })
  })

  test('extensions that aren’t a list of bare file types leave the setting out', () => {
    for (const extensions of ['mp3', [], [''], ['.mp3'], ['*'], ['*.mp3'], ['mp3', 4], null]) {
      const { settings, problems } = declaredSettings({ name: 'p', settings: [{ key: 's', label: 'S', type: 'file', default: '', extensions }] as unknown as PluginSetting[] })
      expect(settings).toEqual([])
      expect(problems[0]).toContain('"extensions" should list file types')
    }
  })

  test('setOptions replaces a select’s options until the plugin unloads', () => {
    const handle = apiFor([])
    usePlugins().upsertPlugin({ name: 'p', manifest: { name: 'p', settings: SETTINGS }, builtIn: false, dir: '/plugins/p', state: 'active' })
    void useSettings().setPluginValue('p', 'font', 'Fira')
    expect(handle.api.settings.get<string>('font')).toBe('mono')
    handle.api.settings.setOptions('font', ['Fira', { value: 'jet', label: 'JetBrains' }])
    handle.api.settings.setOptions('font', ['Fira', 'Fira', { value: 'jet', label: 'JetBrains' }])
    expect(handle.api.settings.get<string>('font')).toBe('Fira')
    const options = () => (useSettingOptions().apply('p', SETTINGS)[3] as Extract<PluginSetting, { type: 'select' }>).options
    expect(options()).toHaveLength(2)
    // Claude's tools see the same list, and can still go back to the default.
    expect(listSettings('p').text).toContain('jet')
    expect(changeSetting('font', 'mono', 'p').isError).toBeFalsy()
    expect(() => handle.api.settings.setOptions('tint', ['x'])).toThrow('no "select" setting')
    expect(() => handle.api.settings.setOptions('font', [1] as unknown as string[])).toThrow('takes a list')
    handle.disposeAll()
    expect(options()).toEqual(['mono'])
    handle.api.settings.setOptions('font', ['late'])
    expect(options()).toEqual(['mono'])
  })
})

describe('marks that follow their lines', () => {
  const doc = Text.of(['one', 'two', 'three', 'four'])
  const after = (changes: { from: number; to?: number; insert?: string }, line: number) => {
    const state = EditorState.create({ doc })
    const tr = state.update({ changes })
    return lineAfterEdit(doc, tr.newDoc, tr.changes, line)
  }
  const three = doc.line(3).from

  test('lines added or removed above move a mark', () => {
    expect(after({ from: 0, insert: 'zero\n' }, 3)).toBe(4)
    expect(after({ from: 0, to: 4 }, 3)).toBe(2)
    expect(after({ from: doc.length, insert: '\nfive' }, 3)).toBe(3)
  })

  test('Enter at the start of a marked line takes the mark down with the text', () => {
    expect(after({ from: three, insert: '\n' }, 3)).toBe(4)
    expect(after({ from: three + 2, insert: '\n' }, 3)).toBe(3)
    expect(after({ from: three, insert: 'x' }, 3)).toBe(3)
    expect(after({ from: three, to: three + 5, insert: 'THREE' }, 3)).toBe(3)
  })

  test('backspace at the start joins it to the line above', () => {
    expect(after({ from: three - 1, to: three }, 3)).toBe(2)
  })

  test('a line past the end is left alone', () => {
    expect(after({ from: 0, insert: 'zero\n' }, 40)).toBe(40)
  })

  test('after a reload from disk, unchanged lines are found again', () => {
    const move = lineAfterReload(doc, Text.of(['zero', 'one', 'two', 'three', 'four']))
    expect([1, 3, 4].map(move)).toEqual([2, 4, 5])
    const edited = lineAfterReload(doc, Text.of(['one', 'a', 'b', 'three', 'four']))
    expect([1, 2, 3, 4].map(edited)).toEqual([1, 2, 4, 5])
    expect(lineAfterReload(doc, Text.of(['one']))(4)).toBe(1)
  })

  test('the handle says where its marks are now, and tells when they move', () => {
    const handle = apiFor(['ui'])
    const marks = handle.api.editor.decorate('a.ts', [{ line: 2, gutter: 'B' }, { line: 5, toLine: 6 }])
    const told: number[][] = []
    marks.onDidMove((list) => told.push(list.map((d) => d.line)))
    const extras = useEditorExtras()
    extras.moveDecorations('/p/a.ts', (line) => (line >= 3 ? line + 1 : line))
    expect(told).toEqual([[2, 6]])
    expect(marks.get()).toEqual([{ line: 2, gutter: 'B' }, { line: 6, toLine: 7 }])
    const before = extras.decorations
    extras.moveDecorations('/p/a.ts', (line) => line)
    extras.moveDecorations('/p/other.ts', (line) => line + 1)
    expect(extras.decorations).toBe(before)
    marks.dispose()
    expect(marks.get()).toEqual([{ line: 2, gutter: 'B' }, { line: 6, toLine: 7 }])
  })

  test('the margin can be claimed for some files, and is given back', () => {
    const handle = apiFor(['ui'])
    const claim = handle.api.editor.registerMargin({ extensions: ['.TS'], hint: 'abc', onClick: () => {} })
    const extras = useEditorExtras()
    expect(extras.marginsFor('/p/a.ts').map((m) => [m.extensions, m.hint])).toEqual([[['ts'], 'ab']])
    expect(extras.marginsFor('/p/a.md')).toEqual([])
    expect(pluginMarks([], '/p/a.ts', extras.marginsFor('/p/a.ts'))).not.toEqual([])
    claim.dispose()
    expect(extras.margins).toEqual([])
    expect(() => handle.api.editor.registerMargin({} as never)).toThrow('"onClick"')
    expect(() => handle.api.editor.registerMargin({ extensions: [], onClick: () => {} })).toThrow('"extensions"')
    expect(() => apiFor([]).api.editor.registerMargin({ onClick: () => {} })).toThrow('needs "ui"')
  })
})
