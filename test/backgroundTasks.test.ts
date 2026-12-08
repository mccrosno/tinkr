import { beforeEach, describe, expect, test } from 'bun:test'
import { createPinia, setActivePinia } from 'pinia'
import type { BackgroundFileAccess, BackgroundOutcome, BackgroundRun } from '../src/agent/types'
import type { PluginManifest } from '../src/plugins/api'
import { answerTask, backgroundApi, backgroundRuns, cancelRuns, declaredTasks, setBackgroundBackend, taskStatus, modelsToTry } from '../src/plugins/backgroundTasks'
import { usePlugins } from '../src/stores/plugins'
import { useSettings } from '../src/stores/settings'
import { FakeFs } from './fakeFs'

const egg = {
  id: 'egg',
  title: 'Design outfits',
  reads: ['<plugin>/**'],
  writes: ['<plugin>/.tinkr/clawd/*.json'],
  tools: ['Read' as const, 'Glob' as const],
  model: 'sonnet',
}
const manifest: PluginManifest = { name: 'pet', backgroundTasks: [egg] }
const request = { plugin: 'map', prompt: 'Design one', schema: { type: 'object' } }
const tick = () => new Promise((r) => setTimeout(r, 5))

let runs: { run: BackgroundRun; finish(o: BackgroundOutcome): void; cancelled: boolean }[]
let files: BackgroundFileAccess[]
let gone: boolean
const api = () => backgroundApi('pet', manifest, () => gone)
const allow = () => answerTask('pet', declaredTasks(manifest).tasks[0], true)

beforeEach(async () => {
  setActivePinia(createPinia())
  await useSettings().load(new FakeFs({ '/c': null }), '/c/settings.json')
  const plugins = usePlugins()
  plugins.dir = '/c/plugins'
  plugins.upsertPlugin({ name: 'map', manifest: { name: 'map' }, builtIn: false, dir: '/c/plugins/map', state: 'active' })
  backgroundRuns.splice(0)
  runs = []
  files = []
  gone = false
  setBackgroundBackend({
    run(run) {
      let finish!: (o: BackgroundOutcome) => void
      const entry = { run, cancelled: false, finish: (o: BackgroundOutcome) => finish(o) }
      runs.push(entry)
      return { done: new Promise<BackgroundOutcome>((r) => (finish = r)), cancel: () => void (entry.cancelled = true) }
    },
    async file(access) {
      files.push(access)
      return null
    },
  })
})

describe('declarations', () => {
  test('wrong ones are left out with a reason', () => {
    const bad = [
      { id: 'a b' },
      { id: 'w', writes: ['<plugin>/index.js'] },
      { id: 'r', reads: ['/etc/passwd'] },
      { id: 'e', reads: ['<plugin>/../x'] },
      { id: 't', tools: ['Bash'] },
      { id: 'g', tools: ['Grep'], reads: ['<plugin>/*.js'] },
    ]
    for (const task of bad) {
      const out = declaredTasks({ name: 'x', backgroundTasks: [task] } as PluginManifest)
      expect(out.tasks).toEqual([])
      expect(out.problems).toHaveLength(1)
    }
    expect(declaredTasks(manifest).problems).toEqual([])
  })

  test('a changed declaration is asked about again', () => {
    allow()
    const [task] = declaredTasks(manifest).tasks
    expect(taskStatus('pet', task)).toBe('allowed')
    expect(taskStatus('pet', { ...task, description: 'new words' })).toBe('allowed')
    expect(taskStatus('pet', { ...task, reads: ['<plugin>/**', '<plugin>/x'] })).toBe('ask')
  })
})

describe('api.agent.background', () => {
  test('does nothing until allowed', async () => {
    expect(api().status('egg')).toBe('ask')
    expect(api().status('other')).toBe('undeclared')
    await expect(api().run('egg', request)).rejects.toThrow("isn't allowed")
    await expect(api().readFile('egg', { plugin: 'map', path: 'index.js' })).rejects.toThrow("isn't allowed")
    expect(runs).toHaveLength(0)
  })

  test('runs with what was declared, one at a time', async () => {
    allow()
    const background = api()
    const first = await background.run('egg', request)
    const second = await background.run('egg', request)
    await tick()
    expect(runs).toHaveLength(1)
    expect(runs[0].run).toMatchObject({ pluginsDir: '/c/plugins', plugin: 'map', tools: ['Read', 'Glob'], reads: ['<plugin>/**'], model: 'sonnet' })
    expect(backgroundRuns.map((r) => r.queued)).toEqual([false, true])
    runs[0].finish({ ok: true, result: { a: 1 } })
    expect(await first.done).toEqual({ ok: true, result: { a: 1 } })
    await tick()
    expect(runs).toHaveLength(2)
    runs[1].finish({ ok: false, error: 'no' })
    expect((await second.done).error).toBe('no')
    expect(backgroundRuns).toHaveLength(0)
  })

  test('stopping, refusing and unloading cancel runs, queued ones too', async () => {
    allow()
    const first = await api().run('egg', request)
    const second = await api().run('egg', request)
    await tick()
    cancelRuns('pet')
    expect((await first.done).cancelled).toBe(true)
    expect((await second.done).cancelled).toBe(true)
    expect(runs[0].cancelled).toBe(true)
    runs[0].finish({ ok: false, cancelled: true })
    await tick()
    expect(runs).toHaveLength(1)
    gone = true
    await expect(api().run('egg', request)).rejects.toThrow('unloaded')
  })

  test('only about plugins on disk, and only declared files', async () => {
    allow()
    await expect(api().run('egg', { ...request, plugin: '..' })).rejects.toThrow('no plugin')
    await expect(api().writeFile('egg', { plugin: 'map', path: 'index.js' }, 'x')).rejects.toThrow("doesn't declare writing")
    await api().writeFile('egg', { plugin: 'map', path: '.tinkr/clawd/p.json' }, '{}')
    await api().readFile('egg', { plugin: 'map', path: 'index.js' })
    expect(files.map((f) => [f.path, f.content])).toEqual([['.tinkr/clawd/p.json', '{}'], ['index.js', undefined]])
  })
})

describe('the models tried for a run', () => {
  test('start cheapest and go up; what worked or was declared is the start', () => {
    expect(modelsToTry('', undefined, undefined)).toEqual(['haiku', 'sonnet', 'opus'])
    expect(modelsToTry('', 'sonnet', undefined)).toEqual(['sonnet', 'opus'])
    expect(modelsToTry('', undefined, 'sonnet')).toEqual(['sonnet', 'opus'])
  })

  test("a choice, or a model that isn't a family's name, is the only one", () => {
    expect(modelsToTry('haiku', 'opus', 'sonnet')).toEqual(['haiku'])
    expect(modelsToTry('', undefined, 'claude-sonnet-4-5')).toEqual(['claude-sonnet-4-5'])
  })
})
