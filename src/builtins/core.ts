// The "core" built-in plugin: Tinkr's own commands and shortcuts, and keeping the
// editor and terminal panels in step with their stores. Registered through the plugin API like everything else, so a plugin can call
// any of these commands (e.g. api.commands.execute('workspace.openFolder', path)).

import { toggleFileView } from '../editor/fileView'
import { toggleMarkdownPreview } from '../editor/markdownPreview'
import { computed, watch } from 'vue'
import { host } from '../host'
import { terminalFolder } from '../app/terminalFolder'
import { ui } from '../app/ui'
import { closeFolder, openChatIn, openFolder } from '../app/workspace'
import { closeFile } from '../editor/closeFile'
import { pluginLoader } from '../plugins/boot'
import { askClaudeToCreate } from '../plugins/chatRequests'
import { SAFE_MODE_KEYS, toggleSafeMode } from '../plugins/safeMode'
import type { TinkrApi } from '../plugins/api'
import type { BuiltInPlugin } from '../plugins/loader'
import { registerSlashCommands } from './slash'
import { refreshClaudeCommands } from '../app/composer'
import { useChat } from '../stores/chat'
import { useVoice } from '../stores/voice'
import { useEditor } from '../stores/editor'
import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import { useRail } from '../stores/rail'
import { useTerminal } from '../stores/terminal'
import { useTour } from '../stores/tour'
import { RELEASES } from '../tour/releases'
import { useWorkspace } from '../stores/workspace'

