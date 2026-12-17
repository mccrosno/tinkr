import { describe, expect, test } from 'bun:test'
import { cleanFileCommands, commandForFile, defaultFileCommands, fileEnding, fillTemplate, quoteFor, shellFamily, templateFor } from '../src/app/runFile'

describe('shells', () => {
  test('are told apart by their short name', () => {
    expect(shellFamily('pwsh')).toBe('powershell')
    expect(shellFamily('powershell.exe')).toBe('powershell')
    expect(shellFamily('CMD')).toBe('cmd')
    expect(shellFamily('bash')).toBe('posix')
    expect(shellFamily('zsh')).toBe('posix')
    expect(shellFamily('fish')).toBe('posix')
  })
})

describe('quoting a file name', () => {
  test('PowerShell: single quotes keep $ and backticks literal; a quote is doubled', () => {
    expect(quoteFor('powershell', 'C:\\My Files\\a$b`c.py')).toBe("'C:\\My Files\\a$b`c.py'")
    expect(quoteFor('powershell', "it's.py")).toBe("'it''s.py'")
  })

  test('POSIX shells: single quotes, a quote closes and reopens them', () => {
    expect(quoteFor('posix', '/home/me/my file.py')).toBe("'/home/me/my file.py'")
    expect(quoteFor('posix', "it's $HOME.py")).toBe(`'it'\\''s $HOME.py'`)
  })

  test('cmd: double quotes, and a name it could not pass safely is refused', () => {
    expect(quoteFor('cmd', 'C:\\a b\\x.py')).toBe('"C:\\a b\\x.py"')
    expect(quoteFor('cmd', 'C:\\100%\\x.py')).toBeNull()
    expect(quoteFor('cmd', 'a"b.py')).toBeNull()
  })

  test('a name with a line break is refused by every shell', () => {
    for (const family of ['powershell', 'cmd', 'posix'] as const) expect(quoteFor(family, 'a\nb.py')).toBeNull()
  })
})

describe('the command for a file', () => {
  const user = {}
  const defaults = defaultFileCommands(true)

  test('comes from the file’s ending, in any case', () => {
    expect(fileEnding('/p/Main.PY')).toBe('py')
    expect(fileEnding('/p/Makefile')).toBe('')
    expect(fileEnding('/p/.bashrc')).toBe('')
    expect(commandForFile('C:\\p\\Main.PY', 'powershell', user, defaults)).toBe("python 'C:\\p\\Main.PY'")
  })

  test('python is python3 away from Windows', () => {
    expect(defaultFileCommands(false).py).toBe('python3 {file}')
    expect(defaultFileCommands(true).py).toBe('python {file}')
  })

  test('{dir} and {name} are filled in and quoted too', () => {
    expect(fillTemplate('cd {dir} ; tool {name}', '/a b/c.rs', 'posix')).toBe("cd '/a b' ; tool 'c'")
  })

  test('a file without a known ending has no command', () => {
    expect(templateFor('/p/notes.txt', user, defaults)).toBeNull()
    expect(commandForFile('/p/notes.txt', 'posix', user, defaults)).toBeNull()
  })

  test('the user’s command wins, and an empty one turns the ending off', () => {
    expect(commandForFile('/p/a.py', 'posix', { py: 'py -3 -u {file}' }, defaults)).toBe("py -3 -u '/p/a.py'")
    expect(templateFor('/p/a.py', { py: '' }, defaults)).toBeNull()
    expect(commandForFile('/p/a.zz', 'posix', { zz: 'zzrun {file}' }, defaults)).toBe("zzrun '/p/a.zz'")
  })

  test('batch files go through cmd, because a quoted name alone is only text to PowerShell', () => {
    expect(commandForFile('C:\\p\\go.bat', 'powershell', user, defaults)).toBe("cmd /c 'C:\\p\\go.bat'")
  })
})

describe('the user’s commands as saved', () => {
  test('are cleaned: dots and case ignored, line breaks flattened, junk dropped', () => {
    expect(cleanFileCommands({ '.PY': 'py\n-3 {file}', 'bad key!': 'x', js: 5, ts: '' })).toEqual({ py: 'py -3 {file}', ts: '' })
    expect(cleanFileCommands(null)).toEqual({})
    expect(cleanFileCommands([1, 2])).toEqual({})
  })
})
