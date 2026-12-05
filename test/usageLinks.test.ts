import { describe, expect, test } from 'bun:test'
import { AGENT_IDS } from '../shared/agents'
import { agentUsageAction, claudeUsageAction } from '../src/chat/usageLinks'

const url = (action: ReturnType<typeof claudeUsageAction>) => (action && 'url' in action ? action.url : null)

describe('where to get more usage', () => {
  test('Claude by how it is signed in', () => {
    expect(url(claudeUsageAction({ state: 'subscription', plan: 'max' }))).toBe('https://claude.ai/settings/usage')
    expect(url(claudeUsageAction({ state: 'apiKey', source: 'ANTHROPIC_API_KEY' }))).toBe('https://platform.claude.com/settings/billing')
    for (const source of ['bedrock', 'vertex', 'foundry', 'anthropicAws']) expect(claudeUsageAction({ state: 'apiKey', source })).toBeNull()
    expect(claudeUsageAction({ state: 'signedOut' })).toBeNull()
    expect(claudeUsageAction(null)).toBeNull()
  })

  test('every other agent has a page or a command, over https', () => {
    for (const id of AGENT_IDS) {
      if (id === 'claude') continue
      const action = agentUsageAction(id)!
      expect('url' in action ? action.url.startsWith('https://') : action.command).toBeTruthy()
    }
  })

  test('Codex with an API key has none', () => {
    expect(agentUsageAction('codex', 'API key')).toBeNull()
    expect(agentUsageAction('codex', 'ChatGPT Plus')).not.toBeNull()
  })
})
