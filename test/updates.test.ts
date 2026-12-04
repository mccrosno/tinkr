import { describe, expect, test } from 'bun:test'
import { findNewVersion, logoHint, RELEASES_PAGE } from '../src/app/updates'

const answers = (body: unknown, status = 200) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch
const release = (tag: string, url = `https://github.com/mccrosno/tinkr/releases/tag/${tag}`) => answers({ tag_name: tag, html_url: url })

describe('looking for a newer release', () => {
  test('a newer one is reported with its page, with or without a "v"', async () => {
    expect(await findNewVersion(release('v1.1.0'), '1.0.0')).toEqual({ version: '1.1.0', url: 'https://github.com/mccrosno/tinkr/releases/tag/v1.1.0' })
    expect((await findNewVersion(release('1.0.10'), '1.0.9'))?.version).toBe('1.0.10')
  })

  test('the same or an older one is not news', async () => {
    expect(await findNewVersion(release('v1.0.0'), '1.0.0')).toBeNull()
    expect(await findNewVersion(release('v0.13.0'), '1.0.0')).toBeNull()
  })

  test('failures are silent: no releases yet, offline, an odd tag', async () => {
    expect(await findNewVersion(answers({ message: 'Not Found' }, 404), '1.0.0')).toBeNull()
    expect(await findNewVersion((() => Promise.reject(new Error('offline'))) as unknown as typeof fetch, '1.0.0')).toBeNull()
    expect(await findNewVersion(release('nightly'), '1.0.0')).toBeNull()
  })

  test('a link anywhere else is replaced by the releases page', async () => {
    expect((await findNewVersion(release('v2.0.0', 'https://example.com/x'), '1.0.0'))?.url).toBe(RELEASES_PAGE)
  })
})

describe("the logo's hover text", () => {
  test('names this version, and the newer one when there is one', () => {
    expect(logoHint(null, '1.0.0')).toBe('Tinkr 1.0.0. Click to see releases.')
    expect(logoHint({ version: '1.1.0', url: RELEASES_PAGE }, '1.0.0')).toBe('Tinkr 1.0.0. Version 1.1.0 is available: click to get it.')
  })
})
