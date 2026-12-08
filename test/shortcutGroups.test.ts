import { expect, test } from 'bun:test'
import { groupShortcuts } from '../src/app/shortcutGroups'

const s = (id: string, title: string, plugin = 'core') => ({ id, title, plugin })

test('shortcuts are grouped by area, with a plugin on disk under its own name', () => {
  const groups = groupShortcuts(
    [s('view.search', 'View: Search in files'), s('view.git', 'View: Changes (Git)'), s('editor.save', 'Editor: save the file'), s('pet.feed', 'Feed the pet', 'pet'), s('commands.palette', 'Show all commands')],
    (p) => (p === 'pet' ? 'Pet' : undefined),
  )
  expect(groups.map((g) => [g.name, g.rows.map((r) => r.short)])).toEqual([
    ['General', ['Show all commands']],
    ['Editor', ['Save the file']],
    ['Search', ['Search in files']],
    ['Panels and layout', ['Changes (Git)']],
    ['Pet', ['Feed the pet']],
  ])
})
