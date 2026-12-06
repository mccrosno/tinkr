import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { createUiApi } from '../src/ui/uiApi'
import { imageItem, safeImageSource, useViewer, webImageItem, type ViewerItem } from '../src/stores/viewer'
import { MOST, canPan, clampView, fitScale, fitView, isFit, panBy, toggleZoom, wheelFactor, zoomAt } from '../src/app/pictureZoom'

const PNG = 'data:image/png;base64,iVBORw0KGgo='
const item = (over: Partial<ViewerItem> = {}): ViewerItem => ({ title: 'T', owner: 'a', size: 'fill', mount: () => {}, ...over })

beforeEach(() => setActivePinia(createPinia()))

describe('zooming and moving a picture', () => {
  const area = { width: 1000, height: 500 }
  const screenshot = { width: 2560, height: 1440 } // fits at 500 / 1440
  const icon = { width: 64, height: 32 } // smaller than the area: shown at its own size

  test('the whole picture is centered, and never blown up past its own size', () => {
    expect(fitScale(screenshot, area)).toBeCloseTo(500 / 1440)
    const fit = fitView(screenshot, area)
    expect(fit.y).toBe(0)
    expect(fit.x).toBeCloseTo((1000 - 2560 * fit.scale) / 2)
    expect(fitView(icon, area)).toEqual({ scale: 1, x: 468, y: 234 })
    expect(isFit(fit, screenshot, area)).toBe(true)
  })

  test('zooming keeps the point under the pointer still', () => {
    const fit = fitView(screenshot, area)
    const zoomed = zoomAt(fit, 2, 300, 200, screenshot, area)
    expect(zoomed.scale).toBe(2)
    // The picture's pixel that was under (300, 200) is still there.
    const before = [(300 - fit.x) / fit.scale, (200 - fit.y) / fit.scale]
    const after = [(300 - zoomed.x) / zoomed.scale, (200 - zoomed.y) / zoomed.scale]
    expect(after[0]).toBeCloseTo(before[0])
    expect(after[1]).toBeCloseTo(before[1])
  })

  test('zoom stops at the whole picture and at 32 times its pixels', () => {
    const fit = fitView(screenshot, area)
    expect(zoomAt(fit, 0.01, 0, 0, screenshot, area)).toEqual(fit)
    expect(zoomAt(fit, 1000, 500, 250, screenshot, area).scale).toBe(MOST)
  })

  test('a zoomed picture can be moved, but not out of sight', () => {
    const zoomed = zoomAt(fitView(screenshot, area), 1, 500, 250, screenshot, area)
    expect(canPan(zoomed, screenshot, area)).toBe(true)
    expect(panBy(zoomed, 10, 0, screenshot, area).x).toBe(zoomed.x + 10)
    // Its edges stop at the area's.
    expect(panBy(zoomed, 99999, 99999, screenshot, area)).toMatchObject({ x: 0, y: 0 })
    expect(panBy(zoomed, -99999, -99999, screenshot, area)).toMatchObject({ x: 1000 - 2560, y: 500 - 1440 })
    // A picture that fits stays centered.
    expect(canPan(fitView(icon, area), icon, area)).toBe(false)
    expect(panBy(fitView(icon, area), 50, 50, icon, area)).toEqual(fitView(icon, area))
  })

  test('only the long side moves while the short one still fits', () => {
    const wide = { width: 4000, height: 100 }
    const view = clampView({ scale: 1, x: -10, y: -40 }, wide, area)
    expect(view).toEqual({ scale: 1, x: -10, y: 200 })
  })

  test('a double click goes to the picture’s own size there, and back to the whole', () => {
    const fit = fitView(screenshot, area)
    const close = toggleZoom(fit, 100, 100, screenshot, area)
    expect(close.scale).toBe(1)
    expect(toggleZoom(close, 100, 100, screenshot, area)).toEqual(fit)
    // Already at its own size: twice that.
    expect(toggleZoom(fitView(icon, area), 500, 250, icon, area).scale).toBe(2)
  })

  test('a wheel notch zooms a little, the same in lines or pixels', () => {
    expect(wheelFactor(-100, 0, 500)).toBeGreaterThan(1.1)
    expect(wheelFactor(100, 0, 500)).toBeLessThan(0.9)
    expect(wheelFactor(-3, 1, 500)).toBeCloseTo(wheelFactor(-48, 0, 500))
    expect(wheelFactor(100, 0, 500) * wheelFactor(-100, 0, 500)).toBeCloseTo(1)
  })
})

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

describe('a web picture the user chose to load', () => {
  test('opens for zooming only: no marking up, and only http or https', () => {
    const item = webImageItem({ src: 'https://example.com/a.png', title: 'Office' }, 'tinkr')
    expect(item).toMatchObject({ title: 'Office', owner: 'tinkr', size: 'fit' })
    expect(item.picture).toBeUndefined()
    for (const bad of ['file:///C:/a.png', 'javascript:alert(1)', 'data:image/png;base64,AAAA', 'C:\\a.png', '']) {
      expect(() => webImageItem({ src: bad }, 'tinkr')).toThrow(/http or https/)
    }
  })

  test('the viewer for plugins still refuses web addresses', () => {
    expect(() => imageItem({ src: 'https://example.com/a.png' }, 'p')).toThrow(/data:image/)
  })
})

describe('what can be marked up', () => {
  test('a picture, by its title; only Tinkr names an attachment to replace', () => {
    expect(imageItem({ src: PNG, title: 'Chart' }, 'p').picture).toEqual({ src: PNG, name: 'Chart' })
    // A plugin's own object can't.
    expect(imageItem({ src: PNG, replace: 3 } as never, 'p').picture).toEqual({ src: PNG, name: 'Picture' })
    expect(imageItem({ src: PNG }, 'tinkr', { replace: 3 }).picture?.replace).toBe(3)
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
