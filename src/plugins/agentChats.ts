// The parts of `api.agent` about tool calls and open chats, and what `api.app` shares with
// them. host.ts adds the permission check. Nothing is watched until a plugin subscribes.

import { effect, stop, watch } from 'vue'
import { chatEntries, chatListings, agentTodos, entriesSignature, toolSummary, type OpenChat } from '../chat/pluginView'
import { useChat } from '../stores/chat'
import { changedLines } from '../stores/review'
import { useWorkspace } from '../stores/workspace'
import type { AgentApi, AgentTodo, ChatListing, Disposable, FileEdit, ToolRun } from './api'

/** One tool call starting or ending, in any chat. Returns what ends the subscription. */
export function onToolRun(listener: (run: ToolRun & { summary: string }) => void): () => void {
  const chat = useChat()
  const tell = (turnId: string, tool: { id: string; name: string; summary: string }, status: ToolRun['status']) => {
    const from = chat.turnChat(turnId)
    if (!from) return
    listener({ ...from, turnId, toolUseId: tool.id, name: tool.name, summary: toolSummary(tool.name, tool.summary), status, onScreen: chat.isTurnOnScreen(turnId) })
  }
  // The chat hears its listeners before it acts on an event, so a call that is ending is
  // still "running" here.
  const finish = (turnId: string) => chat.runningTools(turnId).forEach((tool) => tell(turnId, tool, 'done'))
  return chat.onAgentEvent((e) => {
    if (e.type === 'toolUse') tell(e.turnId, { id: e.toolUseId, name: e.name, summary: e.summary }, 'running')
    else if (e.type === 'toolResult') {
      const tool = chat.runningTool(e.turnId, e.toolUseId)
      if (tool) tell(e.turnId, tool, e.isError ? 'error' : 'done')
    }
    // Calls cut off with the turn end as the chat shows them.
    else if (e.type === 'turnFinished') finish(e.turnId)
    else if (e.type === 'disconnected') chat.runningTurns().forEach(finish)
  })
}

/**
 * `onToolRun`, and when a call that ends changed files, which lines (`edits`). The file is
 * read once the sidecar says the edit is done, so the end is told after that read.
 */
export function onToolRunWithEdits(listener: (run: ToolRun & { summary: string; edits?: FileEdit[] }) => void): () => void {
  const chat = useChat()
  const before = new Map<string, string | null>() // toolUseId + path -> the text before
  const reads = new Map<string, Promise<FileEdit[]>[]>() // toolUseId -> its file reads
  const stopFiles = chat.onAgentEvent((e) => {
    if (e.type === 'fileWillChange') before.set(`${e.toolUseId}\n${e.path}`, e.before)
    else if (e.type === 'fileChanged') {
      const key = `${e.toolUseId}\n${e.path}`
      if (!before.has(key)) return
      const was = before.get(key)!
      before.delete(key)
      const read = useWorkspace()
        .fs.readText(e.path)
        .catch(() => null)
        .then((now) => (now === was ? [] : was === null || now === null ? [{ path: e.path, startLine: 1, endLine: Math.max(1, (now ?? was ?? '').split('\n').length) }] : changedLines(was, now).map((r) => ({ path: e.path, ...r }))))
      reads.set(e.toolUseId, [...(reads.get(e.toolUseId) ?? []), read])
    }
  })
  const stopRuns = onToolRun((run) => {
    const pending = run.status === 'running' ? undefined : reads.get(run.toolUseId)
    reads.delete(run.toolUseId)
    if (!pending) return listener(run)
    void Promise.all(pending).then((all) => {
      const edits = all.flat()
      listener(edits.length ? { ...run, edits } : run)
    })
  })
  return () => {
    stopFiles()
    stopRuns()
  }
}

/**
 * Call `changed` after what `read` reads has changed, at most once every `ms`. `read` runs
 * no more often than that either, however many changes there are.
 */
export function watchThrottled<T>(read: () => T, changed: (value: T) => void, ms: number): () => void {
  let value: T
  let timer: ReturnType<typeof setTimeout> | undefined
  let last = -Infinity
  const runner = effect(() => (value = read()), {
    scheduler: () => {
      // Never at once: whatever is changing finishes first.
      timer ??= setTimeout(() => {
        timer = undefined
        last = Date.now()
        runner()
        changed(value)
      }, Math.max(0, last + ms - Date.now()))
    },
  })
  return () => {
    clearTimeout(timer)
    stop(runner)
  }
}

