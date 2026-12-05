import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { readFileSync } from 'node:fs'
import { isPicturePath, markupName, maskName, pictureDataUrl } from '../src/markup/files'
import {
  amend, commit, cropRect, drawingOrder, emptyDoc, handles, hasAreas, hits, isEmpty, move, nextId, notesText, numberOf,
  redo, removeShape, replaceShape, resize, shapeAt, startHistory, tooSmall, undo, withNotes, type Doc, type Shape,
} from '../src/markup/model'
import { addToMessage, copyPng, savePng } from '../src/markup/output'
import { dragShape, startShape, toolForKey, TOOLS } from '../src/markup/tools'
import { useChat } from '../src/stores/chat'
import { useMarkup } from '../src/stores/markup'
import { useWorkspace } from '../src/stores/workspace'
import { FakeFs, FakeHost } from './fakeFs'

const base = { color: '#ff3b30', width: 4 }
const rect: Shape = { ...base, id: 1, kind: 'rect', a: { x: 10, y: 10 }, b: { x: 110, y: 60 } }
const line: Shape = { ...base, id: 2, kind: 'line', a: { x: 0, y: 0 }, b: { x: 100, y: 100 } }
const area: Shape = { ...base, id: 3, kind: 'area', form: 'box', a: { x: 0, y: 0 }, b: { x: 200, y: 200 }, note: '' }
const lasso: Shape = { ...base, id: 4, kind: 'area', form: 'lasso', points: [{ x: 300, y: 0 }, { x: 400, y: 0 }, { x: 350, y: 80 }], note: '' }
const pin: Shape = { ...base, id: 5, kind: 'pin', at: { x: 50, y: 50 }, note: '' }
const doc = (...shapes: Shape[]): Doc => ({ shapes, crop: null })

describe('grabbing marks', () => {
  test('a box is grabbed by its outline, an area anywhere inside', () => {
    expect(hits(rect, { x: 10, y: 30 }, 3)).toBe(true)
    expect(hits(rect, { x: 60, y: 35 }, 3)).toBe(false)
    expect(hits(area, { x: 100, y: 150 }, 3)).toBe(true)
    expect(hits(lasso, { x: 350, y: 30 }, 3)).toBe(true)
    expect(hits(lasso, { x: 305, y: 70 }, 3)).toBe(false)
  })

  test('lines, ellipses, text and pins', () => {
    expect(hits(line, { x: 51, y: 50 }, 3)).toBe(true)
    expect(hits(line, { x: 80, y: 20 }, 3)).toBe(false)
    const ellipse: Shape = { ...base, id: 6, kind: 'ellipse', a: { x: 0, y: 0 }, b: { x: 100, y: 60 } }
    expect(hits(ellipse, { x: 100, y: 30 }, 3)).toBe(true)
    expect(hits(ellipse, { x: 50, y: 30 }, 3)).toBe(false)
    const text: Shape = { ...base, id: 7, kind: 'text', at: { x: 0, y: 0 }, text: 'hello\nthere' }
    expect(hits(text, { x: 20, y: 30 }, 0)).toBe(true)
    expect(hits(pin, { x: 55, y: 55 }, 0)).toBe(true)
    expect(hits(pin, { x: 80, y: 50 }, 0)).toBe(false)
  })

  test('the topmost mark wins: pins over lines over areas', () => {
    const shapes = [pin, line, area]
    expect(drawingOrder(shapes).map((s) => s.id)).toEqual([3, 2, 5])
    expect(shapeAt(shapes, { x: 50, y: 50 }, 3)?.id).toBe(5)
    expect(shapeAt(shapes, { x: 90, y: 90 }, 3)?.id).toBe(2)
    expect(shapeAt(shapes, { x: 150, y: 20 }, 3)?.id).toBe(3)
    expect(shapeAt(shapes, { x: 900, y: 900 }, 3)).toBeNull()
  })
})

