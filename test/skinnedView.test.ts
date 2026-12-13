// <SkinnedView>: a part of the window drawn by a skin, with Vue content teleported into its
// ports. The ports exist before the slot renders, keep what Vue put in them when the skin
// changes, and a new VM patches what is drawn.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { installDom } from './dom'
import { mountVue } from './vueDom'

let dom: ReturnType<typeof installDom>
let vue: typeof import('vue')
let SkinnedView: typeof import('../src/components/SkinnedView').default
let skins: typeof import('../src/kit/skin/registry')
let bar: typeof import('../src/kit/skin/targets/titlebar')
let define: typeof import('../src/kit/skin/define')

beforeAll(async () => {
  dom = installDom()
  vue = await import('vue')
  ;({ default: SkinnedView } = await import('../src/components/SkinnedView'))
  skins = await import('../src/kit/skin/registry')
  bar = await import('../src/kit/skin/targets/titlebar')
  define = await import('../src/kit/skin/define')
})
afterAll(() => dom.uninstall())

const orrery = (file: string) => readFileSync(join(import.meta.dir, '..', 'examples', 'themes', 'orrery', file), 'utf8')
const inert = { openReleases() {}, toggleRail() {}, toggleFolderMenu() {}, toggleBranchMenu() {}, search() {}, dragWindows() {}, minimize() {}, toggleMaximize() {}, close() {} }

describe('<SkinnedView>', () => {
  test('Tinkr\'s title bar, ports filled by Teleports, patched by a new VM, redrawn by a theme\'s skin', async () => {
    const folder = vue.ref('tinkr')
    let last: import('../src/kit/skin/targets/titlebar').TitleBarVM | null = null
    const vm = vue.computed(() => (last = bar.titleBarVM({ ...bar.TITLEBAR_EXAMPLE_INPUT, folderName: folder.value }, inert, last)))
    const view = mountVue(
      vue.defineComponent({
        render: () =>
          vue.h(SkinnedView, { target: 'view:titlebar', vm: vm.value }, {
            default: ({ ports }: { ports: Record<string, HTMLElement> }) => [
              vue.h(vue.Teleport, { to: ports.run }, [vue.h('span', { class: 'run-menu' }, 'Run')]),
              vue.h(vue.Teleport, { to: ports.logoMark }, [vue.h('i', { class: 'logo' })]),
            ],
          }),
      }),
    )
    await vue.nextTick()
    const header = view.el.querySelector('header.titlebar')!
    expect(header).not.toBeNull()
    expect(header.getAttribute('data-tk-part')).toBe('titlebar')
    expect(view.el.querySelector('[data-tk-port="run"] > .run-menu')).not.toBeNull()
    expect(view.el.querySelector('[data-tk-key="logo"] [data-tk-port="logoMark"] > .logo')).not.toBeNull()
    expect(view.el.querySelector('[data-tk-key="folder"] .name')!.textContent).toBe('tinkr')

    folder.value = 'lutrosis'
    await vue.nextTick()
    expect(view.el.querySelector('[data-tk-key="folder"] .name')!.textContent).toBe('lutrosis')

    const run = view.el.querySelector('.run-menu')
    const off = skins.skinRegistry.register(define.templateSkin(skins.skinRegistry, { id: 'orrery.horizon', target: 'view:titlebar', provider: 'theme user.orrery', contract: '0', template: orrery('horizon.html'), css: orrery('horizon.css') }))
    skins.skinRegistry.setTheme({ 'view:titlebar': 'orrery.horizon' })
    try {
      expect(view.el.querySelector('header.orr-horizon')).not.toBeNull()
      expect(view.el.querySelector('header.titlebar')).toBeNull()
      // The same element Vue teleported, moved into Orrery's port.
      expect(view.el.querySelector('.orr-east [data-tk-port="run"] > .run-menu')).toBe(run)
      expect(view.el.querySelector('.orr-folder')!.textContent).toContain('lutrosis')
    } finally {
      skins.skinRegistry.setTheme({})
      off()
      view.unmount()
    }
  })
})
