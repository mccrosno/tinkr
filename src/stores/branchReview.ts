// "Compare with main" in the Changes panel: the files the branch changes and the user's
// comments on them. Nothing here changes the repository, and nothing is sent by itself.

import { defineStore } from 'pinia'
import { computed, ref, watch } from 'vue'
import { setComment, reviewMessage, withUntracked, type ReviewComment, type ReviewedFile } from '../git/review'
import { isPicturePath } from '../markup/files'
import { joinPath, relativeTo, samePath } from '../workspace/fs'
import { useChat } from './chat'
import { MAX_EDITABLE_BYTES, useEditor } from './editor'
import { useGit } from './git'
import { useLayout } from './layout'
import { useWorkspace } from './workspace'

const PREVIEW_LINES = 400

export const useBranchReview = defineStore('branchReview', () => {
  const git = useGit()
  const ws = useWorkspace()
  const open = ref(false)
  const base = ref<{ name: string; commit: string } | null>(null)
  const files = ref<ReviewedFile[]>([])
  const comments = ref<ReviewComment[]>([])
  const loading = ref(false)
  const note = ref('')
  /** The old text of a deleted file being looked at. */
  const preview = ref<{ path: string; text: string } | null>(null)
  /** Files this review has marked changes in, to unmark them when it ends. */
  const marked = new Set<string>()
  let turn = 0

  /** What the comments belong to: another folder or branch starts afresh. */
  const place = computed(() => `${git.repo?.root ?? ''}\0${git.status?.branch ?? ''}`)
  const full = (path: string) => joinPath(git.repo!.root, path)

  async function load() {
    const repo = git.repo
    if (!repo || !open.value) return
    const mine = ++turn
    loading.value = true
    try {
      const found = await repo.reviewBase()
      const changed = found ? await repo.changedSince(found.commit) : []
      if (mine !== turn) return
      base.value = found
      files.value = found ? withUntracked(changed, git.status?.unstaged ?? []) : []
      note.value = found ? '' : "Couldn't find a main branch to compare with."
    } catch (e) {
      if (mine === turn) note.value = String(e instanceof Error ? e.message : e)
    } finally {
      if (mine === turn) loading.value = false
    }
  }

  function unmark() {
    useEditor().dropCompared([...marked])
    marked.clear()
  }

  async function start() {
    open.value = true
    note.value = ''
    await load()
  }

  function close() {
    open.value = false
    turn++
    loading.value = false
    preview.value = null
    unmark()
  }

  watch(place, () => {
    close()
    base.value = null
    files.value = []
    comments.value = []
  })
  // Files were saved or committed.
  watch(() => git.status, () => void load())

  /** The reviewed file at an absolute path, if the review is open. */
  function fileAt(path: string) {
    if (!open.value || !git.repo) return undefined
    return files.value.find((f) => samePath(full(f.path), path))
  }

  async function openDiff(file: ReviewedFile, line: number | null = null) {
    const repo = git.repo
    const from = base.value
    if (!repo || !from) return
    note.value = ''
    const old = file.from ?? file.path
    if (file.binary && !isPicturePath(file.path)) return void (note.value = `${file.path} is a binary file, so there is no text to compare.`)
    const oldSize = file.kind === 'A' || file.kind === 'U' ? 0 : await repo.sizeAt(from.commit, old)
    if (file.kind === 'D') {
      if (preview.value?.path === file.path) return void (preview.value = null)
      if (oldSize > MAX_EDITABLE_BYTES) return void (note.value = `${file.path} was deleted. It was too large to show.`)
      const lines = (await repo.textAt(from.commit, old)).split('\n')
      const more = lines.length > PREVIEW_LINES ? `\n… ${lines.length - PREVIEW_LINES} more lines` : ''
      preview.value = { path: file.path, text: lines.slice(0, PREVIEW_LINES).join('\n') + more }
      return
    }
    const path = full(file.path)
    const editor = useEditor()
    // The editor says itself that a large file isn't shown; a huge old copy would stall the diff.
    if (!file.binary && oldSize <= MAX_EDITABLE_BYTES) {
      editor.setCompare(path, oldSize ? await repo.textAt(from.commit, old) : '')
      marked.add(path)
    } else if (!file.binary) note.value = `${file.path} was too large before this change, so its changes aren't marked.`
    await git.openFile(file.path)
    if (line) editor.reveal = { path, line }
  }

  const comment = (next: ReviewComment) => (comments.value = setComment(comments.value, next))

  /** Put all the comments in the message box. The user sends it. */
  function putInMessageBox() {
    if (!comments.value.length || !git.repo || !base.value) return
    const chat = useChat()
    const { text, refs } = reviewMessage(comments.value, base.value.name, (p) => relativeTo(ws.root, full(p)), full)
    for (const r of refs) chat.addRef(r)
    chat.draft = [chat.draft.trim(), text].filter(Boolean).join('\n\n')
    comments.value = []
    useLayout().show('chat')
    chat.focusRequests++
  }

  return { open, base, files, comments, loading, note, preview, start, close, load, fileAt, openDiff, comment, putInMessageBox }
})
