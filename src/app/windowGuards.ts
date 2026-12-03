// Tinkr is a web page in a window, and keeps some of a page's habits that lose work here:
// dropping a file on it opens the file in place of the app, and F5 or Ctrl+R reloads it.
// Either throws away unsaved edits, the terminals and the conversation on screen, without
// the question that closing the window asks (app/closeGuard.ts). This turns them off.
// The decisions are plain functions, so they can be tested without a page.

import { keybindingOf, type KeyEvent } from './keys'

/** Reload (in its several spellings) and print, which nothing in Tinkr is for. */
const PAGE_KEYS = new Set(['f5', 'ctrl+f5', 'shift+f5', 'ctrl+shift+f5', 'ctrl+r', 'ctrl+shift+r', 'ctrl+p'])

export const isPageShortcut = (e: KeyEvent) => PAGE_KEYS.has(keybindingOf(e))

/** Where a drag is, as far as the decision goes. */
export interface DropSpot {
  /** A text box, which takes dragged text and links itself. */
  textBox: boolean
  /** A file input, or editable content such as the editor, which takes files itself. */
  takesFiles: boolean
}

/** Would letting go here make the window open what's dragged? `types` is the drag's. */
export function wouldOpen(types: readonly string[], spot: DropSpot) {
  if (spot.takesFiles) return false
  if (types.includes('Files')) return true
  return types.includes('text/uri-list') && !spot.textBox
}

/**
 * The webview's own menu offers Back, Reload and Print. It stays only where it has
 * something useful: in text boxes (paste) and over selected text (copy).
 */
export const keepsPageMenu = (spot: { textBox: boolean; selection: boolean }) => spot.textBox || spot.selection

const element = (target: EventTarget | null) => (target instanceof Element ? target : null)
const isTextBox = (el: Element | null) => !!el?.closest('textarea, input:not([type="file"]), [contenteditable]:not([contenteditable="false"])')

function spotOf(target: EventTarget | null): DropSpot {
  const el = element(target)
  return { textBox: isTextBox(el), takesFiles: !!el?.closest('input[type="file"], [contenteditable]:not([contenteditable="false"])') }
}

/**
 * Listen on the window, after whatever is inside it: a handler that took the event
 * (the chat's file drop, a command bound to Ctrl+R) has called `preventDefault`, and is
 * left to it. `lockPage` also turns off reload, print and the page menu; development
 * builds leave those on.
 */
export function guardWindow(target: Window, { lockPage }: { lockPage: boolean }) {
  const refuse = (e: DragEvent) => {
    if (e.defaultPrevented || !wouldOpen(e.dataTransfer?.types ?? [], spotOf(e.target))) return
    e.preventDefault()
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'none' // the "can't drop here" pointer
  }
  target.addEventListener('dragover', refuse)
  target.addEventListener('drop', refuse)
  if (!lockPage) return

  target.addEventListener('keydown', (e) => {
    if (isPageShortcut(e)) e.preventDefault()
  })
  target.addEventListener('contextmenu', (e) => {
    const selection = !!target.getSelection()?.toString()
    if (!keepsPageMenu({ textBox: isTextBox(element(e.target)), selection })) e.preventDefault()
  })
}
