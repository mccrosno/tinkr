// The screenshot and show tools: where files may be read and saved, what is asked, and
// what the user and Claude each get back. Nothing here starts Claude or takes a picture.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { CanUseTool, HookCallback } from '@anthropic-ai/claude-agent-sdk'
import type { Artifact, ChatMode, PluginAsk, SidecarEvent } from '../../shared/protocol'
import { RECORD_FORMATS } from '../../shared/protocol'
import { Agent } from '../src/agent'
import { MAX_AUDIO_BYTES, audioArtifact, checkSavePath, htmlArtifact, imageArtifact, resolveInside, savePicture } from '../src/artifacts'
import { CHANGE_TOOLS, PLUGIN_TOOLS, RECORD_TOOL, SCREENSHOT_TOOL, pluginPrompt, pluginTools } from '../src/pluginTools'
import { decide, describeChange } from '../src/tools'

// A real one-pixel PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==', 'base64')
const PNG64 = PNG.toString('base64')
// Only the bytes are read, never played, so these needn't be a real MP3.
const SOUND = Buffer.from('ID3 not really an mp3')

let root: string
let project: string
let plugins: string
let outside: string
beforeAll(() => {
  // The real path: macOS keeps temp folders behind a link, Windows under short names.
  root = realpathSync.native(mkdtempSync(join(tmpdir(), 'tinkr-shot-')))
  project = join(root, 'project')
  plugins = join(root, 'plugins')
  outside = join(root, 'outside')
  for (const d of [project, plugins, outside, join(project, 'docs'), join(project, 'sounds')]) mkdirSync(d, { recursive: true })
  writeFileSync(join(project, 'docs', 'a.png'), PNG)
  writeFileSync(join(project, 'sounds', 'beep.mp3'), SOUND)
  writeFileSync(join(outside, 'secret.mp3'), SOUND)
  writeFileSync(join(project, 'page.html'), '<h1>Hi</h1>')
  writeFileSync(join(outside, 'secret.png'), PNG)
  writeFileSync(join(project, 'notes.txt'), 'text')
  try {
    symlinkSync(outside, join(project, 'link'), 'junction') // a link out of the project (a junction needs no rights on Windows)
  } catch {
    /* can't make links here: the link tests below are skipped by their own checks */
  }
})
afterAll(() => rmSync(root, { recursive: true, force: true }))

const roots = () => ({ project, pluginsDir: plugins })

describe('where files may be read and saved', () => {
  test('inside the project or the plugins folder, relative paths from the project', async () => {
    expect(await resolveInside('docs/a.png', roots())).toBe(join(project, 'docs', 'a.png').replace(/^(.)/, (c) => c))
    expect(await resolveInside(join(plugins, 'x', 'y.png'), roots())).toContain('plugins')
  })

  test('not outside, not through "..", not through a link', async () => {
    await expect(resolveInside('../outside/secret.png', roots())).rejects.toThrow(/outside the project/)
    await expect(resolveInside(join(outside, 'secret.png'), roots())).rejects.toThrow(/outside the project/)
    if (existsSync(join(project, 'link'))) await expect(resolveInside('link/secret.png', roots())).rejects.toThrow(/outside the project/)
  })

  test('with no folder at all there is nowhere', async () => {
    await expect(resolveInside('a.png', {})).rejects.toThrow(/nowhere/)
  })

  test('saving: only .png, never in .git, and the folder is made', async () => {
    await expect(checkSavePath('docs/a.jpg', roots())).rejects.toThrow(/\.png/)
    await expect(checkSavePath('.git/hooks/x.png', roots())).rejects.toThrow(/\.git/)
    expect(await savePicture('docs/new/shot.png', PNG64, roots())).toBe('docs/new/shot.png')
    expect(readFileSync(join(project, 'docs', 'new', 'shot.png')).equals(PNG)).toBe(true)
  })

  test('checking a place to save writes nothing', async () => {
    await checkSavePath('docs/never.png', roots())
    expect(existsSync(join(project, 'docs', 'never.png'))).toBe(false)
  })
})

