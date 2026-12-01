<script setup lang="ts">
// Claude's multiple-choice questions. Each takes one of its options (or several), or an
// answer the user types. Once answered it shrinks to the questions and what was said.
import { computed, ref } from 'vue'
import { noChoice, pick, toAnswers, typeOther, type Choice } from '../chat/questions'
import { useChat, type ChatMessage } from '../stores/chat'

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

function send() {
  if (answers.value) chat.respondToPermission(props.request.requestId, 'allow', answers.value)
}
function onEnter(e: KeyboardEvent) {
  if (!e.isComposing) send()
}
</script>

<template>
  <div class="card" :class="request.state" data-testid="question" data-tk-part="chat.permission" :data-tk-state="request.state === 'pending' ? 'pending' : undefined" role="group" :aria-label="`Claude asks ${title}`">
    <div class="head">
      <span>Claude asks <strong>{{ title }}</strong></span>
      <span v-if="request.state !== 'pending'" class="outcome">{{ outcome }}</span>
    </div>

    <template v-if="request.state === 'pending'">
      <fieldset v-for="(q, i) in questions" :key="i">
        <legend><span v-if="q.header" class="chip">{{ q.header }}</span> {{ q.question }}</legend>
        <p v-if="q.multiSelect" class="note">Pick as many as apply.</p>
        <label v-for="o in q.options" :key="o.label" class="option">
          <input
            :type="q.multiSelect ? 'checkbox' : 'radio'"
            :name="`${request.requestId}-${i}`"
            :value="o.label"
            :checked="choices[i].picked.includes(o.label)"
            @change="choices[i] = pick(q, choices[i], o.label)"
          />
          <span><span class="label">{{ o.label }}</span><span v-if="o.description" class="note">{{ o.description }}</span></span>
        </label>
        <pre v-if="preview(i)" class="preview">{{ preview(i) }}</pre>
        <input
          class="other"
          :class="{ used: choices[i].useOther }"
          :value="choices[i].other"
          placeholder="Or type your own answer"
          :aria-label="`Your own answer to: ${q.question}`"
          @input="choices[i] = typeOther(q, choices[i], ($event.target as HTMLInputElement).value)"
          @focus="choices[i] = typeOther(q, choices[i], choices[i].other)"
          @keydown.enter.prevent="onEnter"
        />
      </fieldset>
      <div class="actions">
        <button class="tk-button primary" data-testid="send-answers" :disabled="!answers" @click="send">Send answers</button>
        <button class="tk-button" title="Claude is told you didn't answer" @click="chat.respondToPermission(request.requestId, 'deny')">Skip</button>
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
.card:not(.pending) { border-color: var(--tk-border); padding: 5px 10px; font-size: 13px; color: var(--tk-text-muted); gap: 4px; }
.head { display: flex; gap: 8px; }
.head span:first-child { flex: 1; }
.outcome { font-size: 12px; }
.card.denied .outcome { color: var(--tk-danger); }
.card.allowed .outcome { color: var(--tk-ok); }
fieldset { margin: 0; padding: 0; border: 0; min-width: 0; display: flex; flex-direction: column; gap: 4px; }
legend { padding: 0; margin-bottom: 4px; }
.chip { display: inline-block; padding: 0 6px; margin-right: 2px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); font-size: 11.5px; color: var(--tk-text-muted); }
.option { display: flex; align-items: baseline; gap: 8px; padding: 4px 6px; border-radius: var(--tk-radius-sm); cursor: pointer; }
.option:hover { background: var(--tk-surface-2); }
.option input { accent-color: var(--tk-accent); }
.label { display: block; }
.note { display: block; margin: 0; font-size: 12.5px; color: var(--tk-text-muted); }
.preview { margin: 0; padding: 6px 8px; background: var(--tk-code-bg); border-radius: var(--tk-radius-sm); white-space: pre-wrap; max-height: 200px; overflow-y: auto; }
.other { width: 100%; padding: 4px 8px; background: transparent; color: var(--tk-text); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }
.other.used, .other:focus { border-color: var(--tk-accent); outline: none; }
.actions { display: flex; gap: 6px; flex-wrap: wrap; }
dl { margin: 0; }
dd { margin: 0 0 2px; color: var(--tk-text); }
</style>
