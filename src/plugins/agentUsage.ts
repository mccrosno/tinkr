// Another agent's usage as `api.usage.get` reports it: the same shape as Claude's.

import type { AgentId } from '@shared/agents'
import type { AgentUsage } from '@shared/protocol'
import type { UsageReport } from './api'

export function agentReport(agent: AgentId, usage: AgentUsage): UsageReport {
  const available = usage.limits.length > 0
  return {
    agent,
    plan: usage.plan ?? null,
    limitsAvailable: available,
    windows: usage.limits.map((l) => ({ ...l })),
    notes: [...usage.notes],
    ...(available ? {} : { unavailable: usage.notes.join(' ') || 'This agent reported no plan limits.' }),
  }
}
