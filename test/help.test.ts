import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { HELP_TOPICS, tinkrHelp } from '../src/app/help'

beforeEach(() => setActivePinia(createPinia()))

describe('tinkr_help', () => {
  test('lists the topics when none is given', () => {
    const { text, isError } = tinkrHelp()
    expect(isError).toBe(false)
    for (const topic of HELP_TOPICS) expect(text).toContain(`- ${topic}: `)
  })

  test('says how to restart the agent', () => {
    expect(tinkrHelp('agent').text).toContain('Restart agent')
  })

  test('covers marking up pictures, and shared memory', () => {
    expect(tinkrHelp('pictures').text).toContain('"Mark up"')
    expect(tinkrHelp('memory').text).toContain('Settings, Memory')
    expect(tinkrHelp('settings').text).toContain('Memory')
  })

  test('covers the shared components, and points to them from the plugins article', () => {
    const text = tinkrHelp('components').text
    expect(text).toContain('Components panel')
    expect(text).toContain('list_components')
    expect(text).toContain('Light or Dark')
    expect(tinkrHelp('plugins').text).toContain('components topic')
  })

  test('covers skins: who picks, the setting, fallback and safe mode', () => {
    const text = tinkrHelp('skins').text
    expect(text).toContain('appearance.skins.<target>')
    expect(text).toContain('data-tk-skin-fallback')
    expect(text).toContain('safe mode')
    expect(tinkrHelp('settings').text).toContain('skins topic')
  })

  test("says when plugins' background programs are stopped", () => {
    expect(tinkrHelp('plugins').text).toContain('when the window reloads and when Tinkr closes')
  })

  test('lists the release notes, newest first, from the same list as the What\'s new card', () => {
    const text = tinkrHelp('releases').text
    expect(text).toContain('Tinkr 3.0.0: Pictures beside the words, shared plugin parts, and a new engine')
    expect(text).toContain('Plugins can run a program, follow its output')
    expect(text.indexOf('Tinkr 3.0.0')).toBeLessThan(text.indexOf('Tinkr 2.6.0'))
  })

  test('every topic has an article', () => {
    for (const topic of HELP_TOPICS) expect(tinkrHelp(topic).isError).toBe(false)
  })

  test('an unknown topic is an error that lists the real ones', () => {
    for (const topic of ['nope', 'constructor']) {
      const { text, isError } = tinkrHelp(topic)
      expect(isError).toBe(true)
      expect(text).toContain('- agent: ')
    }
  })
})
