// The page's console and failed requests, from DevTools protocol events
// (test/browser.test.ts). Everything here is text the page controls: show it as text.

export interface ConsoleEntry {
  level: 'error' | 'warning' | 'info'
  text: string
  /** "url:line", when the event says. */
  where: string
}

/** The most entries kept, and the longest text of one. */
export const CONSOLE_LIMIT = 200
const TEXT_LIMIT = 2000

type Json = Record<string, unknown>
const object = (v: unknown): Json => (v && typeof v === 'object' ? (v as Json) : {})
const text = (v: unknown): string => (typeof v === 'string' ? v : '')

/** One console argument, as DevTools describes it. */
function argument(arg: unknown): string {
  const a = object(arg)
  if (typeof a.value === 'string') return a.value
  if (a.value !== undefined) return JSON.stringify(a.value)
  return text(a.description) || text(a.type)
}

const levelOf = (type: string): ConsoleEntry['level'] =>
  type === 'error' || type === 'assert' ? 'error' : type === 'warning' || type === 'warn' ? 'warning' : 'info'

const place = (url: unknown, line: unknown) => (text(url) ? `${text(url)}${typeof line === 'number' ? `:${line + 1}` : ''}` : '')

function entry(level: ConsoleEntry['level'], message: string, where: string): ConsoleEntry {
  return { level, text: message.slice(0, TEXT_LIMIT), where: where.slice(0, TEXT_LIMIT) }
}

/** What a DevTools event says, or null if it's nothing to keep. */
export function consoleEntry(method: string, params: string): ConsoleEntry | null {
  let data: Json
  try {
    data = object(JSON.parse(params))
  } catch {
    return null
  }
  if (method === 'Runtime.consoleAPICalled') {
    const args = Array.isArray(data.args) ? data.args : []
    const frames = object(data.stackTrace).callFrames
    const frame = object(Array.isArray(frames) ? frames[0] : undefined)
    return entry(levelOf(text(data.type)), args.map(argument).join(' '), place(frame.url, frame.lineNumber))
  }
  if (method === 'Runtime.exceptionThrown') {
    const details = object(data.exceptionDetails)
    const message = text(object(details.exception).description) || text(details.text)
    return entry('error', message, place(details.url, details.lineNumber))
  }
  if (method === 'Log.entryAdded') {
    const log = object(data.entry)
    return entry(levelOf(text(log.level)), text(log.text), place(log.url, log.lineNumber))
  }
  return null
}

/** `list` with `added` at the end, dropping the oldest past the limit. */
export const withEntry = (list: ConsoleEntry[], added: ConsoleEntry): ConsoleEntry[] =>
  [...list, added].slice(-CONSOLE_LIMIT)
