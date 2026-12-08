// Rewinding a Claude chat with its files. The Rewind button on one of the user's messages asks
// the agent what a file rewind would do (a dry run) and opens a card (`RewindCard.vue`)
// offering "Chat and files" or "Chat only". Putting files back replaces the user's files, so:
// it never happens without that click, not while files it would replace have unsaved editor
// text or another chat works in the same folder, not if the files changed since the card was
// shown (the agent checks), and the replaced files are copied first. The chat itself is
// rewound as before (`chat.branchAt`), only after the files are back. Other agents' chats and
// a message with nothing to put back go straight to the chat rewind.

import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import type { FileRewind } from '../agent/types'
import { rewindPlan, rewoundNote } from '../chat/rewind'
import { samePath } from '../workspace/fs'
import { useChat } from './chat'
import { useEditor } from './editor'
import { usePlugins } from './plugins'
import { useReview } from './review'

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))

interface Asking {
  /** The message's row id in the chat. */
  id: number
  sessionId: string
  messageId: string
  folder: string | null
  /** Where the card goes (below the button). */
  x: number
  y: number
  preview: FileRewind | null
  error: string | null
  working: boolean
}

export const useRewind = defineStore('rewind', () => {
  const chat = useChat()
  const editor = useEditor()
  const review = useReview()
  const asking = ref<Asking | null>(null)

  /** Other chats working in the folder (they could be changing the same files). */
  const othersWorking = (folder: string | null, sessionId: string) =>
    chat.liveChats.filter((c) => {
      if (c.sessionId === sessionId) return false
      const status = chat.liveStatus[c.sessionId]
      if (status !== 'running' && status !== 'waiting') return false
      return folder === null || c.folder === null ? folder === c.folder : samePath(folder, c.folder)
    }).length

  const plan = computed(() => {
    const a = asking.value
    if (!a?.preview) return null
    return rewindPlan(a.preview, {
      folder: a.folder,
      unsaved: editor.tabs.filter((t) => editor.isDirty(t)).map((t) => t.path),
      inReview: review.files.map((f) => f.path),
      otherChatsWorking: othersWorking(a.folder, a.sessionId),
    })
  })

  // The card is about the chat on screen: another chat closes it.
  watch(
    () => chat.currentChat().id,
    () => close(),
  )

  /** The Rewind button on the message with row id `id`. */
  async function start(id: number, anchor?: HTMLElement) {
    const message = chat.messages.find((m) => m.id === id)
    const info = chat.currentChat()
    const provider = chat.agentProvider()
    if (info.agent !== 'claude' || !provider?.rewindFiles || !message?.messageId || !info.sessionId || chat.busy) {
      await chat.branchAt(id, 'rewind')
      return
    }
    const box = anchor?.getBoundingClientRect()
    asking.value = { id, sessionId: info.sessionId, messageId: message.messageId, folder: info.folder, x: box ? box.right - 320 : 40, y: box ? box.bottom + 4 : 40, preview: null, error: null, working: false }
    // The reactive copy: comparing with the plain object would never match.
    const a = asking.value
    let preview: FileRewind
    try {
      preview = await provider.rewindFiles({ sessionId: a.sessionId, messageId: a.messageId, cwd: a.folder ?? undefined, pluginsDir: usePlugins().dir ?? undefined, dryRun: true })
    } catch (e) {
      preview = { canRewind: false, error: `Couldn't check the files: ${errorText(e)}`, files: [] }
    }
    if (asking.value !== a) return // closed meanwhile
    // Nothing to put back: just the chat, as before.
    if (preview.canRewind && !preview.files.length) {
      close()
      await chat.branchAt(id, 'rewind')
      return
    }
    a.preview = preview
  }

  /** Rewind the chat and leave the files as they are. */
  async function chatOnly() {
    const a = asking.value
    if (!a || a.working) return
    close()
    await chat.branchAt(a.id, 'rewind')
  }

  /** Put the files back, then rewind the chat. */
  async function chatAndFiles() {
    const a = asking.value
    const p = plan.value
    const provider = chat.agentProvider()
    if (!a?.preview || !p?.files || p.blocked || a.working || !provider?.rewindFiles || chat.busy) return
    a.working = true
    a.error = null
    let done: FileRewind | null = null
    const went = await chat.branchAt(a.id, 'rewind', async () => {
      let result: FileRewind
      try {
        result = await provider.rewindFiles!({ sessionId: a.sessionId, messageId: a.messageId, cwd: a.folder ?? undefined, pluginsDir: usePlugins().dir ?? undefined, dryRun: false, expect: a.preview!.files.map((f) => ({ path: f.path, state: f.state })) })
      } catch (e) {
        a.error = `Nothing was changed: ${errorText(e)}`
        return false
      }
      if (!result.canRewind) {
        a.error = result.error ?? "The files couldn't be put back."
        // The files changed since the card was shown: show them as they are now.
        if (result.files.length && !result.backupDir) a.preview = { canRewind: true, files: result.files, insertions: result.insertions, deletions: result.deletions }
        return false
      }
      done = result
      // Open tabs without unsaved text reload; the review drops what is now as it was.
      const paths = result.files.map((f) => f.path)
      await editor.onDiskChange(paths)
      await review.onDiskChange(paths)
      return true
    })
    a.working = false
    const result = done as FileRewind | null
    if (!result) {
      // The card stays, saying why; if the chat couldn't go back, the chat says why.
      if (!a.error) close()
      return
    }
    close()
    chat.addLocal(went ? rewoundNote(result) : `${rewoundNote(result)} The chat itself wasn't rewound.`)
  }

  function close() {
    asking.value = null
  }

  return { asking, plan, start, chatOnly, chatAndFiles, close }
})
