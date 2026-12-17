// End-to-end check of the language servers (3.4.0) in the real window, over CDP. Free: no Claude turn, but it makes a temporary
// project (which stays in the recent-folders list) and starts the bundled TypeScript server. Launch the app as described in
// e2e/chat.e2e.ts (`bun run app --remote-debugging-port=9444`), then:
//   bun e2e/lsp.e2e.ts 9444

import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect, sleep } from './cdp'

const cdp = await connect(Number(process.argv[2] ?? 9222))
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const pass = (s: string) => console.log('PASS', s)
async function until(label: string, expr: string, timeoutMs = 60_000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (await js<boolean>(expr)) return
    await sleep(200)
  }
  throw new Error('timed out waiting for: ' + label)
}
const store = (name: string) => `window.__tinkr.pinia._s.get('${name}')`
const key = async (k: string, code: string, vk: number, modifiers = 0) => {
  for (const type of ['keyDown', 'keyUp']) await cdp.send('Input.dispatchKeyEvent', { type, key: k, code, windowsVirtualKeyCode: vk, modifiers })
}

const dir = mkdtempSync(join(tmpdir(), 'tinkr-lsp-'))
mkdirSync(join(dir, 'src'))
writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'es2020', lib: ['es2020', 'dom'], strict: true, allowJs: true, checkJs: true }, include: ['src'] }))
writeFileSync(join(dir, 'src', 'util.ts'), 'export function add(a: number, b: number): number {\n  return a + b\n}\n')
writeFileSync(join(dir, 'src', 'main.ts'), "import { add } from './util'\nconst total = add(1, 2)\nconsole.log(total, missing)\n")