describe('moving and resizing', () => {
  test('every kind moves', () => {
    expect(move(rect, 5, -5)).toMatchObject({ a: { x: 15, y: 5 }, b: { x: 115, y: 55 } })
    expect(move(pin, 1, 2)).toMatchObject({ at: { x: 51, y: 52 } })
    expect(move(lasso, 1, 1)).toMatchObject({ points: [{ x: 301, y: 1 }, { x: 401, y: 1 }, { x: 351, y: 81 }] })
  })

  test('a corner is pulled with the opposite one staying, even across it', () => {
    expect(handles(rect)).toHaveLength(4)
    expect(resize(rect, 0, { x: 0, y: 0 })).toMatchObject({ a: { x: 110, y: 60 }, b: { x: 0, y: 0 } })
    expect(resize(rect, 2, { x: -20, y: -20 })).toMatchObject({ a: { x: 10, y: 10 }, b: { x: -20, y: -20 } })
    expect(resize(line, 1, { x: 7, y: 8 })).toMatchObject({ a: { x: 0, y: 0 }, b: { x: 7, y: 8 } })
    expect(handles(pin)).toEqual([])
    expect(resize(pin, 0, { x: 1, y: 1 })).toBe(pin)
  })

  test('stray clicks and empty lassos are too small', () => {
    expect(tooSmall({ ...rect, b: { x: 11, y: 11 } }, 4)).toBe(true)
    expect(tooSmall(rect, 4)).toBe(false)
    expect(tooSmall(pin, 4)).toBe(false)
    expect(tooSmall({ ...lasso, form: 'lasso', points: [{ x: 0, y: 0 }, { x: 90, y: 90 }] } as Shape, 4)).toBe(true)
    expect(tooSmall(lasso, 4)).toBe(false)
    expect(tooSmall({ ...lasso, points: [{ x: 0, y: 0 }, { x: 40, y: 40 }, { x: 90, y: 90 }] } as Shape, 4)).toBe(true)
  })
})

describe('undo and redo', () => {
  test('steps back and forth, and a new change drops what was undone', () => {
    const one = doc(rect)
    const two = doc(rect, line)
    let h = commit(commit(startHistory(), one), two)
    h = undo(h)
    expect(h.doc).toBe(one)
    h = redo(h)
    expect(h.doc).toBe(two)
    h = commit(undo(h), doc(pin))
    expect(h.future).toEqual([])
    expect(redo(h)).toBe(h)
    expect(undo(undo(undo(h))).doc).toEqual(emptyDoc())
    expect(commit(h, h.doc)).toBe(h)
  })

  test('typing a note is one step', () => {
    let h = commit(startHistory(), doc(pin))
    h = commit(h, doc({ ...pin, note: 'a' } as Shape))
    h = amend(h, doc({ ...pin, note: 'ab' } as Shape))
    expect(undo(h).doc.shapes[0]).toBe(pin)
  })

  test('replacing, removing and numbering ids', () => {
    expect(nextId(doc(rect, pin))).toBe(6)
    expect(nextId(emptyDoc())).toBe(1)
    expect(replaceShape(doc(rect), { ...rect, color: '#000000' }).shapes[0]!.color).toBe('#000000')
    expect(removeShape(doc(rect, pin), 1).shapes).toEqual([pin])
  })
})

describe('numbers, notes and crop', () => {
  const marked = doc({ ...pin, note: 'too\nbig' } as Shape, rect, { ...area, note: '' } as Shape, { ...lasso, note: 'remove' } as Shape)

  test('pins and areas are numbered together, in the order made', () => {
    expect([numberOf(marked, 3), numberOf(marked, 4), numberOf(marked, 5)]).toEqual([1, 2, 3])
    expect(notesText(marked, 'a.png')).toBe('Marks on a.png:\n2. remove\n3. too big')
    expect(notesText(doc(area), 'a.png')).toBe('')
  })

  test('notes are replaced in the draft, not repeated', () => {
    const first = 'Marks on a.png:\n1. x'
    const second = 'Marks on a.png:\n1. y'
    expect(withNotes('', first, '')).toBe(first)
    expect(withNotes('Look', first, '')).toBe(`Look\n\n${first}`)
    expect(withNotes(`Look\n\n${first}\n\nThanks`, second, first)).toBe(`Look\n\n${second}\n\nThanks`)
    expect(withNotes(`Look\n\n${first}\n\nThanks`, '', first)).toBe('Look\n\nThanks')
    expect(withNotes(`Look\n\n${first}`, first, '')).toBe(`Look\n\n${first}`)
    // Sent since: the old block is gone, so the new one is added.
    expect(withNotes('Again', second, first)).toBe(`Again\n\n${second}`)
  })

  test('a crop is whole pixels inside the picture, and never a sliver', () => {
    const picture = { width: 100, height: 80 }
    expect(cropRect({ x: 90.4, y: 70 }, { x: -20, y: 9.6 }, picture)).toEqual({ x: 0, y: 10, width: 90, height: 60 })
    expect(cropRect({ x: 5, y: 5 }, { x: 9, y: 60 }, picture)).toBeNull()
    expect(isEmpty({ shapes: [], crop: { x: 0, y: 0, width: 9, height: 9 } })).toBe(false)
  })

  test('only areas make a mask', () => {
    expect(hasAreas(doc(pin, rect))).toBe(false)
    expect(hasAreas(doc(pin, lasso))).toBe(true)
  })
})

