// Answers Claude's calls to Tinkr's tools. For the plugin ones (`reload_plugin`,
// `plugin_status`, `inspect_ui`): reload a plugin if asked, then describe it in text
// Claude can act on - its state, what it registered, what it has on screen and what it
// logged - or describe the window. The ones that manage the app are in app/manage.ts.

import { queryDataTool } from '../app/queryDataTool'
import { cardHelp } from '../chat/blocks/cardHelp'
import { reportTemplate } from '../chat/templates/reload'
import { browserPage, runBrowserTool } from '../app/browserTool'
import { takeRecording, type RecordOptions } from '../app/recording'
import type { ChatRef } from '../layout/chatRecords'
import { takeScreenshot, type Region } from '../app/screenshot'
import { tinkrHelp } from '../app/help'
import { changeSetting, listPlugins, listSettings, setPluginEnabled, type Report } from '../app/manage'
import { changeLayout, checkLayoutChat, listPanels } from '../app/panels'
import { listComponentsTool } from '../app/components'
import { movePointer } from '../app/pointerTool'
import { openFileTool } from '../app/openFileTool'
import { useEditor } from '../stores/editor'
import { useLayout } from '../stores/layout'
import { useWorkspace } from '../stores/workspace'
import { usePlugins, type LogEntry } from '../stores/plugins'
import { useTerminal } from '../stores/terminal'
import type { PluginAsk, PluginToolCheck } from '../agent/types'
import { livePage, type PageView } from '../ui/inspectPage'
import { callPluginTool, cancelPluginTool, checkPluginTool, listPluginTools, toolsOf, type Caller } from './claudeTools'
import { isPluginName, type PluginLoader } from './loader'
import { declaredSettings } from './settingsSchema'
import { perfLines } from './perf'
import { kit } from '../kit'

/** After a reload, how long to wait for errors from code that runs on later (a failed request, a timer). */
const SETTLE_MS = 500
const MAX_LINES = 30
const MAX_LINE = 2000
/** The longest answer about what's on screen. */
const MAX_INSPECTION = 16_000

export type { Report }

const failure = (text: string): Report => ({ text, isError: true })
const badName = (name: string) => failure(`"${name}" can't be a plugin folder name: use letters, digits, "-", "_" and ".", not starting with a dot.`)

const STATES = {
  loading: 'still loading',
  active: 'on',
  error: 'failed to load',
  disabled: 'off (the user turned it off or declined it; leave it off unless they ask for it on)',
  'awaiting-approval': "waiting for the user's OK to run",
  paused: 'off because Tinkr is in safe mode, which keeps plugins off (ask the user to leave safe mode, or to turn just this one on in the Plugins panel)',
  blocked: 'on, but not running because of the plugins it depends on',
} as const

/** "panels: notes.panel; commands: notes.open (ctrl+alt+n)", or "nothing". */
function registered(name: string) {
  const r = usePlugins()
  const mine = <T extends { plugin: string }>(items: Iterable<T>) => [...items].filter((i) => i.plugin === name)
  const manifest = r.record(name)?.manifest
  const parts = [
    ['panels', mine(r.panels.values()).map((p) => p.id)],
    // The "<panel>: open another" command Tinkr adds for each panel is not the plugin's own.
    ['commands', mine(r.commands.values()).filter((c) => !(c.id.endsWith('.another') && r.panels.has(c.id.slice(0, -'.another'.length)))).map((c) => (c.keybinding ? `${c.id} (${c.keybinding})` : c.id))],
    ['actions', mine(r.actions).map((a) => `${a.key} (${a.def.slot})`)],
    ['themes', mine(r.themes).map((t) => t.id)],
    ['layout presets', mine(r.presets).map((p) => p.name)],
    ['file icons', mine(r.fileIcons).length ? ['for the Files tree'] : []],
    ['settings', manifest ? declaredSettings(manifest).settings.map((s) => s.key) : []],
    ['terminal startup', useTerminal().startupSummary(name)],
    ['tools for Claude', toolsOf(name)],
    ['components', kit.registry.all().filter((c) => c.plugin === name).map((c) => c.id)],
  ] as const
  return parts.flatMap(([what, ids]) => (ids.length ? [`${what}: ${ids.join(', ')}`] : [])).join('; ') || 'nothing'
}

function lines(entries: LogEntry[]) {
  const clip = (s: string) => (s.length > MAX_LINE ? s.slice(0, MAX_LINE) + '…' : s)
  const earlier = entries.length - MAX_LINES
  return [...(earlier > 0 ? [`(${earlier} earlier messages left out)`] : []), ...entries.slice(-MAX_LINES).map((l) => `[${l.level}] ${clip(l.text)}`)]
}