/** The keys whose value is new or different. */
function changedKeys(before: Map<string, string>, after: Map<string, string>) {
  return [...after].flatMap(([key, value]) => ((before.get(key) ?? '') === value ? [] : [key]))
}

function openChatList(): OpenChat[] {
  return useChat()
    .openChats()
    .map(({ conv, agent, title, onScreen }) => {
      const waiting = conv.messages.some((m) => m.permission?.state === 'pending')
      return {
        id: conv.key,
        sessionId: conv.sessionId,
        title: title(),
        folder: conv.folder,
        agent,
        status: waiting ? 'waiting' : conv.activeTurnId ? 'running' : conv.unseen ? 'unseen' : 'idle',
        onScreen,
        empty: !conv.messages.length && !conv.activeTurnId,
      }
    })
}

const listChats = (): ChatListing[] => {
  const chat = useChat()
  return chatListings([...chat.chats, ...chat.projectChats], openChatList())
}

const messageSignatures = () => new Map(useChat().openChats().map(({ conv }) => [conv.key, entriesSignature(conv.messages)]))
const todoSignatures = () =>
  new Map(useChat().openChats().map(({ conv }) => [conv.key, conv.todos.length ? JSON.stringify(agentTodos(conv.todos)) : '']))

async function openSavedChat(sessionId: string, mayOpen: ChatScope['mayOpen']) {
  const found = listChats().find((c) => c.sessionId === sessionId)
  if (!found) throw new Error(`api.agent.openChat: there's no chat "${String(sessionId)}"`)
  const chat = useChat()
  if (!chat.isHere(found.folder)) {
    if (!(await mayOpen(found.folder, sessionId))) return
    // Imported when used: both reach back into the plugin host.
    return (await import('../app/workspace')).openChatIn(found.folder, sessionId)
  }
  await chat.reveal(sessionId)
}

/** Scroll the chat on screen to a message. */
function revealMessage(key: string) {
  if (typeof document === 'undefined' || !chatEntries(useChat().messages).some((e) => e.key === key)) return false
  // `key` is one of ours (digits), so it can go in a selector.
  const row = document.querySelector(`[data-tk-part~="chat.message"][data-tk-key="${key}"]`)
  if (!row?.getClientRects().length) return false // folded away, or the chat isn't on screen
  row.scrollIntoView({ block: 'center' })
  return true
}

/** What host.ts lends, as it does to the rest of the plugin's API. */
export interface ChatScope {
  listen(subscribe: () => () => void): Disposable
  guard<A extends unknown[]>(what: string, fn: (...args: A) => unknown): (...args: A) => void
  /** May this plugin switch to `folder` to show a chat? Asks the user. */
  mayOpen(folder: string | null, sessionId: string): Promise<boolean>
}

export function agentChats({ listen, guard, mayOpen }: ChatScope) {
  return {
    onDidRunTool(listener: Parameters<AgentApi['onDidRunTool']>[0]) {
      const tell = guard('an agent.onDidRunTool listener', listener)
      return listen(() => onToolRunWithEdits(tell))
    },
    chats: listChats,
    onDidChangeChats(listener: (chats: ChatListing[]) => void) {
      const tell = guard('an agent.onDidChangeChats listener', listener)
      return listen(() => watch(() => JSON.stringify(listChats()), () => tell(listChats())))
    },
    openChat: (sessionId: string) => openSavedChat(sessionId, mayOpen),
    messages: (chatId?: string) => chatEntries(useChat().openChatBy(chatId)?.messages ?? []),
    onDidChangeMessages(listener: (chatId: string) => void) {
      const tell = guard('an agent.onDidChangeMessages listener', listener)
      return listen(() => {
        let before = messageSignatures()
        return watchThrottled(
          messageSignatures,
          (after) => {
            const changed = changedKeys(before, after)
            before = after
            changed.forEach((key) => tell(key))
          },
          250,
        )
      })
    },
    revealMessage,
    todos: (chatId?: string) => agentTodos(useChat().openChatBy(chatId)?.todos ?? []),
    onDidChangeTodos(listener: (chatId: string, todos: AgentTodo[]) => void) {
      const tell = guard('an agent.onDidChangeTodos listener', listener)
      return listen(() => {
        let before = todoSignatures()
        return watch(
          // As text, so the watcher only fires for a real change.
          () => JSON.stringify([...todoSignatures()]),
          () => {
            const after = todoSignatures()
            const changed = changedKeys(before, after)
            before = after
            changed.forEach((key) => tell(key, agentTodos(useChat().openChatBy(key)?.todos ?? [])))
          },
        )
      })
    },
  }
}
