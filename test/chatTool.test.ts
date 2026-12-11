import { beforeEach, describe, expect, test } from 'bun:test'
import { changeChat, checkChatChange } from '../src/app/chatTool'

let pinned: string[] = []
const chosen: string[] = []

const deps = (asking: string | null = 'me') => ({
  pins: { get: () => pinned, set: (ids: readonly string[]) => { pinned = [...ids] } },
  asking,
  findChat: (n: string) => (['me', 'other', 'child'].includes(n) ? n : undefined),
  titleOf: (id: string) => `chat ${id}`,
  isNested: (id: string) => id === 'child',
  modelValues: (id: string) => (id === 'other' ? null : ['default', 'opus', 'sonnet']),
  setModel: (id: string, v: string) => { chosen.push(`model ${id} ${v}`) },
  setEffort: (id: string, v: string) => { chosen.push(`effort ${id} ${v}`) },
  isFolder: (path: string) => path === '/work',
  agentOf: (id: string) => (id === 'child' ? 'codex' : 'claude'),
  setFolder: (id: string, folder: string) => { chosen.push(`folder ${id} ${folder}`) },
})

beforeEach(() => {
  pinned = ['a']
  chosen.length = 0
})

describe('change_chat: pinning', () => {
  test('pins to the end of the pins, and unpins', () => {
    expect(checkChatChange({ op: 'pin', chatId: 'other' }, deps())).toEqual({ text: 'Pin the chat "chat other" to the top of the chat list', isError: false })
    expect(changeChat({ op: 'pin', chatId: 'other' }, deps())).toEqual({ text: 'Pinned "chat other".', isError: false })
    expect(pinned).toEqual(['a', 'other'])
    expect(changeChat({ op: 'unpin', chatId: 'other' }, deps()).isError).toBe(false)
    expect(pinned).toEqual(['a'])
  })

  test('without a chat id it is the asking chat', () => {
    changeChat({ op: 'pin' }, deps())
    expect(pinned).toEqual(['a', 'me'])
    expect(checkChatChange({ op: 'pin' }, deps(null)).text).toContain('no saved session')
  })

  test('refuses what makes no sense, and changes nothing', () => {
    pinned = ['other']
    expect(checkChatChange({ op: 'pin', chatId: 'other' }, deps()).text).toContain('already pinned')
    expect(checkChatChange({ op: 'unpin', chatId: 'me' }, deps()).text).toContain('isn’t pinned')
    expect(checkChatChange({ op: 'pin', chatId: 'child' }, deps()).text).toContain('nested under another chat')
    expect(checkChatChange({ op: 'pin', chatId: 'ghost' }, deps()).text).toContain('no saved chat')
    expect(pinned).toEqual(['other'])
  })
})

describe('change_chat: folder', () => {
  test('moves a Claude chat to a folder that exists, after the reply for the asking chat', () => {
    expect(checkChatChange({ op: 'set_folder', value: '/work' }, deps()).text).toBe('Move the chat "chat me" to the folder /work')
    expect(changeChat({ op: 'set_folder', value: '/work' }, deps()).text).toContain('when your reply ends')
    expect(chosen).toEqual(['folder me /work'])
  })
  test('refuses another agent and a folder that is not there', () => {
    expect(checkChatChange({ op: 'set_folder', chatId: 'child', value: '/work' }, deps()).isError).toBe(true)
    expect(checkChatChange({ op: 'set_folder', value: '/nowhere' }, deps()).isError).toBe(true)
    expect(chosen).toEqual([])
  })
})

describe('change_chat: model and effort', () => {
  test('sets what the picker offers, from the next message', () => {
    expect(checkChatChange({ op: 'set_model', value: 'opus' }, deps()).text).toBe('Switch the chat "chat me" to the model opus, from its next message on')
    changeChat({ op: 'set_model', value: 'opus' }, deps())
    changeChat({ op: 'set_effort', chatId: 'child', value: 'high' }, deps())
    expect(chosen).toEqual(['model me opus', 'effort child high'])
  })

  test('refuses a model the chat does not offer, one with no list, and an unknown effort', () => {
    expect(checkChatChange({ op: 'set_model', value: 'gpt' }, deps()).text).toContain('offers: default, opus, sonnet')
    expect(checkChatChange({ op: 'set_model', chatId: 'other', value: 'opus' }, deps()).text).toContain('isn’t open')
    expect(checkChatChange({ op: 'set_model' }, deps()).isError).toBe(true)
    expect(checkChatChange({ op: 'set_effort', value: 'turbo' }, deps()).text).toContain('Effort is one of')
    expect(chosen).toEqual([])
  })
})
