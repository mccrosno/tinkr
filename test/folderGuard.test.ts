import { expect, test } from 'bun:test'
import { folderToConfirm } from '../src/plugins/folderGuard'

test('a plugin choosing a folder is asked about', () => {
  expect(folderToConfirm('workspace.openFolder', ['C:\\other'], 'C:\\project')).toBe('C:\\other')
  expect(folderToConfirm('chat.openIn', ['/other', 'session'], null)).toBe('/other')
})

test('nothing is asked when no other folder would be opened', () => {
  // The user picks the folder themselves, or it is open already.
  expect(folderToConfirm('workspace.openFolder', [], 'C:\\project')).toBeNull()
  expect(folderToConfirm('workspace.openFolder', ['C:\\project'], 'C:\\project')).toBeNull()
  expect(folderToConfirm('chat.openIn', [null, 'session'], 'C:\\project')).toBeNull()
  expect(folderToConfirm('chat.new', ['C:\\other'], 'C:\\project')).toBeNull()
})
