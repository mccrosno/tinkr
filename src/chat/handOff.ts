// Hand off: a long chat writes a short brief and a new chat carries on from it, so later
// steps don't keep re-reading the whole history. The work moves, not the live sub-agents:
// they stop first and the new chat starts its own. No DOM; tested in test/handOff.test.ts.

import type { TaskInfo } from '../agent/types'
import { isAgentTask, isLive } from './tasks'

export const HANDOFF_LIMITS = { brief: 20_000, title: 100, note: 2000, remembered: 200 }

/** Hand a chat off by itself once its context holds this many tokens ("off": only when asked). */
export type HandOffSize = 'off' | '100000' | '150000' | '200000' | '300000'

export const reachedSize = (tokens: number | undefined, size: HandOffSize) => size !== 'off' && tokens !== undefined && tokens >= Number(size)

/** Tasks that must have ended first, so two chats never work on the same files. Commands don't count: they are stopped at the swap. */
export const stillWorking = (tasks: readonly TaskInfo[]) => tasks.filter((t) => isLive(t) && (isAgentTask(t) || t.kind === 'local_workflow'))

/** The message `/handoff` and the chat's menu send; `auto`: Tinkr sends it because the chat grew long. */
/** Every step re-reads the whole chat, so it asks for no more of them than the work needs. */
export function handOffRequest(note = '', auto = false, helpers = false) {
  const extra = note.trim().slice(0, HANDOFF_LIMITS.note)
  return [
    auto ? 'This chat has passed the size set for handing off, so hand it off to a new one now, to save tokens.' : 'Hand this chat off to a new one, to save tokens.',
    ...(helpers ? ["First, send each running sub-agent one message asking it to stop at a safe point, save its work and reply with: its task, folder and branch, what is done, what is next and what is unchecked. One that is nearly done may finish. Stop one that doesn't answer in a few minutes, and say its work is unfinished and untested. Then wait for its reply without listing agents, running commands or checking on it. Don't discard, reset or force anything in git, and commit only where I have already allowed it."] : []),
    "Write a short brief: the goal, my decisions, open questions, each unfinished helper (its notes, my latest feedback on it in my own words, its model), uncommitted files and background commands. Include what would be costly to find out again (where things are, what failed and why), and anything you asked me that I haven't answered. Point to files instead of pasting them, and keep it under about 1500 words.",
    'Then call the hand_off tool with the brief and a short title. Set carry_on to false if no work is waiting to be done. Take no other steps.',
    ...(extra ? [`Also: ${extra}`] : []),
  ].join('\n')
}

/** The new chat's first message; `next` is what the user typed, when the chat waited for it. */
export function handOffMessage(from: { title: string; sessionId: string | null }, brief: string, next = '') {
  const id = from.sessionId ? ` (chat id ${from.sessionId}; read it with chats_read only if something is missing)` : ''
  return [
    `This carries on from the chat “${from.title}”${id}.`,
    next
      ? 'No work was waiting. Answer my message, which follows the brief.'
      : 'Start new sub-agents for the helpers the brief says are unfinished, without waiting for me, and no more at once than were running. Restart the background commands it lists if the work needs them.',
    '',
    brief.trim().slice(0, HANDOFF_LIMITS.brief),
    ...(next ? ['', 'My message now:', next] : []),
  ].join('\n')
}
