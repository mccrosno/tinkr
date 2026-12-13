// Contract `tk-tabs@1`: what a skin for the tab bar is given. The VM is built by
// src/kit/model/tabs.ts. The tabs choose what a panel shows; the skin draws only the bar.

import { CONTROL_LABELS } from '../../model/items'
import { tabsModel, type TabsVM } from '../../model/tabs'
import type { Contract, ObjectShape } from '../contract'
import { fixtureVM } from './fixtureContext'

const TAB: ObjectShape = {
  kind: 'object',
  fields: {
    key: { kind: 'string' },
    button: { kind: 'bundle', needs: 'button' },
    label: { kind: 'string' },
    name: { kind: 'string' },
    title: { kind: 'string', nullable: true },
    icon: { kind: 'icon', nullable: true },
    baseIcon: { kind: 'icon', nullable: true },
    iconOnly: { kind: 'boolean' },
    showIcon: { kind: 'boolean' },
    showLabel: { kind: 'boolean' },
    tone: { kind: 'enum', values: ['accent', 'ok', 'warn', 'danger'], nullable: true },
    badge: { kind: 'string', nullable: true },
    selected: { kind: 'boolean' },
    disabled: { kind: 'boolean' },
  },
}

const FILES = 'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z'
const PENCIL = 'M4 20l4-1 11-11-3-3L5 16zM14 6l3 3'
const CLOCK = 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 7v5l3 2'

/** A tab bar's view-model, as the model builds it. */
export function tabsFixture(props: Record<string, unknown>, labels: 'icons' | 'both' | 'text' = 'icons'): TabsVM {
  return fixtureVM(tabsModel, { size: 'm', iconPosition: 'start', overflow: 'scroll', manual: false, label: 'View', ...props }, labels)
}

const many = Array.from({ length: 14 }, (_, i) => ({ id: `t${i + 1}`, label: `Tab ${i + 1}`, badge: i % 3 === 0 ? i : undefined }))

export const tabsContract: Contract<TabsVM> = {
  target: 'tk-tabs',
  version: '1',
  vm: {
    kind: 'object',
    fields: {
      root: { kind: 'bundle', needs: 'any' },
      size: { kind: 'enum', values: ['s', 'm'] },
      iconPosition: { kind: 'enum', values: ['start', 'end'] },
      overflow: { kind: 'enum', values: ['scroll', 'wrap'] },
      manual: { kind: 'boolean' },
      labels: { kind: 'enum', values: [...CONTROL_LABELS] },
      count: { kind: 'number' },
      selectedIndex: { kind: 'number' },
      value: { kind: 'string', nullable: true },
      tabs: { kind: 'list', of: TAB },
    },
  },
  example: tabsFixture({
    tabs: [
      { id: 'files', label: 'Files', badge: 12, icon: FILES },
      { id: 'changes', title: 'Changes', badge: 3, icon: PENCIL, tone: 'warn' },
      { id: 'history', title: 'History', icon: CLOCK },
      { id: 'archive', label: 'Archive', disabled: true },
    ],
    value: 'files',
    controls: 'demo',
  }),
  fixtures: [
    tabsFixture({ tabs: [] }),
    tabsFixture({ tabs: ['only'], value: 'only' }),
    tabsFixture({ tabs: many, value: 't3', overflow: 'wrap' }),
    tabsFixture({ tabs: [{ id: 'a', icon: FILES, title: 'Files', badge: 4 }, { id: 'b', icon: PENCIL, title: 'Changes' }], value: 'b', iconPosition: 'end' }, 'both'),
    tabsFixture({ tabs: [{ id: 'a', icon: FILES, title: 'Files' }, { id: 'b', icon: PENCIL, title: 'Changes' }], value: null, size: 's', manual: true }, 'text'),
    tabsFixture({ tabs: [{ id: 'a', label: 'A rather long tab name that will not fit in one piece', disabled: true }, { id: 'b', label: 'B', disabled: true }], value: 'a' }),
    // The selected id names no tab: nothing is selected, and the first enabled one is the tab stop.
    tabsFixture({ tabs: ['a', 'b'], value: 'zzz' }),
  ],
}
