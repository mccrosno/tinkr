import { describe, expect, test } from 'bun:test'
import { folderHints } from '../src/editor/tabHints'

const tab = (path: string, untitled = false) => ({ path, name: path.split(/[\\/]/).at(-1)!, untitled })

describe('folderHints', () => {
  test('files with a name of their own get no hint', () => {
    expect(folderHints([tab('C:/p/Models/Order.cs'), tab('C:/p/Services/Cart.cs')]).size).toBe(0)
  })

  test('two files of the same name show their folder', () => {
    const hints = folderHints([tab('C:/p/Models/Order.cs'), tab('C:/p/Services/Order.cs'), tab('C:/p/Cart.cs')])
    expect(hints.get('C:/p/Models/Order.cs')).toBe('Models')
    expect(hints.get('C:/p/Services/Order.cs')).toBe('Services')
    expect(hints.has('C:/p/Cart.cs')).toBe(false)
  })

  test('when the folder name is shared too, one more folder is shown', () => {
    const hints = folderHints([tab('C:/p/Api/Models/Order.cs'), tab('C:/p/Web/Models/Order.cs')])
    expect(hints.get('C:/p/Api/Models/Order.cs')).toBe('Api/Models')
    expect(hints.get('C:/p/Web/Models/Order.cs')).toBe('Web/Models')
  })

  test('backslash paths work, and a file not saved yet is left out', () => {
    const hints = folderHints([tab('C:\\p\\A\\x.ts'), tab('C:\\p\\B\\x.ts'), tab('untitled-1', true), tab('untitled-2', true)])
    expect(hints.get('C:\\p\\A\\x.ts')).toBe('A')
    expect(hints.get('C:\\p\\B\\x.ts')).toBe('B')
    expect(hints.size).toBe(2)
  })
})
