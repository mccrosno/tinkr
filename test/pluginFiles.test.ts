import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { createDataApi, DATA_LIMITS, openFiles, saveFileAs, setOpenPicker, setPluginConfigRoot, setSavePicker } from '../src/plugins/pluginFiles'
import { createPinia, setActivePinia } from 'pinia'
import { createApi } from '../src/plugins/host'
import { useWorkspace } from '../src/stores/workspace'
import { FakeFs } from './fakeFs'

beforeAll(() => setPluginConfigRoot('/config'))
afterAll(() => setPluginConfigRoot(null))

/** As the host ties a listener to a plugin, without a plugin. */
const follow: Parameters<typeof createDataApi>[2] = (listener, start) => {
  const stop = start(listener)
  return { dispose: stop }
}

describe("a plugin's data folder", () => {
  test('text and bytes are kept under the plugin, with no half-written files left', async () => {
    const fs = new FakeFs({})
    const data = createDataApi('studio', fs, follow)
    await data.writeText('sprites/freddy.json', '{}')
    await data.writeBytes('sprites/freddy.png', new Uint8Array([1, 2]))
    await data.writeText('sprites/freddy.json', '{"v":2}')
    expect(await data.readText('sprites/freddy.json')).toBe('{"v":2}')
    expect(fs.binary.get('/config/plugin-data/studio/sprites/freddy.png')).toEqual(new Uint8Array([1, 2]))
    expect((await data.list('sprites')).map((e) => e.name).sort()).toEqual(['freddy.json', 'freddy.png'])
    await data.remove('sprites/freddy.png')
    expect((await data.list()).map((e) => e.name)).toEqual(['sprites'])
  })

  test('nothing outside the folder can be named', async () => {
    const data = createDataApi('studio', new FakeFs({}), follow)
    for (const path of ['', '..', '../x', 'a/../../x', '/etc/x', 'C:/x', 'a\\b', '.hidden', 'a//b', 'x:stream', 'dot.']) {
      await expect(data.writeText(path, 'x')).rejects.toThrow(/data path/)
    }
  })

  test('a file has a size limit', async () => {
    const data = createDataApi('studio', new FakeFs({}), follow)
    await expect(data.writeBytes('big', new Uint8Array(DATA_LIMITS.fileBytes + 1))).rejects.toThrow(/at most/)
  })
})

describe('saving where the user picks', () => {
  test('writes there, suggests only a name, and stays out of the config folder', async () => {
    const fs = new FakeFs({})
    let suggested: string | undefined
    setSavePicker(async (o) => ((suggested = o.defaultPath), '/home/art.png'))
    expect(await saveFileAs(fs, { name: '../../evil/art.png', data: new Uint8Array([1]) })).toBe('/home/art.png')
    expect(suggested).toBe('art.png')
    expect(fs.binary.has('/home/art.png')).toBe(true)
    setSavePicker(async () => '/config/settings.json')
    await expect(saveFileAs(fs, { data: 'x' })).rejects.toThrow(/Tinkr's own folder/)
    setSavePicker(async () => null)
    expect(await saveFileAs(fs, { data: 'x' })).toBeNull()
  })
})

describe('where a file dialog opens', () => {
  test('save opens in the folder asked for, with the name in it', async () => {
    const fs = new FakeFs({})
    let seen: string | undefined
    setSavePicker(async (o) => ((seen = o.defaultPath), '/home/a.png'))
    await saveFileAs(fs, { name: 'a.png', data: 'x', startIn: '/art/sprites' }, 'studio')
    expect(seen).toBe('/art/sprites/a.png')
    await saveFileAs(fs, { data: 'x', startIn: '/art/sprites' }, 'studio')
    expect(seen).toBe('/art/sprites')
  })

  test('open starts in a folder of the plugin data, made if missing, and reads what was picked', async () => {
    const fs = new FakeFs({ '/picked.json': '{"a":1}' })
    let asked: { defaultPath?: string; multiple: boolean } | undefined
    setOpenPicker(async (o) => ((asked = o), ['/picked.json']))
    const [file] = await openFiles('studio', fs, { startIn: { data: 'saved' }, multiple: true })
    expect(asked?.defaultPath).toBe('/config/plugin-data/studio/saved')
    expect(asked?.multiple).toBe(true)
    expect(fs.dirs.has('/config/plugin-data/studio/saved')).toBe(true)
    expect(file.name).toBe('picked.json')
    expect(await file.readText()).toBe('{"a":1}')
  })

  test('a cancelled open is an empty list, and a start folder cannot climb out of the data folder', async () => {
    const fs = new FakeFs({})
    setOpenPicker(async () => [])
    expect(await openFiles('studio', fs, {})).toEqual([])
    await expect(openFiles('studio', fs, { startIn: { data: '../other' } })).rejects.toThrow(/data path/)
  })
})

describe('moving and removing in the open folder', () => {
  test('the folder itself is refused however it is spelled', async () => {
    setActivePinia(createPinia())
    const fs = new FakeFs({ '/p': null })
    useWorkspace().root = '/p'
    const { api } = createApi({ name: 'x', manifest: { name: 'x', permissions: ['fs'] }, dir: null, builtIn: false }, fs)
    for (const path of ['', '.', './', './.', '/p', '/p/.', '...', '. ']) {
      await expect(api.workspace.remove(path)).rejects.toThrow(/open folder itself|can't end in/)
    }
    expect(fs.dirs.has('/p')).toBe(true)
  })
})

describe('watching the data folder', () => {
  test('paths are told relative to it, without half-written files, until disposed', async () => {
    setPluginConfigRoot('/config')
    const fs = new FakeFs({})
    const data = createDataApi('studio', fs, follow)
    const heard: string[][] = []
    const sub = data.onDidChange((paths) => heard.push(paths))
    await new Promise((r) => setTimeout(r, 0))
    const base = '/config/plugin-data/studio'
    const watchers = () => (fs as unknown as { watchers: ((paths: string[]) => void)[] }).watchers
    for (const tell of watchers()) tell([`${base}/a/b.json`, `${base}/a/b.json.x-1.tmp`, `${base}/a/b.json`, '/config/settings.json'])
    expect(heard).toEqual([['a/b.json']])
    sub.dispose()
    expect(watchers()).toEqual([])
  })
})
