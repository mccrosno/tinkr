// A small list of choices under a button in a card, looking like Tinkr's other menus. It
// goes on the page rather than in the card, so the card's edges don't cut it off.

import { el } from './dom'

export interface Choice {
  label: string
  checked: boolean
  run(): void
}

/** Open under `anchor`. Returns the function that closes it. */
export function openMenu(anchor: HTMLElement, choices: Choice[]) {
  const buttons = choices.map((choice) => {
    const button = el('button', { type: 'button', class: 'tk-menu-item', 'data-tk-part': 'menu.item', role: 'menuitemradio', 'aria-checked': String(choice.checked) }, el('span', {}, choice.label), el('span', {}, choice.checked ? '✓' : ''))
    button.addEventListener('click', () => {
      close()
      choice.run()
    })
    return button
  })
  const menu = el('div', { class: 'tk-menu tkb-menu', role: 'menu' }, ...buttons)
  menu.dataset.tkPart = 'menu'
  menu.dataset.tkFloating = ''

  const outside = (e: Event) => {
    if (!menu.contains(e.target as Node) && e.target !== anchor) close()
  }
  const keys = (e: KeyboardEvent) => {
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    const next = e.key === 'ArrowDown' ? at + 1 : e.key === 'ArrowUp' ? at - 1 : null
    if (e.key !== 'Escape' && e.key !== 'Tab' && next === null) return
    e.stopPropagation()
    if (next === null) {
      close()
      anchor.focus()
    } else buttons[(next + buttons.length) % buttons.length]!.focus()
    e.preventDefault()
  }
  function close() {
    menu.remove()
    anchor.setAttribute('aria-expanded', 'false')
    window.removeEventListener('pointerdown', outside, true)
    window.removeEventListener('scroll', outside, true)
    window.removeEventListener('keydown', keys, true)
    window.removeEventListener('resize', close)
  }

  document.body.append(menu)
  anchor.setAttribute('aria-expanded', 'true')
  const at = anchor.getBoundingClientRect()
  menu.style.left = `${Math.max(6, Math.min(at.left, window.innerWidth - menu.offsetWidth - 6))}px`
  menu.style.top = `${at.bottom + 4 + menu.offsetHeight > window.innerHeight - 6 ? Math.max(6, at.top - 4 - menu.offsetHeight) : at.bottom + 4}px`
  window.addEventListener('pointerdown', outside, true)
  window.addEventListener('scroll', outside, true)
  window.addEventListener('keydown', keys, true)
  window.addEventListener('resize', close)
  ;(buttons[Math.max(0, choices.findIndex((c) => c.checked))] ?? menu).focus()
  return close
}
