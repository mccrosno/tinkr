import { startPluginPlaces } from './app/pluginPlaces'
import './perf/fakeHostBoot'
import { createApp, watch } from 'vue'
import App from './App.vue'
import { ClaudeSidecarProvider } from './agent/claudeSidecar'
import { setRunners } from './data/gated'
import { host, onHostEvent } from './host'
import { pinia } from './pinia'
import { closeHandler } from './app/closeGuard'
import { keepChatInFolder, openFolder } from './app/workspace'
import { keepOpenTabs } from './app/openTabs'
import { isPicturePath } from './markup/files'
import { guardWindow } from './app/windowGuards'
import { vueErrorHandler } from './app/devMode'
import { startTooltips } from './ui/tooltip'
import { startUpdateChecks } from './app/updates'
import { hasRunBefore } from './app/configFolder'
import { RELEASES } from './tour/releases'
import { useTour } from './stores/tour'
import { acceptsWithoutReview } from './app/autoAccept'
import { opensOnChange, prefs } from './app/preferences'
import { bootPlugins, pluginLoader, pluginsReady, settingsReady } from './plugins/boot'
import { answerPluginTool } from './plugins/report'
import { useBrowser } from './stores/browser'
import { watchSafeModeShortcut } from './plugins/safeMode'
import { TINKR_VERSION } from './plugins/version'
import { startDesktopNotifications } from './app/desktopNotify'
import { startEventSounds } from './sound/events'
import { installAudioTap } from './sound/tap'
import { recordFor } from './app/worktreeRecords'
import { useAppearance } from './stores/appearance'
import { useChat } from './stores/chat'
import { lspManager, startLanguageServices } from './editor/lsp/service'
import { useEditor } from './stores/editor'
import { useLayout } from './stores/layout'
import { useNotifications } from './stores/notifications'
import { usePlugins } from './stores/plugins'
import { useReview } from './stores/review'
import { useSchedules } from './stores/schedules'
import { useSettings } from './stores/settings'
import { useTerminal } from './stores/terminal'
import { useWorkspace } from './stores/workspace'
import { skinRegistry } from './kit/skin/registry'
import './styles/tokens.css'
import './styles/base.css'
import './styles/dock.css'
import './styles/blocks.css'
import './styles/kit.css'
import './styles/cards/compare.css'
import './styles/cards/form.css'
import './styles/cards/timeline.css'
import './styles/cards/tree.css'
import './styles/cards/board.css'
import './styles/cards/graph.css'
import './styles/cards/map.css'
import 'katex/dist/katex.min.css'

const app = createApp(App)
app.config.errorHandler = vueErrorHandler
app.use(pinia)
app.mount('#app')

// A dropped file or a reload key would throw the session away. After mounting, so the
// app's own key handler (a command bound to one of those keys) gets the event first.
guardWindow(window, { lockPage: import.meta.env.PROD })
startTooltips()

// Dev only: expose the stores for e2e scripts that drive the window over CDP.
// `__tinkrOpenFolder`: folder pickers can't be driven over CDP.
if (import.meta.env.DEV) Object.assign(window, { __tinkr: { pinia, pluginLoader }, __tinkrOpenFolder: (p: string) => openFolder(p) })
if (import.meta.env.DEV) void import('./perf/probe').then((m) => m.startProbe())
// `__tinkrSkins`: skins (3.1.0 step 2) before themes can carry them; src/kit/skin/devHook.ts.
if (import.meta.env.DEV) void import('./kit/skin/devHook').then((m) => m.installSkinsHook())
// Safe mode draws everything with Tinkr's own skins (docs/design/skins-3.1.0.md §1.7, rule 1).
watch(() => usePlugins().safeMode, (on) => skinRegistry.setSafeMode(!!on), { immediate: true })

