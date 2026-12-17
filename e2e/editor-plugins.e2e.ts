// End-to-end check of what plugins can do to the editor (3.4.0), in the real window over CDP. Free: no Claude turn.
// Launch the app as described in e2e/chat.e2e.ts (`bun run app --remote-debugging-port=9444`), keep its window visible
// (a hidden window never lays the editor out), then:
//   bun e2e/editor-plugins.e2e.ts 9444
//
// Copies the example plugins (rainbow-indent, vowel-circles, css-classes, editor-fonts) into the real plugins folder as
// "e2e-<name>", approves them through the settings store, makes a temporary project (which stays in the recent-folders
// list), and removes everything at the end, putting the theme and font settings back.

import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect, sleep } from './cdp'

const cdp = await connect(Number(process.argv[2] ?? 9222))
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const store = (name: string) => `window.__tinkr.pinia._s.get('${name}')`
const settings = store('settings')
const plugins = store('plugins')
const pass = (s: string) => console.log('PASS', s)
async function until(label: string, expr: string, timeoutMs = 15_000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (await js<boolean>(expr)) return
    await sleep(150)
  }
  const log = await js<string>(`JSON.stringify(${plugins}.log.filter((l) => l.plugin.startsWith('e2e-')).slice(-6))`).catch(() => '')
  throw new Error(`timed out waiting for: ${label}\n  plugin log: ${log}`)
}

const pluginsDir = join(process.env.TINKR_CONFIG_DIR ?? join(homedir(), '.config', 'tinkr'), 'plugins')
const NAMES = ['rainbow-indent', 'vowel-circles', 'css-classes', 'editor-fonts', 'named-folds']
/** Small plugins written here, for what no example does: whole-document marks and a decorator that is too slow. */
const INLINE: Record<string, string> = {
  'e2e-doc-scope': `export function activate(api) {
  api.editor.registerDecorator({
    id: 'd', scope: 'document', extensions: ['mjs'],
    decorate({ text, length }) {
      const t = text(0, length)
      const marks = []
      const m = /import \\{[^}]*\\} from '[^']*'/.exec(t)
      const el = (tag, cls, txt) => () => { const e = document.createElement(tag); e.className = cls; e.textContent = txt; return e }
      if (m) marks.push({ from: m.index, to: m.index + m[0].length, widget: { create: el('span', 'e2e-chip', 'IMPORTS'), replace: true, key: 'chip' } })
      marks.push({ from: 0, widget: { create: el('div', 'e2e-banner', 'banner'), block: true, side: -1, key: 'banner' } })
      return marks
    },
  })
}
`,
  'e2e-slow': `export function activate(api) {
  api.editor.registerDecorator({
    id: 's', extensions: ['slow'],
    decorate() {
      const until = Date.now() + 80
      while (Date.now() < until) {}
      return [{ from: 0, to: 1, className: 'e2e-slow-mark' }]
    },
  })
}
`,
}
const mine = [...NAMES.map((n) => `e2e-${n}`), ...Object.keys(INLINE)]
const project = mkdtempSync(join(tmpdir(), 'tinkr-editor-plugins-'))
let failed = false
let savedTheme: unknown
let savedFont: unknown
let savedLigatures: unknown

mkdirSync(join(project, 'css'))
mkdirSync(join(project, 'Views'))
writeFileSync(join(project, 'css', 'app.css'), '/* .commented-out { } */\n.btn-primary { color: red; }\n.card-body { margin: 0; }\nbody { background: url(logo.png); }\n')
writeFileSync(join(project, 'index.html'), '<div class="">\n</div>\n')
writeFileSync(join(project, 'Views', 'Home.cshtml'), '<p class="">hi</p>\n')
writeFileSync(join(project, 'nested.js'), 'function f() {\n  if (x) {\n    if (y) {\n      go()\n    }\n  }\n}\n')
writeFileSync(join(project, 'multi.mjs'), "import {\n  alpha,\n  beta,\n} from './letters'\nconsole.log(alpha, beta)\n")
writeFileSync(join(project, 'big.slow'), 'slow file\nsecond line\n')

