import { describe, expect, test } from 'bun:test'
import { reactive } from 'vue'
import { Dock, type PanelInfo } from '../src/layout/dock'
import type { PanelLocation } from '../src/plugins/api'

const LOCATIONS: Record<string, PanelLocation> = {
  chat: 'center',
  chats: 'left',
  files: 'left',
  editor: 'right',
  terminal: 'bottom',
  console: 'bottom',
  plugins: 'right',
  'p.side': 'left',
  'p.main': 'center',
}
const registered = (id: string): PanelInfo | undefined => (LOCATIONS[id] ? { location: LOCATIONS[id] } : undefined)

/** A dock with no gaps, in a 1200×800 area. */
function make() {
  const dock = new Dock(registered, () => 0)
  dock.setArea(1200, 800)
  return dock
}

function built(preset: 'agent' | 'editor' = 'agent') {
  const dock = make()
  dock.build(preset)
  return dock
}

const row = (...children: unknown[]) => ({ direction: 'row', children })
const column = (...children: unknown[]) => ({ direction: 'column', children })
const card = (tabs: string, extra: object = {}) => ({ tabs: tabs.split(' '), ...extra })
function restored(root: unknown) {
  const dock = make()
  expect(dock.restore({ tinkrLayout: 1, root })).toBe(true)
  return dock
}

const cardOf = (dock: Dock, panel: string) => dock.view().cards.find((c) => c.tabs.includes(panel))!
const box = (dock: Dock, panel: string) => cardOf(dock, panel).box
const width = (dock: Dock, panel: string) => box(dock, panel).width
/** Every card on screen and where it is. */
const screen = (dock: Dock) =>
  Object.fromEntries(dock.view().cards.filter((c) => !c.hidden).map((c) => [[...c.tabs].sort().join('+'), [c.box.x, c.box.y, c.box.width, c.box.height]]))

describe('the built-in presets', () => {
  test('Agent: sidebar, chat and editor, with the terminal along the bottom', () => {
    expect(screen(built())).toEqual({
      'chats+files': [0, 0, 240, 540],
      chat: [240, 0, 480, 540],
      editor: [720, 0, 480, 540],
      terminal: [0, 540, 1200, 260],
    })
  })

  test('Editor: files, the editor over the terminal, and the chat on the right', () => {
    expect(screen(built('editor'))).toEqual({
      'chats+files': [0, 0, 240, 800],
      editor: [240, 0, 540, 540],
      terminal: [240, 540, 540, 260],
      chat: [780, 0, 420, 800],
    })
  })
})

describe('opening and closing keeps proportions', () => {
  const ninety = () => restored(row(card('chat', { weight: 9 }), card('p.main', { weight: 1 })))
  const ratio = (dock: Dock) => width(dock, 'chat') / width(dock, 'p.main')

  test('a new card leaves the others in the same ratio', () => {
    for (const panel of ['editor', 'plugins']) {
      const dock = ninety()
      dock.setArea(3000, 800) // wide enough that nothing is down to its minimum
      dock.show(panel)
      expect(ratio(dock)).toBeCloseTo(9, 1)
    }
  })

  test('a card is never squeezed below its minimum to make room', () => {
    const dock = ninety()
    dock.show('editor')
    expect(width(dock, 'p.main')).toBe(100)
  })

  test('closing it again puts everything back', () => {
    const dock = ninety()
    const before = screen(dock)
    dock.show('editor')
    dock.close('editor')
    expect(screen(dock)).toEqual(before)
  })

  test('closing one of three shares its room in proportion', () => {
    const dock = restored(row(card('chat', { weight: 6 }), card('p.main', { weight: 2 }), card('editor', { weight: 4 })))
    dock.close('editor')
    expect([width(dock, 'chat'), width(dock, 'p.main')]).toEqual([900, 300])
  })

  test.each([
    ['agent', 'chats'],
    ['agent', 'files'],
    ['agent', 'chat'],
    ['agent', 'editor'],
    ['agent', 'terminal'],
    ['editor', 'files'],
    ['editor', 'chat'],
    ['editor', 'editor'],
    ['editor', 'terminal'],
  ] as const)('in %s, closing and reopening %s puts it back where it was', (preset, panel) => {
    const dock = built(preset)
    const before = screen(dock)
    dock.close(panel)
    expect(dock.panelIds()).not.toContain(panel)
    dock.show(panel)
    expect(screen(dock)).toEqual(before)
  })

  test('a sidebar keeps its width as cards beside it come and go', () => {
    const dock = built()
    dock.close('editor')
    expect([width(dock, 'chats'), width(dock, 'chat')]).toEqual([240, 960])
    dock.show('plugins')
    expect([width(dock, 'chats'), width(dock, 'plugins')]).toEqual([240, 360])
    dock.hide('editor')
  })

  test('a window resize changes the shared cards, not the fixed ones', () => {
    const dock = built()
    dock.setArea(1600, 800)
    expect([width(dock, 'chats'), width(dock, 'chat'), width(dock, 'editor')]).toEqual([240, 680, 680])
    expect(box(dock, 'terminal').height).toBe(260)
  })

  test('closing what a panel was beside sends it home instead', () => {
    const dock = built()
    dock.close('editor')
    dock.close('chat')
    dock.close('chats')
    dock.close('files')
    dock.show('editor')
    expect(dock.panelIds()).toContain('editor')
  })
})

