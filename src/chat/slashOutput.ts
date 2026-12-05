// The text built-in slash commands show in the chat (Markdown). Pure, tested in
// test/slash.test.ts.

import type { AgentUsage, ModelOption, UsageReport } from '../agent/types'
import { modelLabel } from './models'
import type { SlashEntry } from './slash'

/** "in 3 h 20 m", "in 12 m", "now": how far off an ISO time is. */
export function formatReset(iso: string | null, now: number): string | null {
  if (!iso) return null
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return null
  const minutes = Math.round((at - now) / 60_000)
  if (minutes <= 0) return 'now'
  const days = Math.floor(minutes / 1440)
  const hours = Math.floor((minutes % 1440) / 60)
  const mins = minutes % 60
  if (days) return `in ${days} d ${hours} h`
  return hours ? `in ${hours} h ${String(mins).padStart(2, '0')} m` : `in ${mins} m`
}

/** What `/usage` shows. `chatCostUsd` is the estimated cost of the chat on screen, if known. */
export function formatUsage(report: UsageReport, chatCostUsd: number | null, now = Date.now()): string {
  const lines: string[] = []
  if (!report.limitsAvailable) {
    lines.push("Plan limits aren't available here: Claude Code is signed in with an API key or a cloud provider, which are billed by use.")
  } else {
    lines.push(report.plan ? `**Plan:** ${report.plan}` : '**Plan limits**')
    lines.push('')
    if (!report.windows.length) lines.push('Claude Code reported no usage windows.')
    for (const w of report.windows) {
      const used = w.used === null ? 'unknown' : `${Math.round(w.used)}% used`
      const reset = formatReset(w.resetsAt, now)
      lines.push(`- **${w.label}:** ${used}${reset ? `, resets ${reset}` : ''}`)
    }
    if (report.extra) {
      const unit = report.extra.currency ? ` ${report.extra.currency}` : ''
      const limit = report.extra.limit === null ? 'no limit' : `${report.extra.limit}${unit} limit`
      lines.push(`- **Extra usage:** ${report.extra.used ?? 0}${unit} used, ${limit}`)
    }
    lines.push('', 'To add usage credits or use a free limit reset: Settings, Account.')
  }
  if (chatCostUsd !== null) lines.push('', `This chat so far: about $${chatCostUsd.toFixed(4)} (an estimate; a subscription isn't charged it).`)
  return lines.join('\n')
}

/** `/usage` in another agent's chat. */
export function formatAgentUsage(label: string, usage: AgentUsage, now = Date.now()): string {
  const lines = [usage.plan ? `**Plan:** ${usage.plan}` : `**${label} usage**`, '']
  for (const l of usage.limits) {
    const used = l.used === null ? 'unknown' : `${Math.round(l.used)}% used`
    const reset = formatReset(l.resetsAt, now)
    lines.push(`- **${l.label}:** ${used}${reset ? `, resets ${reset}` : ''}`)
  }
  if (usage.credits) lines.push(`- **Credits:** ${usage.credits.unlimited ? 'unlimited' : (usage.credits.balance ?? 'some')}`)
  if (usage.notes.length) lines.push('', ...usage.notes)
  const resets = usage.resets?.available
  lines.push('', resets ? `**${resets} free limit ${resets === 1 ? 'reset' : 'resets'}** waiting. Use ${resets === 1 ? 'it' : 'one'} in Settings, Account.` : 'To add usage credits: Settings, Account.')
  return lines.join('\n')
}

/** The model list for `/model` with no argument; the picked one is marked. */
export function formatModels(models: ModelOption[], current: string): string {
  if (!models.length) return "The model list isn't loaded yet. Check that Claude Code is signed in."
  const rows = models.map((m) => {
    // A pinned version's description is its id, which the row already starts with.
    const description = m.description && m.description !== m.value ? `, ${m.description}` : ''
    return `- \`${m.value}\`${m.value === current ? ' (current)' : ''}: ${modelLabel(m)}${description}`
  })
  return ['Pick one with `/model <name>`, or give any `claude-…` model id:', '', ...rows].join('\n')
}

const SOURCE_NOTE: Record<SlashEntry['source'], string> = {
  tinkr: '',
  plugin: ' (plugin)',
  panel: '',
  claude: ' (Claude Code)',
  agent: ' (agent)',
}

/** Every command, grouped, for `/help`. */
export function formatHelp(entries: SlashEntry[]): string {
  const line = (e: SlashEntry) => `- \`/${e.name}${e.argumentHint ? ` ${e.argumentHint}` : ''}\`${SOURCE_NOTE[e.source]}${e.description ? `: ${e.description}` : ''}`
  const group = (title: string, list: SlashEntry[]) =>
    list.length ? [`**${title}**`, '', ...list.slice().sort((a, b) => a.name.localeCompare(b.name)).map(line), ''] : []
  return [
    'Type `/` in the message box to pick a command. Commands from Tinkr and plugins run here and are never sent to Claude; commands marked as the agent\'s are sent to it as typed.',
    '',
    ...group('Tinkr and plugins', entries.filter((e) => e.source === 'tinkr' || e.source === 'plugin')),
    ...group('Open a panel', entries.filter((e) => e.source === 'panel')),
    ...group('Claude Code commands and skills', entries.filter((e) => e.source === 'claude')),
    ...group("The agent's own commands", entries.filter((e) => e.source === 'agent')),
  ]
    .join('\n')
    .trim()
}
