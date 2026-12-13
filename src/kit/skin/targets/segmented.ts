// tk-segmented as a skin target: its contract, and Tinkr's own skin (a code skin: the same
// elements and classes the control always had, so themes' CSS and the kit's tests see no change).

import { iconSlot, type IconSlot } from '../../components/displayShared'
import { optionKey, type SegmentedOptionVM, type SegmentedVM } from '../../model/segmented'
import type { SkinDef, SkinTarget } from '../types'
import { segmentedContract } from './segmentedContract'

/** Whether two views would build the same buttons (only state and attributes differ). */
const sameShape = (a: SegmentedVM, b: SegmentedVM) =>
  a.options.length === b.options.length && a.options.every((o, i) => {
    const n = b.options[i]!
    return o.key === n.key && o.label === n.label && o.title === n.title && o.tone === n.tone && o.iconOnly === n.iconOnly && o.baseIcon?.d === n.baseIcon?.d
  })

export const segmentedDefaultSkin: SkinDef<SegmentedVM> = {
  id: 'default',
  target: 'tk-segmented',
  provider: 'tinkr',
  contract: '1',
  mount(host, first, ctx) {
    const root = ctx.h('div.tk-seg')
    const buttons = new Map<string, { el: HTMLButtonElement; icon: IconSlot | null }>()
    let drawn: SegmentedVM | null = null

    /** Draw the option's icon (the active one while chosen). */
    function setIcon(o: SegmentedOptionVM) {
      const b = buttons.get(o.key)
      if (b?.icon && o.icon) b.icon.set(b.el, o.icon.d)
    }

    function build(vm: SegmentedVM) {
      buttons.clear()
      const kids = vm.options.map((o) => {
        const b = ctx.h('button.tk-seg-opt', { type: 'button' }) as HTMLButtonElement
        let icon: IconSlot | null = null
        if (o.baseIcon === null) b.textContent = o.label
        else {
          // The name span always holds the words; CSS hides it for an icon-only button unless the user asked for names.
          b.append(ctx.h('span.tk-seg-label', { text: o.label, 'data-tk-part': 'component.tk-segmented.label' }))
          icon = iconSlot(ctx.svg, 'tk-seg-icon', 'component.tk-segmented.icon')
        }
        buttons.set(o.key, { el: b, icon })
        ctx.bind(b, o.button)
        return b
      })
      root.replaceChildren(...kids)
      for (const o of vm.options) setIcon(o)
    }

    function draw(vm: SegmentedVM) {
      if (vm === drawn) return
      ctx.bind(root, vm.root)
      if (!drawn || !sameShape(drawn, vm)) build(vm)
      else {
        vm.options.forEach((o, i) => {
          if (o === drawn!.options[i]) return
          ctx.bind(buttons.get(o.key)!.el, o.button)
          setIcon(o)
        })
      }
      drawn = vm
    }

    draw(first)
    host.append(root)
    return { el: root, update: (vm) => draw(vm) }
  },
}

export const segmentedTarget: SkinTarget<SegmentedVM> = {
  contract: segmentedContract,
  defaultSkin: segmentedDefaultSkin,
  events: ['click', 'keydown'],
}

export { optionKey }
