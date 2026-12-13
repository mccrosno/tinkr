// tk-icon-button as a skin target: its contract, and Tinkr's own skin (a code skin: the same
// elements and classes the Vue IconButton draws, so base.css's `.tk-icon-button` rules and
// "Controls show" apply to it unchanged). The words beside the icon are CSS's (`::after` on
// the aria-label), as for the Vue one, so this skin draws only the icon.

import { iconSlot } from '../../components/displayShared'
import type { IconButtonVM } from '../../model/iconButton'
import type { SkinDef, SkinTarget } from '../types'
import { iconButtonContract } from './iconButtonContract'

export const iconButtonDefaultSkin: SkinDef<IconButtonVM> = {
  id: 'default',
  target: 'tk-icon-button',
  provider: 'tinkr',
  contract: '1',
  mount(host, first, ctx) {
    const button = ctx.h('button.tk-icon-button', { type: 'button' }) as HTMLButtonElement
    const icon = iconSlot(ctx.svg, 'tk-icon', 'component.tk-icon-button.icon')
    let letter: HTMLElement | null = null
    let drawn: IconButtonVM | null = null

    /** Draw the icon at its size, or the label's first letter when there is none. */
    function drawIcon(vm: IconButtonVM) {
      const px = `${vm.size}px`
      if (vm.icon === null) {
        icon.set(button, undefined)
        if (!letter) {
          letter = ctx.h('span.tk-icon', { 'aria-hidden': 'true', 'data-tk-part': 'component.tk-icon-button.icon' })
          Object.assign(letter.style, { flex: 'none', display: 'inline-flex', alignItems: 'center', justifyContent: 'center', fontWeight: '600', lineHeight: '1' })
          button.prepend(letter)
        }
        const first = ([...vm.label.trim()][0] ?? '?').toUpperCase()
        if (letter.textContent !== first) letter.textContent = first
        Object.assign(letter.style, { width: px, height: px, fontSize: `${Math.round(vm.size * 0.75)}px` })
        return
      }
      letter?.remove()
      letter = null
      icon.set(button, vm.icon.d)
      const svg = icon.el!
      if (svg.getAttribute('width') !== String(vm.size)) {
        svg.setAttribute('width', String(vm.size))
        svg.setAttribute('height', String(vm.size))
      }
    }

    function draw(vm: IconButtonVM) {
      if (vm === drawn) return
      ctx.bind(button, vm.button)
      if (!drawn || drawn.icon !== vm.icon || drawn.size !== vm.size || (vm.icon === null && drawn.label !== vm.label)) drawIcon(vm)
      drawn = vm
    }

    draw(first)
    host.append(button)
    return { el: button, update: (vm) => draw(vm) }
  },
}

export const iconButtonTarget: SkinTarget<IconButtonVM> = {
  contract: iconButtonContract,
  defaultSkin: iconButtonDefaultSkin,
  events: ['click'],
}
