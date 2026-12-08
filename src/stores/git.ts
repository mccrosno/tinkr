// What the title bar and the Changes panel know about the open folder's repository, and
// running what the user asks of it, one thing at a time.

import { prefs } from '../app/preferences'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { openInEditor, openOutsideFile } from '../app/openFile'
import { replyLink } from '../chat/links'
import { conflictBlocks, type Branch, type Change, type Commit, type Stash, type Status } from '../git/parse'
import { Repo, type Keep, type Operation } from '../git/repo'
import { tauriRunner } from '../plugins/programs'
import { joinPath } from '../workspace/fs'
import { useBranchReview } from './branchReview'
import { useChat } from './chat'
import { useEditor } from './editor'
import { useLayout } from './layout'
import { useWorkspace } from './workspace'

export const useGit = defineStore('git', () => {
  const ws = useWorkspace()
  const repo = shallowRef<Repo | null>(null)
  const status = ref<Status | null>(null)
  const branches = ref<Branch[]>([])
  const stashes = ref<Stash[]>([])
  const history = ref<Commit[]>([])
  /** The ids in `history` that are on no remote. */
  const unpushed = ref<string[]>([])
  const operation = ref<Operation | null>(null)
  /** The commit a stopped rebase is replaying. */
  const replaying = ref<string | null>(null)
  const mainBranch = ref<string | null>(null)
  const busy = ref(false)
  const error = ref<string | null>(null)
  const said = ref('')
  /** Where the last reset left from, for Undo. */
  const undo = ref<{ commit: string; keep: Keep; to: string } | null>(null)
  /** The other side of a merge or rebase, when it was started here. */
  const other = ref<string | null>(null)

  const changed = computed(() => (status.value ? status.value.staged.length + status.value.unstaged.length + status.value.conflicts.length : 0))
  const label = computed(() => {
    const s = status.value
    if (!s) return null
    return s.branch ?? (operation.value === 'rebase' ? 'rebasing' : (s.head?.slice(0, 8) ?? null))
  })
  /** What the first and second halves of a conflict are. A rebase replays your commits onto the other branch, so they swap. */
  const sides = computed(() => {
    const mine = status.value?.branch ?? 'yours'
    return operation.value === 'rebase' ? { first: other.value ?? 'the new base', second: 'your commit' } : { first: mine, second: other.value ?? 'incoming' }
  })

  let reading = 0
  let latest: Promise<void> = Promise.resolve()
  /** Resolves once the newest reading is in, even if another began while this one ran. */
  async function refresh() {
    latest = read()
    let waited
    do {
      waited = latest
      await waited
    } while (waited !== latest)
  }
  async function read() {
    const turn = ++reading
    const root = ws.root
    try {
      const found = root ? await Repo.find(tauriRunner, root) : null
      if (turn !== reading) return
      if (!found) {
        repo.value = status.value = operation.value = null
        branches.value = stashes.value = history.value = []
        unpushed.value = []
        return
      }
      const [now, list, saved, log, op, main] = await Promise.all([found.status(), found.branches(), found.stashes(), found.graph(prefs.gitHistoryLimit.get()), found.operation(), found.defaultBranch()])
      const stopped = op === 'rebase' ? ((await found.log('REBASE_HEAD', 1).catch(() => []))[0]?.subject ?? null) : null
      if (turn !== reading) return // a newer reading is on its way
      if (repo.value?.root !== found.root) {
        repo.value = found
        undo.value = error.value = null
        said.value = ''
      }
      status.value = now
      branches.value = list
      stashes.value = saved
      history.value = log.commits
      unpushed.value = log.unpushed
      operation.value = op
      replaying.value = stopped
      mainBranch.value = main
      if (!op) other.value = null
      // A branch review marks committed changes too; those stay while it is open.
      const review = useBranchReview()
      const reviewed = review.open ? review.files : []
      useEditor().keepCompared([...now.staged, ...now.unstaged, ...reviewed].map((c) => fullPath(c.path)))
    } catch (e) {
      if (turn === reading) error.value = String(e instanceof Error ? e.message : e)
    }
  }

  let timer: ReturnType<typeof setTimeout> | undefined
  const soon = () => {
    clearTimeout(timer)
    timer = setTimeout(() => void refresh(), 600)
  }
  let started = false
  /** Begin following the open folder (the title bar calls this once). */
  function start() {
    if (started) return
    started = true
    watch(() => ws.root, () => void refresh(), { immediate: true })
    ws.onFilesChanged(soon)
    watch(() => prefs.gitHistoryLimit.get(), soon)
    window.addEventListener('focus', soon)
    // An agent may have committed or switched through a command the file watcher can't see.
    watch(() => useChat().busy, (working) => working || soon())
  }

  /** Run one thing the user asked for, then look again. True if it worked. */
  async function act(what: (repo: Repo) => Promise<unknown>, done = '') {
    const on = repo.value
    if (!on || busy.value) return false
    busy.value = true
    error.value = null
    said.value = ''
    let worked = false
    const clashing = !!status.value?.conflicts.length
    try {
      await what(on)
      said.value = done
      worked = true
    } catch (e) {
      error.value = String(e instanceof Error ? e.message : e)
    } finally {
      await refresh()
      busy.value = false
    }
    // Stopping on conflicts is a step of a merge or rebase, not a failure to report.
    if (!worked && !clashing && status.value?.conflicts.length) {
      error.value = null
      said.value = 'Stopped on conflicts. Resolve them, or abort.'
    }
    return worked
  }

  async function combine(how: 'merge' | 'rebase', name: string) {
    other.value = name
    useLayout().show('git')
    await act((r) => r[how](name), how === 'merge' ? `Merged ${name}.` : `Rebased onto ${name}.`)
  }

  async function reset(commit: Commit, keep: Keep) {
    const from = status.value?.head
    if (from && (await act((r) => r.reset(commit.id, keep)))) undo.value = { commit: from, keep, to: commit.short }
  }
  async function undoReset() {
    const to = undo.value
    if (to && (await act((r) => r.undoReset(to.commit, to.keep), 'Reset undone.'))) undo.value = null
  }

  /** A repository path as a path on disk. */
  const fullPath = (path: string) => joinPath(repo.value!.root, path)

  async function openFile(path: string) {
    const link = replyLink(fullPath(path), ws.root)
    if (link.kind === 'outside') await openOutsideFile(link.path, null)
    else await openInEditor(fullPath(path), null)
  }

  /** Open a changed file with what changed marked: since the last commit if staged, else since what's staged. */
  async function openChange(change: Change, staged: boolean) {
    if (change.kind === 'D' || !repo.value) return void (said.value = `${change.path} was deleted.`)
    const before = change.kind === 'U' ? '' : await repo.value.textAt(staged ? 'HEAD' : '', change.from ?? change.path)
    useEditor().setCompare(fullPath(change.path), before)
    await openFile(change.path)
  }

  /** Stage a conflicted file, once no markers are left in it. */
  const resolve = (path: string) =>
    act(async (r) => {
      const text = await ws.fs.readText(fullPath(path))
      if (conflictBlocks(text).length) throw new Error(`${path} still has conflict markers. Choose a side in the editor and save it.`)
      await r.stage([path])
    }, `Marked ${path} resolved.`)

  /** Put the question in the message box. Nothing is sent or changed until the user sends it. */
  function askClaude(path: string) {
    const chat = useChat()
    const doing = operation.value ?? 'stash'
    chat.draft = `Help me resolve the ${doing} conflict in ${path}. Explain what each side changed and why they clash, then propose a resolution. Don't commit or continue the ${doing}.`
    useLayout().show('chat')
    chat.focusRequests++
  }

  return {
    repo, status, branches, stashes, history, unpushed, operation, replaying, mainBranch, busy, error, said, undo, other,
    changed, label, sides, refresh, start, act, combine, reset, undoReset, openFile, openChange, resolve, askClaude,
  }
})
