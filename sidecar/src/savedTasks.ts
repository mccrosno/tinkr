// The sub-agents of a saved chat, rebuilt from the transcripts Claude Code keeps for each,
// so the Tasks panel can still show them after the chat is reopened. Pure but for the
// reading at the bottom; tested in test/savedTasks.test.ts.

import { getSubagentMessages, listSubagents, type SessionMessage } from '@anthropic-ai/claude-agent-sdk'
import { readdir, readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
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

/** How many pictures a step keeps, and the longest base64 of one (about 4 MB of picture). */
const PICTURES = { most: 4, length: 5_500_000 }

/** The pictures in a tool's result, for the Tasks panel to draw; `{}` if it has none. */
export function picturesOf(content: unknown): { pictures?: string[] } {
  const pictures = (Array.isArray(content) ? content : [])
    .flatMap((b) => {
      const source = (b as { type?: string; source?: { type?: string; media_type?: string; data?: string } } | null)?.type === 'image' ? (b as { source?: { type?: string; media_type?: string; data?: string } }).source : undefined
      return source?.type === 'base64' && /^image\/(png|jpeg|gif|webp)$/.test(source.media_type ?? '') && source.data && source.data.length <= PICTURES.length ? [`data:${source.media_type};base64,${source.data}`] : []
    })
    .slice(0, PICTURES.most)
  return pictures.length ? { pictures } : {}
}

/** What Claude Code notes beside a sub-agent's transcript. */
export type SubagentMeta = { description?: string; agentType?: string; toolUseId?: string }

export function savedTask(id: string, messages: SessionMessage[], cwd?: string, meta: SubagentMeta = {}): SavedTask | null {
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
        if (step) Object.assign(step, { output: resultOf(b.content), ...picturesOf(b.content), status: b.is_error ? 'error' : 'done' })
      }
    }
  }
  if (!prompt && !steps.size) return null
  const description = meta.description || prompt.replace(/\s+/g, ' ').trim().slice(0, 60) || 'Sub-agent'
  return {
    task: { id, toolUseId: meta.toolUseId || id, kind: 'local_agent', description, prompt, status: 'completed', background: false, startedAt: 0, ...(meta.agentType ? { agentType: meta.agentType } : {}), ...(model ? { model } : {}) },
    steps: [...steps.values()].slice(-MAX_STEPS),
  }
}

/**
 * A sub-agent's meta file. The SDK doesn't give it, so it is read from beside the
 * transcript; without it the task is still shown, named by its prompt.
 */
export async function readMeta(sessionId: string, id: string, projects = join(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'), 'projects')): Promise<SubagentMeta> {
  if (![sessionId, id].every((part) => /^[\w-]+$/.test(part))) return {} // they become file names
  for (const folder of await readdir(projects).catch(() => [])) {
    const text = await readFile(join(projects, folder, sessionId, 'subagents', `agent-${id}.meta.json`), 'utf8').catch(() => null)
    if (text === null) continue
    try {
      const raw = JSON.parse(text) as Record<string, unknown>
      const string = (v: unknown) => (typeof v === 'string' ? v : undefined)
      return { description: string(raw.description), agentType: string(raw.agentType), toolUseId: string(raw.toolUseId) }
    } catch {
      return {}
    }
  }
  return {}
}

export async function savedTasks(sessionId: string, dir: string): Promise<SavedTask[]> {
  const ids = await listSubagents(sessionId, { dir })
  const read = await Promise.all(ids.slice(-MAX_AGENTS).map(async (id) => savedTask(id, await getSubagentMessages(sessionId, id, { dir }), dir, await readMeta(sessionId, id))))
  return read.filter((t) => t !== null)
}
