import { describe, expect, test } from 'bun:test'
import { pictureArtifact } from '../sidecar/src/acp/pictures'
import { AGENT_BLOCKS_PROMPT, CLAUDE_BLOCKS_PROMPT } from '../sidecar/src/replyBlocks'
import { names, placedPictures, shownPicture } from '../src/chat/blocks/shown'
import type { ChatMessage } from '../src/stores/chat'

// The shape Codex 0.174 sent for its image tool (2026-12-04), with the data shortened.
const saved = String.raw`C:\Users\me\.codex\generated_images\s1\exec-abc.png`
const sent = { type: 'image', data: 'iVBORw0KGgo=', mimeType: 'image/png', uri: saved }

describe("an agent's picture", () => {
  test('becomes a card that remembers where it was saved', () => {
    expect(pictureArtifact('a', sent)).toEqual({ id: 'a', kind: 'image', title: 'exec-abc.png', mediaType: 'image/png', data: 'iVBORw0KGgo=', savedTo: saved, generated: true })
  })
  test('only real pictures of a known kind, not too large', () => {
    for (const bad of [{ type: 'text', text: 'hi' }, { ...sent, mimeType: 'image/svg+xml' }, { ...sent, data: '"><script>' }, { ...sent, data: 'A'.repeat(12 * 1024 * 1024) }, null]) {
      expect(pictureArtifact('a', bad)).toBeNull()
    }
  })
})

describe('placing it in a reply', () => {
  const card = { id: 2, role: 'artifact', text: '', artifact: pictureArtifact('a', sent)! } as ChatMessage
  const say = (id: number, role: 'user' | 'assistant', text: string) => ({ id, role, text }) as ChatMessage
  const media = (address: string) => `\`\`\`media\n![Die](${address})\nA die.\n\`\`\``

  test('a reply names it by its path or its file name', () => {
    expect(names('c:/users/me/.codex/generated_images/s1/exec-abc.png', saved)).toBe(true)
    expect(names('exec-abc.png', saved)).toBe(true)
    expect(names('art/exec-abc.png', saved)).toBe(false)
    expect(shownPicture([card], 'exec-abc.png')).toBe('data:image/png;base64,iVBORw0KGgo=')
    expect(shownPicture([card], 'other.png')).toBeNull()
  })

  test('its card is left out once a finished media block holds it', () => {
    expect(placedPictures([card, say(3, 'assistant', media(saved))])).toEqual(new Set([2]))
    expect(placedPictures([card, say(3, 'assistant', 'Saved as exec-abc.png')]).size).toBe(0)
    // Still being written.
    expect(placedPictures([card, say(3, 'assistant', '```media\n![Die](exec-abc.png)')]).size).toBe(0)
    // A later turn using it again leaves the original card where it was.
    expect(placedPictures([card, say(3, 'user', 'again'), say(4, 'assistant', media(saved))]).size).toBe(0)
  })
})

test('only Claude is told about the show tool; the others about their own pictures', () => {
  expect(CLAUDE_BLOCKS_PROMPT).toContain('show tool')
  expect(AGENT_BLOCKS_PROMPT).not.toContain('show tool')
  // No copying: asked only for a path, Codex first wanted to copy its pictures into the project.
  expect(AGENT_BLOCKS_PROMPT).toContain('needs no copying')
  expect(AGENT_BLOCKS_PROMPT).toContain('full path your image tool saved it to')
})
