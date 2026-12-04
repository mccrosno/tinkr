// What the user has picked on Claude's question card, and the answers that makes.
// Pure functions, so they're tested without the card.

import type { Answers, Question } from '../agent/types'

/** One question's choice so far. */
export interface Choice {
  /** Labels of the picked options (at most one unless the question takes several). */
  picked: string[]
  /** What the user typed as their own answer. */
  other: string
  /** Is the typed answer part of the choice? */
  useOther: boolean
}

export const noChoice = (): Choice => ({ picked: [], other: '', useOther: false })

/** Click an option. A question that takes one answer swaps to it. */
export function pick(q: Question, c: Choice, label: string): Choice {
  if (!q.multiSelect) return { ...c, picked: [label], useOther: false }
  const picked = c.picked.includes(label) ? c.picked.filter((l) => l !== label) : [...c.picked, label]
  return { ...c, picked }
}

/** Type an answer of one's own. A question that takes one answer drops the picked option. */
export function typeOther(q: Question, c: Choice, other: string): Choice {
  const useOther = !!other.trim()
  return { picked: useOther && !q.multiSelect ? [] : c.picked, other, useOther }
}

/** Does this one question have an answer yet? */
export const isAnswered = (q: Question, c: Choice) => toAnswers([q], [c]) !== null

/** The answers to send, or null while a question is still unanswered. */
export function toAnswers(questions: Question[], choices: Choice[]): Answers | null {
  const answers: Answers = {}
  for (const [i, q] of questions.entries()) {
    const c = choices[i] ?? noChoice()
    // In the order the options are listed, not the order they were clicked.
    const parts = q.options.map((o) => o.label).filter((l) => c.picked.includes(l))
    if (c.useOther && c.other.trim()) parts.push(c.other.trim())
    if (!parts.length) return null
    answers[q.question] = parts.join(', ')
  }
  return answers
}
