// Contract `tk-dock-tab@1`: what a skin for a panel's tab in a card header is given. The VM is
// built by src/kit/model/dockTab.ts. Choosing and dragging belong to the dock, which listens on
// the tab element; a skin draws the pill and the close button.

import type { IconRef } from '../../model/bundle'
import { dockTabModel, type DockTabVM } from '../../model/dockTab'
import type { Contract } from '../contract'
import { fixtureVM } from './fixtureContext'

const FILES: IconRef = { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', name: 'files' }

/** A dock tab's view-model, as the model builds it. */
export function dockTabFixture(props: Record<string, unknown>): DockTabVM {
  return fixtureVM(dockTabModel, { title: 'Files', panel: 'files', active: false, ...props })
}

export const dockTabContract: Contract<DockTabVM> = {
  target: 'tk-dock-tab',
  version: '1',
  vm: {
    kind: 'object',
    fields: {
      tab: { kind: 'bundle', needs: 'focusable' },
      close: { kind: 'bundle', needs: 'button' },
      title: { kind: 'string' },
      icon: { kind: 'icon', nullable: true },
      active: { kind: 'boolean' },
      panel: { kind: 'string' },
    },
  },
  example: dockTabFixture({ active: true, icon: FILES.d }),
  fixtures: [
    dockTabFixture({}),
    dockTabFixture({ active: true }),
    dockTabFixture({ icon: FILES.d }),
    dockTabFixture({ title: 'A panel whose title is far too long to fit in a tab and gets cut short', active: true }),
    dockTabFixture({ title: '', panel: 'mystery' }),
    dockTabFixture({ closeLabel: 'Close the terminal', closeHint: 'Close panel (Ctrl+W)', panel: 'terminal', title: 'Terminal' }),
  ],
}
