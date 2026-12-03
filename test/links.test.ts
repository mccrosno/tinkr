import { describe, expect, test } from 'bun:test'
import MarkdownIt from 'markdown-it'
import { linkFullAddressesOnly, replyLink } from '../src/chat/links'

const md = new MarkdownIt({ html: false, linkify: true })
linkFullAddressesOnly(md)

describe('what becomes a link in a reply', () => {
  test('file names stay text, though .md, .rs and .sh are country domains', () => {
    expect(md.render('Edit README.md and main.rs, then run build.sh or auth.py:12')).not.toContain('<a ')
  })

  test('full addresses are still links', () => {
    expect(md.render('See https://example.com/a')).toContain('<a href="https://example.com/a">')
    expect(md.render('Mail a@example.com')).toContain('<a href="mailto:a@example.com">')
  })
})

describe('where a link in a reply goes', () => {
  const root = 'C:\\work\\app'
  const file = (path: string, line: number | null = null) => ({ kind: 'file' as const, path, line })

  test('web and mail addresses go to the system', () => {
    expect(replyLink('https://example.com/a#L3', root)).toEqual({ kind: 'web', url: 'https://example.com/a#L3' })
    expect(replyLink('mailto:a@example.com', root)).toEqual({ kind: 'web', url: 'mailto:a@example.com' })
    expect(replyLink('//example.com/a', root)).toEqual({ kind: 'web', url: 'https://example.com/a' })
  })

  test('a relative path is a file in the open folder', () => {
    expect(replyLink('src/chat.ts', root)).toEqual(file('C:\\work\\app\\src\\chat.ts'))
    expect(replyLink('./src/../README.md', root)).toEqual(file('C:\\work\\app\\README.md'))
    expect(replyLink('chat.ts', '/home/me/app')).toEqual(file('/home/me/app/chat.ts'))
  })

  test('a line number comes with it', () => {
    const path = 'C:\\work\\app\\chat.ts'
    expect(replyLink('chat.ts:42', root)).toEqual(file(path, 42))
    expect(replyLink('chat.ts:42:7', root)).toEqual(file(path, 42))
    expect(replyLink('chat.ts:42-60', root)).toEqual(file(path, 42))
    expect(replyLink('chat.ts#L42-L60', root)).toEqual(file(path, 42))
    expect(replyLink('chat.ts#usage', root)).toEqual(file(path))
  })

  test('an absolute path works if it is inside the folder, however it is written', () => {
    expect(replyLink('c:/Work/app/src/a.ts', root)).toEqual(file('C:\\work\\app\\src\\a.ts'))
    expect(replyLink('C:%5Cwork%5Capp%5Ca.ts', root)).toEqual(file('C:\\work\\app\\a.ts'))
    expect(replyLink('my%20notes.md', root)).toEqual(file('C:\\work\\app\\my notes.md'))
  })

  test('files outside the folder, and any file with no folder open, are not opened', () => {
    for (const href of ['../secret.txt', 'src/../../x', '/etc/passwd', 'C:/other/a.ts', 'C:/work/app2/a.ts']) {
      expect(replyLink(href, root)).toEqual({ kind: 'outside' })
    }
    expect(replyLink('a.ts', null)).toEqual({ kind: 'outside' })
  })

  test('anchors and other schemes do nothing', () => {
    for (const href of ['#top', '', '.', 'ftp://example.com/a', 'vscode://file/a']) {
      expect(replyLink(href, root)).toEqual({ kind: 'none' })
    }
  })
})
