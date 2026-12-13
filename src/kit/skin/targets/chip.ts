// tk-chip as a skin target: its contract, and Tinkr's own skin (a code skin: the same
// elements and classes the control always had, so themes' CSS and the kit's tests see no change).
//
// The colours sit on the root, a <span>, and the buttons inside inherit them. Tinkr's base
// CSS gives every button `color: inherit` from a layer that comes after components', so a
// colour set on the button itself would lose; inheriting from the root never fights it.
// Class names start `tk-chip-` (plain `tk-chip` is Tinkr's global chip class).

import { iconSlot } from '../../components/displayShared'
import type { ChipVM } from '../../model/chip'
import type { SkinDef, SkinTarget } from '../types'
import { chipContract } from './chipContract'

export const chipDefaultSkin: SkinDef<ChipVM> = {
  id: 'default',
  target: 'tk-chip',
  provider: 'tinkr',
  contract: '1',
  mount(host, first, ctx) {
    const label = ctx.h('span.tk-chip-label', { 'data-tk-part': 'component.tk-chip.label' })
    const root = ctx.h('span.tk-chip-root')
    const icon = iconSlot(ctx.svg, 'tk-chip-icon', 'component.tk-chip.icon')
    let body: HTMLElement | null = null
    let x: HTMLButtonElement | null = null
    let drawn: ChipVM | null = null

    /** The label area is a button only when pressing it does something; swapped only when that changes. */
    function drawBody(vm: ChipVM) {
      const asButton = vm.press !== null
      if (!body || (body.tagName === 'BUTTON') !== asButton) {
        const next = asButton ? ctx.h('button.tk-chip-body', { type: 'button' }) : ctx.h('span.tk-chip-body')
        next.append(label)
        if (body) body.replaceWith(next)
        else root.prepend(next)
        body = next
      }
      if (vm.press) ctx.bind(body, vm.press.button)
      else if (vm.plain) ctx.bind(body, vm.plain.body)
    }

    function drawRemove(vm: ChipVM) {
      if (vm.remove && !x) {
        const glyph = ctx.svg('svg', { viewBox: '0 0 10 10', 'aria-hidden': 'true' }, ctx.svg('path', { d: 'M2 2l6 6M8 2l-6 6' }))
        x = ctx.h('button.tk-chip-x', { type: 'button' }, glyph) as HTMLButtonElement
        root.append(x)
      } else if (!vm.remove && x) {
        x.remove()
        x = null
      }
      if (vm.remove && x) ctx.bind(x, vm.remove.button)
    }

    function draw(vm: ChipVM) {
      if (vm === drawn) return
      ctx.bind(root, vm.root)
      drawBody(vm)
      drawRemove(vm)
      if (label.textContent !== vm.label) label.textContent = vm.label
      icon.set(body!, vm.icon?.d, label)
      drawn = vm
    }

    draw(first)
    host.append(root)
    return { el: root, update: (vm) => draw(vm) }
  },
}

export const chipTarget: SkinTarget<ChipVM> = {
  contract: chipContract,
  defaultSkin: chipDefaultSkin,
  events: ['click', 'keydown'],
}