describe('where a new panel goes', () => {
  test('by its declared location, next to the built-in panel there', () => {
    const dock = built()
    dock.show('p.side')
    expect(cardOf(dock, 'p.side').tabs).toEqual(['chats', 'files', 'p.side'])
    dock.show('console')
    expect(cardOf(dock, 'console').tabs).toEqual(['terminal', 'console'])
    dock.show('p.main')
    expect(cardOf(dock, 'p.main').tabs).toEqual(['chat', 'p.main'])
    dock.show('plugins')
    expect(box(dock, 'plugins').x).toBe(box(dock, 'chat').x + width(dock, 'chat'))
    expect(width(dock, 'plugins')).toBe(360)
  })

  test('into an empty dock, filling it', () => {
    const dock = restored(null)
    expect(screen(dock)).toEqual({})
    dock.show('files')
    expect(screen(dock)).toEqual({ files: [0, 0, 1200, 800] })
    dock.show('chat')
    expect(width(dock, 'files')).toBe(240)
  })

  test('without taking the front from the tab there, if asked not to', () => {
    const dock = built()
    dock.show('console', { activate: false })
    expect(dock.isShown('terminal')).toBe(true)
    expect(dock.isVisible('console')).toBe(true)
    expect(dock.isShown('console')).toBe(false)
  })
})

describe('hiding', () => {
  test('keeps the place and size', () => {
    const dock = built()
    const before = screen(dock)
    for (const panel of ['editor', 'terminal', 'chats']) {
      dock.hide(panel)
      expect(dock.isVisible(panel)).toBe(false)
      dock.show(panel)
    }
    expect(screen(dock)).toEqual(before)
  })

  test('putting a panel away hides its whole card, other tabs and all', () => {
    const dock = restored(column(card('chat'), card('terminal console', { px: 200 })))
    dock.putAway('terminal')
    expect([dock.isVisible('terminal'), dock.isVisible('console')]).toEqual([false, false])
  })

  test('on the card with the chat, closes just that panel', () => {
    const dock = restored(card('editor chat'))
    dock.putAway('editor')
    expect(dock.panelIds()).toEqual(['chat'])
    expect(dock.isVisible('chat')).toBe(true)
  })

  test('leaves a background tab alone', () => {
    const dock = restored(card('console terminal'))
    dock.putAway('terminal')
    expect(dock.isVisible('terminal')).toBe(true)
  })

  test('retracting hides a card holding only those panels, else closes just them', () => {
    const dock = built()
    dock.retract(['chats', 'files'])
    expect(dock.panelIds()).toContain('files')
    expect(dock.isVisible('files')).toBe(false)
    const mixed = restored(row(card('files chat'), card('editor')))
    mixed.retract(['chats', 'files'])
    expect(mixed.panelIds()).toEqual(['chat', 'editor'])
  })

  test('the active panel is the front one of the card last worked in, if it shows', () => {
    const dock = built()
    expect(dock.activePanel()).toBe('chat')
    dock.focus(cardOf(dock, 'files').id)
    expect(dock.activePanel()).toBe('chats')
    dock.hide('chats')
    expect(dock.activePanel()).toBeNull()
    dock.show('editor')
    dock.close('editor')
    expect(dock.activePanel()).not.toBeNull()
  })
})