/** Type into the editor as the user would (the focus is in its text). */
const type = (text: string) => cdp.send('Input.insertText', { text })

try {
  await until('app ready', `!!window.__tinkr && ${plugins}?.record('core')?.state === 'active'`, 30_000)
  const hidden = await js<boolean>('document.hidden')
  if (hidden) throw new Error('the window is hidden (screen locked or minimised): the editor cannot lay itself out. Show it and run again.')

  // Put each example in the plugins folder under an e2e name, approved before it exists so no dialog opens.
  for (const name of NAMES) {
    const to = join(pluginsDir, `e2e-${name}`)
    rmSync(to, { recursive: true, force: true })
    cpSync(join(import.meta.dir, '..', 'examples', 'plugins', name), to, { recursive: true })
    const manifest = JSON.parse(readFileSync(join(to, 'plugin.json'), 'utf8'))
    manifest.name = `e2e-${name}`
    writeFileSync(join(to, 'plugin.json'), JSON.stringify(manifest, null, 2))
  }
  for (const [name, code] of Object.entries(INLINE)) {
    const to = join(pluginsDir, name)
    mkdirSync(to, { recursive: true })
    writeFileSync(join(to, 'plugin.json'), JSON.stringify({ name, version: '1.0.0', main: 'index.js', minTinkr: '3.4.0', permissions: ['ui'] }))
    writeFileSync(join(to, 'index.js'), code)
  }
  for (const n of mine) await js(`${settings}.setApproval('${n}', true)`)
  for (const n of mine) await until(`${n} active`, `${plugins}.record('${n}')?.state === 'active'`, 20_000)
  pass('the four example plugins load')

  await js(`window.__tinkrOpenFolder(${JSON.stringify(project)})`)
  await js(`window.__tinkrDock.show('editor')`)
  await sleep(500)
  const open = (path: string) => js(`${store('editor')}.open(${JSON.stringify(path)})`)

  // 1. Rainbow indentation: marks per level, in different classes.
  await open(join(project, 'nested.js'))
  await until('indent marks', `document.querySelectorAll('[data-testid=editor] .cm-content .rainbow-indent-0').length > 0 && document.querySelectorAll('[data-testid=editor] .cm-content .rainbow-indent-2').length > 0`)
  const color = await js<string>(`getComputedStyle(document.querySelector('[data-testid=editor] .cm-content .rainbow-indent-1')).backgroundColor`)
  if (!color || color === 'rgba(0, 0, 0, 0)') throw new Error('indent mark has no color: ' + color)
  pass('rainbow-indent marks each level of indentation with its own class and color')

  // 2. Vowel circles: a widget of the plugin's own at every vowel.
  await until('vowel rings', `document.querySelectorAll('[data-testid=editor] .cm-content .vowel-ring svg circle').length > 5`)
  const rect = await js<{ w: number; h: number }>(`(() => { const r = document.querySelector('[data-testid=editor] .cm-content .vowel-ring svg').getBoundingClientRect(); return { w: r.width, h: r.height } })()`)
  if (rect.w < 3 || rect.h < 3) throw new Error(`ring has no size: ${JSON.stringify(rect)}`)
  pass('vowel-circles draws an SVG ring over every vowel without moving the text')
  await js(`${plugins}.executeCommand('e2e-vowel-circles.toggle')`)
  await until('rings gone', `document.querySelectorAll('[data-testid=editor] .cm-content .vowel-ring').length === 0`)
  // (left off: the rings would only get in the way of the typing below)
  pass('its command turns them off (refresh)')

  // 3. CSS class completion in .html and .cshtml.
  for (const file of ['index.html', join('Views', 'Home.cshtml')]) {
    await open(join(project, file))
    await until(`${file} shown`, `(document.querySelector('[data-testid=editor] .cm-content')?.textContent ?? '').includes('class=')`)
    await js(`(() => { const c = document.querySelector('[data-testid=editor] .cm-content'); c.focus() })()`)
    // Ctrl+Home, then right to between the quotes of class="" (`<div class="` is 12 characters, `<p class="` 10).
    const press = async (key: string, code: string, vk: number, modifiers = 0) => {
      for (const t of ['keyDown', 'keyUp'] as const) await cdp.send('Input.dispatchKeyEvent', { type: t, key, code, windowsVirtualKeyCode: vk, modifiers })
    }
    await press('Home', 'Home', 36, 2)
    for (let i = 0; i < (file === 'index.html' ? 12 : 10); i++) await press('ArrowRight', 'ArrowRight', 39)
    await type('btn')
    await sleep(600)
    await until(`${file} suggestions`, `(document.querySelector('.cm-tooltip-autocomplete')?.innerText ?? '').includes('btn-primary')`, 10_000).catch(async (e) => {
      const state = await js<string>(`JSON.stringify({ completers: ${store('editorExtras')}.completers.length, text: document.querySelector('[data-testid=editor] .cm-content').textContent, tips: [...document.querySelectorAll('.cm-tooltip')].map((t) => t.className + ':' + t.innerText), focused: document.activeElement?.className })`)
      throw new Error(`${e.message} | state: ${state}`)
    })
    const list = await js<string>(`document.querySelector('.cm-tooltip-autocomplete').innerText`)
    if (list.includes('commented-out') || list.includes('png')) throw new Error('suggestions include classes from comments or url(): ' + list)
    await press('Escape', 'Escape', 27)
    // Undo the typing so the file is as it was.
    await press('z', 'KeyZ', 90, 2)
  }
  pass('css-classes suggests the project classes inside class="..." in .html and .cshtml, not ones from comments or url()')

  // 4. The command palette: type a dot, find the class, Enter opens where it is defined.
  for (const t of ['keyDown', 'keyUp'] as const) await cdp.send('Input.dispatchKeyEvent', { type: t, key: 'P', code: 'KeyP', windowsVirtualKeyCode: 80, modifiers: 10 })
  await until('palette', `!!document.querySelector('[data-testid=palette] input')`)
  await type('.card')
  await until('class result', `[...document.querySelectorAll('[data-testid=palette] li.item')].some((li) => li.innerText.includes('.card-body'))`)
  const sections = await js<string>(`[...document.querySelectorAll('[data-testid=palette] li.section')].map((l) => l.innerText).join()`)
  if (!sections.includes('CSS classes')) throw new Error('no CSS classes heading: ' + sections)
  for (const t of ['keyDown', 'keyUp'] as const) await cdp.send('Input.dispatchKeyEvent', { type: t, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 })
  await until('css opened', `${store('editor')}.activePath?.endsWith('app.css') || (${store('editor')}.tabs?.some((t) => t.path.endsWith('app.css')) ?? false)`)
  pass('the palette lists CSS classes after a dot, under their own heading, and Enter opens the stylesheet')

  // 4b. A whole-document decorator replaces text across lines and draws a block between lines.
  await open(join(project, 'multi.mjs'))
  await until('chip', `!!document.querySelector('[data-testid=editor] .cm-content .e2e-chip') && !!document.querySelector('[data-testid=editor] .cm-content .e2e-banner')`)
  const shown = await js<string>(`document.querySelector('[data-testid=editor] .cm-content').textContent`)
  if (shown.includes('import {') || shown.includes('} from')) throw new Error('the replaced lines are still shown: ' + shown)
  if (!shown.includes('console.log')) throw new Error('the rest of the file went missing: ' + shown)
  pass('a scope "document" decorator replaces four lines with one chip and draws a block widget between lines')

  // 4c. A fold label: fold the function (Ctrl+Shift+[ with the cursor on its first line) and read the chip.
  await open(join(project, 'nested.js'))
  await until('nested shown', `(document.querySelector('[data-testid=editor] .cm-content')?.textContent ?? '').includes('function f')`)
  await js(`document.querySelector('[data-testid=editor] .cm-content').focus()`)
  const press = async (key: string, code: string, vk: number, modifiers = 0) => {
    for (const t of ['keyDown', 'keyUp'] as const) await cdp.send('Input.dispatchKeyEvent', { type: t, key, code, windowsVirtualKeyCode: vk, modifiers })
  }
  await press('Home', 'Home', 36, 2)
  await press('{', 'BracketLeft', 219, 10)
  await until('fold chip', `[...document.querySelectorAll('.cm-foldPlaceholder')].some((e) => e.textContent.includes('f') && e.textContent.includes('6 lines') && e.classList.contains('named-folds-chip'))`)
  pass('a plugin names the folded block: "f · 6 lines" instead of "⋯ 6 lines"')

  // 4d. The watchdog: a decorator that takes 80 ms a call is turned off after three, and says so in its Console.
  await open(join(project, 'big.slow'))
  await until('slow shown', `(document.querySelector('[data-testid=editor] .cm-content')?.textContent ?? '').includes('slow file')`)
  await js(`document.querySelector('[data-testid=editor] .cm-content').focus()`)
  for (let i = 0; i < 4; i++) {
    await type('x')
    await sleep(250)
  }
  await until('turned off', `${plugins}.log.some((l) => l.plugin === 'e2e-slow' && /turned off/.test(l.text))`, 10_000)
  const marksAfter = await js<number>(`document.querySelectorAll('[data-testid=editor] .cm-content .e2e-slow-mark').length`)
  await type('y')
  await sleep(300)
  if ((await js<number>(`document.querySelectorAll('[data-testid=editor] .cm-content .e2e-slow-mark').length`)) > marksAfter) throw new Error('a decorator that was turned off drew again')
  pass('a decorator over its time budget is turned off, with a message in the plugin\'s Console, and stops drawing')

  // 5. Fonts: a theme sets the editor font and ligatures; the Settings choice wins over it.
  savedTheme = await js(`${settings}.appValue('appearance.theme', null)`)
  savedFont = await js(`${settings}.appValue('editor.fontFamily', null)`)
  savedLigatures = await js(`${settings}.appValue('editor.ligatures', null)`)
  await js(`${settings}.setAppValue('appearance.theme', 'e2e-editor-fonts.fira')`)
  await until('theme font', `getComputedStyle(document.querySelector('[data-testid=editor] .cm-scroller')).fontFamily.includes('Fira Code')`)
  const features = await js<string>(`getComputedStyle(document.querySelector('[data-testid=editor] .cm-scroller')).fontFeatureSettings`)
  if (!features.includes('ss01')) throw new Error('the theme\'s font features were not applied: ' + features)
  pass('a theme sets the editor font and font features through --tk-editor-* tokens')
  await js(`${settings}.setAppValue('editor.fontFamily', 'Georgia, serif'); ${settings}.setAppValue('editor.ligatures', 'off')`)
  await until('settings font', `getComputedStyle(document.querySelector('[data-testid=editor] .cm-scroller')).fontFamily.includes('Georgia')`)
  const lig = await js<string>(`getComputedStyle(document.querySelector('[data-testid=editor] .cm-scroller')).fontVariantLigatures`)
  if (lig !== 'none') throw new Error('ligatures were not switched off: ' + lig)
  pass('Settings > Editor font and Ligatures win over the theme')
} catch (e) {
  failed = true
  console.log('FAIL', (e as Error).message)
} finally {
  await js(`${settings}.setAppValue('appearance.theme', ${JSON.stringify(savedTheme ?? null)} ?? undefined); ${settings}.setAppValue('editor.fontFamily', ${JSON.stringify(savedFont ?? null)} ?? undefined); ${settings}.setAppValue('editor.ligatures', ${JSON.stringify(savedLigatures ?? null)} ?? undefined)`).catch(() => {})
  await js(`${store('editor')}.closeAll(); ${store('workspace')}.closeFolder()`).catch(() => {})
  for (const n of mine) {
    await js(`${settings}.forgetPlugin('${n}')`).catch(() => {})
    for (let i = 0; i < 5 && existsSync(join(pluginsDir, n)); i++) {
      try {
        rmSync(join(pluginsDir, n), { recursive: true, force: true })
      } catch {
        await sleep(300)
      }
    }
  }
  try {
    rmSync(project, { recursive: true, force: true })
  } catch {
    // a held file is not a failure
  }
  process.exit(failed ? 1 : 0)
}
