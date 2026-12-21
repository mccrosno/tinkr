<script setup lang="ts">
// One row of the chat log drawn by a skin (target view:message, kit/skin/targets/message.ts): the
// skin draws the row's frame from its view-model, and what Vue keeps is teleported into its
// ports: the message's body (the reply's Markdown, a tool line, a card), the chips of a user's
// files and code, the Copy button and plugins' marks under it. Used by ChatView only while a skin
// is chosen for view:message or view:chatlog; Tinkr's own look is still ChatView's own markup.
// The reply's text isn't in the row's view-model, so a token changes MessageBody here and nothing
// in the skin.
import { computed } from 'vue'
import type { BlockPart } from '../chat/blocks/split'
import type { Shown } from '../app/galleryView'
import { parseHelperReplies } from '../chat/helperReply'
import type { MessageVM } from '../kit/skin/targets/message'
import type { LogRow } from '../views/message/input'
import ArtifactCard from './ArtifactCard.vue'
import AttachmentChip from './AttachmentChip.vue'
import CopyButton from './CopyButton.vue'
import GalleryCard from './GalleryCard.vue'
import MemoryLine from './MemoryLine.vue'
import MessageBody from './MessageBody.vue'
import MixedGallery from './MixedGallery.vue'
import PermissionCard from './PermissionCard.vue'
import PluginSlot from './PluginSlot.vue'
import QuestionCard from './QuestionCard.vue'
import RefChip from './RefChip.vue'
import SkinnedView from './SkinnedView'
import SpawnCard from './SpawnCard.vue'
import ToolLine from './ToolLine.vue'

const props = defineProps<{
  row: LogRow
  vm: MessageVM
  /** An assistant row's text, less the cards given to a gallery. */
  replyText: string
  /** The text its Copy button copies, when it has one. */
  copy: string | null
  /** The reply cards a gallery row shows with its own. */
  galleryReplies: BlockPart[] | null
  /** The chat is working: a gallery opens on its newest. */
  live: boolean
  /** A plugin has something for under messages. */
  belowMessages: boolean
}>()

const message = computed(() => (props.row.kind === 'message' ? props.row.message : null))
const helperReplies = computed(() => (message.value?.role === 'user' ? parseHelperReplies(message.value.text) : []))
const cards = computed(() => (props.row.kind === 'gallery' ? props.row.cards.map((c) => c.artifact as Shown) : []))
/** A folded group shows its calls when unfolded, else the one that runs. */
const runningTool = computed(() => (props.row.kind === 'tools' ? props.row.tools.findLast((t) => t.tool?.status === 'running') : undefined))
</script>

<template>
  <SkinnedView target="view:message" :vm="vm">
    <template #default="{ ports }">
      <Teleport :to="ports.attachments">
        <template v-if="message && message.role === 'user' && !helperReplies.length">
          <div v-if="message.attachments" class="refs"><AttachmentChip v-for="(a, i) in message.attachments" :key="i" :file="a" /></div>
          <div v-if="message.refs" class="refs"><RefChip v-for="(r, i) in message.refs" :key="i" :ref-data="r" /></div>
        </template>
      </Teleport>
      <Teleport :to="ports.content">
        <template v-if="row.kind === 'tools'">
          <template v-if="vm.open"><ToolLine v-for="t in row.tools" :key="t.id" :message="t" /></template>
          <ToolLine v-else-if="runningTool" :message="runningTool" />
        </template>
        <template v-else-if="row.kind === 'gallery'">
          <MixedGallery v-if="galleryReplies" :cards="cards" :replies="galleryReplies" :live="live" />
          <GalleryCard v-else :cards="cards" :live="live" />
        </template>
        <template v-else-if="message">
          <template v-if="message.role === 'user'">
            <template v-if="helperReplies.length">
              <details v-for="(reply, i) in helperReplies" :key="i" class="helper-reply" data-tk-part="chat.helperReply">
                <summary>{{ reply.message ? "Message from" : "Reply from" }} the chat <b>{{ reply.title }}</b></summary>
                <MessageBody :text="reply.text" />
              </details>
            </template>
            <MessageBody v-else-if="message.text" :text="message.text" own />
          </template>
          <template v-else-if="message.role === 'assistant'">
            <MessageBody v-if="replyText" :text="replyText" :streaming="vm.streaming" />
          </template>
          <ToolLine v-else-if="vm.kind === 'tool'" :message="message" />
          <template v-else-if="vm.kind === 'permission'">
            <QuestionCard v-if="message.permission?.questions" :request="message.permission" />
            <PermissionCard v-else-if="message.permission" :request="message.permission" />
          </template>
          <SpawnCard v-else-if="vm.kind === 'spawn' && message.spawn" :spawn="message.spawn" />
          <template v-else-if="vm.kind === 'artifact' && message.artifact">
            <MemoryLine v-if="message.artifact.kind === 'memory'" :artifact="message.artifact" />
            <ArtifactCard v-else :artifact="message.artifact" />
          </template>
          <MessageBody v-else-if="vm.kind === 'local' && message.text" :text="message.text" :streaming="false" />
        </template>
      </Teleport>
      <Teleport :to="ports.copy">
        <CopyButton v-if="message && copy && message.role === 'assistant'" :text="copy" label="Copy reply" />
        <CopyButton v-else-if="message && message.role === 'user' && message.text && !helperReplies.length" :text="message.text" label="Copy message" />
      </Teleport>
      <Teleport :to="ports.below">
        <PluginSlot v-if="message && belowMessages && (message.role === 'user' || message.role === 'assistant')" name="chat.belowMessage" :message="{ key: String(message.id), role: message.role }" />
      </Teleport>
    </template>
  </SkinnedView>
</template>

<style scoped>
.helper-reply { padding: 8px 12px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); }
.helper-reply summary { cursor: pointer; color: var(--tk-text-muted); font-size: calc(12.5px * var(--tk-text-scale)); }
</style>
