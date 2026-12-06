import { describe, expect, test } from 'bun:test'
import { cleanSites, isAllowedSite, siteKey } from '../src/chat/blocks/sites'

describe('allowed picture sites', () => {
  test('hosts are compared in lower case, without a trailing dot', () => {
    expect(siteKey(' Images.SteamUserContent.com. ')).toBe('images.steamusercontent.com')
    expect(isAllowedSite('IMAGES.example.com', ['images.example.com'])).toBe(true)
  })

  test('exactly the host named: not its parent, not its subdomains', () => {
    const list = ['images.example.com']
    expect(isAllowedSite('example.com', list)).toBe(false)
    expect(isAllowedSite('evil.images.example.com', list)).toBe(false)
    expect(isAllowedSite('images.example.com.evil.net', list)).toBe(false)
  })

  test('a saved list is checked: plain hosts only, once each, in order', () => {
    expect(cleanSites(['b.com', 'A.com', 'a.com', 'bad host', 'http://x.com', '', '.x.com', 4, null, 'a.com.'])).toEqual(['a.com', 'b.com'])
    expect(cleanSites('a.com')).toEqual([])
    expect(cleanSites(undefined)).toEqual([])
  })
})
