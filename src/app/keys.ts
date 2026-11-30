// Keyboard shortcuts as text: "Ctrl+Shift+P" in plugins and settings.json, and the
// same thing for a key event, so the two can be compared. "Ctrl" means Cmd on macOS too.

export type KeyEvent = Pick<KeyboardEvent, 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'key' | 'code'>

/** Keys whose character changes with Shift or Alt, named by where they are instead. */
const PUNCTUATION: Record<string, string> = {
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
}

/** How multi-word key names are written. Others just get a capital first letter. */
const KEY_NAMES: Record<string, string> = {
  arrowup: 'ArrowUp', arrowdown: 'ArrowDown', arrowleft: 'ArrowLeft', arrowright: 'ArrowRight',
  pageup: 'PageUp', pagedown: 'PageDown',
}

/** Normalize "Ctrl+Shift+P" so stored bindings and key events compare equal. */
export function normalizeKeybinding(binding: string): string {
  const parts = binding.split('+').map((p) => p.trim().toLowerCase())
  const key = parts.pop() ?? ''
  const mods = ['ctrl', 'alt', 'shift'].filter((m) => parts.includes(m) || (m === 'ctrl' && (parts.includes('cmd') || parts.includes('meta'))))
  return [...mods, key].join('+')
}

/** The binding a key event stands for, e.g. "ctrl+shift+p". Uses the physical key for letters, digits and the backquote. */
export function keybindingOf(e: KeyEvent): string {
  const mods = [e.ctrlKey || e.metaKey ? 'ctrl' : '', e.altKey ? 'alt' : '', e.shiftKey ? 'shift' : ''].filter(Boolean)
  // `code` for keys whose `key` changes with Shift/Alt ("KeyP" stays "p" with Shift).
  let key = e.key.toLowerCase()
  const code = /^Key([A-Z])$/.exec(e.code) ?? /^Digit([0-9])$/.exec(e.code)
  if (code) key = code[1].toLowerCase()
  else if (e.code === 'Backquote') key = '`'
  else if ((e.shiftKey || e.altKey) && PUNCTUATION[e.code]) key = PUNCTUATION[e.code]
  // "+" separates the parts of a binding, and a space would be trimmed away.
  else if (key === ' ') key = 'space'
  else if (key === '+') key = 'plus'
  return [...mods, key].join('+')
}

/** "ctrl+shift+p" -> "Ctrl+Shift+P" */
export function formatKeybinding(binding: string): string {
  return normalizeKeybinding(binding)
    .split('+')
    .map((p) => KEY_NAMES[p] ?? p.charAt(0).toUpperCase() + p.slice(1))
    .join('+')
}

/** True for a key press that is only Ctrl, Shift and the like: wait for the real key. */
export const isModifierOnly = (e: Pick<KeyboardEvent, 'key'>) => ['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'CapsLock', 'Dead'].includes(e.key)

/** Keys that text boxes, the editor and the terminal need for themselves. */
const RESERVED = new Set(['ctrl+a', 'ctrl+c', 'ctrl+v', 'ctrl+x', 'ctrl+y', 'ctrl+z', 'ctrl+shift+z'])

/** Why the user can't pick this binding, or null if they can. */
export function bindingProblem(binding: string): string | null {
  const parts = normalizeKeybinding(binding).split('+')
  const key = parts.pop() ?? ''
  if (!parts.includes('ctrl') && !parts.includes('alt') && !/^f([1-9]|1[0-9]|2[0-4])$/.test(key))
    return 'Use Ctrl or Alt with it (or a function key), so it doesn’t get in the way of typing.'
  if (RESERVED.has(normalizeKeybinding(binding))) return `${formatKeybinding(binding)} is used for selecting, copying or undoing text.`
  return null
}
