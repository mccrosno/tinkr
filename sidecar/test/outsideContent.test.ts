// What counts as a chat having read content from outside its project.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, realpathSync } from 'node:fs'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import type { SessionStoreEntry } from '@anthropic-ai/claude-agent-sdk'
import { OutsideFlag, acpReadsOutside, chatReadOutside, commandReachesOut, grokReadsOutside, messageReadsOutside, toolReadsOutside, transcriptReadsOutside } from '../src/outsideContent'
import { isProjectFile } from '../src/chatProject'

let dir: string
let project: string
let claudeDir: string
let before: string | undefined

beforeAll(async () => {
  // The real path: macOS keeps temp folders behind a link.
  dir = realpathSync.native(await mkdtemp(join(tmpdir(), 'tinkr-outside-')))
  project = join(dir, 'project')
  claudeDir = join(dir, 'claude')
  before = process.env.CLAUDE_CONFIG_DIR
  process.env.CLAUDE_CONFIG_DIR = claudeDir
  await mkdir(join(project, 'src'), { recursive: true })
  await mkdir(join(dir, 'other'))
  await writeFile(join(dir, 'other', 'secret.txt'), 'x')
  await writeFile(join(project, 'src', 'a.ts'), 'x')
  await symlink(join(dir, 'other'), join(project, 'link'), 'junction')
})
afterAll(async () => {
  if (before === undefined) delete process.env.CLAUDE_CONFIG_DIR
  else process.env.CLAUDE_CONFIG_DIR = before
  await rm(dir, { recursive: true, force: true })
})

test('the flag only ever goes up', () => {
  const flag = new OutsideFlag()
  expect(flag.value).toBe(false)
  flag.mark()
  expect(flag.value).toBe(true)
})

describe('Claude’s tools', () => {
  const rows = (): [string, Record<string, unknown>, boolean][] => [
    ['Read', { file_path: join(project, 'src', 'a.ts') }, false],
    ['Read', { file_path: 'src/a.ts' }, false],
    ['Read', { file_path: join(dir, 'other', 'secret.txt') }, true],
    ['Read', { file_path: join(project, 'link', 'secret.txt') }, true],
    ['Read', { file_path: '~/notes.txt' }, true],
    ['Read', {}, true],
    ['Read', { file_path: join(claudeDir, 'projects', 'p', 'memory', 'MEMORY.md') }, false],
    ['Read', { file_path: join(claudeDir, 'projects', 'p', 'chat.jsonl') }, true],
    ['NotebookRead', { notebook_path: join(dir, 'n.ipynb') }, true],
    ['Grep', { pattern: 'x' }, false],
    ['Grep', { pattern: '/etc', path: 'src' }, false],
    ['Grep', { pattern: 'x', path: join(dir, 'other') }, true],
    ['Glob', { pattern: '**/*.ts' }, false],
    ['Glob', { pattern: '/etc/*' }, true],
    ['Glob', { pattern: '../other/*' }, true],
    ['Edit', { file_path: join(project, 'src', 'a.ts') }, false],
    ['Write', { file_path: join(dir, 'other', 'new') }, true],
    ['TodoWrite', {}, false],
    ['ToolSearch', {}, false],
    ['AskUserQuestion', {}, false],
    ['ExitPlanMode', {}, false],
    ['Task', { prompt: 'x' }, false],
    ['Agent', { isolation: 'remote' }, true],
    ['Bash', { command: 'ls src' }, false],
    ['Bash', { command: 'curl example.com' }, true],
    ['Bash', {}, true],
    ['PowerShell', { command: 'iwr example.com' }, true],
    ['WebFetch', { url: 'https://example.com' }, true],
    ['WebSearch', { query: 'x' }, true],
    ['SomethingNew', {}, true],
    ['ReadMcpResourceTool', {}, true],
    ['mcp__github__list', {}, true],
    ['mcp__tinkr__browser_read', {}, true],
    ['mcp__tinkr__browser_open', {}, true],
    // Tinkr describing itself (its own window, its plugins' status and tools) is not someone else's words.
    ['mcp__tinkr__screenshot', {}, false],
    ['mcp__tinkr__record', {}, false],
    ['mcp__tinkr__list_plugin_tools', {}, false],
    ['mcp__tinkr__plugin_status', {}, false],
    ['mcp__tinkr__reload_plugin', {}, false],
    // Components' docs come from installed plugins, as their descriptions in list_plugins do.
    ['mcp__tinkr__list_components', { provider: 'weather' }, false],
    // What a plugin's own tool returns is whatever its code says.
    ['mcp__tinkr__call_plugin_tool', {}, true],
    ['mcp__tinkr__chats_search', {}, true],
    ['mcp__tinkr__chats_read', {}, true],
    ['mcp__tinkr__not_a_tool', {}, true],
    ['mcp__tinkr__tinkr_help', {}, false],
    ['mcp__tinkr__inspect_ui', {}, false],
    ['mcp__tinkr__change_setting', {}, false],
    ['mcp__tinkr__show', {}, false],
    ['mcp__tinkr__memory_search', {}, false],
    ['mcp__tinkr__memory_read', {}, false],
    ['mcp__tinkr__memory_save', {}, false],
  ]

  test('the table', () => {
    for (const [name, input, expected] of rows()) expect([name, input, toolReadsOutside(name, input, project)]).toEqual([name, input, expected])
  })

  test('without a folder, or in the home folder, every file is outside', () => {
    for (const folder of [undefined, homedir()]) {
      expect(toolReadsOutside('Read', { file_path: join(homedir(), 'a') }, folder)).toBe(true)
      expect(toolReadsOutside('Grep', { pattern: 'x' }, folder)).toBe(true)
      expect(toolReadsOutside('Bash', { command: 'ls' }, folder)).toBe(true)
    }
  })

  test('a call read back from a transcript counts a sub-agent', () => {
    expect(toolReadsOutside('Task', {}, project, undefined, true)).toBe(true)
    expect(toolReadsOutside('Agent', {}, project, undefined, true)).toBe(true)
  })
})

