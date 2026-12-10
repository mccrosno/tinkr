import { describe, expect, test } from 'bun:test'
import { defaultFolder, folderProblem, isProjectMedia } from '../shared/projectFolder'
import { fileNameFor } from '../src/chat/keepFile'
import { cleanProjects, projectForFolder } from '../src/chat/projects'

describe('project folders', () => {
  test('what is refused', () => {
    const userHome = 'C:\\Users\\me'
    expect(folderProblem('C:\\Users\\me\\Tinkr Projects\\Game', userHome)).toBeNull()
    expect(folderProblem('D:/work/game', userHome)).toBeNull()
    expect(folderProblem('/home/me/games', '/home/me')).toBeNull()
    for (const folder of ['C:\\', 'C:\\Users', 'c:\\users\\ME', 'C:\\Users\\me\\.config\\x', 'C:\\code\\.git', '\\\\server\\share', '//server/share', 'game', 'C:\\a\\..\\b']) {
      expect(folderProblem(folder, userHome)).not.toBeNull()
    }
  })

  test('where a new one goes', () => {
    expect(defaultFolder('C:\\Users\\me', 'Mechs: v2?')).toBe('C:\\Users\\me\\Tinkr Projects\\Mechs- v2-')
    expect(defaultFolder('/home/me/', '...')).toBe('/home/me/Tinkr Projects/Project')
  })

  test('saved projects keep a usable folder only', () => {
    const saved = (home: unknown) => cleanProjects([{ id: 'p-1', name: 'P', home }])[0]!.home
    expect(saved('C:\\games\\p')).toBe('C:\\games\\p')
    expect(saved('C:\\')).toBe('')
    expect(saved(7)).toBe('')
    expect(saved(undefined)).toBe('')
  })

  test('a new chat in the folder joins, ahead of an attached folder', () => {
    const [a, b] = cleanProjects([
      { id: 'a', name: 'A', folders: ['C:\\games\\shared'] },
      { id: 'b', name: 'B', home: 'C:\\games\\shared' },
    ])
    expect(projectForFolder([a!, b!], 'c:/games/shared')?.id).toBe('b')
  })

  test('media goes to the gallery', () => {
    expect(['a.PNG', 'b.html', 'c.mp4'].every(isProjectMedia)).toBe(true)
    expect(['a.md', 'png', 'b.docx'].some(isProjectMedia)).toBe(false)
  })

  test('what a kept card is called', () => {
    expect(fileNameFor({ id: '1', kind: 'image', title: 'The map: v2', mediaType: 'image/png', data: '' })).toBe('The map- v2.png')
    expect(fileNameFor({ id: '1', kind: 'image', title: 'map.png', mediaType: 'image/png', data: '' })).toBe('map.png')
    expect(fileNameFor({ id: '1', kind: 'audio', title: '..', mediaType: 'audio/mpeg', data: '' })).toBe('Untitled.mp3')
    expect(fileNameFor({ id: '1', kind: 'html', title: 'Mockup', html: '' })).toBe('Mockup.html')
  })
})

test('network spellings and settings folders are refused', () => {
  const userHome = 'C:\\Users\\me'
  for (const folder of ['/\\srv\\share', '\\/srv/share', 'C:\\Users\\me\\AppData', 'C:\\Users\\me\\AppData\\Roaming', 'C:\\Users\\me\\AppData\\Roaming\\io.github.mccrosno.tinkr', 'C:\\Users\\me\\Documents\\WindowsPowerShell', 'C:\\x\\Start Menu\\Programs\\Startup']) {
    expect(folderProblem(folder, userHome)).not.toBeNull()
  }
})