export async function reportPlugin(
  loader: PluginLoader | null,
  action: 'reload' | 'status',
  name: string,
  settleMs = SETTLE_MS,
  page: PageView = livePage,
): Promise<Report> {
  const registry = usePlugins()
  if (!loader || !registry.dir) return failure("Tinkr's plugins folder isn't available, so plugins can't be loaded.")
  if (!isPluginName(name)) return badName(name)
  if (registry.record(name)?.builtIn) return failure(`"${name}" is built into Tinkr, so it can't be reloaded or changed. Pick another folder name.`)

  /** Log ids only grow, so this marks where the reload's messages begin. */
  const mark = registry.log.at(-1)?.id ?? 0
  if (action === 'reload') {
    await loader.reload(name)
    await new Promise((r) => setTimeout(r, settleMs))
  }

  const log = registry.log.filter((l) => l.plugin === name && (action === 'status' || l.id > mark))
  const record = registry.record(name)
  if (!record) {
    const missing =
      action === 'reload'
        ? `No plugin was loaded: there's no ${name}/plugin.json in ${registry.dir}.`
        : `Tinkr hasn't loaded a plugin named "${name}". Call reload_plugin to load it from ${registry.dir}.`
    return failure([missing, ...lines(log)].join('\n'))
  }

  const errors = action === 'reload' && log.some((l) => l.level === 'error')
  const onScreen = record.state === 'active' ? page.plugin(name, false) : { lines: [], problem: false }
  const trouble = errors ? ', but it logged errors' : onScreen.problem ? ', but there are problems below' : ''
  const text = [
    `Plugin "${name}": ${STATES[record.state]}${record.state === 'active' ? trouble : ''}`,
    ...(record.error ? [record.state === 'blocked' ? `It ${record.error}.` : `Error: ${record.error}`] : []),
    // "Registered nothing" would read as a failure above a list of what it has on screen.
    ...(record.state === 'active' && !(onScreen.lines.length && registered(name) === 'nothing') ? [`Registered ${registered(name)}`] : []),
    ...onScreen.lines,
    ...perfLines(name),
    log.length ? `\n${action === 'reload' ? 'Logged during this load' : 'Recent log'}:` : '\nNothing logged.',
    ...lines(log),
  ].join('\n')
  return { text, isError: errors || onScreen.problem || record.state !== 'active' }
}

/** What `inspect_ui` answers: a plugin's things on screen, a part's insides, or an overview. */
export function reportInspection({ name, part, panel }: { name?: string; part?: string; panel?: string }, page: PageView = livePage): Report {
  const registry = usePlugins()
  const sections: string[][] = []
  if (name !== undefined) {
    if (!isPluginName(name)) return badName(name)
    const record = registry.record(name)
    if (!record) return failure(`Tinkr hasn't loaded a plugin named "${name}". Call reload_plugin to load it.`)
    const found = page.plugin(name, true).lines
    sections.push([`Plugin "${name}": ${STATES[record.state]}`, ...(found.length ? found : ['It has no stylesheets, overlays or slots in the window.'])])
  }
  // With only a plugin asked about, the rest of the window is left out.
  if (name === undefined || part !== undefined || panel !== undefined) {
    try {
      sections.push(page.window({ part, panel }))
    } catch (e) {
      return failure(e instanceof Error ? e.message : String(e))
    }
  }
  const text = sections.map((s) => s.join('\n')).join('\n\n')
  return { text: text.length > MAX_INSPECTION ? `${text.slice(0, MAX_INSPECTION)}\n… cut off here: ask about a smaller part.` : text, isError: false }
}

/** Take the picture the screenshot tool asked for, and say what it shows. */
async function screenshotReport(panel?: string, region?: Region): Promise<Report> {
  try {
    const shot = await takeScreenshot(panel, region)
    const of = panel ? `the "${panel}" panel` : "Tinkr's window"
    const part = region ? `a region (x ${region.x}, y ${region.y}, ${region.width} x ${region.height}) of ${of}` : of
    return { text: `Took a picture of ${part} (${shot.width} x ${shot.height} pixels).`, isError: false, image: shot.image }
  } catch (e) {
    return failure(`Couldn't take the picture: ${e instanceof Error ? e.message : String(e)}`)
  }
}

/** Make the recording the record tool asked for, and say what it holds. */
async function recordReport(ask: RecordOptions, chat: ChatRef | null): Promise<Report> {
  try {
    const made = await takeRecording({ ...ask, chat })
    const of = ask.panel ? `the "${ask.panel}" panel` : "Tinkr's window"
    const rate = Math.round(made.frames / made.seconds)
    const sound =
      made.sound === 'heard'
        ? ' It has the sound Tinkr played meanwhile.'
        : made.sound === 'silent'
          ? ' It has a sound track, but Tinkr played nothing while it recorded.'
          : ask.format === 'mp4' || ask.format === 'webm'
            ? ask.audio === false
              ? ''
              : " It has no sound: this system can't record it."
            : ' (webp and gif have no sound: use mp4 or webm for that.)'
    return { text: `Recorded ${made.seconds} seconds of ${of} as ${ask.format} (${made.width} x ${made.height} pixels, ${made.frames} frames, about ${rate} a second of the ${ask.fps} asked for; a frame took ${made.grabMs} ms to get and the file ${made.encodeMs} ms to finish).${sound}${rate < ask.fps * 0.8 ? ' It came out slower than asked: a smaller region, a lower fps or a narrower panel makes frames cheaper.' : ''}`, isError: false, recording: made.file, stills: made.stills }
  } catch (e) {
    return failure(`Couldn't record: ${e instanceof Error ? e.message : String(e)}`)
  }
}