function activate(api: TinkrApi) {
  const chat = useChat()
  const editor = useEditor()
  const layout = useLayout()
  const terminal = useTerminal()
  const ws = useWorkspace()
  const plugins = usePlugins()
  const rail = useRail()
  const command = api.commands.register

  // --- Keeping the dock and the stores in agreement ------------------------------
  // The editor and terminal stores say whether they want to be seen (a file was opened,
  // a terminal started, Ctrl+`); the dock shows or hides the panel. The other way round,
  // closing a panel's tab in the dock tells the store it's hidden.
  const editorWanted = computed(() => editor.panelOpen && editor.tabs.length > 0)
  const terminalWanted = computed(() => terminal.visible && terminal.tabs.length > 0)
  watch(editorWanted, (on) => (on ? layout.show('editor') : layout.putAway('editor')))
  watch(terminalWanted, (on) => (on ? layout.show('terminal') : layout.putAway('terminal')))
  // Brought on screen from the dock (the rail, the panel list): the stores follow, and
  // a terminal with no shell yet starts one.
  watch(
    () => layout.shown.editor,
    (on) => {
      if (!on) return
      // Brought up with nothing in it: start a new file, as an empty terminal starts a shell.
      if (!editor.tabs.length) editor.newFile()
      editor.panelOpen = true
    },
  )
  watch(
    () => layout.shown.terminal,
    (on) => {
      if (!on) return
      if (terminal.tabs.length) terminal.visible = true
      else void terminalFolder(ws.root).then((cwd) => terminal.create(cwd))
    },
  )
  watch(
    () => layout.visible.editor,
    (on) => {
      if (!on && editor.panelOpen) editor.panelOpen = false
    },
  )
  watch(
    () => layout.visible.terminal,
    (on) => {
      if (!on && terminal.visible) terminal.visible = false
    },
  )
  // After a preset is laid out: it may show an editor or terminal that has nothing to show.
  layout.onApplied((reason) => {
    if (reason === 'chat') {
      // An editor with files open stays up across chats, even where the arrangement just
      // laid out has it hidden: switching chats mustn't lose the file being read.
      if (editorWanted.value && !layout.visible.editor) layout.show('editor', { activate: false })
      // A chat's own arrangement decides what is on screen, so the stores follow it.
      // No shell is started, and nothing empty is left up, just by switching chats.
      if (layout.shown.editor && !editor.tabs.length) layout.putAway('editor')
      else if (layout.shown.editor) editor.panelOpen = true
      else if (!layout.visible.editor) editor.panelOpen = false
      if (layout.shown.terminal && !terminal.tabs.length) layout.putAway('terminal')
      else if (layout.shown.terminal) terminal.visible = true
      else if (!layout.visible.terminal) terminal.visible = false
      return
    }
    if (editorWanted.value) layout.show('editor', { activate: false })
    else layout.putAway('editor')
    if (terminalWanted.value) layout.show('terminal', { activate: false })
    else layout.putAway('terminal')
  })
  // Floating panels and chats' own layouts follow the chat on screen.
  watch(() => chat.currentRef, (ref) => layout.setChat(ref), { immediate: true })
  // "Ask Claude", a file added or a plugin filling the message box: the chat must be on
  // screen, even if it was closed.
  watch(
    () => chat.focusRequests,
    () => layout.show('chat'),
  )

  // --- Slash commands ---------------------------------------------------------------
  registerSlashCommands(api)
  // Claude Code's skills depend on the folder, and can only be asked for once Claude Code is usable.
  watch(
    () => [chat.blocker === null, chat.projectRoot] as const,
    ([ready]) => {
      if (ready) void refreshClaudeCommands()
    },
    { immediate: true },
  )

  const sidebarShown = () => !!(layout.visible.chats || layout.visible.files)

  // --- Commands -----------------------------------------------------------------
  command({ id: 'workspace.openFolder', title: 'Open folder…', keybinding: 'Ctrl+O', run: (path) => openFolder(typeof path === 'string' ? path : undefined) })
  command({ id: 'workspace.closeFolder', title: 'Close folder', run: () => closeFolder() })
  command({
    id: 'chat.new',
    title: 'New chat',
    keybinding: 'Ctrl+N',
    run: () => {
      chat.newChat()
      layout.show('chat')
    },
  })
  command({
    id: 'chat.focus',
    title: 'Focus the message box',
    keybinding: 'Shift+Escape',
    run: () => {
      layout.show('chat')
      chat.focusRequests++
    },
  })
  command({
    id: 'voice.toggle',
    title: 'Dictate (start or stop the microphone)',
    keybinding: 'Ctrl+Shift+M',
    run: () => {
      layout.show('chat')
      return useVoice().toggle()
    },
  })
  command({
    id: 'chat.open',
    title: 'Open a chat',
    hidden: true,
    run: (id) => {
      layout.show('chat')
      return chat.openChat(String(id))
    },
  })
  command({ id: 'chat.openIn', title: 'Open a chat in its folder', hidden: true, run: (folder, id) => openChatIn(folder as string | null, id as string) })
  command({
    id: 'layout.toggleSidebar',
    title: 'Show or hide Chats and Files',
    keybinding: 'Ctrl+B',
    run() {
      if (sidebarShown()) layout.retract('chats', 'files')
      else {
        layout.show('files', { activate: false })
        layout.show('chats', { activate: false })
      }
    },
  })
  command({ id: 'view.toggleRail', title: 'Show or hide the side bar', keybinding: 'Ctrl+Shift+B', run: () => rail.toggleCollapsed() })
  command({ id: 'view.background', title: 'Show only the background', keybinding: 'Ctrl+Alt+H', run: () => (ui.backgroundOnly = !ui.backgroundOnly) })
  command({
    id: 'file.new',
    title: 'New file',
    keybinding: 'Ctrl+Alt+N',
    run() {
      editor.newFile()
      layout.show('editor') // also brings it to the front if it's a background tab
    },
  })
  command({
    id: 'editor.fileView',
    title: "Switch between the text and the plugin's view",
    run() {
      toggleFileView()
    },
  })
  command({
    id: 'editor.split',
    title: 'Split the editor to the right',
    keybinding: 'Ctrl+\\',
    run() {
      editor.splitActive('right')
    },
  })
  command({
    id: 'editor.splitDown',
    title: 'Split the editor down',
    run() {
      editor.splitActive('bottom')
    },
  })
  command({
    id: 'editor.markdownPreview',
    title: 'Preview the Markdown file',
    run() {
      toggleMarkdownPreview()
    },
  })
  command({
    id: 'editor.toggle',
    title: 'Show or hide the editor',
    keybinding: 'Ctrl+Shift+E',
    run() {
      if (editor.panelOpen && layout.shown.editor) editor.panelOpen = false
      else {
        if (!editor.tabs.length) editor.newFile()
        editor.panelOpen = true
        layout.show('editor') // also brings it to the front if it's a background tab
      }
    },
  })
  command({
    id: 'terminal.toggle',
    title: 'Show or hide the terminal',
    keybinding: 'Ctrl+`',
    run: async () => terminal.toggle(await terminalFolder(ws.root)),
  })
  // Closes the panel being worked in. In the editor it closes the file in front first,
  // as editors do; the panel goes with the last one. (In the terminal, Ctrl+W is the
  // shell's: see TerminalView.vue.)
  command({
    id: 'panel.close',
    title: 'Close panel (in the editor: the file)',
    keybinding: 'Ctrl+W',
    run() {
      const focused = document.activeElement?.closest<HTMLElement>('.panel-host')?.dataset.panel
      const id = layout.current(focused)
      if (!id) return
      if (id === 'editor' && editor.activePath) return closeFile(editor.activePath)
      layout.close(id)
    },
  })
  command({
    id: 'panel.float',
    title: 'Float the panel in this chat, or dock it again',
    run() {
      const focused = document.activeElement?.closest<HTMLElement>('.panel-host')?.dataset.panel
      const id = layout.current(focused)
      if (!id || id === 'chat') return
      if (layout.floatOf(id)) layout.dock(id)
      else layout.float(id, 'chat')
    },
  })
  command({ id: 'layout.chatLayout', title: 'Layout: give this chat its own layout, or stop', run: () => layout.setOwnLayout(!layout.hasOwnLayout) })
  for (let n = 1; n <= 9; n++) {
    command({
      id: `layout.preset${n}`,
      title: `Switch to layout ${n}`,
      keybinding: `Ctrl+Alt+${n}`,
      hidden: true,
      run: () => {
        const id = layout.presetForKey(n)
        if (id) layout.switchTo(id)
      },
    })
  }
  command({ id: 'layout.reset', title: 'Layout: reset the current layout', run: () => layout.reset() })
  command({
    id: 'layout.copyJson',
    title: 'Layout: copy as JSON (for a plugin preset)',
    run: async () => {
      await navigator.clipboard.writeText(JSON.stringify(layout.snapshot(), null, 2))
      api.notifications.info('The layout is on the clipboard.')
    },
  })
  command({ id: 'commands.palette', title: 'Show all commands', keybinding: 'Ctrl+Shift+P', run: () => (ui.paletteOpen = true) })
  for (const [id, title] of [
    ['chat', 'Chat'],
    ['chats', 'Chats'],
    ['files', 'Files'],
    ['console', 'Console'],
    ['plugins', 'Plugins'],
  ] as const) {
    command({ id: `view.${id}`, title: `View: ${title}`, run: () => layout.show(id) })
  }
  command({ id: 'help.whatsNew', title: "What's new in Tinkr", run: () => useTour().showOffer(RELEASES[0]!) })
  command({ id: 'plugins.create', title: 'Plugins: create a plugin with Claude', run: () => askClaudeToCreate() })
  // Its shortcut is fixed and handled before any other (plugins/safeMode.ts), so it's
  // named here rather than bound.
  command({ id: 'plugins.safeMode', title: `Plugins: turn safe mode on or off (${SAFE_MODE_KEYS})`, run: () => toggleSafeMode() })
  command({
    id: 'plugins.reloadAll',
    title: 'Plugins: reload all',
    run: async () => {
      for (const p of plugins.plugins) if (!p.builtIn && p.state !== 'disabled' && p.state !== 'awaiting-approval' && p.state !== 'paused') await pluginLoader()?.reload(p.name)
    },
  })
  command({ id: 'plugins.reload', title: 'Reload a plugin', hidden: true, run: (name) => pluginLoader()?.reload(String(name)) })
  command({
    id: 'plugins.openFolder',
    title: 'Plugins: open the plugins folder',
    run: async () => {
      if (plugins.dir) await host.shell.reveal({ paths: [plugins.dir] })
    },
  })
}

export const core: BuiltInPlugin = {
  manifest: { name: 'core', displayName: 'Core commands', version: 'built-in' },
  activate,
}
