// <SkinPreview> (Appearance's Skins): one skin drawing its target's example, with a registry
// of its own, so a preview changes nothing in the window and a skin that fails its checks
// shows Tinkr's look and says why.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { installDom } from './dom'
import { mountVue } from './vueDom'

let dom: ReturnType<typeof installDom>
let vue: typeof import('vue')
let SkinPreview: typeof import('../src/components/SkinPreview').default
let skins: typeof import('../src/kit/skin/registry')
let define: typeof import('../src/kit/skin/define')

beforeAll(async () => {
  dom = installDom()
  vue = await import('vue')
  ;({ default: SkinPreview } = await import('../src/components/SkinPreview'))
  skins = await import('../src/kit/skin/registry')
  define = await import('../src/kit/skin/define')
})
afterAll(() => dom.uninstall())

const orrery = (file: string) => readFileSync(join(import.meta.dir, '..', 'examples', 'themes', 'orrery', file), 'utf8')

function preview(target: string, skin: string) {
  const problems: (string | null)[] = []
  const props = vue.reactive({ target, skin })
  const view = mountVue(vue.defineComponent({ render: () => vue.h(SkinPreview, { ...props, onProblem: (p: string | null) => problems.push(p) }) }))
  return { view, props, problems }
}

describe('<SkinPreview>', () => {
  test("draws Tinkr's look, then a theme's skin, without changing what the window uses", async () => {
    const off = skins.skinRegistry.register(define.templateSkin(skins.skinRegistry, { id: 'orrery.horizon', target: 'view:titlebar', provider: 'theme user.orrery', contract: '0', template: orrery('horizon.html'), css: orrery('horizon.css') }))
    const { view, props, problems } = preview('view:titlebar', 'default')
    try {
      await vue.nextTick()
      const box = view.el.querySelector('[data-testid="skin-preview"]')!
      expect((box as HTMLElement).inert || box.hasAttribute('inert')).toBe(true)
      expect(box.querySelector('header.titlebar')).not.toBeNull()
      expect(problems.at(-1)).toBeNull()

      props.skin = 'orrery.horizon'
      await vue.nextTick()
      expect(box.querySelector('header.orr-horizon')).not.toBeNull()
      expect(box.querySelector('header.titlebar')).toBeNull()
      expect(problems.at(-1)).toBeNull()
      // The window still follows the (empty) choices.
      expect(skins.skinRegistry.resolve('view:titlebar').def.id).toBe(skins.DEFAULT_SKIN)
    } finally {
      view.unmount()
      off()
    }
  })

  test("a skin that fails its checks shows Tinkr's look and says why, counting no strike", async () => {
    // A code skin that places none of the title bar's bundles: it fails when drawn.
    const bad = { id: 'user.bare', target: 'view:titlebar', provider: 'plugin user', contract: '0', mount: (host: HTMLElement) => ({ el: host.appendChild(document.createElement('header')), update() {} }) }
    const off = skins.skinRegistry.register(bad)
    const { view, problems } = preview('view:titlebar', 'user.bare')
    try {
      await vue.nextTick()
      const box = view.el.querySelector('[data-testid="skin-preview"]')!
      expect(box.querySelector('header.titlebar')).not.toBeNull()
      expect(problems.at(-1)).toBeTruthy()
      expect(skins.skinRegistry.failures('view:titlebar', 'user.bare')).toBe(0)
    } finally {
      view.unmount()
      off()
    }
  })
})
