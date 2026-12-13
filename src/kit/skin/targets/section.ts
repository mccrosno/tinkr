// tk-section as a skin target: its contract, and Tinkr's own skin (a code skin: the same
// elements and classes the control always had, so themes' CSS and the kit's tests see no change).
//
// Collapsing hides the body with the `hidden` attribute: nothing is measured or animated
// in height, and what the consumer put in the body stays in the page (its state, scroll
// positions and listeners survive). The two ports are the consumer's own elements, so this
// skin gives the body port the body's bundle and classes, and puts the actions port in the head.

import { iconSlot } from '../../components/displayShared'
import type { SectionVM } from '../../model/section'
import type { SkinDef, SkinTarget } from '../types'
import { sectionContract } from './sectionContract'

export const sectionDefaultSkin: SkinDef<SectionVM> = {
  id: 'default',
  target: 'tk-section',
  provider: 'tinkr',
  contract: '1',
  mount(host, first, ctx) {
    const title = ctx.h('span.tk-section-title')
    const count = ctx.h('span.tk-section-count', { 'data-tk-part': 'component.tk-section.count' })
    const icon = iconSlot(ctx.svg, 'tk-section-icon', 'component.tk-section.icon')
    const chevron = ctx.svg('svg', { class: 'tk-section-chevron', viewBox: '0 0 10 10', 'aria-hidden': 'true', focusable: 'false' }, ctx.svg('path', { d: 'M3.5 2 7 5 3.5 8' }))
    const toggle = ctx.h('button.tk-section-toggle', { type: 'button' }) as HTMLButtonElement
    const heading = ctx.h('div.tk-section-heading')
    const subtitle = ctx.h('div.tk-section-subtitle', { 'data-tk-part': 'component.tk-section.subtitle' })
    const actions = ctx.port('actions')
    actions.classList.add('tk-section-actions')
    actions.setAttribute('data-tk-part', 'component.tk-section.actions')
    const head = ctx.h('div.tk-section-head', { 'data-tk-part': 'component.tk-section.head' }, ctx.h('div.tk-section-main', null, heading, subtitle), actions)
    const body = ctx.port('body')
    body.classList.add('tk-section-body')
    const root = ctx.h('div.tk-section', null, head, body)
    let drawn: SectionVM | null = null

    /** Title, count and subtitle text; the heading's shape (a button or not) follows `collapsible`. */
    function drawHead(vm: SectionVM) {
      if (title.textContent !== vm.title.text) title.textContent = vm.title.text
      count.hidden = vm.count === null
      if (vm.count !== null && count.textContent !== vm.count) count.textContent = vm.count
      const sub = vm.subtitle ?? ''
      subtitle.hidden = vm.subtitle === null
      if (subtitle.textContent !== sub) subtitle.textContent = sub

      // The same title and count elements move between the heading and the button.
      const holder = vm.toggle ? toggle : heading
      if (title.parentElement !== holder) {
        if (vm.toggle) {
          toggle.replaceChildren(chevron, title, count)
          heading.replaceChildren(toggle)
        } else heading.replaceChildren(title, count)
      }
      icon.set(title.parentElement!, vm.icon?.d, title)
    }

    function draw(vm: SectionVM) {
      if (vm === drawn) return
      ctx.bind(root, vm.root)
      ctx.bind(heading, vm.heading)
      ctx.bind(title, vm.title.bundle)
      if (vm.toggle) ctx.bind(toggle, vm.toggle.button)
      ctx.bind(body, vm.body)
      drawHead(vm)
      drawn = vm
    }

    draw(first)
    host.append(root)
    return { el: root, update: (vm) => draw(vm) }
  },
}

export const sectionTarget: SkinTarget<SectionVM> = {
  contract: sectionContract,
  defaultSkin: sectionDefaultSkin,
  events: ['click'],
}