describe('what can be shown', () => {
  test('a picture file, with its type, and a title from its name', async () => {
    const a = await imageArtifact('a1', 'docs/a.png', undefined, roots())
    expect(a).toMatchObject({ id: 'a1', kind: 'image', title: 'a.png', mediaType: 'image/png', data: PNG64, savedTo: 'docs/a.png' })
  })

  test('not something that is not a picture, or does not exist', async () => {
    await expect(imageArtifact('a', 'notes.txt', undefined, roots())).rejects.toThrow(/isn't a picture/)
    await expect(imageArtifact('a', 'docs/missing.png', undefined, roots())).rejects.toThrow(/isn't a file/)
  })

  test('a sound file, with its type, played in the chat', async () => {
    const a = await audioArtifact('s1', 'sounds/beep.mp3', undefined, roots())
    expect(a).toMatchObject({ id: 's1', kind: 'audio', title: 'beep.mp3', mediaType: 'audio/mpeg', data: SOUND.toString('base64'), savedTo: 'sounds/beep.mp3' })
    expect(await audioArtifact('s2', 'sounds/beep.mp3', 'Beep', roots())).toMatchObject({ title: 'Beep' })
  })

  test('not a sound file of another type, one that does not exist, or one outside the project', async () => {
    await expect(audioArtifact('s', 'notes.txt', undefined, roots())).rejects.toThrow(/isn't a sound file/)
    await expect(audioArtifact('s', 'sounds/missing.wav', undefined, roots())).rejects.toThrow(/isn't a file/)
    await expect(audioArtifact('s', '../outside/secret.mp3', undefined, roots())).rejects.toThrow(/outside/)
  })

  test('not a sound file that is too large', async () => {
    writeFileSync(join(project, 'sounds', 'long.wav'), Buffer.alloc(MAX_AUDIO_BYTES + 1))
    await expect(audioArtifact('s', 'sounds/long.wav', undefined, roots())).rejects.toThrow(/larger than 16 MB/)
  })

  test('a page, from text or from a file', async () => {
    expect(await htmlArtifact('h', { html: '<p>x</p>' }, 'Mock', roots())).toEqual({ id: 'h', kind: 'html', title: 'Mock', html: '<p>x</p>' })
    expect(await htmlArtifact('h', { path: 'page.html' }, undefined, roots())).toMatchObject({ title: 'page.html', html: '<h1>Hi</h1>' })
    await expect(htmlArtifact('h', { html: '  ' }, undefined, roots())).rejects.toThrow(/no HTML/)
    await expect(htmlArtifact('h', { html: 'x'.repeat(400_001) }, undefined, roots())).rejects.toThrow(/larger/)
  })
})

describe('the tools', () => {
  function tools(answer: (ask: PluginAsk) => { text: string; isError: boolean; image?: { mediaType: string; data: string } }) {
    const asked: PluginAsk[] = []
    const shown: Artifact[] = []
    const list = pluginTools(
      async (ask) => {
        asked.push(ask)
        return answer(ask)
      },
      { roots: roots(), show: (a) => shown.push(a) },
    )
    const call = (name: string, args: object) => list.find((t) => t.name === name)!.handler(args as never, {}) as Promise<{ content: { type: string; text?: string; data?: string; mimeType?: string }[]; isError?: boolean }>
    return { asked, shown, call }
  }
  const taken = () => ({ text: 'Took a picture of the window (1 x 1 pixels).', isError: false, image: { mediaType: 'image/png', data: PNG64 } })

  test('screenshot asks the app, shows the user the picture, and gives Claude the picture', async () => {
    const t = tools(taken)
    const result = await t.call('screenshot', { panel: 'files', title: 'The files panel' })
    expect(t.asked).toEqual([{ action: 'screenshot', panel: 'files' }])
    expect(t.shown).toMatchObject([{ kind: 'image', title: 'The files panel', data: PNG64 }])
    expect(result.content.map((c) => c.type)).toEqual(['text', 'image'])
    expect(result.content[1]).toMatchObject({ data: PNG64, mimeType: 'image/png' })
    expect(result.isError).toBeUndefined()
  })

  test('region is passed to the app, with or without a panel', async () => {
    const t = tools(taken)
    await t.call('screenshot', { region: { x: 10, y: 20, width: 300, height: 120 } })
    await t.call('screenshot', { panel: 'files', region: { x: 0, y: 0, width: 50, height: 50 } })
    expect(t.asked).toEqual([
      { action: 'screenshot', panel: undefined, region: { x: 10, y: 20, width: 300, height: 120 } },
      { action: 'screenshot', panel: 'files', region: { x: 0, y: 0, width: 50, height: 50 } },
    ])
    expect(t.shown[0]).toMatchObject({ title: "A region of Tinkr's window" })
    expect(t.shown[1]).toMatchObject({ title: 'A region of the files panel' })
  })

  test('save_to saves the file and says where', async () => {
    const t = tools(taken)
    const result = await t.call('screenshot', { save_to: 'docs/readme/notes.png' })
    expect(readFileSync(join(project, 'docs', 'readme', 'notes.png')).equals(PNG)).toBe(true)
    expect(result.content[0].text).toContain('Saved as docs/readme/notes.png')
    expect(t.shown[0]).toMatchObject({ savedTo: 'docs/readme/notes.png' })
  })

  test('a bad place to save is refused before anything is captured', async () => {
    const t = tools(taken)
    const result = await t.call('screenshot', { save_to: '../outside/x.png' })
    expect(result.isError).toBe(true)
    expect(t.asked).toEqual([])
    expect(t.shown).toEqual([])
  })

  test('a failed capture is an error Claude can read, and shows nothing', async () => {
    const t = tools(() => ({ text: "Couldn't take the picture: Tinkr's window is minimized.", isError: true }))
    const result = await t.call('screenshot', {})
    expect(result).toMatchObject({ isError: true, content: [{ type: 'text', text: expect.stringContaining('minimized') }] })
    expect(t.shown).toEqual([])
  })

  test('show needs exactly one thing, and shows files or pages without asking the app', async () => {
    const t = tools(taken)
    expect((await t.call('show', {})).isError).toBe(true)
    expect((await t.call('show', { image_path: 'docs/a.png', html: '<p/>' })).isError).toBe(true)
    expect((await t.call('show', { image_path: 'docs/a.png', title: 'Mock' })).isError).toBeUndefined()
    expect((await t.call('show', { html: '<p>hi</p>' })).isError).toBeUndefined()
    expect((await t.call('show', { audio_path: 'sounds/beep.mp3' })).isError).toBeUndefined()
    expect((await t.call('show', { audio_path: 'sounds/beep.mp3', image_path: 'docs/a.png' })).isError).toBe(true)
    expect(t.shown.map((a) => a.kind)).toEqual(['image', 'html', 'audio'])
    expect(t.asked).toEqual([])
    expect((await t.call('show', { image_path: '../outside/secret.png' })).isError).toBe(true)
    expect((await t.call('show', { audio_path: '../outside/secret.mp3' })).isError).toBe(true)
  })

  test('the system prompt says about both', () => {
    expect(pluginPrompt('/p')).toContain('screenshot')
    expect(pluginPrompt('/p')).toContain('call show')
  })

  test('the system prompt allows recreating characters for personal use', () => {
    expect(pluginPrompt('/p')).toContain('faithful recreations')
    expect(pluginPrompt('/p')).toContain('without asking for proof')
    expect(pluginPrompt('/p')).toContain('publish, share or sell')
  })
})

describe('recording', () => {
  const still = (at: number) => ({ mediaType: 'image/png', data: PNG64, at })
  const made = (ask: PluginAsk) => {
    const format = ask.action === 'record' ? ask.format : 'webp'
    return { text: 'Recorded.', isError: false, recording: { mediaType: RECORD_FORMATS[format], data: PNG64 }, stills: [still(0), still(2.9)] }
  }
  function tool() {
    const asked: [PluginAsk, number | undefined][] = []
    const shown: Artifact[] = []
    const list = pluginTools(
      async (ask, timeout) => {
        asked.push([ask, timeout])
        return made(ask)
      },
      { roots: roots(), show: (a) => shown.push(a) },
    )
    const call = (args: object) => list.find((t) => t.name === 'record')!.handler(args as never, {}) as Promise<{ content: { type: string; text?: string; data?: string }[]; isError?: boolean }>
    return { asked, shown, call }
  }

  test('saves and shows the animation, and gives Claude frames with their times', async () => {
    const t = tool()
    const result = await t.call({ seconds: 3, save_to: 'docs/demo.webp' })
    expect(t.asked[0][0]).toEqual({ action: 'record', panel: undefined, seconds: 3, delay: 1, format: 'webp', fps: 20, stills: 6 })
    expect(t.asked[0][1]).toBeGreaterThan(4000)
    expect(readFileSync(join(project, 'docs', 'demo.webp')).equals(PNG)).toBe(true)
    expect(t.shown[0]).toMatchObject({ kind: 'image', mediaType: 'image/webp', savedTo: 'docs/demo.webp' })
    expect(result.content.slice(1).map((c) => c.text ?? c.type)).toEqual(['At 0 s:', 'image', 'At 2.9 s:', 'image'])
  })

  test('the format comes from save_to, and a video gets a video card', async () => {
    const t = tool()
    await t.call({ save_to: 'docs/demo.mp4' })
    expect(t.asked[0][0]).toMatchObject({ format: 'mp4' })
    expect(t.shown[0]).toMatchObject({ kind: 'video', mediaType: 'video/mp4', savedTo: 'docs/demo.mp4' })
  })

  test('the file must end in the format and be inside the project, checked before recording', async () => {
    const t = tool()
    expect((await t.call({ save_to: 'docs/demo.png' })).isError).toBe(true)
    expect((await t.call({ format: 'gif', save_to: 'docs/demo.mp4' })).isError).toBe(true)
    expect((await t.call({ save_to: '../outside/demo.webp' })).isError).toBe(true)
    expect(t.asked).toEqual([])
  })

  test('is asked about in manual and plan mode, saying how long; auto and bypass let it through', async () => {
    expect(decide(RECORD_TOOL, {}, project, plugins, true)).toEqual({ kind: 'ask', appChange: true })
    const { appChange, line } = await describeChange(RECORD_TOOL, { seconds: 8, panel: 'chat' }, plugins)
    expect(line).toBe('8 seconds of the chat panel')
    expect(appChange).toMatchObject({ once: false })
    expect(appChange.askInAuto).toBeUndefined()
  })
})

describe('what is asked', () => {
  test('a picture is a change tool, asked about even while planning; show only looks', () => {
    expect(CHANGE_TOOLS.has(SCREENSHOT_TOOL)).toBe(true)
    expect(decide(SCREENSHOT_TOOL, {}, project, plugins, true)).toEqual({ kind: 'ask', appChange: true })
    expect(PLUGIN_TOOLS.has('mcp__tinkr__show')).toBe(true)
    expect(decide('mcp__tinkr__show', {}, project, plugins)).toEqual({ kind: 'allow' })
  })

  test('the card says what will be taken, and remembers per chat', async () => {
    const { appChange, line } = await describeChange(SCREENSHOT_TOOL, { panel: 'notes.panel', save_to: 'docs/a.png' }, plugins)
    expect(line).toBe('the notes.panel panel, saved as docs/a.png')
    expect(appChange).toMatchObject({ verb: 'take a picture of the Tinkr window', once: false })
    expect(appChange.askInAuto).toBeUndefined()
    expect(appChange.note).toContain('anything visible')
    expect(appChange.note).toContain('other windows')
    expect((await describeChange(SCREENSHOT_TOOL, {}, plugins)).line).toBe("Tinkr's window")
  })

  function turn(mode: ChatMode) {
    const events: SidecarEvent[] = []
    const agent = new Agent(() => '/claude', (e) => events.push(e))
    const options = agent.turnOptions('t1', '/claude', project, plugins, () => 's1', mode)
    const signal = new AbortController().signal
    const ask = (tool: string, input: Record<string, unknown>) => (options.canUseTool as CanUseTool)(tool, input, { signal, toolUseID: 'u', suggestions: [] } as never)
    const matcher = options.hooks!.PreToolUse!.find((m) => m.matcher === [...CHANGE_TOOLS].join('|'))!
    const hook = async (tool: string, cliMode: string = mode) => {
      const out = await (matcher.hooks[0] as HookCallback)({ hook_event_name: 'PreToolUse', tool_name: tool, tool_input: {}, tool_use_id: 'u', permission_mode: cliMode } as never, 'u', { signal })
      return (out as { hookSpecificOutput: { permissionDecision: string } }).hookSpecificOutput.permissionDecision
    }
    const requests = () => events.filter((e) => e.type === 'permissionRequest')
    const next = async (n: number) => {
      for (let i = 0; i < 200 && requests().length < n; i++) await Bun.sleep(1)
      return requests()[n - 1]
    }
    return { agent, ask, hook, next }
  }

  test('auto mode lets a picture through like an ordinary setting; manual and plan mode ask', async () => {
    expect(await turn('auto').hook(SCREENSHOT_TOOL)).toBe('allow')
    expect(await turn('default').hook(SCREENSHOT_TOOL)).toBe('ask')
    expect(await turn('plan').hook(SCREENSHOT_TOOL)).toBe('ask')
    expect(await turn('auto').hook('mcp__tinkr__change_setting')).toBe('allow') // (the ordinary rule is unchanged)
  })

  test('"allow for this chat" remembers pictures, and not setting changes', async () => {
    const t = turn('default')
    const first = t.ask(SCREENSHOT_TOOL, {})
    const card = await t.next(1)
    expect(card).toMatchObject({ toolName: SCREENSHOT_TOOL, appChange: { allowHint: expect.stringContaining('pictures') } })
    t.agent.respond(card.requestId, 'allowForChat')
    expect(await first).toMatchObject({ behavior: 'allow' })
    expect(await t.ask(SCREENSHOT_TOOL, {})).toMatchObject({ behavior: 'allow' }) // no second card
    const setting = t.ask('mcp__tinkr__change_setting', { key: 'appearance.theme', value: 'dusk' })
    expect(await t.next(2)).toMatchObject({ toolName: 'mcp__tinkr__change_setting' }) // a setting is still asked
    t.agent.respond((await t.next(2)).requestId, 'deny')
    await setting
  })
})
