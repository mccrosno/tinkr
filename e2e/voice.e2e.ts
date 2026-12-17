// Checks dictation in a running copy over the DevTools protocol, with a fake microphone that plays
// a speech recording (Chromium's own fake device), so no one has to talk. Free and needs no Claude
// turn, but the speech model is downloaded the first time (the copy's own cache keeps it).
//
// Make a recording (Windows):  powershell -File e2e/voice-clip.ps1 clip.wav
// Run a second copy (dev-second.ps1 style) with the fake device, then run this:
//   bun run app --remote-debugging-port=9333 --use-fake-device-for-media-stream --use-file-for-fake-audio-capture=C:/path/clip.wav
//   bun e2e/voice.e2e.ts 9333 [shots-dir]
//
// It checks: the model loads and listening starts; words appear dimmed (a styled range) and then
// as ordinary text; the box can be edited while listening (earlier words deleted, dictation goes
// on); stopping leaves ordinary text and nothing dimmed; dictation is kept out of Undo.

import { connect, sleep } from './cdp'

const port = Number(process.argv[2] ?? 9333)
const shots = process.argv[3]
const cdp = await connect(port)
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const voice = `window.__tinkr.pinia._s.get('voice')`
const chat = `window.__tinkr.pinia._s.get('chat')`
const BOX = `document.querySelector('[data-testid=composer-input] .cm-content')`
const pass = (s: string) => console.log('PASS', s)
const fail = (s: string): never => {
  throw new Error(s)
}
const check = (ok: boolean, what: string) => (ok ? pass(what) : fail(what))

const status = () => js<string>(`${voice}.status`)
const text = () => js<string>(`${BOX}.innerText.replace(/\\n$/, '')`)
const dim = () => js<string>(`Array.from(document.querySelectorAll('.cm-range-interim')).map((e) => e.textContent).join('')`)
const key = async (k: string, code: string, vk: number, modifiers = 0) => {
  for (const type of ['rawKeyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers })
}
const CTRL = 2
async function snap(name: string) {
  if (!shots) return
  const r = await cdp.send('Page.captureScreenshot', { format: 'png' })
  await Bun.write(`${shots}/${name}.png`, Buffer.from(r.result.data, 'base64'))
}
async function until<T>(what: string, ms: number, read: () => Promise<T | false>): Promise<T> {
  const end = Date.now() + ms
  while (Date.now() < end) {
    const v = await read()
    if (v) return v
    await sleep(250)
  }
  return fail(`timed out waiting for ${what}`)
}

try {
  // Start from an empty message box in a chat.
  await js(`${chat}.draft = ''`)
  await sleep(300)
  check((await status()) === 'off', 'dictation starts off')
  check(await js<boolean>(`!!document.querySelector('[data-testid=voice]')`), 'the microphone button is in the toolbar')

  void js(`${voice}.start()`)
  const progress: number[] = []
  await until('listening (the model may be downloading)', 240_000, async () => {
    const s = await js<{ status: string; progress: number; error: string | null }>(`({ status: ${voice}.status, progress: ${voice}.progress, error: ${voice}.error })`)
    if (s.error) fail(`dictation failed: ${s.error}`)
    if (progress.at(-1) !== s.progress) progress.push(s.progress)
    return s.status === 'listening'
  })
  pass(`listening (model progress seen: ${progress.join(', ') || 'cached'}; threads: ${await js(`${voice}.threads`)})`)
  check(await js<boolean>(`document.querySelector('[data-testid=voice]').getAttribute('data-tk-state') === 'listening'`), 'the button shows it is listening')

  // Words appear dimmed, then as ordinary text.
  const dimmed = await until('dimmed words', 60_000, async () => (await dim()) || false)
  pass(`dimmed words appeared: "${dimmed}"`)
  await snap('voice-dimmed')
  check((await js<boolean>(`${chat}.draft.includes(${JSON.stringify(dimmed.trim())})`)) === true, 'the dimmed words are in the real draft (so they are sent like any text)')
  const settled = await until('words that turned into ordinary text', 60_000, async () => {
    const t = await text()
    return t.split(/\s+/).length >= 4 && (await dim()) === '' ? t : false
  })
  pass(`settled text: "${settled}"`)
  await snap('voice-settled')

  // Edit while listening: delete the first word's first characters, then carry on at the end.
  const before = await text()
  await js(`${BOX}.focus()`)
  await key('Home', 'Home', 36, CTRL)
  for (let i = 0; i < 3; i++) await key('Delete', 'Delete', 46)
  await key('End', 'End', 35, CTRL)
  await sleep(300)
  const after = await text()
  check(after.length < before.length + 5 && after.startsWith(before.slice(3).slice(0, 10)), `three characters can be deleted while listening ("${before.slice(0, 12)}" -> "${after.slice(0, 12)}")`)
  check((await status()) === 'listening', 'still listening after the edit')
  const grew = await until('more words after the edit', 60_000, async () => {
    const t = await text()
    return t.length > after.length + 10 ? t : false
  })
  check(grew.startsWith(after.slice(0, 20)), 'dictation went on after the edit and kept the earlier words')

  // Stop: ordinary text only.
  await js(`${voice}.stop()`)
  await until('stopped', 30_000, async () => (await status()) === 'off')
  const final = await text()
  check((await dim()) === '', 'nothing is dimmed after stopping')
  check(final.trim().length > 0 && (await js<string>(`${chat}.draft`)) === final.replace(/\u00a0/g, ' '), 'the draft is the text shown, with no markers')
  check(await js<boolean>(`${voice}.error === null`), 'no error was reported')

  // Dictation is outside Undo: one Undo takes back the deleted characters, not a spoken phrase.
  await js(`${BOX}.focus()`)
  await key('z', 'KeyZ', 90, CTRL)
  await sleep(300)
  const undone = await text()
  check(undone.length === final.length + 3, 'Undo brought back the three deleted characters and left the spoken words')
  await snap('voice-after')
  console.log('ALL PASSED')
} finally {
  await js(`${voice}.stop(false)`).catch(() => {})
  await js(`${chat}.draft = ''`).catch(() => {})
  cdp.close()
}