describe('tools', () => {
  const style = { id: 1, color: '#ff3b30', width: 4 }
  const at = { x: 1, y: 2 }

  test('each has its own key', () => {
    expect(new Set(TOOLS.map((t) => t.key)).size).toBe(TOOLS.length)
    expect(toolForKey('B')).toBe('box')
    expect(toolForKey('s')).toBe('area')
    expect(toolForKey('Enter')).toBeNull()
  })

  test('a drag draws the shape of the tool', () => {
    expect(startShape('box', at, style, 'box')).toMatchObject({ kind: 'rect', a: at, b: at })
    expect(startShape('highlighter', at, style, 'box')).toMatchObject({ kind: 'highlight', points: [at] })
    expect(startShape('area', at, style, 'lasso')).toMatchObject({ kind: 'area', form: 'lasso', points: [at] })
    expect(startShape('select', at, style, 'box')).toBeNull()
    expect(startShape('crop', at, style, 'box')).toBeNull()
    const pen = startShape('pen', at, style, 'box')!
    expect(dragShape(pen, { x: 1.5, y: 2 }, 2)).toBe(pen)
    expect(dragShape(pen, { x: 9, y: 2 }, 2)).toMatchObject({ points: [at, { x: 9, y: 2 }] })
    expect(dragShape(startShape('arrow', at, style, 'box')!, { x: 9, y: 9 }, 2)).toMatchObject({ a: at, b: { x: 9, y: 9 } })
  })
})

describe('picture files', () => {
  test('which are pictures: by extension, whatever its case; SVG is text', () => {
    for (const yes of ['/p/a.png', 'C:\\a\\B.JPG', 'x.jpeg', 'x.Gif', 'x.webp']) expect(isPicturePath(yes)).toBe(true)
    for (const no of ['a.svg', 'a.pngx', 'png', 'a.png/readme', 'a.constructor']) expect(isPicturePath(no)).toBe(false)
  })

  test('bytes become a data address, however many', () => {
    expect(pictureDataUrl('a.JPG', new Uint8Array([1, 2, 3]))).toBe('data:image/jpeg;base64,AQID')
    const big = new Uint8Array(200_000).fill(7)
    expect(pictureDataUrl('a.png', big)).toBe(`data:image/png;base64,${Buffer.from(big).toString('base64')}`)
  })

  test('what a marked-up copy is called', () => {
    expect(markupName('shot.PNG')).toBe('shot-markup.png')
    expect(markupName('shot-markup.png')).toBe('shot-markup.png')
    expect(maskName('shot-markup.png')).toBe('shot-mask.png')
    expect(markupName('A/B: "c"?')).toBe('A B c-markup.png')
    expect(markupName('...')).toBe('picture-markup.png')
  })
})

describe('marks that are remembered', () => {
  beforeEach(() => setActivePinia(createPinia()))

  test('a copy leads back to its original, and only the latest few are kept', () => {
    const markup = useMarkup()
    const marked = (src: string) => ({ src, name: src, history: startHistory(), notes: '' })
    markup.keep(marked('a'))
    markup.copied('a-copy', 'a')
    expect(markup.find('a-copy')?.src).toBe('a')
    for (let i = 0; i < 12; i++) markup.keep(marked(`p${i}`))
    expect(markup.find('a')).toBeUndefined()
    expect(markup.find('a-copy')).toBeUndefined()
    expect(markup.find('p0')?.src).toBe('p0')
  })
})

