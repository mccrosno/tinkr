<script setup lang="ts">
// Claude's multiple-choice questions. Each takes one of its options (or several), or an
// answer the user types. Several questions are shown one at a time (a setting) or all
// together. Once answered it shrinks to the questions and what was said.
import { computed, nextTick, ref } from 'vue'
import { prefs } from '../app/preferences'
import { UI_ICONS } from '../builtins/icons'
import { isAnswered, noChoice, pick, toAnswers, typeOther, type Choice } from '../chat/questions'
import { useChat, type ChatMessage } from '../stores/chat'
import { questionVM, type QuestionActions, type QuestionVM } from '../kit/skin/targets/question'
import { questionInput } from '../views/question/input'
import AppIcon from './AppIcon.vue'
import SkinnedView from './SkinnedView'
import { useSkinned } from './skinned'

const props = defineProps<{ request: NonNullable<ChatMessage['permission']> }>()
const chat = useChat()

const questions = computed(() => props.request.questions ?? [])
const choices = ref<Choice[]>(questions.value.map(noChoice))
const answers = computed(() => toAnswers(questions.value, choices.value))

const title = computed(() => (questions.value.length > 1 ? `${questions.value.length} questions` : 'a question'))
const outcome = computed(() => {
  switch (props.request.state) {
    case 'allowed':
      return 'Answered'
    case 'denied':
      return 'Skipped'
    case 'cancelled':
      return 'Not answered (stopped)'
    default:
      return ''
  }
})

/** The picked option's preview, shown under a question's options. */
const preview = (i: number) => questions.value[i].options.find((o) => o.preview && choices.value[i].picked.includes(o.label))?.preview

// One at a time: which question is on screen. Next waits for an answer, so every
// question before the last one has been answered by the time Send shows.
const paged = computed(() => prefs.pagedQuestions.get() && questions.value.length > 1)
const page = ref(0)
const shown = computed(() => (paged.value ? [page.value] : questions.value.map((_, i) => i)))
const onLastPage = computed(() => !paged.value || page.value === questions.value.length - 1)
const canGoNext = computed(() => isAnswered(questions.value[page.value], choices.value[page.value]))
const card = ref<HTMLElement>()

async function turnPage(by: 1 | -1) {
  page.value += by
  // The control that had the keyboard may be gone with the old page.
  await nextTick()
  const first = skinned.value ? '[data-tk-key^="option:"]' : 'fieldset input'
  card.value?.querySelector<HTMLElement>(first)?.focus({ preventScroll: true })
}

function send() {
  if (answers.value) chat.respondToPermission(props.request.requestId, 'allow', answers.value)
}
function onEnter(e: KeyboardEvent) {
  if (e.isComposing) return
  if (onLastPage.value) send()
  else if (canGoNext.value) turnPage(1)
}

// ---- drawn by a skin: only while one other than Tinkr's draws view:question --------------
// The same choices and buttons as below, through the same functions. Only a pending card is
// drawn by a skin: an answered one is a short record.
const skinned = useSkinned('view:question')
const skinActions: QuestionActions = {
  pick(i, n) {
    const q = questions.value[i]
    const option = q?.options[n]
    if (q && option) choices.value[i] = pick(q, choices.value[i], option.label)
  },
  back: () => void turnPage(-1),
  submit() {
    if (onLastPage.value) send()
    else if (canGoNext.value) void turnPage(1)
  },
  skip: () => void chat.respondToPermission(props.request.requestId, 'deny'),
}
let lastVm: QuestionVM | null = null
const skinVm = computed<QuestionVM | null>(() => {
  if (!skinned.value || props.request.state !== 'pending') return (lastVm = null)
  const input = questionInput({
    questions: questions.value,
    choices: choices.value,
    paged: paged.value,
    page: page.value,
    canSubmit: onLastPage.value ? !!answers.value : canGoNext.value,
  })
  return (lastVm = questionVM(input, skinActions, lastVm))
})
/** The skin's `others` port: a box for an answer of one's own, for each question on screen. */
function typeInto(i: number, e: Event) {
  choices.value[i] = typeOther(questions.value[i], choices.value[i], (e.target as HTMLInputElement).value)
}
</script>

