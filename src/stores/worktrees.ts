// Chats in their own git worktree: the "This folder / New worktree" choice under the
// message box of a new chat, making worktrees (for that and for the start-chat card), and
// removing them from a chat's ⋯ menu. The git commands are in git/worktree.ts, the record
// of what Tinkr made in app/worktreeRecords.ts.
//
// Where a new worktree goes: a folder beside the open one, named `<repo>-<slug>`, on a new
// branch `tinkr/<slug>`, both from the chat's first message (or its title, from the card).
// It starts from the branch checked out in the open folder, as last committed: that is what
// the user is looking at. Uncommitted changes stay where they are.

import { invoke } from '@tauri-apps/api/core'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { isInside, recordFor, worktreeRecords, type WorktreeRecord } from '../app/worktreeRecords'
import {
  addWorktree,
  branchExists,
  commitsOnlyOn,
  currentBase,
  deleteMergedBranch,
  freeNames,
  listWorktrees,
  pruneWorktrees,
  removeWorktree,
  slugFrom,
  topLevel,
  worktreeNames,
  worktreeState,
} from '../git/worktree'
import { tauriRunner, type ProgramRunner } from '../plugins/programs'
import { baseName, joinPath, parentOf, samePath } from '../workspace/fs'
import { useChat, type MadeWorktree } from './chat'
import { useTerminal } from './terminal'
import { useWorkspace } from './workspace'

/** Where a worktree of the open folder would go. */
export interface WorktreeOffer {
  source: string
  /** The name new folders start with: the main worktree's folder name. */
  repoName: string
  /** The folder new worktrees go in: the one holding `source`. */
  parent: string
  base: { ref: string; label: string }
}