describe('getting a marked-up picture out', () => {
  const png = () => new Blob([new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])], { type: 'image/png' })
  const source = 'data:image/png;base64,AAAA'
  const noted = (note: string) => commit(startHistory(), doc({ ...pin, note } as Shape))
  let fs: FakeFs

  beforeEach(async () => {
    setActivePinia(createPinia())
    fs = new FakeFs({ '/p/a.ts': '' })
    useWorkspace().configure({ fs, host: new FakeHost(fs) })
    await useWorkspace().openFolder('/p')
  })

  test('adding attaches it with its notes; updating takes its place and replaces them', async () => {
    const chat = useChat()
    chat.draft = 'Please fix'
    expect(await addToMessage({ png: png(), source, name: 'shot.png', history: noted('left') })).toBe(true)
    expect(chat.draftAttachments.map((a) => a.name)).toEqual(['shot-markup.png'])
    expect(chat.draft).toBe('Please fix\n\nMarks on shot-markup.png:\n1. left')
    const first = chat.draftAttachments[0]!
    // The thumbnail leads back to the original and its marks.
    expect(useMarkup().find(`data:${first.mediaType};base64,${first.data}`)?.src).toBe(source)

    await addToMessage({ png: png(), source, name: 'shot.png', history: noted('right'), replace: first.id })
    expect(chat.draftAttachments).toHaveLength(1)
    expect(chat.draftAttachments[0]!.id).not.toBe(first.id)
    expect(chat.draft).toBe('Please fix\n\nMarks on shot-markup.png:\n1. right')
  })

  test('saving writes the bytes where the user says', async () => {
    const asked: string[] = []
    const path = await savePng(Promise.resolve(png()), 'a-markup.png', async (suggested) => (asked.push(suggested), '/p/out.PNG'))
    expect(asked).toEqual(['/p/a-markup.png'])
    expect(path).toBe('/p/out.PNG')
    expect([...(await fs.readBytes('/p/out.PNG'))].slice(0, 4)).toEqual([137, 80, 78, 71])
  })

  test('a name without .png is asked about again, never written as it is', async () => {
    const asked: string[] = []
    const answers = ['/p/out', '/p/out.png']
    expect(await savePng(Promise.resolve(png()), 'a.png', async (s) => (asked.push(s), answers.shift()!))).toBe('/p/out.png')
    expect(asked[1]).toBe('/p/out.png')
    expect(fs.writes).toEqual(['/p/out.png'])
    await expect(savePng(Promise.resolve(png()), 'a.png', async () => '/p/out.jpg')).rejects.toThrow(/\.png/)
    expect(await savePng(Promise.resolve(png()), 'a.png', async () => null)).toBeNull()
    expect(fs.writes).toEqual(['/p/out.png'])
  })

  test('the webview may write bytes', () => {
    const capability = JSON.parse(readFileSync(new URL('../src-tauri/capabilities/default.json', import.meta.url), 'utf8'))
    expect(capability.permissions).toContain('fs:allow-write-file')
  })

  test('the clipboard is asked at once, and a refusal is reported', async () => {
    const had = { item: globalThis.ClipboardItem, clipboard: Object.getOwnPropertyDescriptor(navigator, 'clipboard') }
    const written: unknown[] = []
    globalThis.ClipboardItem = class {
      constructor(readonly items: unknown) {}
    } as never
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { write: async (items: unknown[]) => void written.push(...items) } })
    try {
      const done = copyPng(new Promise<Blob>(() => {}))
      expect(written).toHaveLength(1) // before anything was awaited
      await done
      globalThis.ClipboardItem = undefined as never
      await expect(copyPng(Promise.resolve(png()))).rejects.toThrow()
    } finally {
      globalThis.ClipboardItem = had.item
      if (had.clipboard) Object.defineProperty(navigator, 'clipboard', had.clipboard)
      else delete (navigator as { clipboard?: unknown }).clipboard
    }
  })
})
