// view:question: Claude's multiple-choice question card, as a protected skin target. Contract
// `view:question@1` (stable, protected: docs/design/skins-3.1.0.md §3.2). The question, every
// option and the answer buttons are VM; what the user types as an answer of their own is a
// port (the `others` port holds one box for each question on screen).
//
// Only a card waiting for an answer is drawn by a skin. Once answered it is a short record of
// Tinkr's own. Every word comes from the VM (protected templates have none of their own); the
// option's word and each button's word are written by Tinkr (the bundle's `text`).
//
// The VM is built by `questionVM` from plain inputs (src/views/question/input.ts makes them
// from the request and the user's choices). Tinkr's own skin is a template (below), which is
// also the fallback for any other skin.

import { makeBundle, type Bundle, type IconRef } from '../../model/bundle'
import type { Contract } from '../contract'
import { share } from '../share'
import { compileTemplate } from '../template/compile'
import type { SkinDef, SkinTarget } from '../types'

export interface QuestionOptionVM {
  /** The bundle's key: "option:<question>:<option>". */
  readonly key: string
  /** A <button> (role radio, or checkbox for a question that takes several) whose word is the option's label. */
  readonly button: Bundle
  readonly picked: boolean
  /** The box or circle, drawn ticked when picked. */
  readonly mark: IconRef
  readonly description: string | null
}

export interface QuestionItemVM {
  /** "q:<question's place>". */
  readonly key: string
  readonly header: string | null
  /** The question, in words Tinkr writes. */
  readonly ask: Bundle
  /** More than one option can be picked. */
  readonly multi: boolean
  /** "Pick as many as apply." for such a question. */
  readonly hint: string | null
  readonly options: readonly QuestionOptionVM[]
  /** The picked option's preview, if it has one. */
  readonly preview: string | null
}

export interface QuestionVM {
  /** data-testid=question, data-tk-part=chat.permission, data-tk-kind=question, role=group. */
  readonly root: Bundle
  /** "Claude asks", before the title. */
  readonly lead: string
  /** "a question" or "3 questions". */
  readonly title: string
  /** Questions shown one at a time: Back, and where we are. Null when all are shown. */
  readonly paged: null | { readonly back: Bundle; readonly icon: IconRef; readonly progress: Bundle }
  /** The questions on screen, in order. */
  readonly questions: readonly QuestionItemVM[]
  /** Send your answers, or Next while questions remain. Disabled until the question has an answer. */
  readonly submit: Bundle
  readonly skip: { readonly button: Bundle; readonly icon: IconRef }
}

export const QUESTION_PORTS = ['others'] as const

const action = { kind: 'bundle', needs: 'button', action: true } as const

export const questionContract: Contract<QuestionVM> = {
  target: 'view:question',
  version: '1',
  protected: true,
  vm: {
    kind: 'object',
    fields: {
      root: { kind: 'bundle', needs: 'any' },
      lead: { kind: 'string' },
      title: { kind: 'string' },
      paged: { kind: 'object', nullable: true, fields: { back: action, icon: { kind: 'icon' }, progress: { kind: 'bundle', needs: 'any' } } },
      questions: {
        kind: 'list',
        of: {
          kind: 'object',
          fields: {
            key: { kind: 'string' },
            header: { kind: 'string', nullable: true },
            ask: { kind: 'bundle', needs: 'any' },
            multi: { kind: 'boolean' },
            hint: { kind: 'string', nullable: true },
            options: {
              kind: 'list',
              of: {
                kind: 'object',
                fields: {
                  key: { kind: 'string' },
                  button: action,
                  picked: { kind: 'boolean' },
                  mark: { kind: 'icon' },
                  description: { kind: 'string', nullable: true },
                },
              },
            },
            preview: { kind: 'string', nullable: true },
          },
        },
      },
      submit: action,
      skip: { kind: 'object', fields: { button: action, icon: { kind: 'icon' } } },
    },
  },
  /** others: the box for an answer of the user's own, one for each question on screen. */
  ports: QUESTION_PORTS,
  example: undefined as unknown as QuestionVM, // set below, once questionVM exists
}

