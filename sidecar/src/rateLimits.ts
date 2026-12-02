// The plan limits Claude Code reports during chat turns (`rate_limit_event` messages).
// `/usage` falls back to them when the CLI's usage answer has none, which happens on some
// logins. The latest reading is kept for as long as the sidecar runs, shared by all chats:
// the limits belong to the account, not to a chat.

/** One window of a reading; a field is null if the event didn't give a usable value. */
export interface SeenWindow {
  /** A percentage, 0 to 100. */
  used: number | null
  /** ISO time. */
  resetsAt: string | null
}

export interface RateLimitReading {
  /** ISO time the event arrived. */
  asOf: string
  /** By Claude Code's name for the window: "five_hour", "seven_day", ... */
  windows: Record<string, SeenWindow>
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

/** Unix seconds as an ISO time, or null. */
function isoTime(seconds: unknown): string | null {
  if (!isNumber(seconds)) return null
  const date = new Date(seconds * 1000)
  return Number.isNaN(date.getTime()) ? null : date.toISOString()
}

/**
 * The windows in a message, or null if it isn't a rate limit event that has any.
 * `unifiedWindows` isn't in the SDK's types, so nothing about its shape is taken on trust.
 */
export function toReading(message: unknown, now = Date.now()): RateLimitReading | null {
  if (!isObject(message) || message.type !== 'rate_limit_event') return null
  const info = message.rate_limit_info
  if (!isObject(info) || !isObject(info.unifiedWindows)) return null
  const windows: RateLimitReading['windows'] = {}
  for (const [name, w] of Object.entries(info.unifiedWindows)) {
    if (!isObject(w)) continue
    // `utilization` is a fraction here (0.36). Kept to one decimal, so 0.29 isn't 28.999999999999996.
    const used = isNumber(w.utilization) ? Math.round(w.utilization * 1000) / 10 : null
    const resetsAt = isoTime(w.resetsAt)
    if (used !== null || resetsAt !== null) windows[name] = { used, resetsAt }
  }
  return Object.keys(windows).length ? { asOf: new Date(now).toISOString(), windows } : null
}

let latest: RateLimitReading | null = null

/** Keep a turn's message if it's a reading. An event without windows leaves the last one. */
export function noteRateLimits(message: unknown): void {
  latest = toReading(message) ?? latest
}

export const latestRateLimits = () => latest