/** What removing a worktree would do, worked out just before asking. */
export interface RemovalPlan {
  record: WorktreeRecord
  /** The folder is already gone: only Tinkr's and git's records of it are left. */
  gone: boolean
  /** Files git ignores in it, which removing deletes. */
  ignored: string[]
  /** Commits on its branch and no other branch or remote (it is kept if any); null when the branch is gone. */
  branchOnly: number | null
  /** Where git is run from: the main worktree, never the one being removed. */
  main: string
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e))
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`

/** A list cut to `max` names, "and N more" after. */
export function someOf(items: string[], max = 8) {
  const shown = items.slice(0, max).join(', ')
  return items.length > max ? `${shown} and ${items.length - max} more` : shown
}

/** The question before removing: what is lost for good (listed) and what happens to the branch. Pure. */
export function describeRemoval(plan: RemovalPlan): { title: string; text: string; items: string[] } {
  const { record, gone, ignored, branchOnly } = plan
  const lines: string[] = []
  const items = gone ? [] : ignored.length > 8 ? [...ignored.slice(0, 8), `and ${ignored.length - 8} more`] : ignored
  if (gone) lines.push('Its folder is already gone.')
  else lines.push(ignored.length ? 'These ignored files are deleted for good.' : 'Nothing uncommitted or ignored is in it.')
  if (branchOnly === 0) lines.push(`Branch ${record.branch} is deleted too.`)
  else if (branchOnly) lines.push(`Branch ${record.branch} is kept (${plural(branchOnly, 'commit')} only on it).`)
  lines.push("Its chats can't be continued.")
  return { title: `Remove “${baseName(record.path)}”?`, text: lines.join('\n'), items }
}

export const useWorktrees = defineStore('worktrees', () => {
  const ws = useWorkspace()
  const chat = useChat()
  const run = shallowRef<ProgramRunner>(tauriRunner)
  let folderExists = (path: string) => invoke<boolean>('folder_exists', { path })
  let setup = async (source: string, folder: string, name: string) => {
    const { runSetup } = await import('../app/runCommands')
    await runSetup(source, folder, name)
  }
  let forgetCommands = async (folder: string) => (await import('../app/runCommands')).unshareCommands(folder)

  /** Tests: their own git runner, folder check and Setup. */
  function configure(deps: { run?: ProgramRunner; folderExists?: (path: string) => Promise<boolean>; setup?: typeof setup; forgetCommands?: typeof forgetCommands }) {
    if (deps.run) run.value = deps.run
    if (deps.folderExists) folderExists = deps.folderExists
    if (deps.setup) setup = deps.setup
    if (deps.forgetCommands) forgetCommands = deps.forgetCommands
  }

  /** Where a worktree of `source` would go; null if it can't have one (not a repository's top folder, or no commit yet). */
  async function offerFor(source: string): Promise<WorktreeOffer | null> {
    if (!(await topLevel(run.value, source))) return null
    const base = await currentBase(run.value, source)
    if (!base) return null
    const main = (await listWorktrees(run.value, source).catch(() => []))[0]
    const repoName = main && !main.bare ? baseName(main.path) : baseName(source)
    return { source, repoName, parent: parentOf(source), base }
  }

  /** For the open folder; null while it's being read or it can't have one. */
  const offer = ref<WorktreeOffer | null>(null)
  let reading = 0
  async function refreshOffer() {
    const mine = ++reading
    const root = ws.root
    const found = root ? await offerFor(root).catch(() => null) : null
    if (mine === reading) offer.value = found
  }
  watch(() => ws.root, () => void refreshOffer(), { immediate: true })

  /** The user picked "New worktree" for the new chat on screen. Forgotten when another chat is shown. */
  const wanted = ref(false)
  watch(() => chat.currentChat().id, () => (wanted.value = false))
  const creating = ref(false)
  const error = ref('')
  function choose(worktree: boolean) {
    wanted.value = worktree
    error.value = ''
  }

  /** Is a new worktree on offer for the chat on screen (a new chat in a repository's top folder)? */
  const offered = computed(() => !!offer.value && !!ws.root && samePath(offer.value.source, ws.root) && !chat.sessionId && !chat.messages.length && !chat.busy)
  /** Sending now makes a worktree first. */
  const wantedNow = computed(() => wanted.value && offered.value)

  /** Where a worktree for a chat starting with `text` would go (before a number is added to keep it unique). */
  function preview(text: string) {
    const o = offer.value
    if (!o) return null
    const names = worktreeNames(o.repoName, slugFrom(text))
    return { folder: joinPath(o.parent, names.folderName), folderName: names.folderName, branch: names.branch, base: o.base.label }
  }

  /** Make a worktree of `source` named after `text`, and record it. */
  async function makeWorktree(source: string, text: string): Promise<MadeWorktree & { base: string }> {
    const o = await offerFor(source)
    if (!o) throw new Error(`${baseName(source)} isn't the top folder of a git repository with a commit`)
    const listed = await listWorktrees(run.value, source)
    const names = await freeNames(o.repoName, slugFrom(text), async ({ folderName, branch }) => {
      const folder = joinPath(o.parent, folderName)
      return listed.some((w) => samePath(w.path, folder)) || (await folderExists(folder)) || (await branchExists(run.value, source, branch))
    })
    const folder = joinPath(o.parent, names.folderName)
    await addWorktree(run.value, source, folder, names.branch, o.base.ref)
    worktreeRecords.add({ path: folder, source, branch: names.branch, base: o.base.label, created: Date.now() })
    return { folder, branch: names.branch, base: o.base.label }
  }

  /**
   * For a chat started from the card, which runs behind the one on screen: make the
   * worktree and run the project's Setup there, in a terminal named after the folder.
   * That terminal stays open when the user opens the worktree (see `openFolder`).
   */
  async function makeForChat(source: string, name: string): Promise<MadeWorktree> {
    const made = await makeWorktree(source, name)
    void setup(source, made.folder, `Setup: ${baseName(made.folder)}`).catch((e: unknown) => (error.value = `The Setup command couldn't be run: ${errorText(e)}`))
    return made
  }

  /**
   * Send the new chat's first message in a new worktree: ask about leaving the folder
   * (unsaved files, terminals) first, make the worktree, open it, carry the chat's picks
   * over, run Setup there, and send. Opening a folder closes the old folder's terminals,
   * so Setup is started after it. True if the message was sent (the box can be emptied).
   */
  async function startInNewWorktree(): Promise<boolean> {
    const source = ws.root
    if (!source || creating.value || !wantedNow.value) return false
    const text = chat.draft
    const { confirmLeave, openFolder } = await import('../app/workspace')
    if (!(await confirmLeave())) return false
    creating.value = true
    error.value = ''
    const choices = chat.draftChoices()
    try {
      const made = await makeWorktree(source, text)
      await openFolder(made.folder, { showFiles: false, confirmed: true })
      const root = ws.root
      if (!root || !samePath(root, made.folder)) throw new Error(`it was made at ${made.folder}, but couldn't be opened${ws.error ? `: ${ws.error}` : ''}`)
      await chat.setProject(root)
      chat.applyDraftChoices(choices)
      void setup(source, root, 'Setup').catch((e: unknown) => (error.value = `The Setup command couldn't be run: ${errorText(e)}`))
      return await chat.send(text)
    } catch (e) {
      error.value = `No worktree: ${errorText(e)}`
      return false
    } finally {
      creating.value = false
    }
  }

  /**
   * Check everything before removing the worktree at `path`, and say what removing would
   * do. Throws with the reason when it must not be removed.
   */
  async function planRemoval(path: string): Promise<RemovalPlan> {
    const record = recordFor(path)
    if (!record) throw new Error("Tinkr didn't make this worktree, so it won't remove it.")
    if (ws.root && isInside(ws.root, record.path)) throw new Error(`It's the folder open now. Open ${baseName(record.source)} (or another folder) first.`)
    if (chat.busyIn(record.path)) throw new Error('A chat is still working in it. Stop it first.')
    const terminal = useTerminal()
    if (terminal.tabs.some((t) => terminal.isRunning(t.key) && isInside(t.cwd, record.path))) throw new Error('A terminal is open in it. Close it first.')
    if (!(await folderExists(record.path))) return { record, gone: true, ignored: [], branchOnly: null, main: record.source }
    const top = await topLevel(run.value, record.path)
    // The name must match too, so a folder swapped for a link to another worktree is refused.
    if (!top || baseName(top).toLowerCase() !== baseName(record.path).toLowerCase()) throw new Error("Its folder isn't a git worktree any more, so Tinkr won't touch it.")
    const list = await listWorktrees(run.value, record.path)
    // Both spellings here are git's own.
    const at = list.findIndex((w) => samePath(w.path, top))
    // The first entry is the main worktree, which is never removed.
    if (at <= 0) throw new Error("Git doesn't list it as a worktree of its own, so Tinkr won't touch it.")
    if (list[at]!.locked) throw new Error('It is locked (git worktree lock). Unlock it first.')
    const main = list[0]!.path
    const state = await worktreeState(run.value, record.path)
    if (state.operation) throw new Error(`A ${state.operation} is stopped half way in it. Finish or abort it first.`)
    if (state.changes.length) {
      throw new Error(`It has ${plural(state.changes.length, 'uncommitted or untracked file')} (${someOf(state.changes, 3)}). Commit, stash or delete them first.`)
    }
    const branchOnly = (await branchExists(run.value, main, record.branch)) ? await commitsOnlyOn(run.value, main, record.branch) : null
    return { record, gone: false, ignored: state.ignored, branchOnly, main }
  }

  /**
   * Remove a worktree the user agreed to remove with `plan`. Every check is made again, and
   * if git now ignores files the user wasn't told about, nothing is removed. Returns what
   * was done; throws if nothing was.
   */
  async function remove(plan: RemovalPlan): Promise<string> {
    const now = await planRemoval(plan.record.path)
    const { record } = now
    const name = baseName(record.path)
    if (now.gone) {
      if (await folderExists(record.source)) await pruneWorktrees(run.value, record.source).catch(() => {})
      worktreeRecords.remove(record.path)
      await forgetCommands(record.path)
      await chat.refreshChats()
      return `Forgot the worktree ${name}: its folder was already gone.`
    }
    const unseen = now.ignored.filter((p) => !plan.ignored.includes(p))
    if (unseen.length) throw new Error(`New ignored files appeared since you were asked (${someOf(unseen, 3)}). Nothing was removed; try again.`)
    await removeWorktree(run.value, now.main, record.path)
    worktreeRecords.remove(record.path)
    await forgetCommands(record.path)
    let branch = ''
    if (now.branchOnly === 0) {
      branch = (await deleteMergedBranch(run.value, now.main, record.branch)) ? ` Branch ${record.branch} was deleted.` : ` Branch ${record.branch} was kept: git says it isn't merged.`
    } else if (now.branchOnly) branch = ` Branch ${record.branch} was kept.`
    await chat.refreshChats()
    return `Removed the worktree ${name}.${branch}`
  }

  return { configure, offer, offerFor, refreshOffer, wanted, choose, creating, error, offered, wantedNow, preview, makeWorktree, makeForChat, startInNewWorktree, planRemoval, remove }
})
