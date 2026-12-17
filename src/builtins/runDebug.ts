// Running and debugging the file in front. A built-in plugin written against the public `TinkrApi` (commands, buttons in the `editor.toolbar` slot,
// breakpoint marks in the margin, hover values), so a plugin can add a sibling of any of it: another way to run a file, a profiler button, an adapter.

import { watch } from 'vue'
import { canRunFile, runFile } from '../app/runFile'
import { debuggableEndings, adapterFor, fileEnding } from '../debug/adapters'
import { UI_ICONS, PANEL_ICONS } from './icons'
import type { DecorationHandle, LineDecoration, TinkrApi } from '../plugins/api'
import type { BuiltInPlugin } from '../plugins/loader'
import { useDebug } from '../stores/debug'
import { useDebugAdapters } from '../stores/debugAdapters'
import { useEditor } from '../stores/editor'
import { useWorkspace } from '../stores/workspace'
import { samePath } from '../workspace/fs'
import { vueMount } from './vueMount'
import DebugConsole from '../components/DebugConsole.vue'
import DebugPanel from '../components/DebugPanel.vue'

/** The file in front, if it is a real file this could be about. */
function frontFile(): string | null {
  const editor = useEditor()
  const tab = editor.active
  return tab && !tab.untitled && !tab.preview && !tab.unsupported ? tab.path : null
}

