import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { OPENABLE, TEXT_SHOWN, needsBytes, previewOf } from '../src/chat/filePreview'

const bytes = (text: string) => new TextEncoder().encode(text)
const of = (name: string, content: Uint8Array | null = bytes('hello')) => previewOf(name, `/p/${name}`, content)

describe('previewing a project file', () => {
  test('pictures, sound, video and pages are the cards a chat shows', () => {
    expect(of('a.PNG')).toMatchObject({ kind: 'image', mediaType: 'image/png', data: btoa('hello'), title: 'a.PNG' })
    expect(of('a.svg')).toMatchObject({ kind: 'image', mediaType: 'image/svg+xml' })
    expect(of('a.mp3')).toMatchObject({ kind: 'audio', mediaType: 'audio/mpeg' })
    expect(of('a.webm')).toMatchObject({ kind: 'video' })
    expect(of('a.html')).toMatchObject({ kind: 'html', html: 'hello' })
  })

  test('anything that reads as text is shown as text', () => {
    expect(of('a.md')).toMatchObject({ kind: 'text', markdown: true, text: 'hello', cut: false })
    expect(of('a.cs')).toMatchObject({ kind: 'text', markdown: false })
    expect(of('Makefile')).toMatchObject({ kind: 'text' })
  })

  test('a long text is cut, even in the middle of a character', () => {
    const long = bytes(`${'x'.repeat(TEXT_SHOWN - 1)}é and more`)
    const view = of('a.txt', long)
    expect(view).toMatchObject({ kind: 'text', cut: true })
    expect(view.kind === 'text' && view.text.length).toBe(TEXT_SHOWN - 1)
  })

  test('what isn’t text or media can only be opened elsewhere', () => {
    expect(of('a.pdf', null)).toMatchObject({ kind: 'file', openable: true, path: '/p/a.pdf' })
    expect(of('a.exe', new Uint8Array([77, 90, 0, 0]))).toMatchObject({ kind: 'file', openable: false })
    expect(of('a.bin', new Uint8Array([200, 201, 202]))).toMatchObject({ kind: 'file', openable: false })
    expect(needsBytes('a.pdf')).toBe(false)
  })

  test('the app refuses to open anything this list leaves out', () => {
    const rust = readFileSync('src-tauri/src/plugins.rs', 'utf8').match(/const DOCUMENTS[^=]*= \[([^\]]*)\]/)![1]!
    expect([...rust.matchAll(/"(\w+)"/g)].map((m) => m[1])).toEqual(OPENABLE)
  })
})
