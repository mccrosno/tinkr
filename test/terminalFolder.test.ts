import { expect, test } from 'bun:test'
import { terminalFolder } from '../src/app/terminalFolder'

test('a terminal starts in the open folder, or the home folder when none is open', async () => {
  const home = async () => '/home/me'
  expect(await terminalFolder('/work/app', home)).toBe('/work/app')
  expect(await terminalFolder(null, home)).toBe('/home/me')
})