// ---- the view-model --------------------------------------------------------------------

export interface QuestionOptionInput {
  label: string
  description: string | null
  picked: boolean
}

export interface QuestionItemInput {
  /** Its place among all of the request's questions (not among those on screen). */
  index: number
  header: string | null
  question: string
  multi: boolean
  options: readonly QuestionOptionInput[]
  preview: string | null
}

export interface QuestionInput {
  lead: string
  title: string
  /** Where we are when questions are shown one at a time. */
  page: null | { index: number; count: number }
  /** The questions on screen. */
  items: readonly QuestionItemInput[]
  /** The last question is on screen: the submit button sends, else it goes to the next. */
  last: boolean
  /** The question on screen (or every one, when all are shown) has an answer. */
  canSubmit: boolean
}

/** What the card's buttons do. Each reads state when called, so bundles can be kept between VMs. */
export interface QuestionActions {
  /** Pick (or unpick) an option, by the question's and the option's place. */
  pick(question: number, option: number): void
  back(): void
  /** Send the answers, or go on to the next question. */
  submit(): void
  skip(): void
}

const ICONS = {
  back: 'M15 6l-6 6 6 6',
  close: 'M6 6l12 12M18 6L6 18',
  radio: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16z',
  radioOn: 'M12 4a8 8 0 1 0 0 16a8 8 0 1 0 0-16zM12 9a3 3 0 1 0 0 6a3 3 0 1 0 0-6z',
  box: 'M5 5h14v14H5z',
  boxOn: 'M5 5h14v14H5zM8 12l3 3 5-6',
}

const ref = (d: string): IconRef => Object.freeze({ d })
const oneLine = (s: string) => s.replace(/\s+/g, ' ').trim()

export function questionVM(input: QuestionInput, act: QuestionActions, prev?: QuestionVM | null): QuestionVM {
  const next: QuestionVM = {
    root: makeBundle(
      'root',
      {
        'data-testid': 'question',
        'data-tk-part': 'chat.permission',
        'data-tk-kind': 'question',
        'data-tk-state': 'pending',
        role: 'group',
        'aria-label': `${input.lead} ${input.title}`,
      },
    ),
    lead: input.lead,
    title: input.title,
    paged: input.page
      ? {
          back: makeBundle(
            'back',
            { type: 'button', title: 'Back', 'aria-label': 'Back', 'data-testid': 'previous-question', disabled: input.page.index === 0 ? '' : null },
            { click: () => act.back() },
            { needs: 'button', text: 'Back' },
          ),
          icon: ref(ICONS.back),
          progress: makeBundle('progress', { 'data-testid': 'question-page', 'aria-live': 'polite' }, {}, { text: `${input.page.index + 1} of ${input.page.count}` }),
        }
      : null,
    questions: input.items.map((q) => ({
      key: `q:${q.index}`,
      header: q.header,
      ask: makeBundle(`ask:${q.index}`, {}, {}, { text: oneLine(q.question) }),
      multi: q.multi,
      hint: q.multi ? 'Pick as many as apply.' : null,
      options: q.options.map((o, n) => ({
        key: `option:${q.index}:${n}`,
        button: makeBundle(
          `option:${q.index}:${n}`,
          { type: 'button', role: q.multi ? 'checkbox' : 'radio', 'aria-checked': String(o.picked) },
          { click: () => act.pick(q.index, n) },
          { needs: 'button', text: oneLine(o.label) },
        ),
        picked: o.picked,
        mark: ref(q.multi ? (o.picked ? ICONS.boxOn : ICONS.box) : o.picked ? ICONS.radioOn : ICONS.radio),
        description: o.description,
      })),
      preview: q.preview,
    })),
    submit: input.last
      ? makeBundle('submit', { type: 'button', title: 'Send your answers', 'data-testid': 'send-answers', disabled: input.canSubmit ? null : '' }, { click: () => act.submit() }, { needs: 'button', text: 'Send' })
      : makeBundle('submit', { type: 'button', title: null, 'data-testid': 'next-question', disabled: input.canSubmit ? null : '' }, { click: () => act.submit() }, { needs: 'button', text: 'Next' }),
    skip: {
      button: makeBundle('skip', { type: 'button', title: "Skip\nClaude is told you didn't answer", 'aria-label': 'Skip' }, { click: () => act.skip() }, { needs: 'button', text: 'Skip' }),
      icon: ref(ICONS.close),
    },
  }
  return share(prev, next)
}