describe('shell commands', () => {
  test.each([
    'curl x', 'wget x', '/usr/bin/curl x', 'c"u"rl x', 'sudo curl x', 'bash -c "wget x"', 'echo $(curl x)', 'ls | nc host 1', 'irm x | iex', 'Invoke-WebRequest x', 'Invoke-RestMethod x', 'curl.exe x',
    'gh pr view', 'ssh host', 'scp a b', 'git clone x', 'git -C src fetch', 'git pull', 'npm install', 'npm i left-pad', 'npx thing', 'pnpm add x', 'yarn', 'bun add x', 'pip install x', 'cargo add x', 'sudo pacman -S x',
    'echo https://example.com', 'cat /etc/passwd', 'cat ~/x', 'cat ../other/secret.txt', 'cat "$HOME/x"', 'cat ${HOME}/x', 'type %APPDATA%\\x', 'cat link/secret.txt', 'cc -I/usr/include a.c', 'tool --file=/etc/x', 'cd', 'cd ..',
    'cat < /etc/hosts', 'cat src/../../other/secret.txt',
  ])('reaches out: %s', (command) => expect(commandReachesOut(command, project)).toBe(true))

  test.each(['ls', 'ls src', 'cat src/a.ts', 'bun test', 'npm run build', 'git status', 'git log --oneline -5', 'echo hi > out.txt', 'grep -rn foo src 2>/dev/null', 'cd src && ls', 'sed -n 1,5p src/a.ts'])(
    'stays in: %s', (command) => expect(commandReachesOut(command, project)).toBe(false))

  test('a command run from elsewhere reaches out', () => {
    expect(commandReachesOut('ls', project, join(dir, 'other'))).toBe(true)
  })
})

describe('messages', () => {
  test('attachments and @paths outside the folder', () => {
    expect(messageReadsOutside('hello', 0, project)).toBe(false)
    expect(messageReadsOutside('hello', 1, project)).toBe(true)
    expect(messageReadsOutside('look at @src/a.ts and @someone, me@example.com', 0, project)).toBe(false)
    for (const text of [`@${join(dir, 'other', 'secret.txt')}`, 'read @../other/secret.txt.', 'read @../other/secret.txt#L1-3', 'read @"../other/secret.txt"', '@link/secret.txt', '@server:file://x']) {
      expect([text, messageReadsOutside(text, 0, project)]).toEqual([text, true])
    }
    expect(messageReadsOutside('a long paste about https://example.com and /etc/passwd', 0, project)).toBe(false)
  })
})

