// End-to-end check of Milestone 6 (docking and layout presets) in the real window,
// over CDP. No Claude turns, so it's free. Launch the app as described in
// e2e/chat.e2e.ts, then:
//   bun e2e/layout.e2e.ts
//
// Covers: the "Agent" preset (chat in the middle, Chats/Files on the left, editor and
// terminal hidden until needed); opening a folder brings Files to the front; opening a
// file shows the editor beside the chat; switching to "Editor" (Ctrl+Alt+2) moves
// everything without losing the chat draft, the editor's undo history or the
// terminal's screen; hiding and showing a panel keeps its size; a panel sharing a card
// is closed instead of hidden and comes back to it; a card's menu splits and closes
// panels; the rail, "All panels" and collapsing; the empty dock; saving a preset,
// restoring it after a reload, resetting and deleting it; groups (3.4.0): making one from a
// card's menu, renaming it, dragging its strip with the real mouse, hiding and showing it,
// taking it apart, and Alt-drop. The user's own layouts and rail settings are saved first
// and put back (set TINKR_CONFIG_DIR when the app was started with one).

import { existsSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect, sleep } from './cdp'

const cdp = await connect(Number(process.argv[2] ?? 9222))
// The window may be behind another one; the shortcuts below need the page to think it has focus.
await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true })
const js = <T = unknown>(expr: string) => cdp.evaluate<T>(expr)
const store = (name: string) => `window.__tinkr.pinia._s.get('${name}')`
const layout = store('layout')
const dock = 'window.__tinkrDock'
const results: string[] = []
const pass = (s: string) => (results.push('PASS ' + s), console.log('PASS', s))
async function until(label: string, expr: string, timeoutMs = 15_000) {
  const t0 = Date.now()
  while (Date.now() - t0 < timeoutMs) {
    if (await js<boolean>(expr)) return
    await sleep(100)
  }
  throw new Error('timed out waiting for: ' + label)
}
const key = async (key: string, code: string, vk: number, modifiers = 0) => {
  for (const type of ['keyDown', 'keyUp'] as const)
    await cdp.send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk, modifiers })
}
const ALT = 1
const CTRL = 2
const SHIFT = 8
/** A panel's box on screen, [x, y, width, height], or null if it isn't showing. */
const box = (panel: string) =>
  js<number[] | null>(`(() => { const e = document.querySelector('[data-panel=${panel}]'); if (!e || !e.offsetParent) return null; const b = e.getBoundingClientRect(); return [b.x, b.y, b.width, b.height].map(Math.round) })()`)
/** Which panels share a card, e.g. [["chats","files"],["chat"]], visible cards only. */
const groups = () => js<string[][]>(`${dock}.view().cards.filter(c => !c.hidden).map(c => c.tabs)`)
/** The card a panel is on, as an expression; undefined if it isn't in the layout. */
const cardOf = (panel: string) => `${dock}.view().cards.find(c => c.tabs.includes('${panel}'))`
const inLayout = (panel: string) => `${dock}.panelIds().includes('${panel}')`
/** Make a panel a tab on another panel's card. */
const stack = (panel: string, on: string) => `${dock}.drop({ panel: '${panel}' }, { to: 'tab', card: ${cardOf(on)}.id })`

// The user's layouts (layouts.json, read at startup), to put back at the end.
const layoutsFile = join(process.env.TINKR_CONFIG_DIR ?? join(homedir(), '.config', 'tinkr'), 'layouts.json')
const saved = existsSync(layoutsFile) ? readFileSync(layoutsFile, 'utf8') : null

