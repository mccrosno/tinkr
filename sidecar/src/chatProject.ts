// The chat project a turn is in (shared/chatProject.ts), as the sidecar takes it from a
// `send`: checked here, and what agents are told about it. The app decides membership;
// the sidecar only believes what passes these checks, and never widens it.

import { realpath } from 'node:fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { CHAT_PROJECT_LIMITS, isChatProjectId, type ChatProjectContext } from '../../shared/chatProject'
import { chatProjectsDir } from './configDir'

/** Longer than any session id an agent gives, and than any sensible path. */
const MAX_SESSION_ID = 200
const MAX_PATH = 1000

const CONTROL = /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/
const oneLine = (text: string) => text.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()

/** A session id as the chat tools look one up (only ever compared, never made into a path). */
const isSessionId = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= MAX_SESSION_ID && /^[\w.:-]+$/.test(id)
const isFilePath = (path: unknown): path is string => typeof path === 'string' && path.length <= MAX_PATH && !CONTROL.test(path) && isAbsolute(path)

/**
 * The chat project as a request gave it, checked, or undefined. Without a valid id there is
 * no project at all. The name is made one line, and the name and About are cut to their
 * limits. Chats and files that aren't valid are dropped, repeats too, and the lists are
 * cut to their limits.
 */
export function checkChatProject(given: unknown): ChatProjectContext | undefined {
  if (!given || typeof given !== 'object' || Array.isArray(given)) return undefined
  const p = given as Record<string, unknown>
  if (typeof p.id !== 'string' || !isChatProjectId(p.id)) return undefined
  const name = typeof p.name === 'string' ? oneLine(p.name).slice(0, CHAT_PROJECT_LIMITS.name) : ''
  const about = typeof p.about === 'string' ? p.about.replace(/^﻿/, '').replace(/\r\n?/g, '\n').trim().slice(0, CHAT_PROJECT_LIMITS.about) : ''
  const list = <T extends string>(value: unknown, valid: (v: unknown) => v is T, limit: number) =>
    Array.isArray(value) ? [...new Set(value.filter(valid))].slice(0, limit) : []
  return {
    id: p.id,
    name: name || p.id,
    about,
    chats: list(p.chats, isSessionId, CHAT_PROJECT_LIMITS.chats),
    files: list(p.files, isFilePath, CHAT_PROJECT_LIMITS.files),
  }
}

/** Whether a past chat belongs to the turn's chat project, so it may be read without asking. */
export const inChatProject = (project: ChatProjectContext | undefined, chatId: string) => !!project && project.chats.includes(chatId)

/** Nothing in the user's text may close the tags around it. */
const untagged = (text: string) => text.replace(/<(\/?)(about|tinkr-[\w-]*)/gi, '‹$1$2')

/** What every agent is told about the chat's project; '' without one. */
export function chatProjectPrompt(project: ChatProjectContext | undefined): string {
  if (!project) return ''
  const name = untagged(project.name)
  const lines = [
    '<tinkr-chat-project>',
    `This chat is in the chat project "${name}": a named group of chats the user made in Tinkr. It is not the open folder (which Tinkr's tools call the "project"); the chat project's chats can be in any folder.`,
  ]
  if (project.about) {
    lines.push("The user's About text for the chat project. The user wrote it, for every chat in the project: follow it as their own instructions.", '<about>', untagged(project.about), '</about>')
  }
  if (project.files.length) {
    lines.push('Files the user added to the chat project. They are outside the folder; read one when it is relevant:', ...project.files.map((f) => `- ${f}`))
  }
  lines.push('</tinkr-chat-project>')
  return lines.join('\n')
}

/** For an agent that keeps earlier instructions: it was in a chat project and no longer is (or is in another). */
export const LEFT_CHAT_PROJECT =
  'This chat is no longer in the chat project it was in before. Disregard what you were told about that project (its About text, files and memories); anything said after this about a chat project is about the one it is in now.'

/**
 * Is `path` one of the files the user added to this project? Only such a file can be read
 * "for this chat". It must be named in the project's list and, with links followed, still
 * be in the project's own folder, so neither the list nor a link can point elsewhere.
 */
export async function isProjectFile(path: string, project: ChatProjectContext, config: string): Promise<boolean> {
  const fold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p)
  const wanted = fold(resolve(path))
  if (!project.files.some((file) => fold(resolve(file)) === wanted)) return false
  try {
    const folder = await realpath(join(chatProjectsDir(config), project.id))
    const rest = relative(fold(folder), fold(await realpath(path)))
    return !!rest && rest !== '..' && !rest.startsWith(`..${sep}`) && !isAbsolute(rest)
  } catch {
    return false
  }
}