const mainPath = join(dir, 'src', 'main.ts')
const vueDirs: string[] = []
let failed = false
try {
  await js(`location.reload()`)
  await sleep(2000)
  await js(`window.__tinkrOpenFolder(${JSON.stringify(dir)})`)
  await js(`${store('editor')}.open(${JSON.stringify(mainPath)})`)
  await js(`window.__tinkrDock.show('editor')`)
  await sleep(500)
  await until('editor text', `(document.querySelector('[data-testid=editor] .cm-content')?.innerText ?? '').includes('missing')`, 15_000)

  // 1. The server starts and says what is wrong: `missing` is not defined.
  await until('server chip ready', `(document.querySelector('[data-testid=editor-server]')?.innerText ?? '').includes('TypeScript')`)
  pass('the status line shows the TypeScript server')
  await until('error mark', `document.querySelectorAll('.cm-lintRange-error').length > 0`)
  const marked = await js<string>(`[...document.querySelectorAll('.cm-lintRange-error')].map(e => e.textContent).join(',')`)
  if (!marked.includes('missing')) throw new Error('expected `missing` underlined, got: ' + marked)
  pass('an undefined name is underlined as an error')

  // The server's own colors: `console` is a global from the standard library, which the grammar can't know.
  await until('semantic color', `[...document.querySelectorAll('.cm-sem-constant')].some(e => e.textContent === 'console')`, 20_000)
  pass('a standard-library global (`console`) is colored by the server')

  // 2. Hover shows the type.
  const box = await js<{ x: number; y: number }>(`(() => { const e = [...document.querySelectorAll('.cm-line span')].find(s => s.textContent === 'total' ); const r = e.getBoundingClientRect(); return { x: r.x + 3, y: r.y + r.height / 2 } })()`)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x - 5, y: box.y })
  await sleep(100)
  await cdp.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: box.x, y: box.y })
  await until('hover', `(document.querySelector('.tk-lsp-hover')?.innerText ?? '').includes('number')`, 10_000)
  pass('hovering a name shows its type')

  // 3. Typing `document.` offers the browser's members.
  await js(`document.querySelector('[data-testid=editor] .cm-content').focus()`)
  await key('End', 'End', 35, 2)
  await cdp.send('Input.insertText', { text: 'document.getElementB' })
  await until('suggestions', `(document.querySelector('.cm-tooltip-autocomplete')?.innerText ?? '').includes('getElementById')`, 15_000)
  pass('typing `document.getElementB` suggests getElementById from the server')
  await key('Escape', 'Escape', 27)

  // 4. Go to definition crosses files (F12 on `add`).
  await js(`${store('editor')}.open(${JSON.stringify(mainPath)}, 2)`)
  await sleep(500)
  await key('ArrowRight', 'ArrowRight', 39)
  for (let i = 0; i < 14; i++) await key('ArrowRight', 'ArrowRight', 39)
  await key('F12', 'F12', 123)
  await until('definition opened util.ts', `${store('editor')}.activePath?.endsWith('util.ts') ?? false`, 15_000)
  pass('F12 on a name opens the file that defines it')


  // 5. Signature help while typing a call, references, then rename across both files.
  await js(`${store('editor')}.open(${JSON.stringify(mainPath)}, 2)`)
  await sleep(500)
  for (let i = 0; i < 14; i++) await key('ArrowRight', 'ArrowRight', 39)
  await key('F12', 'F12', 123) // jumps to util.ts; come back
  await js(`${store('editor')}.open(${JSON.stringify(mainPath)}, 2)`)
  await sleep(500)
  for (let i = 0; i < 14; i++) await key('ArrowRight', 'ArrowRight', 39)
  await key('F12', 'F12', 123, 8) // Shift+F12
  await until('references', `document.querySelectorAll('.tk-lsp-references li').length >= 2`, 15_000)
  pass('Shift+F12 lists where a name is used')
  await key('Escape', 'Escape', 27)
  // From the definition in util.ts (renaming at a use in main.ts only renames that file's import).
  await js(`${store('editor')}.open(${JSON.stringify(join(dir, 'src', 'util.ts'))}, 1)`)
  await sleep(500)
  for (let i = 0; i < 17; i++) await key('ArrowRight', 'ArrowRight', 39)
  await key('F2', 'F2', 113)
  await until('rename box', `!!document.querySelector('.tk-lsp-panel input')`, 10_000)
  await js(`(() => { const i = document.querySelector('.tk-lsp-panel input'); i.value = 'plus'; })()`)
  await key('Enter', 'Enter', 13)
  await until('renamed in both files', `${store('editor')}.tabs.some(t => t.path.endsWith('util.ts') && t.text.includes('function plus')) && ${store('editor')}.tabs.some(t => t.path.endsWith('main.ts') && t.text.includes('plus(1, 2)'))`, 15_000)
  pass('F2 renames a name in the file that defines it and the one that uses it')
  await js(`${store('editor')}.open(${JSON.stringify(mainPath)})`)
  await js(`document.querySelector('[data-testid=editor] .cm-content').focus()`)
  await key('End', 'End', 35, 2)
  await cdp.send('Input.insertText', { text: ';\nplus' })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: '(', code: 'Digit9', text: '(', unmodifiedText: '(', windowsVirtualKeyCode: 57, modifiers: 8 })
  await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: '(', code: 'Digit9', windowsVirtualKeyCode: 57, modifiers: 8 })
  await until('signature', `(document.querySelector('.tk-lsp-signature')?.innerText ?? '').includes('a: number')`, 15_000)
  pass('typing a call shows its parameters')

  // 6. A Vue project: the Vue server takes the .vue file, and asks the TypeScript server about its script through the relay.
  const vueDir = mkdtempSync(join(tmpdir(), 'tinkr-lsp-vue-'))
  mkdirSync(join(vueDir, 'src'))
  writeFileSync(join(vueDir, 'package.json'), JSON.stringify({ name: 'v', private: true, dependencies: { vue: '^3.5.0' } }))
  writeFileSync(join(vueDir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'es2020', module: 'esnext', moduleResolution: 'bundler', strict: true }, include: ['src'] }))
  writeFileSync(
    join(vueDir, 'src', 'App.vue'),
    `<script setup lang="ts">
const count: number = "not a number"
</script>

<template>
  <p>{{ count }}</p>
</template>
`,
  )
  vueDirs.push(vueDir)
  await js(`window.__tinkrOpenFolder(${JSON.stringify(vueDir)})`)
  await js(`${store('editor')}.open(${JSON.stringify(join(vueDir, 'src', 'App.vue'))})`)
  await until('vue chip', `(document.querySelector('[data-testid=editor-server]')?.innerText ?? '').includes('Vue')`, 90_000)
  pass('a .vue file is served by the Vue server')
  await until('vue script error', `[...document.querySelectorAll('.cm-lintRange-error')].some(e => e.textContent.includes('count'))`, 90_000)
  pass('a type error in a component script block is underlined (through the TypeScript relay)')
} catch (e) {
  failed = true
  console.error('FAIL', e)
} finally {
  // The server may still hold the folder for a moment: a leftover temp folder is harmless.
  await sleep(1500)
  try {
    for (const d of [dir, ...vueDirs]) rmSync(d, { recursive: true, force: true })
  } catch {}
  cdp.close()
}
process.exit(failed ? 1 : 0)
