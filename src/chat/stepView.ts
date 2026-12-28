// How a sub-agent's steps read as a conversation: edits as a diff, what a command printed,
// and the report it handed back as its last message.

import type { StepEntry } from './tasks'
import { resultOf } from './taskTree'

/** The most lines of an edit that are drawn; the rest is in the step's input. */
const DIFF_LINES = 200
/** How many of a command's last lines show without opening it. */
export const OUTPUT_LINES = 8

const linesOf = (text: unknown) => (typeof text === 'string' && text ? text.replace(/\n$/, '').split('\n') : [])

/** The lines that changed, with up to two unchanged ones around them for context. */
function changed(before: string[], after: string[]): string[] {
  let start = 0
  while (start < before.length && start < after.length && before[start] === after[start]) start++
  let end = 0
  while (end < before.length - start && end < after.length - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++
  const mark = (sign: string) => (l: string) => sign + l
  return [
    ...before.slice(Math.max(0, start - 2), start).map(mark(' ')),
    ...before.slice(start, before.length - end).map(mark('-')),
    ...after.slice(start, after.length - end).map(mark('+')),
    ...before.slice(before.length - end, before.length - end + 2).map(mark(' ')),
  ]
}

/** An edit or a new file as a ```diff block, or '' for any other step (or an input cut too short to read). */
export function stepDiff(step: StepEntry): string {
  if (step.status === 'error' || !['Edit', 'MultiEdit', 'Write'].includes(step.name ?? '')) return ''
  let input: Record<string, unknown>
  try {
    input = JSON.parse(step.input ?? '') as Record<string, unknown>
  } catch {
    return ''
  }
  const edits = Array.isArray(input.edits) ? (input.edits as Record<string, unknown>[]) : [input]
  let rows = step.name === 'Write' ? linesOf(input.content).map((l) => '+' + l) : edits.flatMap((e) => changed(linesOf(e.old_string), linesOf(e.new_string)))
  if (!rows.length) return ''
  const more = rows.length - DIFF_LINES
  if (more > 0) rows = [...rows.slice(0, DIFF_LINES), ` … ${more} more lines`]
  const name = String(input.file_path ?? '').split(/[\\/]/).pop()
  // Longer than any run of backticks inside, so the block can't be closed from within.
  const fence = '`'.repeat(Math.max(3, ...rows.join('\n').match(/`+/g)?.map((t) => t.length + 1) ?? []))
  return [`${fence}diff`, ...(name ? [`--- ${name}`, `+++ ${name}`] : []), ...rows, fence].join('\n')
}

/** The end of what a command printed, or all of an error: what shows without opening the step. */
export function stepTail(step: StepEntry): string {
  if (!step.output || !(step.status === 'error' || step.name === 'Bash' || step.name === 'PowerShell')) return ''
  const lines = step.output.replace(/\s+$/, '').split('\n')
  return (lines.length > OUTPUT_LINES ? ['…', ...lines.slice(-OUTPUT_LINES)] : lines).join('\n')
}

/** The steps as the conversation shows them: a report handed back reads as the last message. */
export function conversationOf(steps: StepEntry[]): StepEntry[] {
  if (!steps.some((s) => s.name === 'SubagentHandback')) return steps
  const report = resultOf(steps)
  const rest = steps.filter((s) => s.name !== 'SubagentHandback' && !(s.kind === 'text' && s.summary === report))
  return report ? [...rest, { id: 'report', kind: 'text', summary: report }] : rest
}
