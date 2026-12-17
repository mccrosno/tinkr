// What the user adds to a language's launch configuration (program arguments, environment variables, another working folder...). Kept in Tinkr's
// settings, never read from the project, so opening a folder can't change how a program is started. Plain functions, so they are tested without the app.

const isRecord = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype'])

/** What was saved, as an object for each adapter id, with anything unusable dropped. */
export function cleanOverrides(value: unknown): Record<string, Record<string, unknown>> {
  if (!isRecord(value)) return {}
  const out: Record<string, Record<string, unknown>> = {}
  for (const [id, extra] of Object.entries(value)) {
    if (UNSAFE.has(id) || !isRecord(extra)) continue
    const fields = Object.fromEntries(Object.entries(extra).filter(([key]) => !UNSAFE.has(key)))
    if (Object.keys(fields).length) out[id] = fields
  }
  return out
}

/** The adapter's configuration with the user's fields on top. A field set to `null` takes the adapter's own away. */
export function mergeLaunch(base: Record<string, unknown>, extra: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!extra) return base
  const merged: Record<string, unknown> = { ...base }
  for (const [key, value] of Object.entries(extra)) {
    if (UNSAFE.has(key)) continue
    if (value === null) delete merged[key]
    // `env` joins the adapter's own instead of replacing it, so adding one variable keeps the ones it needs.
    else if (key === 'env' && isRecord(value) && isRecord(merged.env)) merged.env = { ...merged.env, ...value }
    else merged[key] = value
  }
  return merged
}

/** Text typed in the settings box: empty means nothing, otherwise a JSON object. Returns the object, or a sentence saying what is wrong. */
export function parseOverride(text: string): Record<string, unknown> | Error {
  const trimmed = text.trim()
  if (!trimmed) return {}
  let parsed: unknown
  try {
    parsed = JSON.parse(trimmed)
  } catch (e) {
    return new Error(`Not valid JSON: ${e instanceof Error ? e.message : String(e)}`)
  }
  return isRecord(parsed) ? parsed : new Error('This must be an object, such as { "args": ["--verbose"] }.')
}