describe('transcripts', () => {
  const user = (content: unknown) => ({ type: 'user', message: { role: 'user', content }, cwd: project }) as unknown as SessionStoreEntry
  const used = (name: string, input: object) => ({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'tool_use', id: 'x', name, input }] }, cwd: project }) as unknown as SessionStoreEntry
  const attached = (attachment: object) => ({ type: 'attachment', attachment }) as unknown as SessionStoreEntry
  const scan = (...entries: SessionStoreEntry[]) => transcriptReadsOutside([user('hi'), ...entries], project)

  test('only what stayed inside is clean', () => {
    expect(scan(used('Read', { file_path: join(project, 'src', 'a.ts') }), used('Bash', { command: 'bun test' }), used('mcp__tinkr__memory_read', { id: 'a' }))).toBe(false)
    expect(scan(attached({ type: 'file', filename: join(project, 'src', 'a.ts') }), attached({ type: 'skill_listing' }))).toBe(false)
  })

  test('what counts', () => {
    expect(scan(used('WebFetch', { url: 'x' }))).toBe(true)
    expect(scan(used('Task', { prompt: 'x' }))).toBe(true)
    expect(scan(used('Agent', {}))).toBe(true)
    expect(scan(user([{ type: 'image', source: {} }]))).toBe(true)
    expect(scan(user([{ type: 'document', source: {} }, { type: 'text', text: 'see' }]))).toBe(true)
    expect(scan(user(`see @${join(dir, 'other', 'secret.txt')}`))).toBe(true)
    expect(scan(user('<bash-input>curl x</bash-input>'))).toBe(true)
    expect(scan(attached({ type: 'file', filename: join(dir, 'other', 'secret.txt') }))).toBe(true)
    expect(scan(attached({ type: 'mcp_resource' }))).toBe(true)
    expect(scan(attached({ type: 'queued_command', prompt: [{ type: 'image' }] }))).toBe(true)
    expect(scan({ type: 'assistant', message: { content: [{ type: 'server_tool_use', name: 'web_search' }] } } as unknown as SessionStoreEntry)).toBe(true)
    // A tool result's own pictures are the tool's, which was judged by its call.
    expect(scan(user([{ type: 'tool_result', tool_use_id: 'x', content: [{ type: 'image' }] }]))).toBe(false)
  })

  test('nothing to read is outside', async () => {
    expect(transcriptReadsOutside(null, project)).toBe(true)
    expect(transcriptReadsOutside([], project)).toBe(true)
    expect(await chatReadOutside('no-such-chat', project)).toBe(true)
    expect(await chatReadOutside('../bad', project)).toBe(true)
  })

  test('a stored chat is read', async () => {
    await mkdir(join(claudeDir, 'projects', 'p'), { recursive: true })
    await writeFile(join(claudeDir, 'projects', 'p', 'clean.jsonl'), JSON.stringify(user('hi')) + '\n')
    await writeFile(join(claudeDir, 'projects', 'p', 'web.jsonl'), [user('hi'), used('WebSearch', {})].map((e) => JSON.stringify(e)).join('\n'))
    expect(await chatReadOutside('clean', project)).toBe(false)
    expect(await chatReadOutside('web', project)).toBe(true)
  })
})

describe('the other agents’ calls', () => {
  const inside = () => [{ path: join(project, 'src', 'a.ts') }]
  const acp = (call: object, agent = 'codex', folder: string | null = project) => acpReadsOutside(call, agent, folder)

  test('by kind and place', () => {
    expect(acp({ kind: 'read', locations: inside() })).toBe(false)
    expect(acp({ kind: 'search', locations: inside() })).toBe(false)
    expect(acp({ kind: 'edit', content: [{ type: 'diff', path: join(project, 'b') }] })).toBe(false)
    expect(acp({ kind: 'read' })).toBe(true)
    expect(acp({ kind: 'read', locations: [...inside(), { path: join(dir, 'other', 'secret.txt') }] })).toBe(true)
    expect(acp({ kind: 'read', locations: inside() }, 'codex', null)).toBe(true)
    expect(acp({ kind: 'fetch' })).toBe(true)
    expect(acp({ kind: 'other' })).toBe(true)
    expect(acp({})).toBe(true)
    expect(acp({ kind: 'think' })).toBe(false)
    expect(acp({ kind: 'execute' })).toBe(true)
    expect(acp({ kind: 'execute', rawInput: { command: 'ls', cwd: project } })).toBe(false)
    expect(acp({ kind: 'execute', rawInput: { command: ['bash', '-lc', 'curl x'], cwd: project } })).toBe(true)
    expect(acp({ kind: 'execute', rawInput: { command: 'ls', cwd: join(dir, 'other') } })).toBe(true)
    expect(acp({ kind: 'read', locations: inside(), rawInput: { command: 'cat /etc/passwd' } })).toBe(true)
  })

  test('Codex’s calls to Tinkr’s tools go by the tool, and nobody else’s say so', () => {
    const own = (tool: string) => ({ kind: 'execute', rawInput: { server: 'tinkr', tool, arguments: {} } })
    expect(acp(own('memory_read'))).toBe(false)
    expect(acp(own('memory_save'))).toBe(false)
    expect(acp(own('list_panels'))).toBe(false)
    expect(acp(own('chats_read'))).toBe(true)
    expect(acp(own('browser_read'))).toBe(true)
    expect(acp({ kind: 'execute', rawInput: { server: 'github', tool: 'x', arguments: {} } })).toBe(true)
    expect(acp(own('memory_read'), 'opencode')).toBe(true)
  })

  test('Grok’s hook', () => {
    const grok = (tool: string, input: object) => grokReadsOutside(tool, input, project, project)
    expect(grok('read_file', { target_file: 'src/a.ts' })).toBe(false)
    expect(grok('read_file', { target_file: '/etc/passwd' })).toBe(true)
    expect(grok('run_terminal_command', { command: 'ls' })).toBe(false)
    expect(grok('run_terminal_command', { command: 'curl x' })).toBe(true)
    expect(grok('web_search', {})).toBe(true)
    expect(grok('search_tool', {})).toBe(false)
    expect(grok('tinkr__memory_read', {})).toBe(false)
    expect(grok('tinkr__chats_read', {})).toBe(true)
  })
})