describe('moving', () => {
  test('split takes a panel off its card, to one side of it', () => {
    const dock = built()
    dock.split('files', 'bottom')
    expect(box(dock, 'files')).toEqual({ x: 0, y: 270, width: 240, height: 270 })
    // Alone on its card, there's nothing to split from.
    const before = screen(dock)
    dock.split('files', 'left')
    expect(screen(dock)).toEqual(before)
  })

  test('to an edge, at the default size for that edge', () => {
    const dock = built()
    dock.toEdge('files', 'right')
    expect(box(dock, 'files')).toEqual({ x: 840, y: 0, width: 360, height: 800 })
    dock.toEdge('chat', 'bottom')
    expect(box(dock, 'chat')).toEqual({ x: 0, y: 540, width: 1200, height: 260 })
  })

  test('the preview is exactly where the drop puts it', () => {
    const dock = built()
    const target = { to: 'beside', card: cardOf(dock, 'editor').id, side: 'bottom' } as const
    const preview = dock.preview({ panel: 'files' }, target)!
    expect(dock.drop({ panel: 'files' }, target)).toBe(true)
    expect(box(dock, 'files')).toEqual(preview)
    expect(dock.activePanel()).toBe('files')
  })

  test('a closed panel dragged in from the rail opens where it is dropped, as the preview showed', () => {
    const dock = built()
    dock.close('files')
    expect(dock.view().cards.some((c) => c.tabs.includes('files'))).toBe(false)
    const before = screen(dock)
    const target = { to: 'beside', card: cardOf(dock, 'editor').id, side: 'bottom' } as const
    const preview = dock.preview({ panel: 'files' }, target)!
    // Working out the preview changes nothing.
    expect(screen(dock)).toEqual(before)
    expect(dock.drop({ panel: 'files' }, target)).toBe(true)
    expect(box(dock, 'files')).toEqual(preview)
    expect(dock.activePanel()).toBe('files')
  })

  test('a closed panel dropped as a tab joins that card in front', () => {
    const dock = built()
    dock.close('files')
    const chat = cardOf(dock, 'chat').id
    expect(dock.drop({ panel: 'files' }, { to: 'tab', card: chat, index: 0 })).toBe(true)
    expect(cardOf(dock, 'chat').tabs).toEqual(['files', 'chat'])
    expect(cardOf(dock, 'files').front).toBe('files')
  })

  test('a drop that changes nothing has no preview', () => {
    const dock = built()
    const target = { to: 'tab', card: cardOf(dock, 'chat').id } as const
    expect(dock.preview({ panel: 'chat' }, target)).toBeNull()
    expect(dock.drop({ panel: 'chat' }, target)).toBe(false)
  })
})