const inert: QuestionActions = { pick() {}, back() {}, submit() {}, skip() {} }

const item = (index: number, over: Partial<QuestionItemInput> = {}): QuestionItemInput => ({
  index,
  header: null,
  question: 'Which package manager should the project use?',
  multi: false,
  options: [
    { label: 'npm', description: 'Comes with Node.js', picked: false },
    { label: 'bun', description: 'Fast, and runs the tests too', picked: true },
    { label: 'pnpm', description: null, picked: false },
  ],
  preview: null,
  ...over,
})

export const QUESTION_EXAMPLE_INPUT: QuestionInput = {
  lead: 'Claude asks',
  title: 'a question',
  page: null,
  items: [item(0, { header: 'Tooling' })],
  last: true,
  canSubmit: true,
}

const MANY = Array.from({ length: 14 }, (_, i) => ({ label: `Option number ${i + 1}, with a label that is rather long so that it wraps on a narrow card`, description: i % 3 === 0 ? `Why you might want option ${i + 1}` : null, picked: i === 4 }))

export const QUESTION_FIXTURES_INPUT: readonly QuestionInput[] = [
  // Nothing picked yet: the answer can't be sent.
  { ...QUESTION_EXAMPLE_INPUT, canSubmit: false, items: [item(0, { options: item(0).options.map((o) => ({ ...o, picked: false })) })] },
  // Several can be picked, and one has a preview.
  {
    ...QUESTION_EXAMPLE_INPUT,
    items: [item(0, { multi: true, preview: 'const x = 1\nconsole.log(x)', options: item(0).options.map((o, i) => ({ ...o, picked: i !== 0 })) })],
  },
  // Many options, one very long question.
  { ...QUESTION_EXAMPLE_INPUT, items: [item(0, { question: `${'What should we call this very long thing? '.repeat(12)}`, options: MANY })] },
  // Questions shown one at a time: first, then the last.
  { ...QUESTION_EXAMPLE_INPUT, title: '3 questions', page: { index: 0, count: 3 }, last: false, items: [item(0)] },
  { ...QUESTION_EXAMPLE_INPUT, title: '3 questions', page: { index: 2, count: 3 }, last: true, items: [item(2, { multi: true })] },
  // All shown together.
  { ...QUESTION_EXAMPLE_INPUT, title: '2 questions', items: [item(0, { header: 'First' }), item(1, { question: 'And the second?', multi: true })] },
]

;(questionContract as { example: QuestionVM }).example = questionVM(QUESTION_EXAMPLE_INPUT, inert)
;(questionContract as { fixtures?: readonly QuestionVM[] }).fixtures = QUESTION_FIXTURES_INPUT.map((i) => questionVM(i, inert))

// ---- Tinkr's own skin --------------------------------------------------------------------