const settings = store('settings')
const rail = store('rail')
// Wait until settings are read, or "nothing yet" would be put back over them at the end.
await until('settings loaded', `window.__tinkr?.pinia._s.get('settings')?.loaded === true`, 30_000)
const savedRail = await js<string>(`JSON.stringify([${settings}.appValue('rail.pins', null), ${settings}.appValue('rail.collapsed', null)])`)
/** Choose an item from the ⋯ menu of the card a panel is on. */
async function panelMenu(panel: string, item: string) {
  await click(`.tk-card:has(.tk-tab[data-tk-panel=${panel}]) [data-testid=panel-menu]`)
  const find = `[...document.querySelectorAll('.context-menu [role=menuitem]')].find(b => b.textContent.trim() === '${item}')`
  await until(`menu item ${item}`, `!!${find}`, 2000)
  await js(`${find}.click()`)
}
const click = (selector: string) => js(`document.querySelector(${JSON.stringify(selector)}).click()`)

// A small project with one file.
const dir = mkdtempSync(join(tmpdir(), 'tinkr-layout-'))
mkdirSync(join(dir, 'src'))
writeFileSync(join(dir, 'src', 'a.ts'), 'export const one = 1\n')

try {
  // Start from the default Agent preset, freshly laid out, with no folder open.
  // (Each reload waits out the layout's save delay first: closing the page writes a pending save.)
  await js(`${store('workspace')}.closeFolder()`)
  await js(`${settings}.setAppValue('rail.pins', undefined); ${settings}.setAppValue('rail.collapsed', undefined)`)
  await sleep(600)
  const fresh = existsSync(layoutsFile) ? (JSON.parse(readFileSync(layoutsFile, 'utf8')) as Record<string, unknown>) : {}
  for (const k of ['active', 'state.agent', 'state.editor']) delete fresh[k]
  writeFileSync(layoutsFile, JSON.stringify(fresh))
  await js(`location.reload()`)
  await sleep(1500)
  await until('dock ready', `!!${dock} && !!document.querySelector("[data-panel=chat] .chat")`, 30_000)

  // 1. Agent: chat in the middle, Chats and Files stacked on the left, editor and terminal hidden.
  const g1 = await groups()
  const chatBox1 = (await box('chat'))!
  const chatsBox1 = (await box('chats'))!
  if (JSON.stringify(g1.map((g) => g.sort().join('+')).sort()) !== JSON.stringify(['chat', 'chats+files']))
    throw new Error('Agent groups: ' + JSON.stringify(g1))
  if (!(chatsBox1[0] < chatBox1[0]) || chatBox1[2] < 500) throw new Error(`chat ${chatBox1}, chats ${chatsBox1}`)
  if (await js<boolean>(`!!document.querySelector('[data-panel=chat] .chat .composer-input')`) !== true) throw new Error('chat content not in its panel')
  pass(`Agent: chat in the middle (${chatBox1[2]}px), Chats/Files on the left, editor and terminal hidden`)

  // 2. Opening a folder brings Files to the front; opening a file shows the editor right of the chat.
  await js(`window.__tinkrOpenFolder(${JSON.stringify(dir)})`)
  await until('files in front', `${layout}.shown.files && !!document.querySelector('[data-panel=files] [role=treeitem]')`)
  await js(`${store('editor')}.open(${JSON.stringify(join(dir, 'src', 'a.ts'))})`)
  await until('editor shown', `${layout}.shown.editor && !!document.querySelector('[data-panel=editor] .cm-content')?.innerText.includes('one')`)
  const editorBox = (await box('editor'))!
  const chatBox2 = (await box('chat'))!
  if (!(editorBox[0] > chatBox2[0])) throw new Error(`editor ${editorBox} should be right of chat ${chatBox2}`)
  pass(`opening a folder shows Files; opening a file shows the editor right of the chat (${editorBox[2]}px)`)

  // 3. State that must survive layout changes: a chat draft, an editor edit (with undo), a shell's screen.
  await js(`window.__tinkr.pinia._s.get('chat').draft = 'draft survives'`)
  await js(`document.querySelector('[data-panel=editor] .cm-content').focus()`)
  await key('End', 'End', 35, CTRL)
  await cdp.send('Input.insertText', { text: '// typed\n' })
  await until('edit made', `document.querySelector('[data-panel=editor] .cm-content').innerText.includes('// typed')`)
  await key('`', 'Backquote', 192, CTRL)
  await until('terminal shown', `${layout}.shown.terminal && ${store('terminal')}.active?.status === 'running'`, 20_000)
  // Type only once the shell has the keyboard (else the text lands in the editor), and
  // press Enter as a key: a "\r" inside inserted text doesn't run the command.
  await until('terminal focused', `!!document.activeElement?.closest('[data-panel=terminal]')`, 10_000)
  await cdp.send('Input.insertText', { text: 'echo ("layout" + "-check")' })
  for (const type of ['keyDown', 'keyUp'] as const)
    await cdp.send('Input.dispatchKeyEvent', { type, key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, ...(type === 'keyDown' ? { text: '\r' } : {}) })
  const screenHas = (s: string) =>
    `[...document.querySelectorAll('[data-panel=terminal] .xterm-rows')].some(r => r.textContent.includes(${JSON.stringify(s)}))`
  // The command is typed as "layout" + "-check", so only its output contains "layout-check".
  await until('shell output', screenHas('layout-check'), 10_000)
  const termBox = (await box('terminal'))!
  if (!(termBox[1] > chatBox2[1])) throw new Error(`terminal ${termBox} should be below`)
  pass('a draft, an editor change and shell output are in place; the terminal is along the bottom')

  // 4. Ctrl+Alt+2 switches to the Editor preset: editor in the middle, chat on the right. Nothing is lost.
  await key('2', 'Digit2', 50, CTRL | ALT)
  await until('editor preset', `${layout}.activeId === 'editor'`)
  await until('panels moved', `!!document.querySelector('[data-panel=editor] .cm-content') && !!document.querySelector('[data-panel=chat] .composer-input')`)
  const ed = (await box('editor'))!
  const ch = (await box('chat'))!
  if (!(ed[0] < ch[0])) throw new Error(`Editor preset: editor ${ed} should be left of chat ${ch}`)
  if ((await js<string>(`document.querySelector('[data-panel=chat] .composer-input') ? window.__tinkr.pinia._s.get('chat').draft : ''`)) !== 'draft survives') throw new Error('chat draft lost')
  if (!(await js<boolean>(`document.querySelector('[data-panel=editor] .cm-content').innerText.includes('// typed')`))) throw new Error('editor change lost')
  await until('shell screen kept', screenHas('layout-check'), 3000)
  // Undo still knows about the edit made before the switch.
  await js(`document.querySelector('[data-panel=editor] .cm-content').focus()`)
  await key('z', 'KeyZ', 90, CTRL)
  await until('undo', `!document.querySelector('[data-panel=editor] .cm-content').innerText.includes('// typed')`, 3000)
  pass('Ctrl+Alt+2 switches to "Editor" (editor middle, chat right); draft, undo history and shell screen survive')

  // 5. Back to Agent (Ctrl+Alt+1): it comes back as it was left, not rebuilt.
  await key('1', 'Digit1', 49, CTRL | ALT)
  await until('agent preset', `${layout}.activeId === 'agent' && ${layout}.shown.editor`)
  const edAgain = (await box('editor'))!
  if (!(edAgain[0] > (await box('chat'))![0])) throw new Error('Agent arrangement not restored')
  pass('Ctrl+Alt+1 returns to "Agent" as it was left')

  // 6. Hiding the editor (Ctrl+Shift+E) and showing it again keeps its size.
  await js(`${dock}.resizePanel('editor', 333)`)
  await sleep(200)
  const before = (await box('editor'))![2]
  await key('E', 'KeyE', 69, CTRL | SHIFT)
  await until('editor hidden', `!${layout}.visible.editor && !${store('editor')}.panelOpen`)
  await key('E', 'KeyE', 69, CTRL | SHIFT)
  await until('editor back', `${layout}.shown.editor`)
  await sleep(200)
  const after = (await box('editor'))![2]
  if (Math.abs(after - before) > 2) throw new Error(`editor width ${before} -> ${after}`)
  pass(`hiding and showing the editor keeps its place and size (${after}px)`)

  // 7. A panel sharing the chat's card is closed (not hidden, which would take the chat
  //    along) and comes back to that card. The card's menu then splits it off again.
  const together = `${cardOf('editor')}?.tabs.includes('chat') === true`
  await js(stack('editor', 'chat'))
  await until('stacked with chat', together)
  await key('E', 'KeyE', 69, CTRL | SHIFT)
  await until('closed', `!${inLayout('editor')} && ${layout}.visible.chat`)
  await key('E', 'KeyE', 69, CTRL | SHIFT)
  await until('back on the card', `${together} && ${layout}.shown.editor`)
  if (!(await js<boolean>(`document.querySelector('[data-panel=editor] .cm-content').innerText.includes('one')`))) throw new Error('editor content lost')
  await panelMenu('editor', 'Split right')
  await until('split off', `!(${together})`)
  if (!((await box('editor'))![0] > (await box('chat'))![0])) throw new Error('"Split right" did not put the editor on the right')
  pass('a panel sharing the chat\'s card is closed and comes back to it; the card menu splits it off')

  // 8. Ctrl+B hides and shows Chats/Files together.
  await key('b', 'KeyB', 66, CTRL)
  await until('sidebar hidden', `!${layout}.visible.files && !${layout}.visible.chats`)
  await key('b', 'KeyB', 66, CTRL)
  await until('sidebar back', `${layout}.visible.files && ${layout}.visible.chats`)
  pass('Ctrl+B hides and shows Chats and Files')

  // A shortcut hides the panel's whole card, even with another tab on it.
  await key('`', 'Backquote', 192, CTRL)
  if (!(await js<boolean>(`${layout}.shown.terminal`))) await key('`', 'Backquote', 192, CTRL)
  await until('terminal in front', `${layout}.shown.terminal`)
  await js(`${layout}.show('console'); ${stack('console', 'terminal')}; ${layout}.show('terminal')`)
  await until('stacked', `${layout}.shown.terminal && ${cardOf('console')}?.tabs.includes('terminal') === true`)
  await key('`', 'Backquote', 192, CTRL)
  await until('card hidden', `!${layout}.visible.terminal && !${layout}.visible.console && ${inLayout('terminal')}`)
  await js(`${layout}.close('console')`)
  pass('Ctrl+` hides the terminal card, including the tab stacked on it')

  // The chat closes like any panel, and comes back from the rail where it was, draft and all.
  const chatBefore = (await box('chat'))!
  await panelMenu('chat', 'Close panel')
  await until('chat closed', `!${inLayout('chat')} && ${layout}.state('chat') === 'closed'`)
  await click('.rail [data-pin=chat]')
  await until('chat back', `${layout}.shown.chat`)
  await sleep(200)
  const chatAfter = (await box('chat'))!
  if (Math.abs(chatAfter[0] - chatBefore[0]) > 12) throw new Error(`chat came back elsewhere: ${chatBefore} -> ${chatAfter}`)
  if ((await js<string>(`document.querySelector('[data-panel=chat] .composer-input') ? window.__tinkr.pinia._s.get('chat').draft : ''`)) !== 'draft survives') throw new Error('chat draft lost')
  await click('.rail [data-pin=chat]')
  await until('chat hidden from the rail', `${layout}.state('chat') === 'hidden'`)
  await click('.rail [data-pin=chat]')
  await until('chat shown again', `${layout}.shown.chat`)
  pass('the chat can be closed; its rail icon brings it back in place, and hides and shows it')

  // Dragging a tab onto the rail pins its panel. The pointer events go to the page over
  // CDP, so the real mouse isn't touched.
  await js(`${layout}.show('plugins')`)
  await until('plugins shown', `${layout}.shown.plugins`)
  const middle = (selector: string) =>
    js<{ x: number; y: number }>(`(() => { const b = document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 } })()`)
  const from = await middle('.tk-tab[data-tk-panel=plugins] span')
  const to = await middle('.rail')
  const mouse = (type: string, at: { x: number; y: number }, buttons: number) =>
    cdp.send('Input.dispatchMouseEvent', { type, ...at, button: 'left', buttons, clickCount: 1 })
  await mouse('mousePressed', from, 1)
  await mouse('mouseMoved', { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 }, 1)
  await mouse('mouseMoved', to, 1)
  await mouse('mouseReleased', to, 0)
  await until('pinned by dragging', `!!document.querySelector('.rail [data-pin=plugins]')`, 3000)
  await js(`${rail}.unpin('plugins'); ${layout}.close('plugins')`)
  pass('dragging a tab onto the rail pins the panel')

  // "All panels" pins and unpins; Ctrl+Shift+B collapses the rail into the title bar.
  await click('[data-testid=all-panels]')
  await until('panel list', `!!document.querySelector('.panel-list [data-panel-item=plugins]')`, 2000)
  await click('.panel-list [data-panel-item=plugins] .pin')
  if ((await js<number>(`Math.round(document.querySelector('.panel-list').getBoundingClientRect().width)`)) !== 300) throw new Error('panel list width')
  await until('pinned', `!!document.querySelector('.rail [data-pin=plugins] svg')`, 2000)
  await click('.panel-list [data-panel-item=plugins] .pin')
  await until('unpinned', `!document.querySelector('.rail [data-pin=plugins]')`, 2000)
  await click('[data-testid=all-panels]')
  await key('B', 'KeyB', 66, CTRL | SHIFT)
  await until('rail collapsed', `${rail}.collapsed && !document.querySelector('.rail') && !!document.querySelector('.titlebar [data-testid=agent-button]')`, 3000)
  await click('[data-testid=rail-toggle]')
  await until('rail back', `!!document.querySelector('.rail') && !document.querySelector('.titlebar [data-testid=agent-button]')`, 3000)
  pass('"All panels" pins and unpins; the rail collapses (its agent dot moves to the title bar) and returns')

  // With nothing on screen the dock says so; "New chat" there brings the chat back.
  await js(`for (const id of ${dock}.panelIds()) ${layout}.close(id)`)
  await until('empty dock', `!!document.querySelector('[data-testid=empty-dock]') && ${dock}.panelIds().length === 0`, 3000)
  await click('[data-empty=all-panels]')
  await until('panel list from the empty dock', `!!document.querySelector('.panel-list [data-panel-item=chat]')`, 2000)
  await click('[data-empty=all-panels]')
  await click('[data-empty=new-chat]')
  await until('chat from empty', `${layout}.shown.chat && !document.querySelector('[data-testid=empty-dock]')`, 3000)
  await js(`${layout}.reset()`)
  await until('preset back', `${layout}.visible.chats && ${layout}.visible.chat`, 3000)
  pass('closing every panel leaves "Nothing open"; New chat there brings the chat back')

  // 9. Save as a new preset from the Layout menu; it survives a reload; reset and delete.
  // The terminal stays hidden (it was closed above): part of the saved arrangement.
  await until('terminal hidden', `!${layout}.visible.terminal`)
  await js(`document.querySelector('[data-testid=layout-menu]').click()`)
  await until('menu', `!!document.querySelector('.layout-popup[role=menu]')`, 2000)
  await js(`[...document.querySelectorAll('.layout-popup .item')].find(b => b.textContent.includes('Save layout as')).click()`)
  await until('name box', `!!document.querySelector('.layout-popup input')`, 2000)
  await js(`(() => { const i = document.querySelector('.layout-popup input'); i.value = 'E2E focus'; i.dispatchEvent(new Event('input')); i.form.requestSubmit() })()`)
  await until('saved', `${layout}.active.name === 'E2E focus'`, 3000)
  const customId = await js<string>(`${layout}.activeId`)
  if ((await js<string | null>(`${layout}.presetForKey(3)`)) !== customId) throw new Error('new preset is not Ctrl+Alt+3')
  if (!(await js<boolean>(`document.querySelector('[data-testid=layout-menu]').title.includes('E2E focus')`))) throw new Error('menu button not updated')
  // Rearrange, then reload: the preset is still active and as it was left.
  const chatsWidth = () => js<number>(`${cardOf('chats')}.box.width`)
  await js(`${dock}.resizePanel('chats', 300)`)
  await sleep(600) // past the save delay
  const widened = await chatsWidth()
  await js(`location.reload()`)
  await sleep(1500)
  await until('reloaded', `!!${dock} && !!document.querySelector("[data-panel=chat] .chat")`, 30_000)
  if ((await js<string>(`${layout}.activeId`)) !== customId) throw new Error('active preset not remembered')
  const width = await chatsWidth()
  if (width !== widened) throw new Error(`arrangement not restored after reload: ${widened} -> ${width}`)
  // Restoring again and again must not shave pixels off.
  for (let i = 0; i < 4; i++) await js(`${layout}.switchTo('agent'); ${layout}.switchTo(${JSON.stringify(customId)})`)
  await sleep(200)
  if (Math.abs((await chatsWidth()) - widened) > 1) throw new Error(`sizes drift: ${widened} -> ${await chatsWidth()}`)
  // Reset: back to how it was saved (the sidebar's earlier width).
  await js(`${layout}.reset()`)
  await sleep(200)
  if (Math.abs((await chatsWidth()) - widened) < 2) throw new Error('reset changed nothing')
  // Delete from the menu: back to Agent.
  await js(`document.querySelector('[data-testid=layout-menu]').click()`)
  await until('menu again', `!!document.querySelector('.layout-popup[role=menu]')`, 2000)
  await js(`document.querySelector('.layout-popup .delete[aria-label="Delete layout E2E focus"]').click()`)
  await until('deleted', `${layout}.activeId === 'agent' && ${layout}.presets.length === 2`, 3000)
  pass('"Save layout as…" adds a preset (Ctrl+Alt+3) that survives a reload; reset and delete work')

  // --- Groups (3.4.0): cards that move, size and hide as one -------------------------------
  await js(`${layout}.switchTo('agent'); ${layout}.show('editor'); ${layout}.show('terminal')`)
  await until('editor and terminal in the layout', `${inLayout('editor')} && ${inLayout('terminal')}`, 3000)
  const frames = () => js<number>(`document.querySelectorAll('.tk-panel-group').length`)
  const groupBox = () => js<{ x: number; y: number; width: number; height: number; panels: string[] } | null>(`(() => { const g = ${dock}.view().groups[0]; return g ? { ...g.box, panels: g.panels } : null })()`)
  /** A real drag with the mouse events a person makes, from one point to another (window coordinates). */
  async function mouseDrag(from: [number, number], to: [number, number], modifiers = 0) {
    const send = (type: string, [x, y]: [number, number], extra: object = {}) => cdp.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, modifiers, ...extra })
    await send('mousePressed', from)
    for (let i = 1; i <= 8; i++) await send('mouseMoved', [from[0] + ((to[0] - from[0]) * i) / 8, from[1] + ((to[1] - from[1]) * i) / 8])
    await send('mouseReleased', to)
    await sleep(200)
  }
  if ((await frames()) !== 0) throw new Error('a group is already there before any was made')

  // Made from a card's menu: "Group with Chat" on the Editor.
  await panelMenu('editor', 'Group with Chat')
  await until('a group frame is drawn', `document.querySelectorAll('.tk-panel-group').length === 1`, 3000)
  let group = await groupBox()
  if (!group || group.panels.slice().sort().join() !== 'chat,editor') throw new Error(`wrong group: ${JSON.stringify(group)}`)
  const stripText = await js<string>(`document.querySelector('.tk-group-name').textContent.trim()`)
  if (stripText !== 'Group') throw new Error(`the strip says "${stripText}"`)
  // Both cards sit inside the frame, under its strip.
  for (const panel of ['chat', 'editor']) {
    const b = await js<{ x: number; y: number; width: number; height: number }>(`${cardOf(panel)}.box`)
    if (b.y < group.y + 20 || b.x < group.x || b.x + b.width > group.x + group.width + 1) throw new Error(`${panel} is not inside the frame`)
  }
  pass('"Group with Chat" in the Editor card\'s menu makes one group, drawn as a frame with a title strip, the cards inside')

  // Rename by double-click on the name.
  await js(`document.querySelector('.tk-group-name').dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`)
  await until('rename box', `!!document.querySelector('.tk-group-rename')`, 2000)
  await js(`(() => { const i = document.querySelector('.tk-group-rename'); i.value = 'Work'; i.dispatchEvent(new Event('input', { bubbles: true })) })()`)
  await key('Enter', 'Enter', 13)
  await until('renamed', `${dock}.view().groups[0].name === 'Work'`, 2000)
  pass('double-clicking the name renames the group')

  // A panel opened later goes beside the group, not between its cards.
  await js(`${layout}.show('plugins')`)
  if (await js<boolean>(`!!${cardOf('plugins')}`)) {
    if ((await js<string | null>(`${cardOf('plugins')}.group`)) !== null) throw new Error('a new panel opened inside the group')
    if ((await groupBox())!.panels.length !== 2) throw new Error('the group took in the new panel')
    await js(`${layout}.close('plugins')`)
  }
  pass('a panel opened later opens beside the group, not inside it')

  // Drag the strip to the dock's left edge with the real mouse: both cards go together.
  const strip = await js<number[]>(`(() => { const b = document.querySelector('.tk-group-header').getBoundingClientRect(); return [b.x + 60, b.y + b.height / 2] })()`)
  const dockBox = await js<number[]>(`(() => { const b = document.querySelector('.tk-dock').getBoundingClientRect(); return [b.x, b.y, b.width, b.height] })()`)
  const dragStart = (await groupBox())!
  await mouseDrag([strip[0], strip[1]], [dockBox[0] + 4, dockBox[1] + dockBox[3] / 2])
  group = (await groupBox())!
  if (group.x >= dragStart.x - 5 || group.x > 4) throw new Error(`the group did not reach the left edge: ${dragStart.x} -> ${group.x}`)
  if (group.panels.slice().sort().join() !== 'chat,editor') throw new Error('the group lost a card in the move')
  pass('dragging the title strip to the left edge moves the whole group')

  // Hide and bring back: showing one panel restores both.
  await js(`${layout}.hideGroup(${dock}.view().groups[0].id)`)
  await until('group hidden', `${dock}.view().groups.length === 0 && !${dock}.isVisible('chat')`, 2000)
  await js(`${layout}.show('editor')`)
  await until('group back', `${dock}.view().groups.length === 1 && ${dock}.isVisible('chat') && ${dock}.isVisible('editor')`, 2000)
  pass('hiding a group hides every card; showing one of its panels brings them all back')

  // Taken apart from the group's own menu.
  await click('[data-testid=group-menu]')
  const ungroup = `[...document.querySelectorAll('.context-menu [role=menuitem]')].find(b => b.textContent.trim() === 'Ungroup')`
  await until('Ungroup item', `!!${ungroup}`, 2000)
  await js(`${ungroup}.click()`)
  await until('ungrouped', `${dock}.view().groups.length === 0 && document.querySelectorAll('.tk-panel-group').length === 0`, 2000)
  if (!(await box('chat')) || !(await box('editor'))) throw new Error('ungrouping took a panel off the screen')
  pass('"Ungroup" in the group\'s menu leaves the cards where they were')

  // The compact style (Settings, Appearance, Groups): only a border, the cards keep the room.
  const appearance = store('appearance')
  await js(`${dock}.groupWith('editor', 'chat')`)
  const framedHeight = await js<number>(`${cardOf('chat')}.box.height`)
  await js(`${appearance}.setGroupStyle('compact')`)
  await until('compact edges drawn', `document.querySelectorAll('.tk-group-edge').length === 4 && !document.querySelector('.tk-group-header')`, 3000)
  const compactHeight = await js<number>(`${cardOf('chat')}.box.height`)
  if (compactHeight <= framedHeight) throw new Error(`compact gave the card no more room: ${framedHeight} -> ${compactHeight}`)
  const edge = await js<number[]>(`(() => { const b = document.querySelector('.tk-group-edge.top').getBoundingClientRect(); return [b.x + 120, b.y + b.height / 2] })()`)
  const edgeFrom = (await groupBox())!
  const area = await js<number[]>(`(() => { const b = document.querySelector('.tk-dock').getBoundingClientRect(); return [b.x, b.y, b.width, b.height] })()`)
  await mouseDrag([edge[0], edge[1]], [area[0] + area[2] - 4, area[1] + area[3] / 2])
  const edgeTo = (await groupBox())!
  if (edgeTo.x <= edgeFrom.x + 5 || edgeTo.panels.length !== 2) throw new Error(`dragging the border did not move the group: ${edgeFrom.x} -> ${edgeTo.x}`)
  await js(`${appearance}.setGroupStyle('frame'); ${layout}.ungroup(${dock}.view().groups[0].id)`)
  pass('the compact style draws only a border (the cards get more room), and dragging the border moves the whole group')

  // Alt-drop: a tab dropped on the side of another card, with Alt held, groups the two.
  const editorTab = await js<number[]>(`(() => { const b = document.querySelector('.tk-tab[data-tk-panel=editor]').getBoundingClientRect(); return [b.x + b.width / 2, b.y + b.height / 2] })()`)
  const chatCard = await js<number[]>(`(() => { const b = document.querySelector('.tk-card[data-tk-panel=chat]').getBoundingClientRect(); return [b.x + 12, b.y + b.height / 2] })()`)
  await mouseDrag([editorTab[0], editorTab[1]], [chatCard[0], chatCard[1]], ALT)
  await until('Alt-drop grouped', `${dock}.view().groups.length === 1`, 2000)
  await js(`${layout}.ungroup(${dock}.view().groups[0].id)`)
  pass('holding Alt while dropping a tab on a card\'s side groups the two')

  console.log(`\n${results.length} checks passed.`)
} finally {
  // Put everything back: no folder, the user's own layouts, a fresh page.
  await js(`${store('terminal')}.closeAll(); ${store('editor')}.closeAll(); ${store('workspace')}.closeFolder()`).catch(() => {})
  await js(`(() => {
    const [pins, collapsed] = ${savedRail}
    ${settings}.setAppValue('rail.pins', pins ?? undefined)
    ${settings}.setAppValue('rail.collapsed', collapsed ?? undefined)
    return ${settings}.flush()
  })()`).catch(() => {})
  await sleep(600)
  // Nothing is waiting to be saved after the pause above, so the reload doesn't write over this.
  if (saved === null) rmSync(layoutsFile, { force: true })
  else writeFileSync(layoutsFile, saved)
  await js(`location.reload()`).catch(() => {})
  cdp.close()
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 })
  } catch {
    // Windows can keep a fresh folder locked for a while; not a failure.
  }
}
process.exit(0)
