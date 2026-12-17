// Debug extras: three small things a plugin can do with Tinkr's debugger.
//
// 1. A button above the editor (the `editor.toolbar` slot) that runs the file with Ruby's own timing.
// 2. A debugger for Ruby files: `api.debug.registerAdapter`. Tinkr then gives .rb files a Debug button, takes
//    breakpoint clicks in their margin, and shows the variables and call stack in the Run and Debug panel,
//    all the same as for the languages that ship with Tinkr. It needs `gem install debug` (the `rdbg` program).
// 3. A notice each time the program stops, built from `api.debug.onDidStop` and `api.debug.stack()`.

/** @param {import('../tinkr-api').TinkrApi} api */
export function activate(api) {
  // 1. "Time it": any plugin can put a button next to Run and Debug.
  api.actions.register({
    id: 'time-file',
    slot: 'editor.toolbar',
    title: 'Time it',
    tooltip: 'Run the file in front and say how long it took',
    icon: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18a9 9 0 0 0 0-18z',
    order: 40,
    isVisible: () => (api.editor.activePath() ?? '').endsWith('.rb'),
    run: async () => {
      const path = api.editor.activePath()
      if (!path) return
      const started = Date.now()
      const result = await api.programs.run('ruby', [path], { timeoutMs: 120_000 })
      api.notifications.info(`${path.split(/[\\/]/).pop()} took ${((Date.now() - started) / 1000).toFixed(2)} s${result.code ? ` (exit code ${result.code})` : ''}`)
    },
  })

  // 2. A debugger for another language.
  api.debug.registerAdapter({
    id: 'ruby',
    name: 'Ruby',
    extensions: ['rb'],
    // A sentence shown where the user pressed Debug when something is missing.
    problem: async () => {
      try {
        const out = await api.programs.run('rdbg', ['--version'], { timeoutMs: 10_000 })
        return out.code === 0 ? null : 'Install the Ruby debugger first: gem install debug'
      } catch {
        return 'Install the Ruby debugger first: gem install debug'
      }
    },
    // Tinkr speaks the Debug Adapter Protocol to whatever this returns, over its input and output.
    start: ({ root }) => api.programs.spawn('rdbg', ['--open=dap'], { stdin: 'open', bytes: true, keepOutput: false, cwd: root ?? undefined }),
    // The body of the protocol's launch request. `integratedTerminal` gives the program a Terminal tab of its own.
    launch: ({ path, root }) => ({ type: 'rdbg', request: 'launch', script: path, cwd: root ?? undefined, console: 'integratedTerminal' }),
  })

  // 3. React to the program stopping.
  api.debug.onDidStop((stop) => {
    const top = api.debug.stack()[0]
    const where = top ? `${top.name} (line ${top.line})` : 'somewhere without source'
    api.notifications.info(`Paused (${stop.description || stop.reason}) in ${where}`)
  })
}
