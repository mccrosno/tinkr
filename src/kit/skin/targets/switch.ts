// tk-switch as a skin target: its contract, and Tinkr's own skin (a code skin: the same
// elements and classes the control always had, so themes' CSS and the kit's tests see no change).
//
// The button is its own `<button role="switch">`, never a checkbox: Tinkr styles checkboxes
// globally, and a plugin that restyled one for a toggle had to fight that with `!important`.
// A button also gives Space and Enter for free (they click it). Class names start `tk-switch-`
// (never plain `tk-switch`, which is Tinkr's global checkbox switch and would style the root).

import type { SwitchVM } from '../../model/switch'
import type { SkinDef, SkinTarget } from '../types'
import { switchContract } from './switchContract'

export const switchDefaultSkin: SkinDef<SwitchVM> = {
  id: 'default',
  target: 'tk-switch',
  provider: 'tinkr',
  contract: '1',
  mount(host, first, ctx) {
    const thumb = ctx.h('span.tk-switch-thumb', { 'aria-hidden': 'true', 'data-tk-part': 'component.tk-switch.thumb' })
    const track = ctx.h('button.tk-switch-track', { type: 'button' }, thumb) as HTMLButtonElement
    const label = ctx.h('span.tk-switch-label')
    const root = ctx.h('span.tk-switch-root', null, track)
    let drawn: SwitchVM | null = null

    /** The label's words, whether it is there, and which side it is on. */
    function drawLabel(vm: SwitchVM) {
      const was = drawn?.label
      const now = vm.label
      if (!now) {
        label.remove()
        if (label.textContent) label.textContent = ''
        return
      }
      if (now !== was) {
        ctx.bind(label, now.bundle)
        if (label.textContent !== now.text) label.textContent = now.text
      }
      if (now.position === 'before') {
        if (root.firstChild !== label) root.prepend(label)
      } else if (root.lastChild !== label) root.append(label)
    }

    function draw(vm: SwitchVM) {
      if (vm === drawn) return
      ctx.bind(root, vm.root)
      ctx.bind(track, vm.track)
      drawLabel(vm)
      drawn = vm
    }

    draw(first)
    host.append(root)
    return { el: root, update: (vm) => draw(vm) }
  },
}

export const switchTarget: SkinTarget<SwitchVM> = {
  contract: switchContract,
  defaultSkin: switchDefaultSkin,
  events: ['click'],
}
