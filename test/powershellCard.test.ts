import { expect, test } from 'bun:test'
import { describeTool, permissionDetail } from '../sidecar/src/tools'

test('a PowerShell permission card shows the command, as a Bash one does', () => {
  const input = { command: 'Remove-Item a.txt\nWrite-Output done' }
  expect(describeTool('PowerShell', input)).toBe('Remove-Item a.txt')
  expect(permissionDetail('PowerShell', input)).toBe(input.command)
})
