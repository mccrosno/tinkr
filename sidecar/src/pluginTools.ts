// What lets Claude write Tinkr plugins: tools of its own (reload_plugin, plugin_status
// and inspect_ui) and a few lines in the system prompt saying where plugins live.
//
// The tools are an in-process MCP server: Claude Code calls them, and the calls arrive
// here in the sidecar. Plugins run in the app's webview, though, so each call is passed
// on to the app (a `pluginRequest` event) and answered with what the app reports.

import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import type { PluginAsk } from '../../shared/protocol'

/** The MCP server's name; Claude Code calls its tools "mcp__tinkr__<tool>". */
const SERVER = 'tinkr'
const TOOL_NAMES = ['reload_plugin', 'plugin_status', 'inspect_ui'] as const

/** The full names of the plugin tools, as permission checks and transcripts see them. */
export const PLUGIN_TOOLS = new Set<string>(TOOL_NAMES.map((name) => `mcp__${SERVER}__${name}`))

export interface PluginReport {
  text: string
  isError: boolean
}

/** Asks the app and waits for its answer. */
export type AskApp = (ask: PluginAsk) => Promise<PluginReport>

const DESCRIPTIONS: Record<(typeof TOOL_NAMES)[number], string> = {
  reload_plugin:
    'Load a Tinkr plugin afresh from its folder and report the result: its state, what it registered, its stylesheets, ' +
    'overlays and slots, and any errors. Call this after writing or changing a plugin, and fix what it reports. For a ' +
    'plugin Tinkr has not seen before, the user is first asked whether to turn it on.',
  plugin_status:
    "Report a Tinkr plugin's state, what it registered, what it has on screen and its recent log messages, without " +
    'reloading it. Use this to see errors that happened while the user was using the plugin.',
  inspect_ui:
    "Look at Tinkr's window as it is now. With nothing set: which named parts are on screen, where they are and what " +
    "state they're in. With `part`: what's inside it (elements, classes and computed styles). With `name`: what that " +
    'plugin has put in the window (its overlays, whether their canvases have drawn anything, frame timing, changed ' +
    'elements, slots and stylesheets). No text from the screen is returned. Use it before styling or measuring something, and to check ' +
    'that a plugin looks as intended.',
}

const nameArg = z.string().describe('The plugin\'s folder name, the same as "name" in its plugin.json')

/** The tools, each passing its call on to `ask`. (Public for tests.) */
export function pluginTools(ask: AskApp) {
  const answer = async (request: PluginAsk) => {
    const report = await ask(request)
    return { content: [{ type: 'text' as const, text: report.text }], isError: report.isError }
  }
  // Always listed, rather than found through tool search: they're part of Tinkr.
  const listed = { alwaysLoad: true }
  return [
    tool('reload_plugin', DESCRIPTIONS.reload_plugin, { name: nameArg }, ({ name }) => answer({ action: 'reload', name }), listed),
    tool('plugin_status', DESCRIPTIONS.plugin_status, { name: nameArg }, ({ name }) => answer({ action: 'status', name }), listed),
    tool(
      'inspect_ui',
      DESCRIPTIONS.inspect_ui,
      {
        part: z.string().optional().describe('A part name from tinkr-parts.md, such as "chat.composer", to look inside it'),
        panel: z.string().optional().describe('A panel id such as "files" or "notes.panel": only the `part` in that panel (without `part`, the panel itself)'),
        name: nameArg.optional(),
      },
      ({ part, panel, name }) => answer({ action: 'inspect', part, panel, name }),
      { ...listed, annotations: { readOnlyHint: true } },
    ),
  ]
}

/** A fresh server for one turn (a server can only be connected once). */
export function pluginToolServer(ask: AskApp): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({ name: SERVER, tools: pluginTools(ask) })
}

/** Added to the system prompt when there's a plugins folder. */
export function pluginPrompt(pluginsDir: string) {
  return `- Tinkr is extended with plugins (panels, commands, buttons, layouts, themes, restyling any part of the window, and drawing or animating over it), each a folder in ${pluginsDir}. When the user asks to add to or change Tinkr itself, write a plugin there: first read CLAUDE.md in that folder (the tinkr-plugin skill and tinkr-api.d.ts have the details), and after writing or changing one, call reload_plugin and fix what it reports. The inspect_ui tool shows what's on screen (without its text): use it to find what to style and to check the result.`
}
