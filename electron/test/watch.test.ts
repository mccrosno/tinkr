// Watching must not hold up the main process. Linux only: elsewhere the system watches recursively.
// Needs the Electron binary (`npm ci --prefix electron`), for the Node the app runs on.
import { describe, expect, test } from 'bun:test'
import { existsSync } from 'node:fs'
import { join } from 'node:path'

const electron = join(import.meta.dir, '../node_modules/electron/dist/electron')

describe.skipIf(process.platform !== 'linux' || !existsSync(electron))('watching 80,000 files', () => {
  const run = async (kind: 'ignored' | 'normal') => {
    const p = Bun.spawn([electron, join(import.meta.dir, 'watchBlock.cjs'), kind], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, stderr: 'inherit' })
    return JSON.parse(await new Response(p.stdout).text()) as { worst: number; deleted: number }
  }

  test('deleting in a skipped folder: nothing is followed and the main thread stays free', async () => {
    const { worst, deleted } = await run('ignored')
    expect(deleted).toBe(0)
    expect(worst).toBeLessThan(100)
  }, 120_000)

  test('deleting in a normal folder: every file is reported and the main thread stays free', async () => {
    const { worst, deleted } = await run('normal')
    expect(deleted).toBeGreaterThanOrEqual(2000)
    expect(worst).toBeLessThan(100)
  }, 120_000)
})
