// What the user is asked before a plugin runs, and again when it asks for a permission
// they haven't agreed to (a new program included). The list tells the user what a plugin
// means to do; it doesn't hold a plugin to it, since plugins are trusted code.

import type { PluginManifest } from './api'
import { shortHash, type InstalledFrom } from './git'

export interface ApprovalRequest {
  /** Permissions the plugin asks for that the user hasn't agreed to yet ("ui", "run:gh"). */
  permissions: string[]
  /** True if the plugin itself is already allowed (or was just turned on), and only new permissions are in question. */
  again: boolean
  /** Set for a plugin installed from a git repository. */
  source?: InstalledFrom
}

/** The permissions a manifest asks for (plugin.json is written by hand: check what's there). */
export function permissionsOf(manifest: PluginManifest): string[] {
  const permissions: unknown = manifest.permissions
  if (!Array.isArray(permissions)) return []
  return [...new Set(permissions.filter((p): p is string => typeof p === 'string'))]
}

const MEANS: Record<string, string> = {
  'agent:tools': "offer tools to Claude. Claude reads their descriptions and results, and you're asked before one runs",
  browser: "open web pages in the Browser panel, with any address, and see which page it's on",
  capture: "show another window live, one you pick in your system's picker, and read what it shows",
  debug: 'run programs of the open folder under the debugger, set breakpoints, step through them and read the values they hold',
  fs: 'read and write files in the open folder',
  pty: "run commands in Tinkr's terminal",
  'pty:read': 'read everything that appears in your terminals: what programs print, and the commands and anything else shown as you type',
  'pty:startup': 'run a script of its own in every terminal you open, before you type anything, and set environment variables there',
  agent: 'send messages to Claude, in any of your chats, and read the conversation',
  usage: "see your agents' plans (Claude, Codex and the others), how much of their limits you've used, and each open chat's context size, tokens, estimated cost and what fills the context (including the names of its memory files, tools and skills)",
  ui: 'read what is on screen, including its text, draw over Tinkr, and move or restyle its parts',
  projects: 'see your chat projects (their names, folders and which chats are in them, not what they say) and add sections to their overviews',
  'projects:files': "read the files you added to your chat projects, and the files at the top of a project's own folder, including what is written in them",
  'memory:read': "read your saved memory notes (the global ones and the open folder's), including what is written in them. It can't change or delete them",
  tasks: 'see which sub-agents, background commands and plugin tasks are running, with their short titles, in every chat (not what they are asked or say)',
  'tasks:steps': "follow what your sub-agents do and write: each tool call, with a line about it that can hold a command, a file's path or a search, and the start of each thing they say",
  'tasks:stop': 'stop your running sub-agents, background commands and workflows without asking you',
  'tasks:send': "send messages to your running sub-agents, which they read and act on without you being asked. Their chat's permission mode still applies to what they then do",
  skins: 'redraw controls and parts of the window with its own code. Tinkr checks each one and goes back to its own look if it is wrong',
  'skins:prompts': 'also redraw, with its own code, the cards where Claude asks your permission or a question, and the Stop button. Tinkr still checks them and writes their words',
  pointer: "move your mouse pointer inside Tinkr whenever Tinkr is in front, hold it in an area while you drag something of the plugin's, and see how you move the mouse during that drag",
}

/** The permissions in words, one per line, then the programs. */
function describe(permissions: string[]) {
  const programs = permissions.filter((p) => p.startsWith('run:')).map((p) => p.slice(4))
  const lines = permissions.filter((p) => !p.startsWith('run:')).map((p) => {
    if (Object.hasOwn(MEANS, p)) return `• ${MEANS[p]} (${p})`
    // One chat project's notes, named in the permission: the user is told which.
    const project = /^memory:project:([a-z0-9][a-z0-9-]{0,39})$/.exec(p)?.[1]
    return project ? `• read the saved memory notes of the chat project "${project}", including what is written in them (${p})` : `• use "${p}"`
  })
  if (programs.length) {
    lines.push(`• run these programs on your computer, as you and with your saved logins, with any arguments: ${programs.join(', ')}`)
  }
  return lines.join('\n')
}

export function approvalPrompt(manifest: PluginManifest, dir: string, request: ApprovalRequest) {
  const name = manifest.displayName ?? manifest.name
  const asks = request.permissions.length ? describe(request.permissions) : ''
  if (request.again) {
    return {
      title: 'Plugin asks for more',
      message: `The plugin "${name}", in\n${dir}\n\nwants something you haven't approved yet. It asks to:\n${asks}\n\nAllow it? If not, the plugin stays off.`,
      okLabel: 'Allow',
    }
  }
  const { source } = request
  const version = source && (source.refType === 'commit' ? `commit ${shortHash(source.commit)}` : `${source.refType} ${source.ref}, commit ${shortHash(source.commit)}`)
  const found = source
    ? `You're installing the plugin "${name}" from\n${source.url}\n(${version}), into\n${dir}`
    : `Tinkr found a new plugin, "${name}", in\n${dir}`
  return {
    title: source ? 'Install plugin' : 'New plugin',
    message:
      `${found}\n\n` +
      `Plugins run on your computer as trusted code: they can read and change your files, ` +
      `run commands and talk to Claude. Only turn on plugins from people you trust: one from ` +
      `anyone else can do anything you can.${asks ? `\n\nIt asks to:\n${asks}` : ''}\n\nTurn it on?`,
    okLabel: 'Turn on',
  }
}
