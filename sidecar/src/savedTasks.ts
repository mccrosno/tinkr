// The sub-agents of a saved chat, rebuilt from the transcripts Claude Code keeps for each,
// so the Tasks panel can still show them after the chat is reopened. Pure but for the
// reading at the bottom; tested in test/savedTasks.test.ts.

import { getSubagentMessages, listSubagents, type SessionMessage } from '@anthropic-ai/claude-agent-sdk'
import type { SavedTask, StepUpdate } from '../../shared/protocol'
import { STEP_LIMITS, stepInput } from './steps'
import { describeTool } from './tools'

/** Sub-agents read per chat, the latest ones. */
const MAX_AGENTS = 30
const MAX_STEPS = 300

type Block = { type: string; id?: string; name?: string; input?: unknown; text?: string; tool_use_id?: string; is_error?: boolean; content?: unknown }

const blocksOf = (content: unknown): Block[] => (typeof content === 'string' ? [{ type: 'text', text: content }] : Array.isArray(content) ? (content as Block[]) : [])
export const resultOf = (content: unknown) =>
  blocksOf(content)
    .map((b) => (b.type === 'text' ? b.text : b.type === 'image' ? '(picture)' : ''))
    .filter(Boolean)
    .join('\n')
    .slice(0, STEP_LIMITS.output)

export function savedTask(id: string, messages: SessionMessage[], cwd?: string): SavedTask | null {
  const steps = new Map<string, StepUpdate>()
  let prompt = ''
  let model: string | undefined
  for (const m of messages) {
    const message = m.message as { content?: unknown; model?: string } | undefined
    if (m.type === 'assistant') {
      model ??= message?.model
      blocksOf(message?.content).forEach((b, i) => {
        if (b.type === 'tool_use' && b.id) steps.set(b.id, { id: b.id, kind: 'tool', name: b.name, summary: describeTool(b.name ?? '', b.input as Record<string, unknown>, cwd), input: stepInput(b.input), status: 'done' })
        else if (b.type === 'text' && b.text?.trim()) steps.set(`${m.uuid}-${i}`, { id: `${m.uuid}-${i}`, kind: 'text', summary: b.text.slice(0, STEP_LIMITS.text) })
      })
    } else if (m.type === 'user') {
      for (const b of blocksOf(message?.content)) {
        if (b.type === 'text') prompt ||= b.text ?? ''
        const step = b.type === 'tool_result' && b.tool_use_id ? steps.get(b.tool_use_id) : undefined
        if (step) Object.assign(step, { output: resultOf(b.content), status: b.is_error ? 'error' : 'done' })
      }
    }
  }
  if (!prompt && !steps.size) return null
  const description = prompt.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Sub-agent'
  return {
    task: { id, toolUseId: id, kind: 'local_agent', description, prompt, status: 'completed', background: false, startedAt: 0, ...(model ? { model } : {}) },
    steps: [...steps.values()].slice(-MAX_STEPS),
  }
}

export async function savedTasks(sessionId: string, dir: string): Promise<SavedTask[]> {
  const ids = await listSubagents(sessionId, { dir })
  const read = await Promise.all(ids.slice(-MAX_AGENTS).map(async (id) => savedTask(id, await getSubagentMessages(sessionId, id, { dir }), dir)))
  return read.filter((t) => t !== null)
}
