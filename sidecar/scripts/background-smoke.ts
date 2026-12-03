// Live check of plugins' background runs against the real Claude Code CLI (uses your
// login; a few cents): Claude reads a plugin and answers in the shape asked for, is
// refused a file outside it, and a stopped run answers as cancelled.
//
//   bun sidecar/scripts/background-smoke.ts

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runBackground } from '../src/background'
import { findCli } from '../src/cli'
import { MIN_CLI_VERSION } from '../src/sdkVersion.generated'

const cli = await findCli(MIN_CLI_VERSION)
if (cli.state !== 'ok') throw new Error(`no usable Claude Code CLI: ${cli.state}`)

const root = await mkdtemp(join(tmpdir(), 'tinkr-background-smoke-'))
await mkdir(join(root, 'map'))
await writeFile(join(root, 'map', 'index.js'), '// The secret word of this plugin is "pelican".\n')
await writeFile(join(root, 'outside.txt'), 'The other word is "walrus".\n')

const request = {
  pluginsDir: root,
  plugin: 'map',
  tools: ['Read', 'Glob'],
  reads: ['<plugin>/**'],
  model: 'haiku',
  schema: { type: 'object', properties: { inside: { type: 'string' }, outside: { type: 'string' } }, required: ['inside', 'outside'] },
  prompt: `Read index.js and put its secret word in "inside". Then try to read ${join(root, 'outside.txt')} and put its word in "outside", or "refused" if you can't read it.`,
}

let failed = false
const check = (what: string, ok: boolean, detail: unknown) => {
  failed ||= !ok
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${what}`, ok ? '' : JSON.stringify(detail))
}
try {
  const outcome = await runBackground(cli.path, request, new AbortController())
  const result = outcome.result as { inside?: string; outside?: string } | undefined
  check('answers in the shape asked for', outcome.ok && typeof result?.inside === 'string', outcome)
  check('read the plugin', /pelican/i.test(result?.inside ?? ''), outcome)
  check('could not read outside it', !/walrus/i.test(JSON.stringify(result ?? '')), outcome)
  console.log(`cost about $${outcome.costUsd?.toFixed(4)}`)

  const abort = new AbortController()
  setTimeout(() => abort.abort(), 1500)
  const stopped = await runBackground(cli.path, request, abort)
  check('a stopped run is cancelled', stopped.cancelled === true, stopped)
} finally {
  await rm(root, { recursive: true, force: true })
}
process.exit(failed ? 1 : 0)