<template>
  <!-- Drawn by a skin: the same card, the boxes for the user's own answers teleported into its port. -->
  <div v-if="skinned && skinVm" ref="card" style="display: contents">
    <SkinnedView target="view:question" :vm="skinVm">
      <template #default="{ ports }">
        <Teleport :to="ports.others">
          <div v-for="i in shown" :key="i" class="others">
            <span v-if="shown.length > 1" class="note">{{ questions[i].question }}</span>
            <input
              class="other"
              :class="{ used: choices[i].useOther }"
              :value="choices[i].other"
              placeholder="Or type your own answer"
              :aria-label="`Your own answer to: ${questions[i].question}`"
              @input="typeInto(i, $event)"
              @focus="choices[i] = typeOther(questions[i], choices[i], choices[i].other)"
              @keydown.enter.prevent="onEnter"
            />
          </div>
        </Teleport>
      </template>
    </SkinnedView>
  </div>
  <div v-else ref="card" class="card" :class="request.state" data-testid="question" data-tk-part="chat.permission" data-tk-kind="question" :data-tk-state="request.state === 'pending' ? 'pending' : undefined" role="group" :aria-label="`Claude asks ${title}`">
    <div class="head">
      <span>Claude asks <strong>{{ title }}</strong></span>
      <span v-if="request.state !== 'pending'" class="outcome">{{ outcome }}</span>
      <template v-else-if="paged">
        <button type="button" class="tk-icon-button back" title="Back" aria-label="Back" data-testid="previous-question" :disabled="page === 0" @click="turnPage(-1)">
          <AppIcon :icon="{ path: UI_ICONS.back }" :size="14" />
        </button>
        <span class="progress" data-testid="question-page" aria-live="polite">{{ page + 1 }} of {{ questions.length }}</span>
      </template>
    </div>

    <template v-if="request.state === 'pending'">
      <!-- Keyed by question, so one page's inputs are never reused for the next. -->
      <fieldset v-for="i in shown" :key="i">
        <legend><span v-if="questions[i].header" class="chip">{{ questions[i].header }}</span> {{ questions[i].question }}</legend>
        <p v-if="questions[i].multiSelect" class="note">Pick as many as apply.</p>
        <label v-for="o in questions[i].options" :key="o.label" class="option">
          <input
            :type="questions[i].multiSelect ? 'checkbox' : 'radio'"
            :name="`${request.requestId}-${i}`"
            :value="o.label"
            :checked="choices[i].picked.includes(o.label)"
            @change="choices[i] = pick(questions[i], choices[i], o.label)"
          />
          <span><span class="label">{{ o.label }}</span><span v-if="o.description" class="note">{{ o.description }}</span></span>
        </label>
        <pre v-if="preview(i)" class="preview">{{ preview(i) }}</pre>
        <input
          class="other"
          :class="{ used: choices[i].useOther }"
          :value="choices[i].other"
          placeholder="Or type your own answer"
          :aria-label="`Your own answer to: ${questions[i].question}`"
          @input="choices[i] = typeOther(questions[i], choices[i], ($event.target as HTMLInputElement).value)"
          @focus="choices[i] = typeOther(questions[i], choices[i], choices[i].other)"
          @keydown.enter.prevent="onEnter"
        />
      </fieldset>
      <div class="tk-actions">
        <button v-if="onLastPage" key="send" class="tk-button primary" title="Send your answers" data-testid="send-answers" :disabled="!answers" @click="send">Send</button>
        <button v-else key="next" class="tk-button primary" data-testid="next-question" :disabled="!canGoNext" @click="turnPage(1)">Next</button>
        <button type="button" class="tk-icon-button" :title="'Skip\nClaude is told you didn\'t answer'" aria-label="Skip" @click="chat.respondToPermission(request.requestId, 'deny')">
          <AppIcon :icon="{ path: UI_ICONS.close }" :size="16" />
        </button>
      </div>
    </template>

    <dl v-else>
      <template v-for="(q, i) in questions" :key="i">
        <dt>{{ q.question }}</dt>
        <dd v-if="request.answers">{{ request.answers[q.question] }}</dd>
      </template>
    </dl>
  </div>
</template>

<style scoped>
.card { border: 1px solid var(--tk-accent); border-radius: var(--tk-radius); padding: 8px 12px; background: var(--tk-surface); display: flex; flex-direction: column; gap: 8px; overflow-wrap: anywhere; }
.card:not(.pending) { border-color: var(--tk-border); padding: 5px 10px; font-size: calc(13px * var(--tk-text-scale)); color: var(--tk-text-muted); gap: 4px; }
.head { display: flex; flex-wrap: wrap; align-items: center; gap: 2px 8px; }
.back { height: 20px; min-width: 20px; }
.head span:first-child { flex: 1; }
.outcome, .progress { font-size: calc(12px * var(--tk-text-scale)); }
.progress { color: var(--tk-text-muted); }
.card.denied .outcome { color: var(--tk-danger); }
.card.allowed .outcome { color: var(--tk-ok); }
fieldset { margin: 0; padding: 0; border: 0; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
legend { padding: 0; margin-bottom: 4px; }
.chip { display: inline-block; padding: 0 6px; margin-right: 2px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); font-size: calc(11.5px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.option { display: flex; align-items: baseline; gap: 8px; padding: 4px 6px; border-radius: var(--tk-radius-sm); cursor: pointer; }
.option:hover { background: var(--tk-surface-2); }
.option input { accent-color: var(--tk-accent); }
.label { display: block; }
.note { display: block; margin: 0; font-size: calc(12.5px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.preview { margin: 0; padding: 6px 8px; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); white-space: pre-wrap; max-height: 200px; overflow-y: auto; }
.other { width: 100%; padding: 4px 8px; background: transparent; color: var(--tk-text); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }
.other.used, .other:focus { border-color: var(--tk-accent); outline: none; }
dl { margin: 0; }
.others { display: flex; flex-direction: column; gap: 2px; }
dd { margin: 0 0 2px; color: var(--tk-text); }
</style>
