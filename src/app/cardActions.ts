// What a card's menu does with its data and its picture.

import { save } from '@tauri-apps/plugin-dialog'
import { writeTextFile } from '@tauri-apps/plugin-fs'
import { copyText } from '../chat/copy'
import { toCsv } from '../chat/blocks/csv'
import { savePng } from '../markup/output'
import { useNotifications } from '../stores/notifications'
import { safeName } from './exportZip'
import { pictureOf } from './screenshot'

type Table = { columns: string[]; rows: unknown[][] }

const say = (level: 'info' | 'warn', text: string) => useNotifications().show({ level, text })
const why = (e: unknown) => (e instanceof Error ? e.message : String(e))

export async function copyCsv(table: Table) {
  if (await copyText(toCsv(table))) say('info', 'Copied as CSV.')
  else say('warn', 'Couldn’t copy.')
}

export async function saveCsv(table: Table, title: string) {
  try {
    const path = await save({ title: 'Save data', defaultPath: `${safeName(title, 'data')}.csv`, filters: [{ name: 'CSV', extensions: ['csv'] }] })
    if (path) await writeTextFile(path, toCsv(table))
  } catch (e) {
    say('warn', `Couldn’t save: ${why(e)}`)
  }
}

export async function savePicture(element: Element, title: string) {
  try {
    // The picture is taken before the dialog, which would otherwise be in it.
    const png = await pictureOf(element)
    await savePng(Promise.resolve(png), `${safeName(title, 'card')}.png`)
  } catch (e) {
    say('warn', `Couldn’t save the picture: ${why(e)}`)
  }
}
