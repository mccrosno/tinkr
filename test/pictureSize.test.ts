import { describe, expect, test } from 'bun:test'
import { CLAUDE_PICTURE, PICTURE_BASE64_MOST, base64Length, claudeSize, needsShrinking, pictureSize, pictureTokens } from '../src/chat/pictureSize'
import { LIMITS, readAttachment } from '../src/chat/attachments'
import type { ShrunkPicture } from '../src/chat/pictureShrink'

// 37 × 21 pictures, made with Pillow.
const SAMPLES: Record<string, string> = {
  png: 'iVBORw0KGgoAAAANSUhEUgAAACUAAAAVCAIAAABOhrD5AAAAJklEQVR4nGM8IRfFQEfARE/LRu0btW/UvlH7Ru0btW/UvlH7qAAARMIBahmRwfsAAAAASUVORK5CYII=',
  gif: 'R0lGODdhJQAVAIEAAMgeWgAAAAAAAAAAACwAAAAAJQAVAEAILwABCBxIsKDBgwgTKlzIsKHDhxAjSpxIsaLFixgzatzIsaPHjyBDihxJsqRJkgEBADs=',
  jpeg: '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wAARCAAVACUDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDLooooPpgooooAKKKKACiiigAooooAKKKKAP/Z',
  // Progressive, with an EXIF block (orientation 6) before the frame header.
  jpegExif:
    '/9j/4AAQSkZJRgABAQAAAQABAAD/4QAiRXhpZgAATU0AKgAAAAgAAQESAAMAAAABAAYAAAAAAAD/2wBDABALDA4MChAODQ4SERATGCgaGBYWGDEjJR0oOjM9PDkzODdASFxOQERXRTc4UG1RV19iZ2hnPk1xeXBkeFxlZ2P/2wBDARESEhgVGC8aGi9jQjhCY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2NjY2P/wgARCAAVACUDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAT/xAAVAQEBAAAAAAAAAAAAAAAAAAAABf/aAAwDAQACEAMQAAABlCmAAAAB/8QAFBABAAAAAAAAAAAAAAAAAAAAMP/aAAgBAQABBQJ//8QAFBEBAAAAAAAAAAAAAAAAAAAAIP/aAAgBAwEBPwFf/8QAFBEBAAAAAAAAAAAAAAAAAAAAIP/aAAgBAgEBPwFf/8QAFBABAAAAAAAAAAAAAAAAAAAAMP/aAAgBAQAGPwJ//8QAFBABAAAAAAAAAAAAAAAAAAAAMP/aAAgBAQABPyF//9oADAMBAAIAAwAAABAAAAAAD//EABQRAQAAAAAAAAAAAAAAAAAAACD/2gAIAQMBAT8QX//EABQRAQAAAAAAAAAAAAAAAAAAACD/2gAIAQIBAT8QX//EABQQAQAAAAAAAAAAAAAAAAAAADD/2gAIAQEAAT8Qf//Z',
  webpLossless: 'UklGRh4AAABXRUJQVlA4TBEAAAAvJAAFAAdQjyJXq/+BiOh/AAA=',
  webpLossy: 'UklGRkQAAABXRUJQVlA4IDgAAAAwAwCdASolABUAPtFmrFCoJaQipWgBABoJZwDKtA8Kmm4AAP7oKu//iHP62/7lNabmoP7ONXFgAA==',
  webpExtended: 'UklGRmgAAABXRUJQVlA4WAoAAAAQAAAAJAAAFAAAQUxQSAoAAAABB1DAiAhERP8DVlA4IDgAAAAwAwCdASolABUAPtFmrFCoJaQipWgBABoJZwDKtA8Kmm4AAP7oKu//iHP62/7lNabmoP7ONXFgAA==',
}
const bytesOf = (b64: string) => new Uint8Array(Buffer.from(b64, 'base64'))

/** The sample PNG claiming to be `width` × `height`: only its header is read. */
function pngOfSize(width: number, height: number, padTo = 0) {
  const b = bytesOf(SAMPLES.png!)
  const out = new Uint8Array(Math.max(b.length, padTo))
  out.set(b)
  new DataView(out.buffer).setUint32(16, width)
  new DataView(out.buffer).setUint32(20, height)
  return out
}

describe('a picture’s size, from its header', () => {
  test('PNG, GIF, JPEG and the three kinds of WebP', () => {
    for (const [name, b64] of Object.entries(SAMPLES)) expect([name, pictureSize(bytesOf(b64))]).toEqual([name, { width: 37, height: 21 }])
    expect(pictureSize(pngOfSize(8000, 6000))).toEqual({ width: 8000, height: 6000 })
  })

  test('anything else is unknown', () => {
    for (const bytes of [[], [1, 2, 3], [0xff, 0xd8, 0xff, 0xd9], [...Buffer.from('GIF8')], [...Buffer.from('%PDF-1.7 ...............................')]]) {
      expect(pictureSize(new Uint8Array(bytes))).toBeNull()
    }
    // A JPEG cut off before its frame header.
    expect(pictureSize(bytesOf(SAMPLES.jpeg!).subarray(0, 100))).toBeNull()
  })
})

