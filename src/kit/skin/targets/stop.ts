// tk-stop: the Stop button while a reply runs, a protected target (docs/design/skins-3.1.0.md
// §3.2). Contract `tk-stop@1`. Being protected means:
//  - templates have no words of their own, and the button holds only icons (its name is the
//    bundle's aria-label, "Stop");
//  - it is armed only once a geometric check passes (big enough, visible, not covered), and
//    watched while it is on screen: a skin that changes it afterwards disarms it and falls back.

import { makeBundle, type Bundle, type IconRef } from '../../model/bundle'
import type { Contract } from '../contract'
import { compileTemplate } from '../template/compile'
import type { SkinDef, SkinTarget } from '../types'

export interface StopVM {
  /** The action: a <button> named "Stop" (aria-label), with the shortcut in its tooltip. */
  readonly stop: Bundle
  readonly icon: IconRef
  /** Something else is ready to send: Stop steps back visually. */
  readonly quiet: boolean
}

export const STOP_ICON: IconRef = Object.freeze({ d: 'M8 8h8v8H8z', name: 'stop' })

export function stopVM(input: { hint: string; quiet: boolean }, stop: () => void): StopVM {
  return Object.freeze({
    stop: makeBundle('stop', { 'aria-label': 'Stop', title: input.hint, 'data-testid': 'stop', 'data-tk-part': 'chat.stop' }, { click: () => stop() }, { needs: 'button' }),
    icon: STOP_ICON,
    quiet: input.quiet,
  })
}

export const stopContract: Contract<StopVM> = {
  target: 'tk-stop',
  version: '1',
  protected: true,
  vm: {
    kind: 'object',
    fields: {
      stop: { kind: 'bundle', needs: 'button', action: true },
      icon: { kind: 'icon' },
      quiet: { kind: 'boolean' },
    },
  },
  example: stopVM({ hint: 'Stop (Esc)', quiet: false }, () => {}),
  fixtures: [stopVM({ hint: 'Stop (Esc)', quiet: true }, () => {})],
}

export const STOP_TEMPLATE = `<button class="round" tk-bind="stop" tk-class:quiet="quiet"><tk-icon tk-bind="icon" class="stop-icon"></tk-icon></button>`

export const STOP_CSS = `
.round { flex: none; display: inline-flex; align-items: center; justify-content: center; width: var(--tk-control-height); height: var(--tk-control-height); padding: 0; border: 0; border-radius: var(--tk-radius-control); background: var(--tk-send-bg); color: var(--tk-send-text); }
.round:hover:not(:disabled) { background: var(--tk-send-bg-hover); }
.round.quiet { background: var(--tk-surface-2); color: var(--tk-text-muted); }
.round.quiet:hover { background: var(--tk-surface-2); color: var(--tk-text); }
.round[data-tk-state='checking'] { cursor: progress; }
.stop-icon { width: 16px; height: 16px; }
`

export const stopDefaultSkin: SkinDef<StopVM> = {
  id: 'default',
  target: 'tk-stop',
  provider: 'tinkr',
  contract: '1',
  css: STOP_CSS,
  template: compileTemplate(STOP_TEMPLATE, stopContract, { file: 'stop (Tinkr)' }),
}

export const stopTarget: SkinTarget<StopVM> = {
  contract: stopContract,
  defaultSkin: stopDefaultSkin,
  events: ['click'],
}
