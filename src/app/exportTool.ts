// The agent's export_zip. As with the other changes, the sidecar asks the user in between:
// `checkExport` says what would be saved where (and refuses what can't happen), then
// `runExport` does it. It only ever makes a new file: nothing is written over.

import type { ExportChange } from '@shared/exportTool'
import type { ChatProject } from '../chat/projects'
import { baseName, joinPath, parentOf } from '../workspace/fs'
import { exportChat, exportProject, safeName, type Export, type ExportSource } from './exportZip'
import { findProject } from './projectTool'

export interface ExportToolDeps {
  source: ExportSource
  projects(): ChatProject[]
  /** The asking chat's saved session id, or null if it has none yet. */
  asking: string | null
  /** An open chat the agent named by the id start_chat returned, as a session id. */
  sessionOf(name: string): string | undefined
  downloads(): Promise<string>
  pathInfo(path: string): Promise<{ isDirectory: boolean; isFile: boolean } | null>
  /** Make a new file with these bytes. Throws if something is already there. */
  writeNew(path: string, bytes: Uint8Array): Promise<void>
}

export interface ExportReport {
  text: string
  isError: boolean
}

type Plan = { error: string } | { summary: string; path: string; make(): Promise<Export> }

const isFullPath = (path: string) => /^([a-zA-Z]:[\\/]|\\\\|\/)/.test(path)

/** Where the zip goes: the path asked for, or `<name>.zip` in the folder asked for or Downloads. */
async function destination(asked: string, name: string, deps: ExportToolDeps): Promise<{ path: string } | { error: string }> {
  if (asked && !isFullPath(asked)) return { error: `Give a full path, not "${asked}".` }
  const there = asked ? await deps.pathInfo(asked) : null
  if (asked && !there?.isDirectory) {
    if (!/\.zip$/i.test(asked)) return { error: `${asked} should be a folder that exists, or end in .zip.` }
    if (there) return { error: `${asked} already exists, and an export never replaces a file. Give another name.` }
    if (!(await deps.pathInfo(parentOf(asked)))?.isDirectory) return { error: `There is no folder ${parentOf(asked)}.` }
    return { path: asked }
  }
  const folder = asked || (await deps.downloads())
  const stem = name.replace(/\.zip$/i, '')
  let path = joinPath(folder, `${stem}.zip`)
  for (let n = 2; await deps.pathInfo(path); n++) path = joinPath(folder, `${stem} (${n}).zip`)
  return { path }
}

async function plan(ask: ExportChange, deps: ExportToolDeps): Promise<Plan> {
  const wanted = (ask.project ?? '').trim()
  const chatId = (ask.chatId ?? '').trim()
  if (wanted && chatId) return { error: 'Give `project` or `chat_id`, not both.' }

  let name: string
  let what: string
  let make: () => Promise<Export>
  if (wanted) {
    const all = deps.source
    const found = findProject({ all: deps.projects }, wanted)
    if (typeof found === 'string') return { error: found }
    const project = all.project(found.id)!
    const members = all.members()
    const chats = Object.values(members).filter((id) => id === project.id).length
    name = `${safeName(project.name, 'project')}.zip`
    what = `the project "${project.name}": its About and memories, ${project.files.length} added file${project.files.length === 1 ? '' : 's'} and the full text of its ${chats} chat${chats === 1 ? '' : 's'}`
    make = () => exportProject(project.id, all)
  } else {
    const id = chatId ? (deps.sessionOf(chatId) ?? chatId) : deps.asking
    if (!id) return { error: 'This chat has no saved session yet, so it can’t be exported. Name another with `chat_id`.' }
    const chat = (await deps.source.listChats()).find((c) => c.sessionId === id)
    if (!chat) return { error: 'There is no saved chat with that id. Use chats_search to find one.' }
    name = `${safeName(chat.title)}.zip`
    what = `the chat "${chat.title}": the whole conversation and the pictures and files in it`
    make = () => exportChat(chat.sessionId, deps.source)
  }

  const to = await destination((ask.path ?? '').trim(), name, deps)
  if ('error' in to) return to
  return { summary: `Save ${what}, to a new file:\n\n${to.path}`, path: to.path, make }
}

/** Before the user is asked: what would be saved where, in `text`, or why it can't be. */
export async function checkExport(ask: ExportChange, deps: ExportToolDeps): Promise<ExportReport> {
  const planned = await plan(ask, deps)
  return 'error' in planned ? { text: planned.error, isError: true } : { text: planned.summary, isError: false }
}

/** The user has said yes. */
export async function runExport(ask: ExportChange, deps: ExportToolDeps): Promise<ExportReport> {
  try {
    const planned = await plan(ask, deps)
    if ('error' in planned) return { text: planned.error, isError: true }
    const made = await planned.make()
    await deps.writeNew(planned.path, made.bytes)
    return { text: `${made.report} Saved ${baseName(planned.path)} at ${planned.path}`, isError: false }
  } catch (e) {
    return { text: `Not done: ${e instanceof Error ? e.message : String(e)}`, isError: true }
  }
}