describe('resizing', () => {
  test('dragging a sash moves room between its two sides, and back again exactly', () => {
    const dock = built()
    const before = screen(dock)
    const sash = dock.view().sashes.find((s) => s.direction === 'row' && s.box.x === 720)!
    const resize = dock.resizer(sash.row, sash.index)
    resize(100)
    expect([width(dock, 'chats'), width(dock, 'chat'), width(dock, 'editor')]).toEqual([240, 580, 380])
    resize(0)
    expect(screen(dock)).toEqual(before)
  })

  test('a resized card keeps the new size through hiding and closing', () => {
    const dock = built()
    dock.resizePanel('editor', 300)
    expect(width(dock, 'editor')).toBe(300)
    dock.hide('editor')
    dock.show('editor')
    expect(width(dock, 'editor')).toBe(300)
    dock.close('editor')
    dock.show('editor')
    expect(width(dock, 'editor')).toBe(300)
    dock.resizePanel('chats', 300)
    expect(width(dock, 'chats')).toBe(300)
  })

  test('a card can start or stop keeping its size, without moving', () => {
    const dock = built()
    const before = screen(dock)
    expect(cardOf(dock, 'files').keep).toEqual({ axis: 'width', on: true })
    dock.toggleKeepSize('files')
    expect(cardOf(dock, 'files').keep!.on).toBe(false)
    expect(screen(dock)).toEqual(before)
    dock.toggleKeepSize('files')
    expect(screen(dock)).toEqual(before)
    // Alone in the dock there's no row to keep a size along.
    expect(cardOf(restored(card('chat')), 'chat').keep).toBeNull()
  })
})

describe('full screen', () => {
  test('a card fills the dock, and goes back to where it was', () => {
    const dock = built()
    const before = screen(dock)
    dock.toggleFullScreen('files')
    expect(box(dock, 'files')).toEqual({ x: 0, y: 0, width: 1200, height: 800 })
    expect(cardOf(dock, 'files').front).toBe('files')
    expect(cardOf(dock, 'chat').covered).toBe(true)
    expect(dock.view().sashes).toEqual([])
    // Covered panels are still open as far as the rest of Tinkr is concerned.
    expect(dock.isVisible('chat')).toBe(true)
    dock.toggleFullScreen('files')
    expect(screen(dock)).toEqual(before)
    expect(dock.view().cards.some((c) => c.covered || c.fullScreen)).toBe(false)
  })

  test('it ends when something else asks to be seen, or the card goes away', () => {
    const dock = built()
    const full = () => dock.view().cards.some((c) => c.fullScreen)
    const during = (act: () => void) => {
      dock.build('agent')
      dock.toggleFullScreen('chats')
      act()
      return full()
    }
    expect(during(() => dock.show('files'))).toBe(true) // a tab on the same card
    expect(during(() => dock.close('files'))).toBe(true)
    expect(during(() => dock.hide('editor'))).toBe(true) // happens underneath
    expect(during(() => dock.show('chat'))).toBe(false)
    expect(during(() => dock.split('chats', 'bottom'))).toBe(false)
    expect(during(() => dock.resizePanel('chat', 500))).toBe(false)
    expect(during(() => dock.hide('chats'))).toBe(false)
    expect(during(() => dock.build('editor'))).toBe(false)
  })
})

