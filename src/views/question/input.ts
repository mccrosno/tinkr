// The question card's pure helpers (docs/design/skins-3.1.0.md §6.3): which questions are on
// screen, and the view-model's input from them and the user's choices so far. No Vue or
// stores, so they are tested without a page (test/skinQuestion.test.ts); QuestionCard.vue
// wires them up. What a choice does is in chat/questions.ts.

import type { Question } from '../../agent/types'
import type { Choice } from '../../chat/questions'
import type { QuestionInput, QuestionItemInput } from '../../kit/skin/targets/question'

/** "3 questions", or "a question". */
export const questionTitle = (count: number) => (count > 1 ? `${count} questions` : 'a question')

/** Which questions are on screen: the page's one, or all of them. */
export function shownQuestions(count: number, paged: boolean, page: number): number[] {
  return paged ? [page] : Array.from({ length: count }, (_, i) => i)
}

/** The picked option's preview, shown under a question's options. */
export const previewOf = (q: Question, c: Choice) => q.options.find((o) => o.preview && c.picked.includes(o.label))?.preview ?? null

export interface QuestionScreen {
  questions: readonly Question[]
  choices: readonly Choice[]
  paged: boolean
  page: number
  /** Whether the question on screen has an answer (every question, when all are shown). */
  canSubmit: boolean
}

/** The VM's input: the questions on screen with what is picked. */
export function questionInput(s: QuestionScreen): QuestionInput {
  const count = s.questions.length
  const items: QuestionItemInput[] = shownQuestions(count, s.paged, s.page).map((i) => {
    const q = s.questions[i]!
    const c = s.choices[i]!
    return {
      index: i,
      header: q.header || null,
      question: q.question,
      multi: !!q.multiSelect,
      options: q.options.map((o) => ({ label: o.label, description: o.description || null, picked: c.picked.includes(o.label) })),
      preview: previewOf(q, c),
    }
  })
  return {
    lead: 'Claude asks',
    title: questionTitle(count),
    page: s.paged ? { index: s.page, count } : null,
    items,
    last: !s.paged || s.page === count - 1,
    canSubmit: s.canSubmit,
  }
}