describe('the size Claude shrinks a picture to', () => {
  test('matches the API’s examples, on the high-resolution tier', () => {
    // From the vision guide's table: Claude 4.7 and later.
    expect(claudeSize(1920, 1080)).toEqual({ width: 1920, height: 1080 })
    expect(claudeSize(2000, 1500)).toEqual({ width: 2000, height: 1500 })
    expect(claudeSize(3840, 2160)).toEqual({ width: 2576, height: 1449 })
  })

  test('and on the standard tier, with its limits', () => {
    const standard = { edge: 1568, tokens: 1568 }
    expect(claudeSize(1075, 1520, standard)).toEqual({ width: 924, height: 1307 })
    expect(claudeSize(1920, 1080, standard)).toEqual({ width: 1456, height: 819 })
  })

  test('what comes out always fits, tall or wide, and keeps its proportions', () => {
    for (const [w, h] of [[8000, 8000], [12000, 300], [300, 12000], [4032, 3024], [2577, 10]]) {
      const out = claudeSize(w!, h!)
      expect(Math.max(out.width, out.height)).toBeLessThanOrEqual(CLAUDE_PICTURE.edge)
      expect(pictureTokens(out.width, out.height)).toBeLessThanOrEqual(CLAUDE_PICTURE.tokens)
      // Off by at most the rounding of the short side.
      expect(Math.abs(out.width / out.height - w! / h!) / (w! / h!)).toBeLessThan(1 / Math.min(out.width, out.height))
    }
    // A side never goes below one pixel.
    expect(claudeSize(1, 50000)).toEqual({ width: 1, height: 2576 })
  })

  test('only a picture bigger than Claude sees, or than it may be sent as, is shrunk', () => {
    expect(needsShrinking({ width: 1920, height: 1080 }, 3_000_000)).toBe(false)
    expect(needsShrinking({ width: 3840, height: 2160 }, 1_000_000)).toBe(true)
    expect(needsShrinking({ width: 2000, height: 1000 }, (PICTURE_BASE64_MOST / 4) * 3 + 1)).toBe(true)
    expect(needsShrinking(null, 1000)).toBe(false)
    expect(needsShrinking(null, 8_000_000)).toBe(true)
    expect(base64Length(4)).toBe(8)
  })
})

describe('attaching a picture of any size', () => {
  const shrunk: ShrunkPicture = { bytes: new Uint8Array([1, 2, 3]), mediaType: 'image/jpeg', size: { width: 2576, height: 1932 }, from: { width: 8000, height: 6000 } }

  test('one Claude can take is sent as it is', async () => {
    let asked = 0
    const a = await readAttachment(new File([pngOfSize(1920, 1080)], 'shot.png', { type: 'image/png' }), async () => (asked++, shrunk))
    expect(asked).toBe(0)
    expect(a).toMatchObject({ name: 'shot.png', mediaType: 'image/png', data: Buffer.from(pngOfSize(1920, 1080)).toString('base64') })
    expect(a.note).toBeUndefined()
  })

  test('a bigger one is shrunk to what Claude sees, and says so', async () => {
    const a = await readAttachment(new File([pngOfSize(8000, 6000, 30 * 1024 * 1024)], 'huge.png', { type: 'image/png' }), async (_file, type) => {
      expect(type).toBe('image/png')
      return shrunk
    })
    expect(a).toMatchObject({ name: 'huge.png', mediaType: 'image/jpeg', size: 3, data: 'AQID' })
    expect(a.note).toBe('shrunk from 8000 × 6000 to 2576 × 1932, the most Claude sees (was 30.0 MB)')
  })

  test('one that only weighs too much is made lighter at the same size', async () => {
    const a = await readAttachment(new File([pngOfSize(2000, 1000, 6 * 1024 * 1024)], 'noisy.png', { type: 'image/png' }), async () => ({ ...shrunk, size: { width: 2000, height: 1000 }, from: { width: 2000, height: 1000 } }))
    expect(a.note).toBe('made smaller to fit what Claude takes (was 6.0 MB)')
  })

  test('one that can’t be read is refused with its name', async () => {
    const attempt = readAttachment(new File([pngOfSize(9000, 9000)], 'broken.png', { type: 'image/png' }), async () => {
      throw new Error("couldn't be read as a picture.")
    })
    await expect(attempt).rejects.toThrow("broken.png couldn't be read as a picture.")
  })

  test('PDFs and text keep the limits of what Claude Code passes on', async () => {
    const MB = 1024 * 1024
    const big = (name: string, size: number) => ({ size, name, type: '', arrayBuffer: async () => new ArrayBuffer(0) }) as unknown as File
    await expect(readAttachment(big('book.pdf', LIMITS.pdf + MB))).rejects.toThrow('book.pdf is 19.0 MB; Claude Code sends PDFs of up to 18.0 MB.')
    await expect(readAttachment(big('log.txt', LIMITS.text + MB))).rejects.toThrow('log.txt is 5.0 MB; Tinkr attaches text of up to 4.0 MB, about as much as Claude can hold.')
    // The largest PDF is exactly as much base64 as Claude Code sends.
    expect(base64Length(LIMITS.pdf)).toBe(LIMITS.media)
  })
})