export const runDebug: BuiltInPlugin = {
  manifest: { name: 'run-debug', displayName: 'Run and debug', version: 'built-in' },
  activate(api: TinkrApi) {
    const debug = useDebug()
    const adapters = useDebugAdapters()
    const fail = (title: string, e: unknown) => void api.alerts.fire({ toast: true, icon: 'error', title, text: e instanceof Error ? e.message : String(e), timer: 0, confirmButton: 'OK' })
    const attempt = (title: string, job: () => unknown) => {
      void (async () => {
        try {
          await job()
        } catch (e) {
          fail(title, e)
        }
      })()
    }
    const live = () => debug.state !== 'idle'
    const stopped = () => debug.state === 'stopped'
    const debuggable = () => {
      const path = frontFile()
      return !!path && !!adapterFor(adapters.adapters, path)
    }

    // --- running ------------------------------------------------------------------------------------------------------
    async function run() {
      const path = frontFile()
      if (!path) return void api.notifications.info('Open a file to run it.')
      try {
        await runFile(path, useWorkspace().root)
      } catch (e) {
        fail("Couldn't run the file", e)
      }
    }
    api.commands.register({ id: 'run.file', title: 'Run the file in front', keybinding: 'Ctrl+F5', run })
    api.actions.register({
      id: 'run.file',
      slot: 'editor.toolbar',
      title: 'Run file',
      tooltip: 'Run the file in a terminal',
      icon: UI_ICONS.play,
      order: 10,
      isVisible: () => {
        const path = frontFile()
        return !!path && canRunFile(path) && !live()
      },
      run,
    })

    // --- debugging: commands, keys and the buttons ----------------------------------------------------------------------
    /** F5: starts the file in front, or carries on when stopped. */
    function startOrContinue() {
      if (stopped()) return attempt("Couldn't continue", () => debug.continue())
      if (live()) return
      const path = frontFile()
      if (!path) return void api.notifications.info('Open a file to debug it.')
      attempt("Couldn't start the debugger", async () => {
        api.layout.show('debug')
        api.layout.show('debug-console')
        await debug.start(path)
      })
    }
    const command = (id: string, title: string, keybinding: string | undefined, job: () => unknown, when: () => boolean = () => true) =>
      api.commands.register({ id, title, ...(keybinding ? { keybinding } : {}), run: () => (when() ? attempt(title, job) : undefined) })

    api.commands.register({ id: 'debug.start', title: 'Debug: Start debugging, or continue', keybinding: 'F5', run: startOrContinue })
    command('debug.stop', 'Debug: Stop', 'Shift+F5', () => debug.stop(), live)
    command('debug.restart', 'Debug: Restart', 'Ctrl+Shift+F5', () => debug.restart(), live)
    command('debug.continue', 'Debug: Continue', undefined, () => debug.continue(), stopped)
    command('debug.pause', 'Debug: Pause', undefined, () => debug.pause(), () => debug.state === 'running')
    command('debug.stepOver', 'Debug: Step over', 'F10', () => debug.stepOver(), stopped)
    command('debug.stepIn', 'Debug: Step into', 'F11', () => debug.stepIn(), stopped)
    command('debug.stepOut', 'Debug: Step out', 'Shift+F11', () => debug.stepOut(), stopped)
    api.commands.register({
      id: 'debug.toggleBreakpoint',
      title: 'Debug: Toggle breakpoint on this line',
      keybinding: 'F9',
      run: () => {
        const at = api.editor.cursor()
        if (at) debug.toggleBreakpoint(at.path, at.line)
      },
    })
    api.commands.register({ id: 'debug.removeAllBreakpoints', title: 'Debug: Remove all breakpoints', run: () => debug.clearBreakpoints() })
    api.commands.register({ id: 'debug.disableAllBreakpoints', title: 'Debug: Turn all breakpoints off', run: () => debug.setAllEnabled(false) })
    api.commands.register({ id: 'debug.enableAllBreakpoints', title: 'Debug: Turn all breakpoints on', run: () => debug.setAllEnabled(true) })
    api.commands.register({ id: 'view.debug', title: 'View: Run and Debug', keybinding: 'Ctrl+Shift+D', run: () => api.layout.show('debug') })
    api.commands.register({ id: 'view.debugConsole', title: 'View: Debug console', run: () => api.layout.show('debug-console') })

    const button = (id: string, title: string, tooltip: string, icon: string, order: number, run: () => void, visible: () => boolean) =>
      api.actions.register({ id, slot: 'editor.toolbar', title, tooltip, icon, order, isVisible: visible, run })
    button('debug.start', 'Debug', 'Debug the file in front (F5)', PANEL_ICONS.debug, 20, startOrContinue, () => !live() && debuggable())
    button('debug.continue', 'Continue', 'Continue (F5)', UI_ICONS.play, 20, () => attempt("Couldn't continue", () => debug.continue()), stopped)
    button('debug.pause', 'Pause', 'Pause the program', UI_ICONS.pause, 20, () => attempt("Couldn't pause", () => debug.pause()), () => debug.state === 'running')
    button('debug.stepOver', 'Step over', 'Step over (F10)', UI_ICONS.stepOver, 21, () => attempt("Couldn't step", () => debug.stepOver()), stopped)
    button('debug.stepIn', 'Step into', 'Step into (F11)', UI_ICONS.stepInto, 22, () => attempt("Couldn't step", () => debug.stepIn()), stopped)
    button('debug.stepOut', 'Step out', 'Step out (Shift+F11)', UI_ICONS.stepOut, 23, () => attempt("Couldn't step", () => debug.stepOut()), stopped)
    button('debug.restart', 'Restart', 'Restart (Ctrl+Shift+F5)', UI_ICONS.refresh, 24, () => attempt("Couldn't restart", () => debug.restart()), live)
    button('debug.stop', 'Stop debugging', 'Stop (Shift+F5)', UI_ICONS.stopSquare, 25, () => attempt("Couldn't stop", () => debug.stop()), live)

    // --- the panels -----------------------------------------------------------------------------------------------------
    api.panels.register({ id: 'debug', title: 'Run and Debug', location: 'left', icon: PANEL_ICONS.debug, badge: () => debug.state === 'stopped', mount: vueMount(DebugPanel) })
    api.panels.register({ id: 'debug-console', title: 'Debug console', location: 'bottom', icon: PANEL_ICONS.debugConsole, mount: vueMount(DebugConsole) })

    // Stopping brings the program's place into view; the panels come with the first run, and stay out of the way afterwards.
    api.commands.register({
      id: 'debug.showPlace',
      title: 'Debug: Show where the program is',
      run: () => {
        const at = debug.stoppedAt
        if (at) void api.editor.open(at.path, { line: at.line })
      },
    })

    // --- the margin and the current line --------------------------------------------------------------------------------
    const handles = new Map<string, { handle: DecorationHandle; ids: (string | null)[] }>()
    let drawing = false

    function marksFor(path: string): { decorations: LineDecoration[]; ids: (string | null)[] } {
      const decorations: LineDecoration[] = []
      const ids: (string | null)[] = []
      const here = debug.stoppedAt && samePath(debug.stoppedAt.path, path) ? debug.stoppedAt : null
      const error = !!here && ['exception', 'error'].includes(here.reason)
      for (const bp of debug.breakpointsIn(path)) {
        const state = debug.breakpointStates[bp.id]
        const classes = ['tk-bp']
        let title = 'Breakpoint'
        if (!bp.enabled) (classes.push('tk-bp-off'), (title = 'Breakpoint (off)'))
        else if (debug.state !== 'idle' && state && !state.verified) (classes.push('tk-bp-refused'), (title = state.message ? `Can't stop here: ${state.message}` : "The debugger can't stop on this line"))
        else if (bp.logMessage) (classes.push('tk-bp-log'), (title = `Log point: ${bp.logMessage}`))
        else if (bp.condition || bp.hitCondition) (classes.push('tk-bp-condition'), (title = `Breakpoint: ${bp.condition ?? `hit count ${bp.hitCondition}`}`))
        const line = state?.verified && state.line && state.line !== bp.line ? state.line : bp.line
        if (here && here.line === line) classes.push('tk-debug-here-bp')
        decorations.push({
          line: bp.line,
          gutter: here && here.line === bp.line ? '▶' : '●',
          gutterClassName: here && here.line === bp.line ? `tk-debug-here ${classes.join(' ')}` : classes.join(' '),
          title,
          ...(here && here.line === bp.line ? { className: `tk-debug-line${error ? ' tk-debug-error' : ''}` } : {}),
          onGutterClick: (at) => debug.toggleBreakpoint(at.path, at.line),
        })
        ids.push(bp.id)
      }
      if (here && !decorations.some((d) => d.line === here.line)) {
        decorations.push({ line: here.line, gutter: '▶', gutterClassName: 'tk-debug-here', className: `tk-debug-line${error ? ' tk-debug-error' : ''}`, title: 'The program is stopped here' })
        ids.push(null)
      }
      return { decorations, ids }
    }

    function draw() {
      drawing = true
      try {
        const paths = new Set<string>([...debug.breakpoints.map((b) => b.path), ...(debug.stoppedAt ? [debug.stoppedAt.path] : []), ...handles.keys()])
        for (const path of paths) {
          const { decorations, ids } = marksFor(path)
          const known = handles.get(path)
          if (!decorations.length) {
            known?.handle.dispose()
            handles.delete(path)
            continue
          }
          if (known) {
            known.handle.set(decorations)
            known.ids = ids
          } else {
            const handle = api.editor.decorate(path, decorations)
            const entry = { handle, ids }
            handles.set(path, entry)
            // Lines move as the file is edited; the breakpoints follow their text.
            handle.onDidMove((moved) => {
              if (drawing || moved.length !== entry.ids.length) return
              const from = debug.breakpointsIn(path)
              const map = new Map<number, number>()
              entry.ids.forEach((id, i) => {
                const bp = from.find((b) => b.id === id)
                if (bp) map.set(bp.line, moved[i]!.line)
              })
              debug.followEdit(path, (line) => map.get(line) ?? line)
            })
          }
        }
      } finally {
        drawing = false
      }
    }

    // The margin takes clicks only in files something can debug; a plugin's adapter adds its endings, so it is made again when the list changes.
    let margin: { dispose(): void } | null = null
    watch(
      () => adapters.adapters,
      () => {
        margin?.dispose()
        margin = api.editor.registerMargin({ extensions: debuggableEndings(adapters.adapters), hint: '●', onClick: (at) => debug.toggleBreakpoint(at.path, at.line) })
      },
      { immediate: true },
    )

    // Anything that changes what is drawn: the list, what adapters said, the stop, the state.
    let queued = false
    const redraw = () => {
      if (queued) return
      queued = true
      queueMicrotask(() => {
        queued = false
        draw()
      })
    }
    debug.events.breakpoints.on(redraw)
    debug.events.state.on(redraw)
    debug.events.stop.on(redraw)
    debug.events.end.on(redraw)
    api.editor.onDidChangeActive(redraw)
    redraw()

    // --- the value under the pointer ------------------------------------------------------------------------------------
    api.editor.registerHoverProvider({
      id: 'debug.value',
      async hover(context) {
        if (debug.state !== 'stopped' || !context.expression) return null
        const session = debug.session
        if (!session || !session.alive || !session.capabilities.supportsEvaluateForHovers) return null
        // Only a file of the program being debugged: a hover in another language's file would evaluate nonsense.
        const ending = fileEnding(context.path)
        if (!adapters.adapters.some((a) => a.id === session.adapterId && a.extensions.includes(ending))) return null
        try {
          const out = await session.evaluate(context.expression, 'hover')
          return { title: context.expression, text: out.type ? `${out.result}\n${out.type}` : out.result, code: true }
        } catch {
          return null
        }
      },
    })
  },
}
