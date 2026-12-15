// The composer toolbar's pure helpers (docs/design/skins-3.1.0.md §6.3): the chat store's
// values in, the view-model's input out. No Vue or stores, so they are tested without a page
// (test/skinChat.test.ts); ComposerToolbar.vue wires them up.

import type { ControlLabels } from '../../kit/model/items'
import type { ComposerInput } from '../../kit/skin/targets/composer'

/** What the toolbar reads from the chat store and its props. */
export interface ComposerState {
  /** Why the chat can't be used now, if it can't (chat.blocker). */
  blocker: string | null
  busy: boolean
  canSubmit: boolean
  agentId: string
  agentLabel: string
  canChangeAgent: boolean
  /** Claude's steering: a message sent while it works is read at its next step. */
  steering: boolean
  contextPercent: number | null
  /** The key that sends, as Settings has it ("Enter", "Ctrl+Enter"), and the one for a new line. */
  sendKey: string
  newLineKey: string
  labels: ControlLabels
}

/** Send's tooltip. */
export const sendHint = (sendKey: string, newLineKey: string) => `Send (${sendKey})\n${newLineKey} for a new line`

/** Queue message's tooltip: what happens to the message depends on whether the agent can be steered. */
export const queueHint = (steering: boolean, sendKey: string, agentId = 'claude') =>
  steering ? (agentId === 'claude' ? `Add at Claude's next step (${sendKey})` : `Add to this turn, after the reply (${sendKey})`) : `Send after this reply (${sendKey})`

/** The agent's name as plain text: only for another agent, in a chat where it can't be changed. */
export const shownAgentName = (s: Pick<ComposerState, 'canChangeAgent' | 'agentId' | 'agentLabel'>) => (!s.canChangeAgent && s.agentId !== 'claude' ? s.agentLabel : null)

export function composerInput(s: ComposerState): ComposerInput {
  return {
    blocked: !!s.blocker,
    busy: s.busy,
    canSubmit: s.canSubmit,
    agentName: shownAgentName(s),
    contextPercent: s.contextPercent,
    sendHint: sendHint(s.sendKey, s.newLineKey),
    queueHint: queueHint(s.steering, s.sendKey, s.agentId),
    labels: s.labels,
  }
}
