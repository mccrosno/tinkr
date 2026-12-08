import { describe, expect, test } from 'bun:test'
import { rowTip } from '../src/chat/tasks'
import { renderTip, sanitizeTip, tipText } from '../src/ui/richTip'
import { placeTip, splitShortcut, tipFormat } from '../src/ui/tooltip'

/** Nothing but bare tags from the list: no attribute can survive, so nothing runs or loads. */
const BARE = /^(?:[^<>]|<\/?(?:b|strong|i|em|u|s|del|mark|small|sub|sup|code|pre|kbd|br|hr|p|div|span|ul|ol|li|h[1-6]|blockquote|table|thead|tbody|tr|th|td)>)*$/

const HOSTILE = [
  '<script>alert(1)</script>',
  '<img src="https://evil.example/x.png" onerror="alert(1)">',
  '<a href="javascript:alert(1)">go</a>',
  '<b onclick="alert(1)" style="background:url(https://evil.example)">bold</b>',
  '<div title="a>b" onmouseover=alert(1)>x</div>',
  '<svg><style>@import "https://evil.example"</style></svg>',
  '<iframe src=//evil.example></iframe>',
  '<link rel=stylesheet href=//evil.example><meta http-equiv=refresh content="0;url=//evil.example">',
  '<<script>script>alert(1)<</script>/script>',
  '<img/src=x/onerror=alert(1)>',
  '<!--><img src=x onerror=alert(1)>-->',
  '<IMG SRC=x ONERROR=alert(1)',
  '<math><mtext><table><mglyph><style><img src=x onerror=alert(1)>',
  '![x](https://evil.example/p.png) [go](javascript:alert(1)) [web](https://evil.example) <https://evil.example>',
  '```"><img src=x onerror=alert(1)>\ncode\n```',
]

describe('hover tips', () => {
  test('set a shortcut apart, and leave other brackets alone', () => {
    expect(splitShortcut('New chat (Ctrl+N)')).toEqual({ text: 'New chat', keys: 'Ctrl+N' })
    expect(splitShortcut('Plan review (changed)')).toEqual({ text: 'Plan review (changed)', keys: '' })
  })

  test('sit under the control, flip above at the bottom, and stay in the window', () => {
    const win = { width: 400, height: 300 }
    const tip = { width: 80, height: 20 }
    expect(placeTip({ left: 100, top: 10, width: 28, height: 28 }, tip, win)).toEqual({ left: 74, top: 45 })
    expect(placeTip({ left: 100, top: 270, width: 28, height: 28 }, tip, win).top).toBe(243)
    expect(placeTip({ left: 380, top: 10, width: 20, height: 20 }, tip, win).left).toBe(314)
    expect(placeTip({ left: 0, top: 10, width: 20, height: 20 }, tip, win).left).toBe(6)
  })

  test('format a title only when its element asks', () => {
    const el = (value: string | null) => ({ getAttribute: () => value })
    expect(tipFormat(el(null))).toBeNull()
    expect(tipFormat(el(''))).toBeNull()
    expect(tipFormat(el('yes'))).toBeNull()
    expect(tipFormat(el('markdown'))).toBe('markdown')
    expect(tipFormat(el('html'))).toBe('html')
  })

  test('render Markdown and plain HTML tags', () => {
    expect(renderTip('**bold** and `code`', 'markdown')).toBe('<p><strong>bold</strong> and <code>code</code></p>')
    expect(renderTip('<b>raw</b>', 'markdown')).toBe('<p>&lt;b&gt;raw&lt;/b&gt;</p>')
    expect(renderTip('<ul><li>one</li></ul> a &amp; b < c', 'html')).toBe('<ul><li>one</li></ul> a &amp; b &lt; c')
    expect(sanitizeTip('<b><i>open')).toBe('<b><i>open</i></b>')
    expect(sanitizeTip('</div>stray')).toBe('stray')
  })

  test('let nothing run or load from hostile input', () => {
    for (const source of HOSTILE) {
      for (const format of ['html', 'markdown'] as const) expect(renderTip(source, format)).toMatch(BARE)
    }
    expect(renderTip('<script>alert(1)</script>after', 'html')).toBe('after')
    expect(renderTip('<a href="javascript:alert(1)">go</a>', 'html')).toBe('go')
  })

  test('stay quick on a long run of unfinished tags', () => {
    const started = Date.now()
    renderTip('<a '.repeat(5000), 'html')
    renderTip('<a "'.repeat(5000), 'html')
    expect(Date.now() - started).toBeLessThan(2000)
  })

  test('name an icon button by the words alone', () => {
    expect(tipText(renderTip('**Save** <all>\n\n- now', 'markdown'))).toBe('Save <all> now')
  })

  test("escape a task's own text in its row", () => {
    const shown = renderTip(rowTip('<img src=x onerror=alert(1)> **a**', 'Waiting (Enter)'), 'html')
    expect(shown).toBe('<div><b>&lt;img src=x onerror=alert(1)&gt; **a**</b></div><div>Waiting (Enter)</div>')
    expect(splitShortcut(rowTip('x', 'Press (Enter)')).keys).toBe('')
  })
})
