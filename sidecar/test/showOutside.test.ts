// `show` on a picture or sound outside the project's folders: the user is asked first.

import { afterAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { imageArtifact, locate, shownOutside } from '../src/artifacts'
import { Grants } from '../src/grants'
import { SHOW_TOOL } from '../src/pluginTools'
import { gateTinkrTool, ToolApprovals, type ToolGate } from '../src/tinkrGate'

const base = mkdtempSync(join(tmpdir(), 'tk-show-'))
const project = join(base, 'project')
const chat = join(base, 'chat')
const elsewhere = join(base, 'elsewhere')
for (const dir of [project, chat, elsewhere]) mkdirSync(dir)
const PNG = Buffer.from('iVBORw0KGgo=', 'base64')
writeFileSync(join(project, 'in.png'), PNG)
writeFileSync(join(chat, 'chat.png'), PNG)
writeFileSync(join(elsewhere, 'out.png'), PNG)
writeFileSync(join(elsewhere, 'sound.mp3'), 'x')
writeFileSync(join(elsewhere, 'notes.txt'), 'hello')
writeFileSync(join(elsewhere, 'page.html'), '<p>hi</p>')
afterAll(() => rmSync(base, { recursive: true, force: true }))

const roots = { project, chatFolder: chat }

describe('which files need asking about', () => {
  test('a picture or sound inside the project or the chat folder does not', async () => {
    expect(await shownOutside({ image_path: join(project, 'in.png') }, roots)).toBeNull()
    expect(await shownOutside({ image_path: 'in.png' }, roots)).toBeNull()
    expect(await shownOutside({ image_path: join(chat, 'chat.png') }, roots)).toBeNull()
  })

  test('one anywhere else does, named by its real path', async () => {
    expect(await shownOutside({ image_path: join(elsewhere, 'out.png') }, roots)).toBe((await locate(join(elsewhere, 'out.png'), roots)).real)
    expect(await shownOutside({ audio_path: join(elsewhere, 'sound.mp3') }, roots)).not.toBeNull()
  })

  test('a path that climbs out of the project is outside too', async () => {
    expect(await shownOutside({ image_path: join('..', 'elsewhere', 'out.png') }, roots)).not.toBeNull()
  })

  test('only pictures and sounds that exist: a page, a text file or a missing file is left to the tool', async () => {
    expect(await shownOutside({ image_path: join(elsewhere, 'notes.txt') }, roots)).toBeNull()
    expect(await shownOutside({ image_path: join(elsewhere, 'missing.png') }, roots)).toBeNull()
    expect(await shownOutside({ html_path: join(elsewhere, 'page.html') } as never, roots)).toBeNull()
    expect(await shownOutside({}, roots)).toBeNull()
  })
})

function gate(answer: 'allow' | 'allowForChat' | 'deny' | 'cancelled', over: Partial<ToolGate> = {}) {
  const cards: { summary: string; verb: string; once: boolean }[] = []
  const it: ToolGate = {
    turnId: 't',
    who: 'Claude',
    askApp: async () => ({ text: '', isError: false }),
    askUser: async (card) => (cards.push({ summary: card.summary, verb: card.appChange.verb, once: card.appChange.once }), answer),
    approvals: new ToolApprovals(),
    grants: new Grants(),
    session: () => 's',
    project,
    chatFolder: chat,
    planning: false,
    ...over,
  }
  return { it, cards, run: (input: Record<string, unknown>) => gateTinkrTool(SHOW_TOOL, input, it) }
}

describe('the show gate', () => {
  test('a file inside the folders is not asked about, and gets no approval', async () => {
    const g = gate('deny')
    expect(await g.run({ image_path: 'in.png' })).toEqual({ input: { image_path: 'in.png' } })
    expect(g.cards).toEqual([])
  })

  test('a page is not asked about', async () => {
    const g = gate('deny')
    expect(await g.run({ html: '<p>hi</p>' })).toEqual({ input: { html: '<p>hi</p>' } })
    expect(g.cards).toEqual([])
  })

  test('a file outside asks, naming the file, and one answer lets that file through once', async () => {
    const file = join(elsewhere, 'out.png')
    const g = gate('allow')
    const gated = await g.run({ image_path: file })
    expect(g.cards).toEqual([{ summary: (await locate(file, roots)).real, verb: 'show out.png from outside the project', once: false }])
    const { approval } = (gated as { input: { approval: string } }).input
    const real = (await locate(file, roots)).real
    expect(g.it.approvals.takeShow('other-turn', approval)).toBeUndefined()
    expect(g.it.approvals.takeShow('t', approval)).toBe(real)
    expect(g.it.approvals.takeShow('t', approval)).toBeUndefined()
    // Asked again the next time.
    await g.run({ image_path: file })
    expect(g.cards).toHaveLength(2)
  })

  test('"for this chat" covers every folder: later files are not asked about', async () => {
    const g = gate('allowForChat')
    await g.run({ image_path: join(elsewhere, 'out.png') })
    const second = await g.run({ audio_path: join(elsewhere, 'sound.mp3') })
    expect(g.cards).toHaveLength(1)
    expect(second).toHaveProperty('input.approval')
    // Another chat is still asked.
    const other = gate('allow', { grants: g.it.grants, session: () => 'other' })
    await other.run({ image_path: join(elsewhere, 'out.png') })
    expect(other.cards).toHaveLength(1)
  })

  test('a decline refuses, and stopping the turn stops it', async () => {
    expect(await gate('deny').run({ image_path: join(elsewhere, 'out.png') })).toHaveProperty('refused')
    expect(await gate('cancelled').run({ image_path: join(elsewhere, 'out.png') })).toEqual({ stopped: true })
  })

  test('a file the agent was never asked about is not shown if it names an approval that was not given', async () => {
    const png = join(elsewhere, 'out.png')
    // No approval: resolveInside refuses it, as before.
    expect(imageArtifact('a', png, undefined, roots)).rejects.toThrow('outside')
    const real = (await locate(png, roots)).real
    expect((await imageArtifact('a', png, undefined, roots, real)).kind).toBe('image')
  })
})
