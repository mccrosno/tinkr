// What start_chat asks for, read the same way by the sidecar (for the card) and the app
// (to start them). Nothing from an agent is trusted: lengths and counts are capped here.

/** How much model a task needs. Left out: the model of the chat asking. */
export type Tier = 'low' | 'mid' | 'high'
export const TIERS: readonly Tier[] = ['low', 'mid', 'high']

export interface ChatToStart {
  title: string
  prompt: string
  tier?: Tier
  effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  /** Why that tier, in a few words, shown on the card. */
  reason?: string
}

export const MAX_CHATS_AT_ONCE = 5
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'] as const

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

export function chatsToStart(v: unknown): ChatToStart[] {
  if (!Array.isArray(v)) return []
  return v.slice(0, MAX_CHATS_AT_ONCE).flatMap((c: Record<string, unknown>) => {
    const prompt = text(c?.prompt, 20_000)
    if (!prompt) return []
    const tier = TIERS.find((t) => t === c.tier)
    const effort = EFFORTS.find((e) => e === c.effort)
    const reason = text(c.reason, 120)
    return [{ title: text(c.title, 100) || prompt.replace(/\s+/g, ' ').slice(0, 40), prompt, ...(tier ? { tier } : {}), ...(effort ? { effort } : {}), ...(reason ? { reason } : {}) }]
  })
}

/** Titles of the chats to follow a batch. */
export const followUpTitles = (v: unknown) => (Array.isArray(v) ? v.flatMap((t) => (text(t, 100) ? [text(t, 100)] : [])).slice(0, 3) : [])
