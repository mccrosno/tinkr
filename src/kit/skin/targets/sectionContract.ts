// Contract `tk-section@1`: what a skin for the titled block is given. The VM is built by
// src/kit/model/section.ts. The consumer's content goes in two ports: `body` (which the body
// bundle hides while the section is closed) and `actions` (the buttons at the heading's end).

import type { IconRef } from '../../model/bundle'
import { sectionModel, type SectionVM } from '../../model/section'
import type { Contract } from '../contract'
import { fixtureVM } from './fixtureContext'

const FILES: IconRef = { d: 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z', name: 'files' }

/** A section's view-model, as the model builds it. */
export function sectionFixture(props: Record<string, unknown>): SectionVM {
  return fixtureVM(sectionModel, { title: '', subtitle: '', count: undefined, icon: '', collapsible: false, open: true, density: 'normal', level: 3, ...props })
}

export const sectionContract: Contract<SectionVM> = {
  target: 'tk-section',
  version: '1',
  vm: {
    kind: 'object',
    fields: {
      root: { kind: 'bundle', needs: 'any' },
      heading: { kind: 'bundle', needs: 'any' },
      title: { kind: 'object', fields: { text: { kind: 'string' }, bundle: { kind: 'bundle', needs: 'any' } } },
      subtitle: { kind: 'string', nullable: true },
      count: { kind: 'string', nullable: true },
      icon: { kind: 'icon', nullable: true },
      collapsible: { kind: 'boolean' },
      open: { kind: 'boolean' },
      density: { kind: 'enum', values: ['normal', 'compact'] },
      level: { kind: 'number' },
      bare: { kind: 'boolean' },
      toggle: { kind: 'object', nullable: true, fields: { button: { kind: 'bundle', needs: 'button' } } },
      body: { kind: 'bundle', needs: 'any' },
    },
  },
  ports: ['body', 'actions'],
  example: sectionFixture({ title: 'Recent runs', icon: FILES.d, subtitle: 'The last 24 hours', count: 4, collapsible: true, open: true }),
  fixtures: [
    // Nothing to show in the head: only the body, and the actions if there are any.
    sectionFixture({}),
    sectionFixture({ title: 'Runs' }),
    sectionFixture({ title: 'Runs', count: 0, subtitle: 'Today', icon: FILES.d }),
    sectionFixture({ title: 'Runs', collapsible: true, open: false }),
    sectionFixture({ collapsible: true }),
    sectionFixture({ title: 'Compact', density: 'compact', level: 5, count: '12+' }),
    sectionFixture({ subtitle: 'A line with no title' }),
    sectionFixture({ title: 'A title long enough that it has to wrap onto a second line in a narrow panel', subtitle: 'And a subtitle that is nearly as long as the title above it, again to wrap', count: 1234567, collapsible: true }),
  ],
}
