// Hand off: a long chat writes a short brief and a new chat carries on from it, so later
// steps don't keep re-reading the whole history. The work moves, not the live sub-agents:
// they stop first and the new chat starts its own. No DOM; tested in test/handOff.test.ts.

import type { TaskInfo } from '../agent/types'
import { isAgentTask, isLive } from './tasks'

export const HANDOFF_LIMITS = { brief: 20_000, title: 100, note: 2000 }

/** Hand a chat off by itself once its context holds this many tokens; 0: only when asked. */
export const HANDOFF_SIZE = { fallback: 300_000, min: 100_000, max: 2_000_000, step: 10_000 }

/** A size between 1 and the smallest counts as the smallest, so a chat is never moved while still small. */
export const reachedSize = (tokens: number | undefined, size: number) => size > 0 && tokens !== undefined && tokens >= Math.max(size, HANDOFF_SIZE.min)

/** Tasks that must have ended first, so two chats never work on the same files. Commands don't count: they are stopped at the swap. */
export const stillWorking = (tasks: readonly TaskInfo[]) => tasks.filter((t) => isLive(t) && (isAgentTask(t) || t.kind === 'local_workflow'))

/** The message `/handoff` and the chat's menu send; `auto`: Tinkr sends it because the chat grew long. */
const BRIEF = 'the goal, my decisions, open questions, uncommitted files, background commands, anything you asked me that I haven\'t answered, and what would be costly to find out again (file and line where things are, what failed and why). Point to files instead of pasting them, and keep it under 800 words.'

const REQUEST_AUTO = 'This chat has passed the size set for handing off, so hand it off to a new one now, to save tokens.'
const REQUEST_ASKED = 'Hand this chat off to a new one, to save tokens.'
const CARRIED = 'This carries on from the chat'
const MINE = 'My message now:'

/** What the user sees where a new session began. */
export const HANDOFF_DIVIDER = 'Carried on in a new session'

/**
 * A session's saved messages as the user knows the chat: without the request to hand off and
 * what answered it, and without the brief the next session starts with.
 */
export function visibleHistory<T extends { kind: string; text?: string }>(items: readonly T[]): T[] {
  const out: T[] = []
  let asking = false
  for (const item of items) {
    if (item.kind !== 'user') {
      if (!asking) out.push(item)
      continue
    }
    const text = item.text ?? ''
    asking = text.startsWith(REQUEST_AUTO) || text.startsWith(REQUEST_ASKED)
    if (asking) continue
    if (!text.startsWith(CARRIED)) {
      out.push(item)
      continue
    }
    const at = text.indexOf(`\n${MINE}\n`)
    if (at >= 0) out.push({ ...item, text: text.slice(at + MINE.length + 2) })
  }
  return out
}

/**
 * The message `/handoff` and the chat's menu send; `auto`: Tinkr sends it because the chat grew long.
 * Every request re-reads the whole chat. With no helpers running it takes one: the reply is the
 * brief (`parseBrief`). With helpers, the chat has to talk to them and then call hand_off.
 */
export function handOffRequest(note = '', auto = false, helpers = false) {
  const extra = note.trim().slice(0, HANDOFF_LIMITS.note)
  return [
    auto ? REQUEST_AUTO : REQUEST_ASKED,
    ...(helpers
      ? [
          "First, send each running sub-agent one message asking it to stop at a safe point, save its work and reply with: its task, folder and branch, what is done, what is next and what is unchecked. One that is nearly done may finish. Stop one that doesn't answer in a few minutes, and say its work is unfinished and untested. Then wait without listing agents, running commands or checking on them. Don't discard, reset or force anything in git, and commit only where I have already allowed it.",
          `Then call the hand_off tool with a brief: each unfinished helper (its notes, my latest feedback on it in my own words, its model), ${BRIEF} Set carry_on to false if no work is waiting to be done. Take no other steps.`,
        ]
      : [`Use no tools. Reply with only a brief for the new session. Its first line is "CARRY ON: yes" if work is waiting to be done right now, else "CARRY ON: no". Then give ${BRIEF}`]),
    ...(extra ? [`Also: ${extra}`] : []),
  ].join('\n')
}

/** The brief in a reply to the request, or null if the reply isn't one. */
export function parseBrief(reply: string): { carryOn: boolean; brief: string } | null {
  const marked = /^\W*CARRY ON:\W*(yes|no)\b.*$/im.exec(reply)
  if (!marked) return null
  const brief = reply.slice(marked.index + marked[0].length).trim()
  return brief ? { carryOn: marked[1]!.toLowerCase() === 'yes', brief } : null
}

/** The new chat's first message; `next` is what the user typed, when the chat waited for it. */
export function handOffMessage(from: { title: string; sessionId: string | null }, brief: string, next = '') {
  const id = from.sessionId ? ` (chat id ${from.sessionId}; read it with chats_read only if something is missing)` : ''
  return [
    `${CARRIED} “${from.title}”${id}.`,
    'To me it is still the same chat: just carry on, without mentioning the hand off.',
    next
      ? 'No work was waiting. Answer my message, which follows the brief.'
      : 'Start new sub-agents for the helpers the brief says are unfinished, without waiting for me, and no more at once than were running. Restart the background commands it lists if the work needs them.',
    '',
    brief.trim().slice(0, HANDOFF_LIMITS.brief),
    ...(next ? ['', MINE, next] : []),
  ].join('\n')
}
