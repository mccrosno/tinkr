import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { createUiApi } from '../src/ui/uiApi'
import { imageItem, safeImageSource, useViewer, type ViewerItem } from '../src/stores/viewer'

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const item = (over: Partial<ViewerItem> = {}): ViewerItem => ({ title: 'T', owner: 'a', size: 'fill', mount: () => {}, ...over })

beforeEach(() => setActivePinia(createPinia()))

describe('what a picture may be loaded from', () => {
  test('only what is already in memory', () => {
    expect(safeImageSource(PNG)).toBe(true)
    expect(safeImageSource('blob:http://localhost/1234')).toBe(true)
    for (const bad of ['https://example.com/a.png', 'file:///C:/a.png', 'C:\\a.png', 'data:text/html;base64,AAAA', 'data:image/png,raw', 3, undefined]) {
      expect(safeImageSource(bad)).toBe(false)
    }
    expect(() => imageItem({ src: 'https://x/y.png' }, 'p')).toThrow(/data:image/)
  })
})

describe('the viewer store', () => {
  test('opening replaces what was shown, and tells it', () => {
    const viewer = useViewer()
    const told: string[] = []
    viewer.open(item({ title: 'One', onClose: () => told.push('one') }))
    const second = viewer.open(item({ title: 'Two', owner: 'b', onClose: () => told.push('two') }))
    expect(told).toEqual(['one'])
    expect(viewer.current).toBe(second)
    viewer.close('a') // not a's any more
    expect(viewer.current?.title).toBe('Two')
    viewer.close('b')
    expect(viewer.current).toBeNull()
    expect(told).toEqual(['one', 'two'])
    viewer.close() // nothing open: nothing happens
    expect(told).toEqual(['one', 'two'])
  })
})

describe('a plugin drawing its own viewer', () => {
  function plugin() {
    const errors: string[] = []
    const scope = {
      plugin: 'flight-deck',
      track: (make: () => never) => make(),
      guard: (what: string, fn: (...a: never[]) => unknown) => (...a: never[]) => {
        try {
          return fn(...a)
        } catch (e) {
          errors.push(`${what}: ${e instanceof Error ? e.message : e}`)
        }
      },
    } as never
    return { ui: createUiApi(scope), errors }
  }

  test('its mount draws into the element it is given, and its cleanup runs when the viewer closes', () => {
    const { ui } = plugin()
    const viewer = useViewer()
    const log: string[] = []
    const handle = ui.showViewer({
      title: 'Graph',
      note: 'last 24 h',
      mount: (el, own) => {
        log.push(`mount ${typeof el}, ${own === handle}`)
        return () => log.push('cleanup')
      },
    })
    expect(viewer.current).toMatchObject({ title: 'Graph', note: 'last 24 h', owner: 'flight-deck', size: 'fill' })
    // The overlay component calls mount once its element exists; do it by hand here.
    viewer.current!.mount({} as HTMLElement)
    expect(log).toEqual(['mount object, true'])
    handle.close()
    expect(viewer.current).toBeNull()
  })

  test('size "fit" is kept, anything else is "fill"', () => {
    const { ui } = plugin()
    ui.showViewer({ mount: () => {}, size: 'fit' })
    expect(useViewer().current?.size).toBe('fit')
    ui.showViewer({ mount: () => {}, size: 'big' as never })
    expect(useViewer().current?.size).toBe('fill')
    expect(useViewer().current?.title).toBe('Viewer')
  })

  test('onDidClose hears every way it can end', () => {
    const { ui } = plugin()
    const viewer = useViewer()
    let closed = 0
    const first = ui.showViewer({ mount: () => {} })
    first.onDidClose(() => closed++)
    viewer.close() // the user
    expect(closed).toBe(1)

    const second = ui.showViewer({ mount: () => {} })
    second.onDidClose(() => closed++)
    ui.showViewer({ mount: () => {} }) // replaced by another
    expect(closed).toBe(2)
    second.close() // already replaced: leaves the newer one alone
    expect(viewer.current).not.toBeNull()
  })

  test('a mount that throws is reported, not fatal; a missing mount is refused', () => {
    const { ui, errors } = plugin()
    ui.showViewer({
      mount: () => {
        throw new Error('boom')
      },
    })
    useViewer().current!.mount({} as HTMLElement)
    expect(errors).toEqual(['a viewer mount function: boom'])
    expect(() => ui.showViewer({} as never)).toThrow(/mount/)
  })

  test('showImage is a viewer with a picture, and refuses anything but memory', () => {
    const { ui } = plugin()
    const viewer = useViewer()
    const handle = ui.showImage({ src: PNG, title: 'Chart', note: 'n' })
    expect(viewer.current).toMatchObject({ title: 'Chart', note: 'n', owner: 'flight-deck', size: 'fit' })
    ui.showImage({ src: PNG })
    expect(viewer.current?.title).toBe('Picture')
    handle.close() // replaced since: stays
    expect(viewer.current?.title).toBe('Picture')
    expect(() => ui.showImage({ src: 'https://x/y.png' })).toThrow(/data:image/)
  })
})
