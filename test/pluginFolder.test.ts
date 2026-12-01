import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import { openPluginFolder } from '../src/plugins/folder'
import { usePlugins } from '../src/stores/plugins'

describe('opening a plugin’s folder', () => {
  beforeEach(() => setActivePinia(createPinia()))

  function setup(fails: (path: string) => boolean = () => false) {
    const plugins = usePlugins()
    plugins.dir = '/home/me/.config/tinkr/plugins'
    const asked: string[] = []
    const reveal = async (path: string) => {
      asked.push(path)
      if (fails(path)) throw new Error('no such file')
    }
    return { plugins, asked, reveal }
  }

  test('reveals its plugin.json, which opens the folder itself', async () => {
    const { asked, reveal } = setup()
    await openPluginFolder('word-count', reveal)
    expect(asked).toEqual(['/home/me/.config/tinkr/plugins/word-count/plugin.json'])
  })

  test('without that file, shows the folder', async () => {
    const { plugins, asked, reveal } = setup((p) => p.endsWith('plugin.json'))
    await openPluginFolder('word-count', reveal)
    expect(asked.at(-1)).toBe('/home/me/.config/tinkr/plugins/word-count')
    expect(plugins.log).toEqual([])
  })

  test('logs to the Console when nothing opens', async () => {
    const { plugins, reveal } = setup(() => true)
    await openPluginFolder('word-count', reveal)
    expect(plugins.log.map((e) => [e.plugin, e.level])).toEqual([['word-count', 'error']])
  })

  test('does nothing before the plugins folder is known', async () => {
    const { plugins, asked, reveal } = setup()
    plugins.dir = null
    await openPluginFolder('word-count', reveal)
    expect(asked).toEqual([])
  })
})
