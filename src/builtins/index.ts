// Tinkr's built-in plugins: the Chat, Chats, Files, Search, Editor and Terminal panels, the
// Console, Window view, Plugins, Settings and Scheduled panels, and "core" (the app's commands and shortcuts). They use
// the same `TinkrApi` as plugins on disk; the only
// difference is that they're compiled in and keep bare ids ("chat", not "chat.chat").

import { CARD_PANEL, forgetPin } from '../app/pinnedCards'
import { prefs } from '../app/preferences'
import type { TinkrApi } from '../plugins/api'
import type { BuiltInPlugin } from '../plugins/loader'
import BrowserPanel from '../components/BrowserPanel.vue'
import CapturePanel from '../components/CapturePanel.vue'
import CardPanel from '../components/CardPanel.vue'
import ChatList from '../components/ChatList.vue'
import ChatView from '../components/ChatView.vue'
import ConsolePanel from '../components/ConsolePanel.vue'
import EditorPanel from '../components/EditorPanel.vue'
import FilesPanel from '../components/FilesPanel.vue'
import GitPanel from '../components/git/GitPanel.vue'
import PluginsPanel from '../components/PluginsPanel.vue'
import SearchPanel from '../components/SearchPanel.vue'
import SettingsPanel from '../components/SettingsPanel.vue'
import SchedulePanel from '../components/SchedulePanel.vue'
import { UI_ICONS } from './icons'
import TasksPanel from '../components/TasksPanel.vue'
import TerminalPanel from '../components/TerminalPanel.vue'
import { ui } from '../app/ui'
import { viewSharing } from '../capture/sharing'
import { changeCaptureWindow } from '../capture/views'
import { BUILT_IN_BLOCKS } from '../chat/blocks/builtins'
import { BUILT_IN_CHART_TYPES } from '../chat/blocks/chartBlock'
import { BUILT_IN_LAYOUTS } from '../chat/layouts/builtins'
import { isLive } from '../chat/tasks'
import { isThemePlugin } from '../plugins/themePlugins'
import { useBrowser } from '../stores/browser'
import { useChat } from '../stores/chat'
import { useGit } from '../stores/git'
import { usePlugins } from '../stores/plugins'
import { useSchedules } from '../stores/schedules'
import { useSettingsView } from '../stores/settingsView'
import { components } from './components'
import { core } from './core'
import { debugAdapters } from './debugAdapters'
import { languageServers } from './languageServers'
import { recommendedServers } from './recommendedServers'
import { runDebug } from './runDebug'
import { PANEL_ICONS as icon } from './icons'
import { themes } from './themes'
import { vueMount } from './vueMount'
import { mountReply } from './replyMount'
import { setReplyMounter } from '../plugins/replyRender'

const builtIn = (name: string, displayName: string, activate: (api: TinkrApi) => void): BuiltInPlugin => ({
  manifest: { name, displayName, version: 'built-in' },
  activate,
})

setReplyMounter(mountReply)

