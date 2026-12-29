// How much of a sub-agent's work is passed on to the app.

export const STEP_LIMITS = { text: 40_000, input: 8_000, output: 20_000 }

/** What the agent said a tool call is for, if it did. */
export function stepAbout(input: unknown): string | undefined {
  const about = (input as { description?: unknown } | null)?.description
  return typeof about === 'string' && about.trim() ? about.trim().slice(0, 200) : undefined
}

/** A tool call's input, as text to read. */
export function stepInput(input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>
  const text = typeof i.command === 'string' ? i.command : JSON.stringify(i, null, 2)
  return (text ?? '').slice(0, STEP_LIMITS.input)
}