// Wiring between stores that doesn't belong to any one panel.
const chat = useChat()
const ws = useWorkspace()
const editor = useEditor()
const review = useReview()
// Ask before closing the window would lose something. With the guard on, closing the window only
// sends `window.closeRequested`; the window closes when the handler leaves it alone and we destroy it.
const onCloseRequested = closeHandler({
  atStake: () => ({ files: editor.dirtyCount, shells: useTerminal().runningCount, replies: chat.runningTurns().length }),
  ask: ({ title, message, okLabel }) => host.dialog.ask({ message, title, kind: 'warning', okLabel, cancelLabel: 'Cancel' }),
  save: async () => {
    useLayout().flush()
    await useSettings().flushPending()
  },
})
onHostEvent('window.closeRequested', async () => {
  let prevented = false
  await onCloseRequested({ preventDefault: () => void (prevented = true) })
  if (!prevented) await host.window.destroy().catch((e: unknown) => console.error('closing the window failed', e))
})
void host.window.setCloseGuard({ enabled: true }).catch((e: unknown) => console.error('the close guard is off', e))
// Files changed on disk, in the open folder or the plugins folder.
function onDiskChange(paths: string[]) {
  editor.onDiskChange(paths)
  review.onDiskChange(paths)
  // Servers hear of files that changed behind the open tabs' backs (a build, git, Claude). The watcher doesn't say whether a file
  // was made or removed, so all are "changed": servers look at the disk themselves.
  lspManager()?.filesChanged(paths.map((path) => ({ path, type: 2 as const })))
}
ws.onFilesChanged(onDiskChange)
// Claude's edits: the review store keeps baselines; changed files open in the editor so
// you can watch them change, unless Settings says not to (the changes bar lists them).
chat.onFileEvent(async (e) => {
  await review.onAgentFile(e)
  // The change is on disk already. Where the user has said not to be asked (Settings), it isn't
  // held for review either: the file opens as usual and "Accept all" has nothing to wait for.
  if (e.type === 'fileChanged' && acceptsWithoutReview(prefs.acceptChanges.get(), chat.turnMode(e.turnId))) review.accept(e.path)
})
review.onChanged(async (path) => {
  await editor.onDiskChange([path]) // refresh it now if it's already open (the watcher is slower)
  // Never a picture: that would open the viewer over whatever the user is doing.
  if (!isPicturePath(path) && opensOnChange(path, usePlugins().dir)) await editor.open(path)
})

// The Browser panel's native view: find out if there is one, and listen to it.
void useBrowser().init()

// Claude's Tinkr tools: reload and inspect plugins, change settings, turn plugins on or off.
chat.setPluginRequestHandler(async (ask, caller) => {
  await pluginsReady()
  return answerPluginTool(pluginLoader(), ask, undefined, caller)
})

// Sounds for a finished reply, an error and a question (the user chooses which).
startEventSounds()
// A recording can then hear what the page plays (see sound/tap.ts); nothing is heard until one is made.
installAudioTap()
// And a desktop notification for the same, while Tinkr isn't in front.
startDesktopNotifications()
const provider = new ClaudeSidecarProvider()
chat.connect(provider)
// SQLite database connections are read by the sidecar.
setRunners({ sqlite: (file, sql, maxRows) => provider.querySqlite(file, sql, maxRows) })
// Wired before the last folder is reopened, and not by a plugin: plugins load later.
keepChatInFolder()
void ws
  .init(async () => {
    await settingsReady()
    return prefs.reopenFolder.get()
  })
  // The last run's editor tabs, once plugins (which may draw some of them) are there.
  .then(() => Promise.all([settingsReady(), pluginsReady()]))
  .then(() => keepOpenTabs())
// What Claude is doing, on <html>, so a theme or plugin stylesheet can react to it.
watch(
  () => chat.activityKind,
  (kind) => (document.documentElement.dataset.tkActivity = kind),
  { immediate: true },
)

// The way out if a plugin breaks the window. Listening starts before any plugin loads.
watchSafeModeShortcut()
// Panels, commands and buttons: the built-in plugins, then the ones on disk. The dock waits for them.
void bootPlugins(onDiskChange)
// A newer release: looked for at startup and hourly, in built copies, unless Settings says
// not to. Each version is announced once; the toast stays until it's dismissed, and a
// later version's takes its place.
void settingsReady().then(() => {
  if (!import.meta.env.PROD) return
  let notice = 0
  startUpdateChecks({
    enabled: () => prefs.checkForUpdates.get(),
    announce(found) {
      useNotifications().dismiss(notice, 'replaced')
      notice = useNotifications().show({
        level: 'info',
        title: `Tinkr ${found.version} is available`,
        text: `You have ${TINKR_VERSION}.`,
        duration: 0,
        actions: [{ label: 'Open download page', run: () => void host.shell.openUrl({ url: found.url }) }],
      })
    },
  })
})
// Language servers (suggestions, errors, definitions): once the built-in plugins have registered them.
void pluginsReady().then(() => startLanguageServices())
// After an update, offer a tour of what's new: once the panels it points at are there.
void pluginsReady().then(() => useTour().offerAfterUpdate(RELEASES, hasRunBefore()))
// Scheduled chats: once settings.json is read (they live there) and the config folder is known.
void settingsReady().then(() => useSchedules().start())
// A folder, chat project or chat can have its own theme, so the theme follows the chat on screen.
const chatOnScreen = useChat()
// And plugins turned off for a place are hidden while a chat there is on screen.
void settingsReady().then(() => startPluginPlaces())
watch(
  () => {
    const { id, sessionId, projectId, folder } = chatOnScreen.currentChat()
    return { chatKey: id, sessionId, projectId, folder, sourceFolder: recordFor(folder)?.source }
  },
  (place) => {
    useAppearance().place = place
    // The chat project the chat on screen is in, on <html>, so a stylesheet can be limited to its chats.
    if (place.projectId) document.documentElement.dataset.tkProject = place.projectId
    else delete document.documentElement.dataset.tkProject
  },
  { immediate: true },
)
// The theme: once settings.json is read and the plugins' themes are registered.
void pluginsReady().then(() => useAppearance().start())