describe('saving and restoring', () => {
  test('a snapshot restores the same screen and the places of closed panels', () => {
    const dock = built()
    dock.resizePanel('editor', 333)
    const full = screen(dock)
    dock.close('editor')
    const next = make()
    expect(next.restore(JSON.parse(JSON.stringify(dock.snapshot())))).toBe(true)
    expect(screen(next)).toEqual(screen(dock))
    next.show('editor')
    expect(screen(next)).toEqual(full)
  })

  test("accepts Vue's reactive objects, and leaves them unchanged", () => {
    const saved = { tinkrLayout: 1, root: card('chat'), places: { editor: { mates: ['chat'] } } }
    const input = reactive(structuredClone(saved))
    expect(make().restore(input)).toBe(true)
    expect(input).toEqual(saved)
  })

  test('drops panels nothing has registered, and repeats', () => {
    const dock = restored(row(card('chat gone.panel'), card('gone.other'), card('chat editor', { front: 'chat' })))
    expect(dock.panelIds()).toEqual(['chat', 'editor'])
  })

  test("anything that isn't a layout is refused, changing nothing", () => {
    const dock = built()
    const before = screen(dock)
    const junk = [null, 'x', {}, { panels: {} }, { tinkrLayout: 1 }, { tinkrLayout: 1, root: { direction: 'diagonal', children: [] } }, { grid: {} }]
    for (const j of junk) expect(dock.restore(j)).toBe(false)
    expect(screen(dock)).toEqual(before)
  })

  test('a layout saved by dockview is converted', () => {
    const leaf = (id: string, views: string[], size: number, visible?: boolean) => ({ type: 'leaf', data: { id, views, activeView: views.at(-1) }, size, ...(visible === false ? { visible } : {}) })
    const old = {
      grid: {
        orientation: 'VERTICAL',
        width: 1200,
        height: 800,
        root: {
          type: 'branch',
          size: 1200,
          data: [
            { type: 'branch', size: 540, data: [leaf('1', ['chats', 'files'], 240), leaf('2', ['chat'], 640), leaf('3', ['editor'], 320)] },
            leaf('4', ['terminal'], 260, false),
          ],
        },
      },
      panels: {},
      tinkrPlaces: { console: { mates: ['terminal'], width: 0, height: 0 }, plugins: { mates: [], side: { direction: 'right', panel: 'editor' }, width: 300, height: 540 } },
    }
    const dock = make()
    expect(dock.restore(old)).toBe(true)
    expect(screen(dock)).toEqual({ 'chats+files': [0, 0, 240, 800], chat: [240, 0, 640, 800], editor: [880, 0, 320, 800] })
    expect(dock.isShown('files')).toBe(true)
    dock.show('terminal')
    expect(box(dock, 'terminal').height).toBe(260)
    dock.show('plugins')
    expect(width(dock, 'plugins')).toBe(300)
    expect(box(dock, 'plugins').x).toBe(box(dock, 'editor').x + width(dock, 'editor'))
  })

  test('a hidden card dockview saved as longer than the window is cut down', () => {
    const leaf = (view: string, size: number, visible = true) => ({ type: 'leaf', data: { id: view, views: [view], activeView: view }, size, ...(visible ? {} : { visible }) })
    const dock = make()
    dock.restore({
      grid: {
        orientation: 'HORIZONTAL',
        width: 1200,
        height: 800,
        root: { type: 'branch', size: 800, data: [leaf('chat', 600), { type: 'branch', size: 600, data: [leaf('editor', 500), leaf('terminal', 820, false)] }] },
      },
    })
    dock.show('terminal')
    expect(box(dock, 'terminal').height).toBe(267)
  })

  test('an empty dockview layout is a real one', () => {
    const dock = built()
    expect(dock.restore({ grid: { root: { type: 'branch', data: [] }, orientation: 'HORIZONTAL' } })).toBe(true)
    expect(dock.panelIds()).toEqual([])
  })

  test('every change is announced', () => {
    const dock = built()
    let calls = 0
    const stop = dock.onChange(() => calls++)
    dock.hide('editor')
    dock.show('editor')
    dock.close('editor')
    stop()
    dock.show('editor')
    expect(calls).toBe(3)
  })
})

describe('room for the labelled side bar', () => {
  const headed = (wanted: number, width = 1200, height = 800) => {
    const dock = new Dock(registered, () => 8, () => wanted)
    dock.setArea(width, height)
    dock.restore({ tinkrLayout: 1, root: row(card('chats files', { px: 240 }), card('chat')) })
    return dock
  }

  test('shortens the top-left Chats card from the top', () => {
    const dock = headed(300)
    expect(dock.view().head).toEqual({ x: 0, y: 0, width: 240, height: 300 })
    expect(box(dock, 'chats')).toEqual({ x: 0, y: 308, width: 240, height: 492 })
    expect(box(dock, 'chat').y).toBe(0)
  })

  test('is left out when it wouldn’t fit whole above a usable card', () => {
    expect(headed(800 - 8 - 220).view().head!.height).toBe(572)
    expect(headed(800 - 8 - 219).view().head).toBeUndefined()
  })

  test('is not made when nothing wants it, in a narrow window, or above another panel', () => {
    expect(headed(0).view().head).toBeUndefined()
    expect(headed(300, 600).view().head).toBeUndefined()
    const dock = headed(300)
    dock.restore({ tinkrLayout: 1, root: row(card('chat', { px: 240 }), card('editor')) })
    expect(dock.view().head).toBeUndefined()
  })
})
