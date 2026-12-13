// tk-dock-tab as a skin target: its contract, and Tinkr's own skin (a code skin: the same
// elements and classes PanelTab.vue draws, so dock.css's `.tk-tab` rules apply unchanged),
// with an optional icon before the title.

import { iconSlot } from '../../components/displayShared'
import type { DockTabVM } from '../../model/dockTab'
import type { SkinDef, SkinTarget } from '../types'
import { dockTabContract } from './dockTabContract'

export const dockTabDefaultSkin: SkinDef<DockTabVM> = {
  id: 'default',
  target: 'tk-dock-tab',
  provider: 'tinkr',
  contract: '1',
  mount(host, first, ctx) {
    const title = ctx.h('span.tk-tab-title')
    const glyph = ctx.svg('svg', { viewBox: '0 0 10 10', 'aria-hidden': 'true' }, ctx.svg('path', { d: 'm2 2 6 6m0-6-6 6' }))
    const close = ctx.h('button.tk-tab-close', { type: 'button' }, glyph)
    const root = ctx.h('div.tk-tab', null, title, close)
    const icon = iconSlot(ctx.svg, 'tk-tab-icon', 'component.tk-dock-tab.icon')
    let drawn: DockTabVM | null = null

    function draw(vm: DockTabVM) {
      if (vm === drawn) return
      ctx.bind(root, vm.tab)
      ctx.bind(close, vm.close)
      if (title.textContent !== vm.title) title.textContent = vm.title
      if (title.getAttribute('title') !== vm.title) title.setAttribute('title', vm.title)
      if (!drawn || drawn.icon !== vm.icon) icon.set(root, vm.icon?.d, title)
      drawn = vm
    }

    draw(first)
    host.append(root)
    return { el: root, update: (vm) => draw(vm) }
  },
}

export const dockTabTarget: SkinTarget<DockTabVM> = {
  contract: dockTabContract,
  defaultSkin: dockTabDefaultSkin,
  events: ['click', 'pointerdown'],
}
