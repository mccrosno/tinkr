// The two buttons on each changed chunk of a review diff, as icons. `name` is what
// styles (theme.ts) and the e2e checks find them by.
import { UI_ICONS } from '../builtins/icons'

export function chunkButton(type: 'accept' | 'reject', action: (e: MouseEvent) => void): HTMLElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.name = type
  button.title = type === 'accept' ? 'Accept this change' : 'Reject this change'
  button.setAttribute('aria-label', button.title)
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('aria-hidden', 'true')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', type === 'accept' ? UI_ICONS.check : UI_ICONS.rewind)
  svg.append(path)
  button.append(svg)
  // On press, as CodeMirror's own buttons do: the editor would otherwise move the cursor first.
  button.onmousedown = action
  // The keyboard gives a click without a press.
  button.onclick = (e) => {
    if (e.detail === 0) action(e)
  }
  return button
}