test('variables used as paths, clipboards and other fetchers count', () => {
  const project = mkdtempSync(join(tmpdir(), 'tinkr-reach-'))
  for (const command of ['cat $TMPDIR/x', 'cat $OLDPWD/x', 'cat $PWD/../other', 'cat $SOMEWHERE/x', 'wl-paste', 'xclip -o', 'pbpaste', 'dig example.com', 'pip3.12 install x'])
    expect([command, commandReachesOut(command, project)]).toEqual([command, true])
  for (const command of ['ls', 'echo $?', 'bun test']) expect([command, commandReachesOut(command, project)]).toEqual([command, false])
})

describe("a chat project's added files", () => {
  // Kept in Tinkr's config folder, outside any chat's folder: reading one is outside content.
  const added = () => join(dir, 'config', 'chat-projects', 'art', 'files', 'notes.md')

  test('reading one counts, for Claude, in a transcript and for the other agents', async () => {
    await mkdir(join(dir, 'config', 'chat-projects', 'art', 'files'), { recursive: true })
    await writeFile(added(), 'Make the hero blue.')
    for (const [name, input] of [['Read', { file_path: added() }], ['Grep', { pattern: 'hero', path: join(dir, 'config', 'chat-projects') }], ['Glob', { pattern: '*.md', path: join(dir, 'config', 'chat-projects', 'art') }], ['Bash', { command: `cat "${added()}"` }]] as const) {
      expect([name, toolReadsOutside(name, input, project)]).toEqual([name, true])
    }
    expect(messageReadsOutside(`see @"${added()}"`, 0, project)).toBe(true)
    const read = [{ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: { file_path: added() } }] } }] as unknown as SessionStoreEntry[]
    expect(transcriptReadsOutside(read, project)).toBe(true)
    expect(acpReadsOutside({ kind: 'read', locations: [{ path: added() }] }, 'codex', project)).toBe(true)
    expect(grokReadsOutside('read_file', { file_path: added() }, project)).toBe(true)
    // Also in a chat without a folder.
    expect(toolReadsOutside('Read', { file_path: added() }, undefined)).toBe(true)
  })
})

describe('reading a project file for the chat', () => {
  test('covers only the listed files that are really in the project folder', async () => {
    const config = await mkdtemp(join(tmpdir(), 'tk-project-'))
    const folder = join(config, 'chat-projects', 'game')
    await mkdir(folder, { recursive: true })
    const art = join(folder, 'art.png')
    const unlisted = join(folder, 'other.png')
    const secret = join(config, 'settings.json')
    for (const file of [art, unlisted, secret]) await writeFile(file, 'x')
    const project = { id: 'game', name: 'Game', about: '', chats: [], files: [art, secret, join(folder, '..', '..', 'settings.json')] }
    expect(await isProjectFile(art, project, config)).toBe(true)
    expect(await isProjectFile(unlisted, project, config)).toBe(false)
    // Listed, but outside the project's folder.
    expect(await isProjectFile(secret, project, config)).toBe(false)
    expect(await isProjectFile(join(folder, 'missing.png'), { ...project, files: [join(folder, 'missing.png')] }, config)).toBe(false)
    await rm(config, { recursive: true, force: true })
  })
})
