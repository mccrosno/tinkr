import { describe, expect, test } from 'bun:test'
import { replyTexts } from '../src/chat/copy'
import type { ChatMessage } from '../src/stores/chat'

let id = 0
const message = (role: ChatMessage['role'], text: string, turnId?: string): ChatMessage => ({ id: ++id, role, text, turnId })

describe('what a reply’s Copy button copies', () => {
  const chat = [
    message('user', 'one'),
    message('assistant', 'Let me look.', 't1'),
    message('tool', '', 't1'),
    message('assistant', '```ts\nconst a = 1\n```', 't1'),
    message('tool', '', 't1'),
    message('user', 'two'),
    message('assistant', 'Sure.', 't2'),
  ]

  test('all of its text, as Markdown, on its last piece', () => {
    expect([...replyTexts(chat, null)]).toEqual([
      [chat[3].id, 'Let me look.\n\n```ts\nconst a = 1\n```'],
      [chat[6].id, 'Sure.'],
    ])
  })

  test('nothing yet for the reply still being written', () => {
    expect([...replyTexts(chat, 't2').keys()]).toEqual([chat[3].id])
  })

  test('chats from history, which have no turns', () => {
    const old = [message('user', 'q'), message('assistant', 'a')]
    expect([...replyTexts(old, null)]).toEqual([[old[1].id, 'a']])
  })

  test('a turn’s empty last piece still carries the button, and no text means no button', () => {
    const rows = [message('assistant', 'said', 't'), message('assistant', '', 't'), message('user', 'q'), message('assistant', '', 'u')]
    expect([...replyTexts(rows, null)]).toEqual([[rows[1].id, 'said']])
  })
})
