// Desktop notifications for the events Tinkr plays sounds for (sound/catalog.ts): Claude
// finished, an error, Claude waiting for you. Sent through the system, so they show while
// Tinkr is behind another window or minimized. By default only then: while Tinkr is in
// front, the chat and its sounds already say so (on Linux, any showing window counts as in front).

import { browserHasFocus } from '../browser/focus'
import { BUILT_IN_EVENTS } from '../sound/catalog'
import { useChat } from '../stores/chat'
import { notifyEventPref, prefs } from './preferences'

/**
 * Is Tinkr the window in front? On Linux a window that is showing counts, focused or not: with
 * several windows on screen the desktop rarely says which is "in front", and a notification
 * about a chat you can see is only noise.
 */
export function inFront(input: { hasFocus: boolean; visible: boolean; linux: boolean }) {
  return input.hasFocus || (input.linux && input.visible)
}

const focused = () =>
  typeof document !== 'undefined' &&
  inFront({
    hasFocus: document.hasFocus() || browserHasFocus(),
    visible: document.visibilityState === 'visible',
    linux: typeof navigator !== 'undefined' && /Linux/.test(navigator.userAgent) && !/Android/.test(navigator.userAgent),
  })

/** Should this event show a notification now? Pure, so it can be tested. */
export function shouldNotify(input: { enabled: boolean; eventOn: boolean; onlyWhenAway: boolean; focused: boolean }) {
  return input.enabled && input.eventOn && !(input.onlyWhenAway && input.focused)
}

/** The text of a notification: what happened, and in which chat. */
export const noticeText = (notice: string, chatTitle: string) => ({ title: notice, body: chatTitle || 'Tinkr' })

/** How a notification is sent; the system's, unless a test gives another. */
export type Send = (note: { title: string; body: string }) => void | Promise<void>

/** Sent through the system, asking for permission the first time. Errors are swallowed: a missing notification is never worth an error. */
async function sendThroughSystem(note: { title: string; body: string }) {
  try {
    // The window allows the page's notifications (electron/src/effects.cjs), so the web API is enough.
    if (typeof Notification === 'undefined') return
    let granted = Notification.permission === 'granted'
    if (!granted && Notification.permission !== 'denied') granted = (await Notification.requestPermission()) === 'granted'
    if (granted) new Notification(note.title, { body: note.body })
  } catch {
    // Not in the app (a browser or a test), or the system refused.
  }
}

/** Send desktop notifications from now on; returns "stop". */
export function startDesktopNotifications(options: { send?: Send; hasFocus?: () => boolean } = {}) {
  const chat = useChat()
  const send = options.send ?? sendThroughSystem
  const hasFocus = options.hasFocus ?? focused
  return chat.onAgentEvent((event) => {
    for (const [id, { turns, notice }] of Object.entries(BUILT_IN_EVENTS)) {
      const about = turns(event, chat.runningTurns).filter(chat.hasTurn)
      if (!about.length) continue
      const go = shouldNotify({ enabled: prefs.notifyEnabled.get(), eventOn: notifyEventPref(id).get(), onlyWhenAway: prefs.notifyOnlyWhenAway.get(), focused: hasFocus() })
      if (!go) continue
      void send(noticeText(notice, chat.turnTitle(about[0]!)))
    }
  })
}
