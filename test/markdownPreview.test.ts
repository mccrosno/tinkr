import { expect, test } from 'bun:test'
import { fromFolder } from '../src/chat/documentLinks'
import { documentMarkdown, replyMarkdown } from '../src/chat/markdown'

test('addresses in a file start from its folder', () => {
  expect(fromFolder('C:\\p\\docs', 'a.md')).toBe('C:/p/docs/a.md')
  expect(fromFolder('/p/docs', '../src/b.ts#L3')).toBe('/p/src/b.ts#L3')
  expect(fromFolder('/p', './img/x%20y.png')).toBe('/p/img/x%20y.png')
  for (const kept of ['https://a.test/x', '#heading', '/etc/x', 'C:/x', 'data:image/png;base64,AA']) expect(fromFolder('/p', kept)).toBe(kept)
})

test('only md and markdown blocks can be previewed', () => {
  for (const language of ['md', 'markdown', 'Markdown title']) expect(replyMarkdown.render(`\`\`\`${language}\n# x\n\`\`\``)).toContain('code-preview')
  for (const language of ['', 'ts', 'mdx']) expect(replyMarkdown.render(`\`\`\`${language}\nx\n\`\`\``)).not.toContain('code-preview')
})

test('a previewed file fetches nothing: pictures are only places to fill', () => {
  const html = documentMarkdown.render('![a "b"](https://x.test/p.png) <img src=y>')
  expect(html).not.toContain('<img')
  expect(html).toContain('<span class="md-picture" data-src="https://x.test/p.png" data-alt="a &quot;b&quot;"></span>')
})