export const BUILT_IN_PLUGINS: BuiltInPlugin[] = [
  core,
  languageServers,
  recommendedServers,
  debugAdapters,
  runDebug,
  themes,
  // Before the plugins that draw with its components.
  components,
  builtIn('chat', 'Chat', (api) => {
    for (const block of BUILT_IN_BLOCKS) api.chat.registerBlock(block)
    for (const layout of BUILT_IN_LAYOUTS) api.chat.registerLayout(layout)
    for (const type of BUILT_IN_CHART_TYPES) api.chat.registerChartType(type)
    api.panels.register({
      id: 'chat',
      title: 'Chat',
      location: 'center',
      icon: icon.chat,
      // Claude waits for an answer to a permission request, which a closed chat would hide.
      badge: () => useChat().pendingPermissions > 0,
      mount: vueMount(ChatView),
    })
    api.panels.register({
      id: 'chats',
      title: 'Chats',
      location: 'left',
      icon: icon.chats,
      // A chat of another folder opens that folder first (asks about unsaved work).
      mount: vueMount(ChatList, {
        onNewChat: () => api.commands.execute('chat.new'),
        onShowChat: () => api.layout.show('chat'),
        onOpenElsewhere: (folder: string | null, id: string) => api.commands.execute('chat.openIn', folder, id),
      }),
    })
  }),
  builtIn('files', 'Files', (api) => {
    api.panels.register({ id: 'files', title: 'Files', location: 'left', icon: icon.files, mount: vueMount(FilesPanel) })
  }),
  builtIn('git', 'Changes', (api) => {
    const badge = () => !!useGit().status?.conflicts.length
    api.panels.register({ id: 'git', title: 'Changes', location: 'left', icon: icon.git, badge, mount: vueMount(GitPanel) })
    api.commands.register({ id: 'view.git', title: 'View: Changes (Git)', keybinding: 'Ctrl+Shift+G', run: () => api.layout.show('git') })
  }),
  builtIn('search', 'Search', (api) => {
    api.panels.register({ id: 'search', title: 'Search', location: 'left', icon: icon.search, mount: vueMount(SearchPanel, { run: api.programs.run }) })
    // A plugin can pass the words: api.commands.execute('view.search', 'TODO').
    const open = (query: unknown, replace: boolean) => {
      if (typeof query === 'string') ui.searchQuery = query
      ui.searchReplace = replace
      api.layout.show('search')
      ui.searchFocus++
    }
    api.commands.register({ id: 'view.search', title: 'View: Search in files', keybinding: 'Ctrl+Shift+F', run: (query) => open(query, false) })
    api.commands.register({ id: 'view.replace', title: 'View: Replace in files', keybinding: 'Ctrl+Shift+H', run: (query) => open(query, true) })
  }),
  builtIn('editor', 'Editor and review', (api) => {
    api.panels.register({ id: 'editor', title: 'Editor', location: 'right', icon: icon.editor, mount: vueMount(EditorPanel) })
  }),
  builtIn('terminal', 'Terminal', (api) => {
    api.panels.register({ id: 'terminal', title: 'Terminal', location: 'bottom', icon: icon.terminal, mount: vueMount(TerminalPanel) })
  }),
  builtIn('browser', 'Browser', (api) => {
    api.panels.register({
      id: 'browser',
      title: 'Browser',
      location: 'right',
      icon: icon.browser,
      // A dot when the page on screen has logged an error.
      badge: () => useBrowser().errorCount > 0,
      mount: (el, ctx) => vueMount(BrowserPanel, { ctx })(el, ctx),
    })
    api.commands.register({ id: 'view.browser', title: 'View: Browser', keybinding: 'Ctrl+Alt+B', run: () => api.layout.show('browser') })
  }),
  builtIn('cards', 'Pinned cards', (api) => {
    api.panels.register({
      id: CARD_PANEL,
      title: 'Card',
      location: 'right',
      icon: UI_ICONS.pin,
      // One per pinned card.
      multiple: true,
      mount: vueMount(CardPanel, (ctx) => ({ ctx })),
    })
    // A closed copy is gone, and so is what it showed.
    usePlugins().onPanelRemoved((id) => id.startsWith(`${CARD_PANEL}#`) && forgetPin(id))
  }),
  builtIn('capture', 'Window view', (api) => {
    api.panels.register({
      id: 'capture',
      title: 'Window view',
      location: 'right',
      icon: icon.capture,
      // A dot while a window is being watched, which carries on while the panel is hidden.
      badge: () => viewSharing.value,
      // Several can be open: two windows side by side.
      multiple: true,
      mount: vueMount(CapturePanel, (ctx) => ({ capture: api.capture, panel: ctx.id })),
    })
    api.commands.register({ id: 'view.capture', title: 'View: Window view', run: () => api.layout.show('capture') })
    // The view last used; with none open yet, show one for the user to choose in.
    api.commands.register({
      id: 'capture.changeWindow',
      title: 'Window view: change window',
      run: () => {
        if (!changeCaptureWindow()) api.layout.show('capture')
      },
    })
  }),
  builtIn('console', 'Console', (api) => {
    const badge = () => prefs.consoleErrorDot.get() && usePlugins().log.some((l) => l.level === 'error')
    api.panels.register({ id: 'console', title: 'Console', location: 'bottom', icon: icon.console, badge, mount: vueMount(ConsolePanel) })
  }),
  builtIn('tasks', 'Tasks', (api) => {
    // A dot while something is running: a sub-agent or a background command is worth a look.
    const badge = () => prefs.tasksDot.get() && useChat().tasks.some(isLive)
    api.panels.register({ id: 'tasks', title: 'Tasks', location: 'right', icon: icon.tasks, badge, mount: vueMount(TasksPanel) })
  }),
  builtIn('scheduled', 'Scheduled chats', (api) => {
    // Opening the panel is all a command or plugin can do: entries are made and run by the user.
    const badge = () => useSchedules().entries.some((e) => useSchedules().running(e.id))
    const buttons = [{ title: 'New scheduled chat\nRuns only while Tinkr is open. A missed run happens once, at the next start.', icon: UI_ICONS.plus, run: () => void (useSchedules().editing = 'new') }]
    api.panels.register({ id: 'scheduled', title: 'Scheduled', location: 'right', icon: icon.scheduled, badge, buttons, mount: vueMount(SchedulePanel) })
    api.commands.register({ id: 'view.scheduled', title: 'View: Scheduled chats', run: () => api.layout.show('scheduled') })
  }),
  builtIn('plugins', 'Plugin manager', (api) => {
    api.panels.register({ id: 'plugins', title: 'Plugins', location: 'right', icon: icon.plugins, mount: vueMount(PluginsPanel) })
  }),
  builtIn('settings', 'Settings', (api) => {
    api.panels.register({ id: 'settings', title: 'Settings', location: 'right', icon: icon.settings, mount: vueMount(SettingsPanel) })
    api.commands.register({ id: 'view.settings', title: 'View: Settings', keybinding: 'Ctrl+,', run: () => api.layout.show('settings') })
    api.commands.register({
      id: 'view.account',
      title: 'View: Account (sign in, switch or log out)',
      run() {
        useSettingsView().showSection('Account')
        api.layout.show('settings')
      },
    })
    // With a plugin's name, opens at that plugin's settings. A theme's are in the Appearance panel.
    api.commands.register({
      id: 'view.pluginSettings',
      title: 'View: Plugin settings',
      run(plugin) {
        const registry = usePlugins()
        const record = typeof plugin === 'string' ? registry.record(plugin) : undefined
        if (record && isThemePlugin(record, registry.themes, registry.panels.values())) {
          useSettingsView().theme = record.name
          return api.layout.show('appearance')
        }
        useSettingsView().showPlugins(typeof plugin === 'string' ? plugin : null)
        api.layout.show('settings')
      },
    })
  }),
]