/** Whatever one of Tinkr's tools asks for. */
export async function answerPluginTool(loader: PluginLoader | null, ask: PluginAsk, page: PageView = livePage, caller: Caller | null = null): Promise<Report & { check?: PluginToolCheck; page?: string }> {
  switch (ask.action) {
    case 'inspect':
      return reportInspection(ask, page)
    case 'reload':
    case 'status':
      return reportPlugin(loader, ask.action, ask.name, SETTLE_MS, page)
    case 'screenshot':
      return screenshotReport(ask.panel, ask.region)
    case 'record':
      return recordReport(ask, caller && { key: caller.chatId, sessionId: caller.sessionId })
    case 'help':
      return tinkrHelp(ask.topic)
    case 'browserPage':
      return browserPage(ask.ref, caller && { key: caller.chatId, sessionId: caller.sessionId })
    case 'browserOpen':
    case 'browserRead':
    case 'browserConsole':
    case 'browserScreenshot':
    case 'browserClick':
    case 'browserType':
    case 'browserScroll':
    case 'browserJs':
      return runBrowserTool(ask, caller && { key: caller.chatId, sessionId: caller.sessionId })
    case 'reloadCard':
      return reportTemplate(ask.name)
    case 'cardHelp':
      return cardHelp(ask.name)
    case 'queryData':
      // The folder of the chat asking, which may not be the one on screen.
      return queryDataTool(ask.query, caller ? caller.folder : useWorkspace().root, undefined, ask.approved === true)
    case 'listPlugins':
      return listPlugins()
    case 'listPanels':
      return listPanels(caller && { key: caller.chatId, sessionId: caller.sessionId }, ask.chatId)
    case 'checkLayoutChat':
      return checkLayoutChat(ask)
    case 'listComponents':
      return listComponentsTool({ id: ask.id, provider: ask.provider, query: ask.query })
    case 'changeLayout':
      return changeLayout(ask, caller && { key: caller.chatId, sessionId: caller.sessionId })
    case 'movePointer':
      return movePointer(ask)
    case 'openFile':
      return openFileTool(ask, useWorkspace().root, async (path, line) => {
        const opened = !!(await useEditor().open(path, line))
        if (opened) useLayout().show('editor')
        return opened
      })
    case 'listTasks':
    case 'checkTask':
    case 'readTask':
    case 'startChat':
    case 'renameChat':
    case 'checkCommand':
    case 'checkStartChat':
    case 'checkHandOff':
    case 'handOff':
    case 'moveChat':
    case 'checkMessageChat':
    case 'messageChat':
    case 'checkDeleteChat':
    case 'deleteChat':
    case 'listProjects':
    case 'checkProject':
    case 'changeProject':
    case 'listSchedules':
    case 'checkSchedule':
    case 'changeSchedule':
    case 'checkChatChange':
    case 'changeChat':
    case 'checkExport':
    case 'exportZip':
    case 'runCommand':
      // Answered by the chat store, which knows which chat is asking.
      return { text: "This needs the chat that is asking, and wasn't given it.", isError: true }
    case 'listPluginTools':
      return listPluginTools(ask.plugin, caller?.hidden)
    case 'checkPluginTool':
      return checkPluginTool(ask.plugin, ask.tool, ask.input, caller)
    case 'callPluginTool':
      // A sub-agent's call: the tool is told which, by the id `api.tasks` gives it.
      return callPluginTool(ask.plugin, ask.tool, ask.input, ask.revision, ask.callId, caller && ask.agentId ? { ...caller, taskId: `${caller.chatId}/${ask.agentId}` } : caller)
    case 'cancelPluginTool':
      return cancelPluginTool(ask.callId)
    case 'listSettings':
      return listSettings(ask.name)
    case 'changeSetting':
      return changeSetting(ask.key, ask.value, ask.name)
    case 'setPluginEnabled': {
      const failed = await setPluginEnabled(loader, ask.name, ask.enabled)
      if (failed) return failed
      // Off is what was asked for, so it isn't the failure a status report would make it.
      if (!ask.enabled) return { text: `The plugin "${ask.name}" is off.`, isError: false }
      return reportPlugin(loader, 'status', ask.name, SETTLE_MS, page)
    }
  }
}