/** The card as Tinkr draws it, written as a template (the classes QuestionCard.vue uses). */
export const QUESTION_TEMPLATE = `
<div class="q-card" tk-bind="root">
  <div class="q-head">
    <span>{{ lead }} <strong>{{ title }}</strong></span>
    <button tk-if="paged" class="tk-icon-button q-back" tk-bind="paged.back"><tk-icon tk-bind="paged.icon" class="q-act-icon"></tk-icon></button>
    <span tk-if="paged" class="q-progress" tk-bind="paged.progress"></span>
  </div>
  <section tk-for="q in questions" class="q-ask">
    <div class="q-legend"><span tk-if="q.header" class="q-chip">{{ q.header }}</span> <span tk-bind="q.ask"></span></div>
    <p tk-if="q.hint" class="q-note">{{ q.hint }}</p>
    <div tk-for="o in q.options" class="q-option">
      <button class="q-opt" tk-bind="o.button" tk-class:q-picked="o.picked"><tk-icon tk-bind="o.mark" class="q-mark"></tk-icon></button>
      <span tk-if="o.description" class="q-note q-described">{{ o.description }}</span>
    </div>
    <div tk-if="q.preview" class="q-preview">{{ q.preview }}</div>
  </section>
  <tk-port name="others"></tk-port>
  <div class="tk-actions">
    <button class="tk-button primary" tk-bind="submit"></button>
    <button class="tk-icon-button q-skip" tk-bind="skip.button"><tk-icon tk-bind="skip.icon" class="q-act-icon"></tk-icon></button>
  </div>
</div>
`

export const QUESTION_CSS = `
.q-card { border: 1px solid var(--tk-accent); border-radius: var(--tk-radius); padding: 8px 12px; background: var(--tk-surface); display: flex; flex-direction: column; gap: 8px; overflow-wrap: anywhere; }
.q-head { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; }
.q-head > span:first-child { flex: 1; }
/* At least 24 px (the geometric check's smallest button); the old 20 px was under it. */
.q-back { height: 24px; min-width: 24px; }
.q-progress { font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.q-ask { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.q-legend { margin-bottom: 4px; }
.q-chip { display: inline-block; padding: 0 6px; margin-right: 2px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); font-size: calc(11.5px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.q-option { display: flex; flex-direction: column; }
.q-opt { display: flex; align-items: center; gap: 8px; width: 100%; min-height: 28px; padding: 4px 6px; border: 0; border-radius: var(--tk-radius-sm); background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
.q-opt:hover:not(:disabled) { background: var(--tk-surface-2); }
.q-opt[data-tk-state='checking'] { cursor: progress; }
.q-opt.q-picked .q-mark { color: var(--tk-accent); }
/* Drawn like the native radio and checkbox of the Vue card: 13 px, margin 3px 3px 0 5px. An
   action holds only icons, so the icon's own box is the control; a radio hides its path. */
.q-mark { flex: none; box-sizing: border-box; width: 13px; height: 13px; margin: 0 3px 0 5px; border: 1px solid var(--tk-text-muted); border-radius: 50%; background: var(--tk-surface-2); }
.q-opt[role='radio'] .q-mark path { display: none; }
.q-opt[role='checkbox'] .q-mark { border-radius: 2px; }
.q-opt[role='radio'].q-picked .q-mark { border-color: var(--tk-accent); background: radial-gradient(circle, var(--tk-accent) 0 2.5px, var(--tk-surface) 3px); }
.q-opt[role='checkbox'].q-picked .q-mark { border-color: var(--tk-accent); background: var(--tk-accent); color: var(--tk-on-accent); }
.q-note { display: block; margin: 0; font-size: calc(12.5px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.q-described { padding-left: 35px; }
.q-preview { margin: 0; padding: 6px 8px; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); white-space: pre-wrap; max-height: 200px; overflow-y: auto; }
/* The word is there for a skin that shows it; Tinkr's own button shows only its icon. */
.q-skip, .q-back { font-size: 0; }
.q-act-icon { width: 16px; height: 16px; }
.q-back .q-act-icon { width: 14px; height: 14px; }
`

export const questionDefaultSkin: SkinDef<QuestionVM> = {
  id: 'default',
  target: 'view:question',
  provider: 'tinkr',
  contract: '1',
  css: QUESTION_CSS,
  template: compileTemplate(QUESTION_TEMPLATE, questionContract, { file: 'question (Tinkr)' }),
}

export const questionTarget: SkinTarget<QuestionVM> = {
  contract: questionContract,
  defaultSkin: questionDefaultSkin,
  events: ['click'],
}
