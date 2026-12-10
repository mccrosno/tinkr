<script setup lang="ts">
// Writing a branch review comment, on a line or on a whole file.
import { nextTick, onMounted, ref } from 'vue'
import { UI_ICONS } from '../../builtins/icons'
import { useBranchReview } from '../../stores/branchReview'
import AppIcon from '../AppIcon.vue'
import PopupBox from '../PopupBox.vue'

const props = defineProps<{ x: number; y: number; path: string; line: number | null; code: string }>()
const emit = defineEmits<{ close: [] }>()
const review = useBranchReview()
const existing = review.comments.find((c) => c.path === props.path && c.line === props.line)
const text = ref(existing?.text ?? '')
const field = ref<HTMLTextAreaElement>()
const name = props.path.split('/').pop()
const where = props.line === null ? 'Whole file' : `Line ${props.line}`
const label = `${name}${props.line === null ? '' : `:${props.line}`}`

function save(value = text.value) {
  review.comment({ path: props.path, line: props.line, code: existing?.code ?? props.code, text: value })
  emit('close')
}
/** A press elsewhere or leaving the window keeps what was typed; only Remove drops a comment. */
const leave = () => (text.value.trim() ? save() : emit('close'))
// After PopupBox has put the keyboard on its first button.
onMounted(() => nextTick(() => setTimeout(() => field.value?.focus())))
</script>

<template>
  <PopupBox role="dialog" :x="x" :y="y" :label="`Comment on ${label}`" @close="leave">
    <div class="comment-box">
      <div class="head" :title="path"><b>{{ name }}</b><span>{{ where }}</span></div>
      <textarea ref="field" v-model="text" class="tk-input" rows="3" placeholder="Comment" aria-label="Comment" @keydown.ctrl.enter.prevent="save()" @keydown.meta.enter.prevent="save()" />
      <div class="foot">
        <button v-if="existing" type="button" class="tk-icon-button" title="Remove comment" aria-label="Remove comment" @click="save('')">
          <AppIcon :icon="{ path: UI_ICONS.trash }" :size="16" />
        </button>
        <div class="tk-confirm">
          <button type="button" class="tk-button" @click="emit('close')">Cancel</button>
          <button type="button" class="tk-button primary" title="Save comment (Ctrl+Enter)" :disabled="!text.trim()" @click="save()">Save</button>
        </div>
      </div>
    </div>
  </PopupBox>
</template>

<style scoped>
.comment-box { display: flex; flex-direction: column; gap: 8px; box-sizing: border-box; width: min(320px, calc(100vw - 24px)); padding: 7px; }
.head { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.head b { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
.head span { flex: none; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
textarea { display: block; box-sizing: border-box; width: 100%; padding: 7px 10px; border-radius: var(--tk-radius-sm); resize: none; }
.foot { display: flex; align-items: center; margin-top: 4px; }
.tk-confirm { gap: 8px; }
.tk-confirm .tk-button { min-width: 72px; }
</style>
