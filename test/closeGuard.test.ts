import { describe, expect, test } from 'bun:test'
import { closeHandler, closeQuestion, type AtStake } from '../src/app/closeGuard'

const nothing: AtStake = { files: 0, shells: 0, replies: 0 }

describe('closeQuestion', () => {
  test('asks nothing when nothing would be lost', () => {
    expect(closeQuestion(nothing)).toBeNull()
  })

  test('names everything that would be lost', () => {
    const q = closeQuestion({ files: 2, shells: 1, replies: 3 })!
    expect(q.title).toBe('Unsaved changes')
    expect(q.okLabel).toBe('Discard and close')
    expect(q.message).toContain('2 file(s)')
    expect(q.message).toContain('3 chat(s)')
    expect(q.message).toContain('1 open terminal(s)')
  })

  test('a running reply alone is enough to ask', () => {
    expect(closeQuestion({ ...nothing, replies: 1 })?.okLabel).toBe('Close')
  })
})

describe('closeHandler', () => {
  function setup(stake: AtStake, answer: () => Promise<boolean>) {
    const seen = { asked: 0, saved: 0, kept: 0 }
    const handle = closeHandler({
      atStake: () => stake,
      ask: () => (seen.asked++, answer()),
      save: async () => void seen.saved++,
    })
    const close = () => handle({ preventDefault: () => void seen.kept++ })
    return { seen, close }
  }
  const unsaved = { ...nothing, files: 1 }

  test('closes without asking when nothing would be lost', async () => {
    const { seen, close } = setup(nothing, async () => false)
    await close()
    expect(seen).toEqual({ asked: 0, saved: 1, kept: 0 })
  })

  test('stays open on Cancel, and asks again next time', async () => {
    const { seen, close } = setup(unsaved, async () => false)
    await close()
    await close()
    expect(seen).toEqual({ asked: 2, saved: 0, kept: 2 })
  })

  test('saves and closes when confirmed', async () => {
    const { seen, close } = setup(unsaved, async () => true)
    await close()
    expect(seen).toEqual({ asked: 1, saved: 1, kept: 0 })
  })

  test('a second close while asking does not ask twice or close', async () => {
    let answer!: (ok: boolean) => void
    const { seen, close } = setup(unsaved, () => new Promise((resolve) => (answer = resolve)))
    const first = close()
    await close()
    expect(seen).toEqual({ asked: 1, saved: 0, kept: 1 })
    answer(true)
    await first
    expect(seen).toEqual({ asked: 1, saved: 1, kept: 1 })
  })

  test('still closes if the question fails', async () => {
    const log = console.error
    console.error = () => {}
    const { seen, close } = setup(unsaved, async () => {
      throw new Error('no dialog')
    })
    await close()
    console.error = log
    expect(seen.kept).toBe(0)
  })
})
