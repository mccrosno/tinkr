import { describe, expect, test } from 'bun:test'
import { CHECK_EVERY, checkLatest, FRESH_FOR, logoHint, newVersion, RELEASES_PAGE, updateChecker, upToDate, type NewVersion } from '../src/app/updates'

const answers = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
const release = (tag: string, url = `https://github.com/mccrosno/tinkr/releases/tag/${tag}`) => answers({ tag_name: tag, html_url: url })

describe('looking for a newer release', () => {
  test('a newer one is reported with its page, with or without a "v"', async () => {
    expect(await checkLatest(release('v1.1.0'), '1.0.0')).toEqual({ version: '1.1.0', url: 'https://github.com/mccrosno/tinkr/releases/tag/v1.1.0' })
    expect(await checkLatest(release('1.0.10'), '1.0.9')).toMatchObject({ version: '1.0.10' })
  })

  test('the same or an older one means this copy is current', async () => {
    expect(await checkLatest(release('v1.0.0'), '1.0.0')).toBe('current')
    expect(await checkLatest(release('v0.13.0'), '1.0.0')).toBe('current')
  })

  test('failures are silent: no releases yet, offline, an odd tag', async () => {
    expect(await checkLatest(answers({ message: 'Not Found' }, 404), '1.0.0')).toBeNull()
    expect(await checkLatest((() => Promise.reject(new Error('offline'))) as unknown as typeof fetch, '1.0.0')).toBeNull()
    expect(await checkLatest(release('nightly'), '1.0.0')).toBeNull()
  })

  test('a link anywhere else is replaced by the releases page', async () => {
    expect(await checkLatest(release('v2.0.0', 'https://example.com/x'), '1.0.0')).toMatchObject({ url: RELEASES_PAGE })
  })
})

describe("the logo's hover text", () => {
  test('names this version, and the newer one when there is one', () => {
    expect(logoHint(null, '1.0.0')).toBe('Tinkr 1.0.0. Click to see releases.')
    expect(logoHint({ version: '1.1.0', url: RELEASES_PAGE }, '1.0.0')).toBe('Tinkr 1.0.0. Version 1.1.0 is available: click to get it.')
  })
})

describe('checking again while Tinkr is open', () => {
  const version = (v: string): NewVersion => ({ version: v, url: RELEASES_PAGE })

  function setup() {
    newVersion.value = null
    upToDate.value = false
    const world = { answer: 'current' as NewVersion | 'current' | null, enabled: true, time: 0, checks: 0, announced: [] as string[] }
    const checker = updateChecker({
      enabled: () => world.enabled,
      announce: (found) => world.announced.push(found.version),
      check: async () => (world.checks++, world.answer),
      now: () => world.time,
    })
    return { world, checker }
  }

  test('only once the last check is old enough', async () => {
    const { world, checker } = setup()
    await checker.runIfOlderThan(CHECK_EVERY)
    world.time = CHECK_EVERY - 1
    await checker.runIfOlderThan(CHECK_EVERY)
    expect(world.checks).toBe(1)
    await checker.runIfOlderThan(FRESH_FOR)
    expect(world.checks).toBe(2)
  })

  test('each newer version is announced once', async () => {
    const { world, checker } = setup()
    await checker.run()
    for (const answer of [version('2.0.0'), version('2.0.0'), null, version('2.0.0'), version('2.0.1')]) {
      world.answer = answer
      await checker.run()
    }
    expect(world.announced).toEqual(['2.0.0', '2.0.1'])
  })

  test('up to date only while a check says so', async () => {
    const { world, checker } = setup()
    expect(upToDate.value).toBe(false)
    await checker.run()
    expect(upToDate.value).toBe(true)
    world.answer = null
    await checker.run()
    expect(upToDate.value).toBe(false)
  })

  test('a failed check keeps the newer version already found', async () => {
    const { world, checker } = setup()
    world.answer = version('2.0.0')
    await checker.run()
    world.answer = null
    await checker.run()
    expect(newVersion.value?.version).toBe('2.0.0')
  })

  test('nothing is asked while the setting is off', async () => {
    const { world, checker } = setup()
    world.enabled = false
    await checker.run()
    await checker.runIfOlderThan(0)
    expect(world.checks).toBe(0)
  })

  test('two askers at once make one request', async () => {
    const { world, checker } = setup()
    await Promise.all([checker.run(), checker.run()])
    expect(world.checks).toBe(1)
  })
})
