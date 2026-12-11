// A plugin's inline marks: `tag:Fire` in a reply drawn as a styled word. Only code spans are
// looked at, what a plugin returns is escaped, and a mark limited to some chats stays off
// elsewhere, in what is drawn and in what Claude is told.

import { afterEach, expect, test } from 'bun:test'
import { blockNotes } from '../src/chat/blocks/registry'
import { registerInline } from '../src/chat/inline/registry'
import type { RenderEnv } from '../src/chat/inline/rule'
import { replyMarkdown } from '../src/chat/markdown'
import type { ChatContext, InlineDefinition } from '../src/plugins/api'
import { pluginBlocksPrompt } from '../sidecar/src/replyBlocks'

const chat = (projectId: string | null): ChatContext => ({
  projectId,
  id: 'c1',
  agent: 'claude',
  sessionId: null,
  folder: null,
  model: null,
  effort: null,
  mode: 'default',
  capabilities: { modes: [], attachments: false, steering: false, branching: false, sideQuestions: false, pluginTools: true, reusableApprovals: false },
})
const draw = (text: string, env: RenderEnv = {}) => replyMarkdown.render(text, env)

const disposers: { dispose(): void }[] = []
const add = (def: InlineDefinition) => disposers.push(registerInline('test-plugin', def))
afterEach(() => disposers.splice(0).forEach((d) => d.dispose()))

test('a code span with a registered prefix becomes a mark', () => {
  add({ prefix: 'tag', attrs: (value) => ({ family: value.toLowerCase() }) })
  const html = draw('The `tag:Fire` family.')
  expect(html).toContain('<span class="tk-inline" data-tk-part="chat.inline" data-tk-inline="tag" data-tk-value="Fire" data-tk-family="fire">Fire</span>')
  expect(html).not.toContain('<code>')
})

test('other code spans, and prefixes nobody registered, stay code', () => {
  add({ prefix: 'tag' })
  expect(draw('`item:Ember` and `plain` and `tag:`')).not.toContain('chat.inline')
  expect(draw('`tag:Fire`')).toContain('chat.inline')
  // A fenced block is code, whatever it says.
  expect(draw('```\ntag:Fire\n```')).not.toContain('chat.inline')
})

test('what a plugin returns is plain text: escaped, cut short and limited', () => {
  add({
    prefix: 'tag',
    label: () => '<img src=x onerror=alert(1)>',
    attrs: () => ({ family: '"><script>', part: 'hijack', 'Bad Name': 'x', role: 'button', ok: 'y'.repeat(200) }),
  })
  const html = draw('`tag:Fire`')
  expect(html).not.toContain('<img')
  expect(html).not.toContain('<script')
  expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;')
  expect(html).toContain('data-tk-family="&quot;&gt;&lt;script&gt;"')
  // Names Tinkr uses itself, and names that aren't plain words, are dropped.
  expect(html).not.toContain('hijack')
  expect(html).not.toContain('Bad Name')
  expect(html).not.toContain('data-tk-role')
  expect(html).toContain(`data-tk-ok="${'y'.repeat(80)}"`)
})

test('a mistake in a plugin function leaves the default, not a broken reply', () => {
  add({
    prefix: 'tag',
    label: () => {
      throw new Error('no')
    },
    attrs: () => {
      throw new Error('no')
    },
  })
  expect(draw('`tag:Fire`')).toContain('>Fire</span>')
})

test('a mark with something to do can be reached from the keyboard', () => {
  add({ prefix: 'tag', onClick: () => {} })
  add({ prefix: 'item', hover: () => ({ rows: [] }) })
  add({ prefix: 'die' })
  expect(draw('`tag:Fire`')).toContain('role="button" tabindex="0"')
  expect(draw('`item:Ember`')).toContain(' tabindex="0"')
  expect(draw('`item:Ember`')).not.toContain('role=')
  expect(draw('`die:6`')).not.toContain('tabindex')
})

test('marks are drawn on the surfaces they ask for', () => {
  add({ prefix: 'tag' })
  add({ prefix: 'item', surfaces: ['user'] })
  expect(draw('`tag:Fire`', { surface: 'reply' })).toContain('chat.inline')
  expect(draw('`tag:Fire`', { surface: 'document' })).toContain('chat.inline')
  expect(draw('`tag:Fire`', { surface: 'user' })).not.toContain('chat.inline')
  expect(draw('`item:Ember`', { surface: 'reply' })).not.toContain('chat.inline')
  expect(draw('`item:Ember`', { surface: 'user' })).toContain('chat.inline')
})

test('a mark limited to a chat project stays code in other chats and where no chat is known', () => {
  add({ prefix: 'tag', when: (c) => c.projectId === 'lutrosis' })
  expect(draw('`tag:Fire`', { chat: chat('lutrosis') })).toContain('chat.inline')
  expect(draw('`tag:Fire`', { chat: chat('other') })).not.toContain('chat.inline')
  expect(draw('`tag:Fire`', { chat: chat(null) })).not.toContain('chat.inline')
  expect(draw('`tag:Fire`', {})).not.toContain('chat.inline')
  expect(draw('`tag:Fire`')).not.toContain('chat.inline')
})

test('a `when` that throws counts as no', () => {
  add({
    prefix: 'tag',
    when: () => {
      throw new Error('no')
    },
  })
  expect(draw('`tag:Fire`', { chat: chat('x') })).not.toContain('chat.inline')
})

test('the last one registered for a prefix wins, and removing it brings the earlier one back', () => {
  add({ prefix: 'tag', label: () => 'first' })
  const second = registerInline('another', { prefix: 'tag', label: () => 'second' })
  expect(draw('`tag:Fire`')).toContain('>second</span>')
  second.dispose()
  expect(draw('`tag:Fire`')).toContain('>first</span>')
})

test('a prefix has to be a plain word', () => {
  expect(() => registerInline('p', { prefix: 'Tag' })).toThrow(/inline prefix/)
  expect(() => registerInline('p', { prefix: '1tag' })).toThrow()
  expect(() => registerInline('p', { prefix: 'a'.repeat(21) })).toThrow()
  expect(() => registerInline('p', { prefix: 'tag', hover: 'nope' as never })).toThrow(/function/)
})

test('Claude is told about a mark only in the chats it is for', () => {
  add({ prefix: 'tag', claude: 'Write a Lutrosis tag as `tag:Fire`.', when: (c) => c.projectId === 'lutrosis' })
  add({ prefix: 'die', claude: 'Write a die as `die:6`.' })
  const names = (c: ChatContext | null) => blockNotes(c).map((n) => n.name)
  expect(names(chat('lutrosis'))).toEqual(['die:', 'tag:'])
  expect(names(chat('other'))).toEqual(['die:'])
  expect(names(null)).toEqual(['die:'])
  expect(blockNotes(chat('lutrosis')).every((n) => n.inline === true)).toBe(true)
})

test('the instructions describe a mark as a code span, with the plugin that added it', () => {
  const text = pluginBlocksPrompt([{ name: 'tag:', plugin: 'lutrosis', use: 'Write a tag as `tag:Fire`.', inline: true }])
  expect(text).toContain('- a code span written `tag:Value` (from the plugin lutrosis): Write a tag as `tag:Fire`.')
  expect(text).toContain('written by plugin code')
})
