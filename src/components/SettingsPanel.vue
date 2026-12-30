<script setup lang="ts">
// The Settings panel: one section at a time, picked from a side list with a search box
// above it (in a narrow panel, one row with a drop-down and a search button). Searching
// shows the matches from every section. The last entry, "Plugin settings", has each
// plugin's own. How Tinkr looks is the Appearance panel's.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import type { SubagentModel } from '../../shared/subagentModel'
import { host } from '../host'
import { matchesQuery } from '../app/paletteSearch'
import { EFFORT_LABELS, groupModels, modelLabel } from '../chat/models'
import { INDENT_SIZES, LIGATURES, MARKDOWN_VIEWS, MINIMAP_TEXTS, OPEN_IN, REVIEW_LAYOUTS, type MarkdownView, type MinimapText, type OpenIn, type ReviewLayout, LINK_TARGETS, ACCEPT_CHANGES, OPEN_ON_CHANGE, CURSOR_STYLES, FLOW_CROSSINGS, REPLY_STYLE_OPTIONS, SEARCH_ENGINES, SEND_KEYS, VOICE_MODEL_OPTIONS, START_CARD_LAYOUTS, type StartCardLayout, SUBAGENT_MODEL_OPTIONS, prefs, type NumberPreference, type Option, type Preference } from '../app/preferences'
import { LANGUAGES, LANGUAGE_GROUPS, type LanguageEntry } from '../editor/languages'
import { checkIfStale, newVersion, RELEASES_PAGE, upToDate } from '../app/updates'
import { useTour } from '../stores/tour'
import { RELEASES } from '../tour/releases'
import { chatOrder } from '../app/pinnedChats'
import { PANEL_PAGES, PANEL_ROWS } from '../app/panelSettings'
import type { ChatMode, EffortLevel } from '../agent/types'
import { SAFE_MODE_KEYS, setSafeMode } from '../plugins/safeMode'
import { TINKR_VERSION } from '../plugins/version'
import { useBrowser } from '../stores/browser'
import { CHAT_MODES, KEY_DEFAULT_MODE, useChat } from '../stores/chat'
import { useEditor } from '../stores/editor'
import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import { useRail } from '../stores/rail'
import { useSettings } from '../stores/settings'
import { useSettingsView } from '../stores/settingsView'
import { PANEL_ICONS, UI_ICONS } from '../builtins/icons'
import AppIcon from './AppIcon.vue'
import AgentAccounts from './settings/AgentAccounts.vue'
import AccountSettings from './settings/AccountSettings.vue'
import AgentSettings from './settings/AgentSettings.vue'
import LanguageServerList from './settings/LanguageServerList.vue'
import MemorySettings from './settings/MemorySettings.vue'
import CardSettings from './settings/CardSettings.vue'
import DataSettings from './settings/DataSettings.vue'
import PluginSettings from './settings/PluginSettings.vue'
import SettingRow from './settings/SettingRow.vue'
import ShortcutSettings from './settings/ShortcutSettings.vue'
import NotificationSettings from './settings/NotificationSettings.vue'
import PanelRows from './settings/PanelRows.vue'
import PictureSitesSettings from './settings/PictureSitesSettings.vue'
import MapTilesSettings from './settings/MapTilesSettings.vue'
import SoundSettings from './settings/SoundSettings.vue'

const browser = useBrowser()
const chat = useChat()
const editor = useEditor()
const layout = useLayout()
const plugins = usePlugins()
const rail = useRail()
const settings = useSettings()
const view = useSettingsView()

const SECTIONS = ['General', 'Account', 'Agents', 'Memory', 'Data', 'Cards', 'Panels', 'Sound', 'Shortcuts', 'Files', 'About'] as const
/** The pages written out below; the others are rows alone. */
const WRITTEN = ['Chat', 'Editor', 'Terminal', 'Browser', 'Chats']
const ROW_PAGES = PANEL_PAGES.map((p) => p.name).filter((n) => !WRITTEN.includes(n))
const isPanel = (name: string) => PANEL_PAGES.some((p) => p.name === name)
/** What the "Clear browsing data" button last did. */
const cleared = ref('')
async function clearBrowsingData() {
  cleared.value = 'Clearing…'
  cleared.value = await browser.clearData().then(() => 'Cleared.', (e) => `Couldn't clear it: ${e}`)
}

const scroller = ref<HTMLElement>()
const currentSection = ref<string>(SECTIONS[0])
/** The panel page last looked at, where "Panels" goes back to. */
const lastPanel = ref<string>(PANEL_PAGES[0].name)
/** The entry of the side list that is on: every panel's page is under "Panels". */
const entry = computed(() => (isPanel(currentSection.value) ? 'Panels' : currentSection.value))
const query = ref('')
const nothingFound = ref(false)

/** In a narrow panel the row holds the drop-down or, while searching, the search box. */
const searching = ref(false)
const searchBox = ref<HTMLInputElement>()
function goTo(section: string) {
  query.value = ''
  searching.value = false
  view.page = 'tinkr'
  currentSection.value = section === 'Panels' ? lastPanel.value : section
  if (isPanel(currentSection.value)) lastPanel.value = currentSection.value
}
/** The drop-down's choice: a section, or the plugins' settings (no section has an empty name). */
function choose(value: string) {
  if (value) return goTo(value)
  query.value = ''
  view.page = 'plugins'
}
async function openSearch() {
  searching.value = true
  await nextTick()
  searchBox.value?.focus()
}
function closeSearch() {
  searching.value = false
  query.value = ''
}
// Searching looks through Tinkr's settings, wherever it was typed.
watch(query, (q) => q.trim() && (view.page = 'tinkr'))
/** Words for what moved to the Appearance panel, so a search for one says where it is. */
const APPEARANCE_WORDS = 'appearance theme see-through transparency translucency background blur effects color gap'
const inAppearance = computed(() => query.value.trim().length > 2 && matchesQuery(APPEARANCE_WORDS, query.value.trim()))

// Which sections show: the picked one, or while searching, every one with a match. It
// reads the rows' own text, so search also covers the parts of this page that are other
// components (sounds, see-through, shortcuts).
function showSections() {
  const q = query.value.trim()
  let shown = 0
  for (const section of scroller.value?.querySelectorAll<HTMLElement>('[data-section]') ?? []) {
    const whole = !q || matchesQuery(section.querySelector('h2')?.textContent ?? '', q)
    let rows = 0
    for (const row of section.querySelectorAll<HTMLElement>('.setting, [data-shortcut]')) {
      const tips = [...row.querySelectorAll('[title]')].map((e) => e.getAttribute('title')).join(' ')
      row.hidden = !whole && !matchesQuery(`${row.textContent ?? ''} ${tips}`, q)
      if (!row.hidden) rows++
    }
    section.hidden = q ? !whole && !rows : section.dataset.section !== currentSection.value
    if (!section.hidden) shown++
  }
  nothingFound.value = !!q && !shown
  scroller.value?.scrollTo({ top: 0 })
}

// Asked for from elsewhere (the account menu item, a "Sign in again" button).
watch(
  () => view.section,
  (wanted) => {
    if (!wanted) return
    goTo(wanted)
    view.section = null
  },
  { immediate: true },
)
onMounted(showSections)
watch([query, currentSection], showSections, { flush: 'post' })

const select = (e: Event) => e.target as HTMLSelectElement
const input = (e: Event) => e.target as HTMLInputElement
const showWhatsNew = () => useTour().showOffer(RELEASES[0]!)
/** The releases whose tour can be taken again, newest first. */

/** A <select>'s choice, as the option's own value (the DOM only has text). */
const REPLY_STYLE_NOTES = {
  compact: 'Short, text-based replies. Cards and pictures only when they clearly help.',
  balanced: 'Cards and charts where they show something better than prose.',
  visual: 'Easy to scan: a one-line answer first, short parts, and cards, with a picture beside each item where one can be found.',
} as const
const replyStyleNote = computed(() => REPLY_STYLE_NOTES[prefs.replyStyle.get()])

function pick<T>(pref: Preference<T>, options: Option<T>[], e: Event) {
  const chosen = options[select(e).selectedIndex]
  if (chosen) pref.set(chosen.value)
}

const languageGroups = LANGUAGE_GROUPS.map((name) => ({ name, languages: LANGUAGES.filter((l) => l.group === name) }))
const languageOn = (id: string) => prefs.languages.get().includes(id)
const languageFiles = (l: LanguageEntry) => [...l.extensions.map((e) => `.${e}`), ...(l.fileNames ?? []).filter((n) => !n.startsWith('.'))].join(' ')
function setLanguage(id: string, on: boolean) {
  const kept = prefs.languages.get().filter((x) => x !== id)
  prefs.languages.set(on ? [...kept, id] : kept)
}

function setNumber(pref: NumberPreference, e: Event) {
  const box = input(e)
  if (box.value.trim() !== '') pref.set(Number(box.value))
  box.value = String(pref.get()) // what was kept (out of range is clamped, empty ignored)
}

const defaultModeDescription = computed(() => CHAT_MODES.find((m) => m.value === chat.defaultMode)?.description)
/** The saved model may not be in the list (it isn't loaded yet, or is no longer offered). */
const unlistedModel = computed(() => (chat.models.some((m) => m.value === chat.defaultModel) ? null : chat.defaultModel))
const unlistedLabel = computed(() => {
  if (chat.defaultModel === 'default') return 'Default'
  // A typed model id has a name; an alias that is gone is shown as it was saved.
  return chat.defaultModelOption?.value === chat.defaultModel ? chat.defaultModelOption.displayName : chat.defaultModel
})
const modelGroups = computed(() => groupModels(chat.models))

const effortDescription = computed(() => {
  if (chat.defaultEffortLevels.length) return ''
  return chat.models.length ? 'The default model has no effort levels.' : 'The choices appear once the agent has started.'
})
const shownDefaultEffort = computed(() => (chat.defaultEffort && chat.defaultEffortLevels.includes(chat.defaultEffort) ? chat.defaultEffort : ''))

const report = (what: string) => (e: unknown) => plugins.addLog('tinkr', 'error', `couldn't ${what}: ${String(e)}`)

async function editSettingsFile() {
  const path = settings.file
  if (!path) return
  await settings.flush() // so the file exists and is up to date
  if (await editor.open(path)) layout.show('editor')
}
const openReleases = () => {
  const page = newVersion.value?.url ?? RELEASES_PAGE
  return host.shell.openUrl({ url: page }).catch(report(`open ${page}`))
}
/** Confirmed by a check, so there is nothing to get. Unsure leaves the button usable. */
const isLatest = computed(() => upToDate.value && prefs.checkForUpdates.get())
const versionDescription = computed(() => {
  if (newVersion.value) return `Tinkr ${TINKR_VERSION}. Version ${newVersion.value.version} is available.`
  return isLatest.value ? `Tinkr ${TINKR_VERSION}. Up to date.` : `Tinkr ${TINKR_VERSION}.`
})
// The section coming into view, by picking it or by opening the panel on it, checks again.
const about = ref<HTMLElement>()
const aboutSeen = new IntersectionObserver((entries) => entries.some((e) => e.isIntersecting) && checkIfStale())
onMounted(() => about.value && aboutSeen.observe(about.value))
onBeforeUnmount(() => aboutSeen.disconnect())
const reveal = (path: string) => host.shell.reveal({ paths: [path] }).catch(report(`show ${path}`))
</script>

<template>
  <section class="settings" data-tk-part="settings" data-testid="settings">
    <div class="bar" :class="{ searching }">
      <button v-if="searching" type="button" class="tk-icon-button" title="Close search (Esc)" aria-label="Close search" @click="closeSearch"><AppIcon :icon="{ path: UI_ICONS.back }" :size="16" /></button>
      <input v-if="searching" ref="searchBox" v-model="query" type="search" class="tk-input" placeholder="Search settings" aria-label="Search settings" @keydown.esc="closeSearch" />
      <template v-else>
        <select class="jump" data-tk-part="settings.nav" aria-label="Go to section" :value="view.page === 'plugins' ? '' : entry" @change="choose(select($event).value)">
          <option v-for="n in SECTIONS" :key="n" :value="n">{{ n }}</option>
          <option value="">Plugin settings</option>
        </select>
        <button type="button" class="tk-icon-button" title="Search settings" aria-label="Search settings" @click="openSearch"><AppIcon :icon="{ path: PANEL_ICONS.search }" :size="16" /></button>
      </template>
    </div>
    <div class="side">
      <input v-model="query" type="search" class="tk-input search" placeholder="Search settings" aria-label="Search settings" data-testid="settings-search" />
      <nav aria-label="Settings sections" data-tk-part="settings.nav">
        <button v-for="n in SECTIONS" :key="n" type="button" :data-go="n" :aria-pressed="view.page === 'tinkr' && !query.trim() && entry === n" @click="goTo(n)">{{ n }}</button>
        <button type="button" class="plugins" data-page="plugins" :aria-pressed="view.page === 'plugins'" @click="choose('')">Plugin settings</button>
      </nav>
    </div>
    <p v-if="settings.error" class="error" role="alert">{{ settings.error }}</p>
    <div class="pane">
    <PluginSettings v-if="view.page === 'plugins'" />
    <!-- Hidden rather than removed, so it keeps its place while the other page shows. -->
    <div v-show="view.page === 'tinkr'" class="tinkr">
      <template v-if="entry === 'Panels' && !query.trim()">
        <select class="panel-jump tk-input" aria-label="Panel" :value="currentSection" @change="goTo(select($event).value)">
          <option v-for="p in PANEL_PAGES" :key="p.id" :value="p.name">{{ p.name }}</option>
        </select>
        <nav class="panel-list" aria-label="Panels">
          <button v-for="p in PANEL_PAGES" :key="p.id" type="button" :data-panel="p.id" :aria-pressed="currentSection === p.name" @click="goTo(p.name)">{{ p.name }}</button>
        </nav>
      </template>
      <div ref="scroller" class="scroll">
        <div class="column">
        <p v-if="nothingFound && !inAppearance" class="hint">No setting matches “{{ query }}”.</p>
        <p v-if="inAppearance" class="hint">Themes and see-through are in <button type="button" class="link" @click="plugins.executeCommand('view.appearance')">Appearance</button>.</p>
        <section data-section="General" data-tk-part="settings.section">
        <h2>General</h2>
        <div class="group">
          <SettingRow
            v-slot="{ bind }"
            label="Reopen the last folder"
            description="Open it again when Tinkr starts."
            :changed="!prefs.reopenFolder.isDefault()"
            @reset="prefs.reopenFolder.reset()"
          >
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="reopen-folder" :checked="prefs.reopenFolder.get()" @change="prefs.reopenFolder.set(input($event).checked)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Check for new versions"
            description="Asks GitHub at startup and every hour." tip="Says so if a newer Tinkr has been released. Nothing is downloaded or installed."
            :changed="!prefs.checkForUpdates.isDefault()"
            @reset="prefs.checkForUpdates.reset()"
          >
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="check-for-updates" :checked="prefs.checkForUpdates.get()" @change="prefs.checkForUpdates.set(input($event).checked)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Show what's new"
            description="After an update." tip="Offers a short tour of the new version's features. You can also open it any time, under About."
            :changed="!prefs.showWhatsNew.isDefault()"
            @reset="prefs.showWhatsNew.reset()"
          >
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="show-whats-new" :checked="prefs.showWhatsNew.get()" @change="prefs.showWhatsNew.set(input($event).checked)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Safe mode"
            description="Turns plugins off if one breaks Tinkr." :tip="`Keeps plugins off and shows the System theme. ${SAFE_MODE_KEYS} does the same from anywhere.`"
            :changed="!!plugins.safeMode"
            @reset="setSafeMode(false)"
          >
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="safe-mode-setting" :checked="!!plugins.safeMode" @change="setSafeMode(input($event).checked)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Show the side bar" tip="The strip of pinned panels on the left." :changed="rail.collapsed" @reset="rail.toggleCollapsed()">
            <input v-bind="bind" type="checkbox" class="tk-switch" :checked="!rail.collapsed" @change="rail.toggleCollapsed()" />
          </SettingRow>
        </div>

        </section>

        <section data-section="Account" data-tk-part="settings.section">
        <h2>Account</h2>
        <AccountSettings />
        <AgentAccounts />

        </section>

        <section data-section="Agents" data-tk-part="settings.section">
        <h2>Agents</h2>
        <AgentSettings />

        </section>

        <section data-section="Data" data-tk-part="settings.section">
        <h2>Data connections</h2>
        <DataSettings />

        </section>

        <section data-section="Cards" data-tk-part="settings.section">
        <h2>Card templates</h2>
        <CardSettings />

        </section>

        <section data-section="Memory" data-tk-part="settings.section">
        <h2>Memory</h2>
        <MemorySettings :shown="view.page === 'tinkr' && (currentSection === 'Memory' || !!query.trim())" />

        </section>

        <section data-section="Chat" data-tk-part="settings.section">
        <h2>Chat</h2>
        <div class="group">
          <SettingRow
            v-slot="{ bind }"
            label="Default mode"
            :description="defaultModeDescription" tip="What new chats start in."
            :changed="chat.defaultMode !== 'auto'"
            @reset="settings.setAppValue(KEY_DEFAULT_MODE, undefined)"
          >
            <select v-bind="bind" data-testid="default-mode" :value="chat.defaultMode" @change="settings.setAppValue(KEY_DEFAULT_MODE, select($event).value as ChatMode)">
              <option v-for="m in CHAT_MODES.filter((m) => m.value !== 'bypass')" :key="m.value" :value="m.value">{{ m.label }}</option>
            </select>
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Let auto mode edit plugins without asking"
            description="Changed code runs before you review it." tip="In auto mode, Claude changes plugin files without asking first. A plugin that’s on runs the new code as soon as it’s saved. Turning on a new plugin, or letting one run a new program, still asks. Applies from your next message."
            :changed="!prefs.autoPluginEdits.isDefault()"
            @reset="prefs.autoPluginEdits.reset()"
          >
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="auto-plugin-edits" :checked="prefs.autoPluginEdits.get()" @change="prefs.autoPluginEdits.set(input($event).checked)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Model for sub-agents"
            tip="The model Claude’s background sub-agents run on. Auto picks by what a mistake would cost. A model you ask for in a message still wins. Applies from your next message."
            :changed="!prefs.subagentModel.isDefault()"
            @reset="prefs.subagentModel.reset()"
          >
            <select v-bind="bind" data-testid="subagent-model" :value="prefs.subagentModel.get()" @change="prefs.subagentModel.set(input($event).value as SubagentModel)">
              <option v-for="o in SUBAGENT_MODEL_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Card for starting chats"
            tip="Tabs shows each chat’s instructions. Compact shows their names, with a button to review the instructions."
            :changed="!prefs.startCard.isDefault()"
            @reset="prefs.startCard.reset()"
          >
            <select v-bind="bind" data-testid="start-card" :value="prefs.startCard.get()" @change="prefs.startCard.set(input($event).value as StartCardLayout)">
              <option v-for="o in START_CARD_LAYOUTS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Hand off long chats"
            description="In tokens. 0 is never."
            tip="Once a Claude chat holds this many tokens, it writes a short brief and the chat carries on in a new session, which starts new helpers for unfinished work. A divider marks the spot. It saves tokens, since each step reads the whole chat again. 0: only when you ask (/handoff, or Hand off in the chat's menu). Otherwise at least 100000. “Keep this chat” in a chat’s menu leaves that one alone."
            :changed="!prefs.handOffAt.isDefault()"
            @reset="prefs.handOffAt.reset()"
          >
            <input v-bind="bind" type="number" data-testid="hand-off-at" :min="prefs.handOffAt.min" :max="prefs.handOffAt.max" :step="prefs.handOffAt.step" :value="prefs.handOffAt.get()" @change="setNumber(prefs.handOffAt, $event)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Autocompact size"
            description="In tokens. 0 is Claude Code’s own." tip="How many tokens a chat grows to before Claude compacts it by itself, for every model and every chat. 0 leaves it to Claude Code, which compacts 1M models at 1M. Otherwise at least 100000, for example 400000. Applies from your next message."
            :changed="!prefs.autoCompactWindow.isDefault()"
            @reset="prefs.autoCompactWindow.reset()"
          >
            <input v-bind="bind" type="number" data-testid="auto-compact-window" :min="prefs.autoCompactWindow.min" :max="prefs.autoCompactWindow.max" :step="prefs.autoCompactWindow.step" :value="prefs.autoCompactWindow.get()" @change="setNumber(prefs.autoCompactWindow, $event)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Default model"
            tip="What new chats start with. The picker under the message box changes just that chat."
            :changed="chat.defaultModel !== 'default'"
            @reset="chat.setDefaultModel('default')"
          >
            <select v-bind="bind" data-testid="setting-model" :value="chat.defaultModel" @change="chat.setDefaultModel(select($event).value)">
              <option v-if="unlistedModel" :value="unlistedModel">{{ unlistedLabel }}</option>
              <template v-for="g in modelGroups" :key="g.models[0]!.value">
                <optgroup v-if="g.family && g.models.length > 1" :label="g.family">
                  <option v-for="m in g.models" :key="m.value" :value="m.value">{{ modelLabel(m) }}</option>
                </optgroup>
                <option v-else :value="g.models[0]!.value">{{ modelLabel(g.models[0]!) }}</option>
              </template>
            </select>
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Default effort"
            :description="effortDescription" tip="How hard the model works on a reply, in new chats."
            :changed="chat.defaultEffort !== null"
            @reset="chat.setDefaultEffort(null)"
          >
            <select
              v-bind="bind"
              :disabled="!chat.defaultEffortLevels.length"
              data-testid="setting-effort"
              :value="shownDefaultEffort"
              @change="chat.setDefaultEffort((select($event).value || null) as EffortLevel | null)"
            >
              <option value="">Default</option>
              <option v-for="e in chat.defaultEffortLevels" :key="e" :value="e">{{ EFFORT_LABELS[e] }}</option>
            </select>
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Send messages with"
            :description="prefs.sendKey.get() === 'enter' ? 'Shift+Enter starts a new line.' : 'Enter starts a new line.'"
            :changed="!prefs.sendKey.isDefault()"
            @reset="prefs.sendKey.reset()"
          >
            <select v-bind="bind" data-testid="send-key" :value="prefs.sendKey.get()" @change="pick(prefs.sendKey, SEND_KEYS, $event)">
              <option v-for="o in SEND_KEYS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Dictation model"
            description="Used by the microphone button. The model is downloaded once, the first time you dictate, and works on this computer: your voice is never sent anywhere."
            :changed="!prefs.voiceModel.isDefault()"
            @reset="prefs.voiceModel.reset()"
          >
            <select v-bind="bind" data-testid="voice-model" :value="prefs.voiceModel.get()" @change="pick(prefs.voiceModel, VOICE_MODEL_OPTIONS, $event)">
              <option v-for="o in VOICE_MODEL_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Longest dictated phrase"
            description="In seconds."
            tip="Dictation settles what you said whenever you pause. If you talk this long without a pause, it settles the words so far and carries on, which keeps the faded preview from lagging. Raise it if you speak in long unbroken stretches. Applies the next time you start dictating."
            :changed="!prefs.voiceLongestPhrase.isDefault()"
            @reset="prefs.voiceLongestPhrase.reset()"
          >
            <input v-bind="bind" type="number" data-testid="voice-longest-phrase" :min="prefs.voiceLongestPhrase.min" :max="prefs.voiceLongestPhrase.max" :step="prefs.voiceLongestPhrase.step" :value="prefs.voiceLongestPhrase.get()" @change="setNumber(prefs.voiceLongestPhrase, $event)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Reply style"
            :description="replyStyleNote"
            tip="Changes what every agent is told about laying out its replies. It takes effect with your next message. Compact is short text. Balanced uses a card only where it helps. Visual lays answers out with structure and a picture beside each item, where the agent can find one."
            :changed="!prefs.replyStyle.isDefault()"
            @reset="prefs.replyStyle.reset()"
          >
            <select v-bind="bind" data-testid="reply-style" :value="prefs.replyStyle.get()" @change="pick(prefs.replyStyle, REPLY_STYLE_OPTIONS, $event)">
              <option v-for="o in REPLY_STYLE_OPTIONS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Flow chart crossings"
            description="Where one line crosses another."
            tip="How a flow chart draws a line that crosses another. Break with ticks stops the crossed line at a flat tick each side. Round and square hops carry it over. Plain crossing just lets the two lines meet. It applies to flow charts drawn after you change it."
            :changed="!prefs.flowCrossing.isDefault()"
            @reset="prefs.flowCrossing.reset()"
          >
            <select v-bind="bind" data-testid="flow-crossing" :value="prefs.flowCrossing.get()" @change="pick(prefs.flowCrossing, FLOW_CROSSINGS, $event)">
              <option v-for="o in FLOW_CROSSINGS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Reply cursor" tip="The block at the end of a reply while it is being written." :changed="!prefs.replyCursor.isDefault()" @reset="prefs.replyCursor.reset()">
            <select v-bind="bind" data-testid="reply-cursor" :value="prefs.replyCursor.get()" @change="pick(prefs.replyCursor, CURSOR_STYLES, $event)">
              <option v-for="o in CURSOR_STYLES" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Message box cursor" tip="The line where you type. Off hides it." :changed="!prefs.composerCursor.isDefault()" @reset="prefs.composerCursor.reset()">
            <select v-bind="bind" data-testid="composer-cursor" :value="prefs.composerCursor.get()" @change="pick(prefs.composerCursor, CURSOR_STYLES, $event)">
              <option v-for="o in CURSOR_STYLES" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Text size" description="In pixels." tip="Messages and the message box." :changed="!prefs.chatFontSize.isDefault()" @reset="prefs.chatFontSize.reset()">
            <input v-bind="bind" type="number" :min="prefs.chatFontSize.min" :max="prefs.chatFontSize.max" :step="prefs.chatFontSize.step" :value="prefs.chatFontSize.get()" @change="setNumber(prefs.chatFontSize, $event)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Content width" description="In pixels." tip="The widest the messages and the message box get. Raise it to use a wide chat panel; a narrow panel is always filled." :changed="!prefs.chatWidth.isDefault()" @reset="prefs.chatWidth.reset()">
            <input v-bind="bind" data-testid="chat-width" type="number" :min="prefs.chatWidth.min" :max="prefs.chatWidth.max" :step="prefs.chatWidth.step" :value="prefs.chatWidth.get()" @change="setNumber(prefs.chatWidth, $event)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Show cost estimates"
            tip="The estimated cost under each reply. On a subscription it isn't a charge."
            :changed="!prefs.showCost.isDefault()"
            @reset="prefs.showCost.reset()"
          >
            <input v-bind="bind" type="checkbox" class="tk-switch" :checked="prefs.showCost.get()" @change="prefs.showCost.set(input($event).checked)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Show Claude's questions one at a time"
            tip="When Claude asks several questions, shows them a page each, with Back and Next. Off lists them all on one card."
            :changed="!prefs.pagedQuestions.isDefault()"
            @reset="prefs.pagedQuestions.reset()"
          >
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="paged-questions" :checked="prefs.pagedQuestions.get()" @change="prefs.pagedQuestions.set(input($event).checked)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Show what Claude is doing, step by step"
            tip="Names the file or command in progress, shows the end of Claude's thinking and what sub-agents are up to, and folds runs of tool calls into one line. Off keeps the short 'Thinking…' line and a plain list of tool calls."
            :changed="!prefs.progressDetail.isDefault()"
            @reset="prefs.progressDetail.reset()"
          >
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="progress-detail" :checked="prefs.progressDetail.get()" @change="prefs.progressDetail.set(input($event).checked)" />
          </SettingRow>
        </div>
        <PictureSitesSettings />
        <MapTilesSettings />

        </section>

        <section data-section="Editor" data-tk-part="settings.section">
        <h2>Editor</h2>
        <div class="group">
          <SettingRow
            v-slot="{ bind }"
            label="Open when Claude changes a file"
            tip="Changed files are always listed above the message box, where you can open and review them."
            :changed="!prefs.openOnChange.isDefault()"
            @reset="prefs.openOnChange.reset()"
          >
            <select v-bind="bind" data-testid="open-on-change" :value="prefs.openOnChange.get()" @change="pick(prefs.openOnChange, OPEN_ON_CHANGE, $event)">
              <option v-for="o in OPEN_ON_CHANGE" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Keep Claude's changes without review"
            description="Clears them from the review list." tip="The changes are already in your files when you see them; accepting only clears them from the list above the message box. Never: you press Accept all (or Reject all) each time. Auto and Bypass: nothing is waiting for you when you've said not to be asked."
            :changed="!prefs.acceptChanges.isDefault()"
            @reset="prefs.acceptChanges.reset()"
          >
            <select v-bind="bind" data-testid="accept-changes" :value="prefs.acceptChanges.get()" @change="pick(prefs.acceptChanges, ACCEPT_CHANGES, $event)">
              <option v-for="o in ACCEPT_CHANGES" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Font size" description="In pixels." :changed="!prefs.editorFontSize.isDefault()" @reset="prefs.editorFontSize.reset()">
            <input v-bind="bind" type="number" data-testid="editor-font-size" :min="prefs.editorFontSize.min" :max="prefs.editorFontSize.max" :step="prefs.editorFontSize.step" :value="prefs.editorFontSize.get()" @change="setNumber(prefs.editorFontSize, $event)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Font" description="A font family for the code, such as Fira Code, monospace. Empty uses the theme's." tip="The font has to be installed. A theme can set --tk-editor-font instead." :changed="!prefs.editorFont.isDefault()" @reset="prefs.editorFont.reset()">
            <input v-bind="bind" type="text" class="tk-input" data-testid="editor-font" placeholder="Theme's font" :value="prefs.editorFont.get()" @change="prefs.editorFont.set(input($event).value)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Ligatures" description="Draw => and != as one symbol, in fonts that have them." :changed="!prefs.ligatures.isDefault()" @reset="prefs.ligatures.reset()">
            <select v-bind="bind" class="tk-input" data-testid="editor-ligatures" :value="prefs.ligatures.get()" @change="pick(prefs.ligatures, LIGATURES, $event)">
              <option v-for="o in LIGATURES" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Indent with" tip="What Tab and automatic indentation insert." :changed="!prefs.indentSize.isDefault()" @reset="prefs.indentSize.reset()">
            <select v-bind="bind" :value="prefs.indentSize.get()" @change="pick(prefs.indentSize, INDENT_SIZES, $event)">
              <option v-for="o in INDENT_SIZES" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Show the minimap" description="A small overview of the whole file on the right edge." tip="Click it to jump there, or drag the lighter box. Changes Claude made and Find matches are marked beside it. It hides itself when the editor is narrower than about 500 pixels." :changed="!prefs.minimap.isDefault()" @reset="prefs.minimap.reset()">
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="minimap" :checked="prefs.minimap.get()" @change="prefs.minimap.set(input($event).checked)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Minimap shows" description="Colored code, or plain blocks (faster in very large files)." :changed="!prefs.minimapText.isDefault()" @reset="prefs.minimapText.reset()">
            <select v-bind="bind" class="tk-input" data-testid="minimap-text" :disabled="!prefs.minimap.get()" :value="prefs.minimapText.get()" @change="prefs.minimapText.set(($event.target as HTMLSelectElement).value as MinimapText)">
              <option v-for="o in MINIMAP_TEXTS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Open files in a new side" description="Where a file you open goes when the editor is split." tip="Same side puts it in a tab of the side you are in. Beside puts it in the other side, or splits a new one if there is only one." :changed="!prefs.openIn.isDefault()" @reset="prefs.openIn.reset()">
            <select v-bind="bind" class="tk-input" data-testid="open-in" :value="prefs.openIn.get()" @change="prefs.openIn.set(($event.target as HTMLSelectElement).value as OpenIn)">
              <option v-for="o in OPEN_IN" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Dim the side you are not in" description="Makes it clear where typing goes." :changed="!prefs.dimSide.isDefault()" @reset="prefs.dimSide.reset()">
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="dim-side" :checked="prefs.dimSide.get()" @change="prefs.dimSide.set(input($event).checked)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Wrap long lines" :changed="!prefs.wordWrap.isDefault()" @reset="prefs.wordWrap.reset()">
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="word-wrap" :checked="prefs.wordWrap.get()" @change="prefs.wordWrap.set(input($event).checked)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Color brackets by depth" tip="Nested brackets take three colors in turn, so a long expression is easier to read. Brackets in strings and comments are left alone." :changed="!prefs.bracketColors.isDefault()" @reset="prefs.bracketColors.reset()">
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="bracket-colors" :checked="prefs.bracketColors.get()" @change="prefs.bracketColors.set(input($event).checked)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Open Markdown as" :changed="!prefs.markdownView.isDefault()" @reset="prefs.markdownView.reset()">
            <select v-bind="bind" class="tk-input" data-testid="markdown-view" :value="prefs.markdownView.get()" @change="prefs.markdownView.set(($event.target as HTMLSelectElement).value as MarkdownView)">
              <option v-for="o in MARKDOWN_VIEWS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Review Claude's changes" :changed="!prefs.reviewLayout.isDefault()" @reset="prefs.reviewLayout.reset()">
            <select v-bind="bind" class="tk-input" data-testid="review-layout-setting" :value="prefs.reviewLayout.get()" @change="prefs.reviewLayout.set(($event.target as HTMLSelectElement).value as ReviewLayout)">
              <option v-for="o in REVIEW_LAYOUTS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Suggest words while typing" tip="Shows a list of words from the file, and the language's own words, as you type. Ctrl+Space opens it by hand; Enter or Tab takes the highlighted one." :changed="!prefs.autocomplete.isDefault()" @reset="prefs.autocomplete.reset()">
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="autocomplete" :checked="prefs.autocomplete.get()" @change="prefs.autocomplete.set(input($event).checked)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Code intelligence (language servers)" tip="Starts a language server for the files you open: suggestions that know the language, hover text, go to definition (F12) and errors. A server is a program that reads the project's files, like the one VS Code runs. Tinkr ships servers for JavaScript, TypeScript, HTML, CSS and JSON; plugins can add more." :changed="!prefs.languageServers.isDefault()" @reset="prefs.languageServers.reset()">
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="language-servers" :checked="prefs.languageServers.get()" @change="prefs.languageServers.set(input($event).checked)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Show errors and warnings" tip="Underlines problems that language servers find, and lists them on hover. Needs code intelligence." :changed="!prefs.diagnostics.isDefault()" @reset="prefs.diagnostics.reset()">
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="diagnostics" :checked="prefs.diagnostics.get()" :disabled="!prefs.languageServers.get()" @change="prefs.diagnostics.set(input($event).checked)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Offer more language servers" tip="When you open a C#, Python, Rust or Go file and no server is installed, a notice offers to install one with the language's own tool (dotnet, pip, rustup, go). Nothing is installed until you press Install." :changed="!prefs.offerServers.isDefault()" @reset="prefs.offerServers.reset()">
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="offer-servers" :checked="prefs.offerServers.get()" :disabled="!prefs.languageServers.get()" @change="prefs.offerServers.set(input($event).checked)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Smarter colors" tip="Lets the language server color names by what they are (a browser global like document, a class, a function), on top of the grammar's colors. Needs code intelligence." :changed="!prefs.semanticHighlighting.isDefault()" @reset="prefs.semanticHighlighting.reset()">
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="semantic-highlighting" :checked="prefs.semanticHighlighting.get()" :disabled="!prefs.languageServers.get()" @change="prefs.semanticHighlighting.set(input($event).checked)" />
          </SettingRow>
          <LanguageServerList />
        </div>

        <h3 class="sub">Languages</h3>
        <p class="hint sub-note">A language that is off shows its files as plain text. Each one loads only when a file needs it.</p>
        <div v-for="g in languageGroups" :key="g.name" class="group lang-group" :data-language-group="g.name">
          <h4>{{ g.name }}</h4>
          <SettingRow v-for="l in g.languages" :key="l.id" v-slot="{ bind }" :label="l.name" :description="languageFiles(l)" :changed="languageOn(l.id) !== l.defaultOn" @reset="setLanguage(l.id, l.defaultOn)">
            <input v-bind="bind" type="checkbox" class="tk-switch" :data-testid="`language-${l.id}`" :checked="languageOn(l.id)" @change="setLanguage(l.id, input($event).checked)" />
          </SettingRow>
        </div>

        </section>

        <section data-section="Terminal" data-tk-part="settings.section">
        <h2>Terminal</h2>
        <div class="group">
          <SettingRow v-slot="{ bind }" label="Font size" description="In pixels." :changed="!prefs.terminalFontSize.isDefault()" @reset="prefs.terminalFontSize.reset()">
            <input v-bind="bind" type="number" :min="prefs.terminalFontSize.min" :max="prefs.terminalFontSize.max" :step="prefs.terminalFontSize.step" :value="prefs.terminalFontSize.get()" @change="setNumber(prefs.terminalFontSize, $event)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Scrollback" description="Lines kept." tip="Lines kept above the screen." :changed="!prefs.terminalScrollback.isDefault()" @reset="prefs.terminalScrollback.reset()">
            <input v-bind="bind" type="number" :min="prefs.terminalScrollback.min" :max="prefs.terminalScrollback.max" :step="prefs.terminalScrollback.step" :value="prefs.terminalScrollback.get()" @change="setNumber(prefs.terminalScrollback, $event)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Blinking cursor" :changed="!prefs.cursorBlink.isDefault()" @reset="prefs.cursorBlink.reset()">
            <input v-bind="bind" type="checkbox" class="tk-switch" :checked="prefs.cursorBlink.get()" @change="prefs.cursorBlink.set(input($event).checked)" />
          </SettingRow>
        </div>

        </section>

        <section data-section="Browser" data-tk-part="settings.section">
        <h2>Browser</h2>
        <div class="group">
          <SettingRow
            v-slot="{ bind }"
            label="Web links open"
            tip="Links in the chat and terminal. Ctrl or middle click on a chat link always uses the system browser."
            :changed="!prefs.openLinks.isDefault()"
            @reset="prefs.openLinks.reset()"
          >
            <select v-bind="bind" :value="prefs.openLinks.get()" @change="pick(prefs.openLinks, LINK_TARGETS, $event)">
              <option v-for="o in LINK_TARGETS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Search engine"
            tip="Where words typed in the address bar go."
            :changed="!prefs.browserSearch.isDefault()"
            @reset="prefs.browserSearch.reset()"
          >
            <select v-bind="bind" :value="prefs.browserSearch.get()" @change="pick(prefs.browserSearch, SEARCH_ENGINES, $event)">
              <option v-for="o in SEARCH_ENGINES" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Browsing data" :description="cleared || 'Cookies, cache and sign-ins.'" tip="Of the Browser panel." :changed="false">
            <button v-bind="bind" class="tk-button" :disabled="!browser.supported" @click="clearBrowsingData">Clear browsing data</button>
          </SettingRow>
        </div>
        </section>

        <section data-section="Chats" data-tk-part="settings.section">
        <h2>Chats</h2>
        <div class="group">
          <PanelRows :rows="PANEL_ROWS.Chats!" />
          <SettingRow label="Order" :description="chatOrder.get().length ? 'Your own order, from dragging chats.' : 'Newest first. Drag chats to make your own order.'">
            <button type="button" class="tk-button" :disabled="!chatOrder.get().length" @click="chatOrder.set([])">Sort by date</button>
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Chats shown per project"
            description="0 shows all." tip="How many of a project's chats the Chats list shows before a Show more button. The open chat and any that need you always show."
            :changed="!prefs.projectChats.isDefault()"
            @reset="prefs.projectChats.reset()"
          >
            <input v-bind="bind" type="number" data-testid="project-chats" :min="prefs.projectChats.min" :max="prefs.projectChats.max" step="1" :value="prefs.projectChats.get()" @change="setNumber(prefs.projectChats, $event)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Deepest chat nesting"
            description="1 to 5 levels." tip="How many levels of chats can be nested under a chat in the Chats list."
            :changed="!prefs.chatDepth.isDefault()"
            @reset="prefs.chatDepth.reset()"
          >
            <input v-bind="bind" type="number" data-testid="chat-depth" :min="prefs.chatDepth.min" :max="prefs.chatDepth.max" step="1" :value="prefs.chatDepth.get()" @change="setNumber(prefs.chatDepth, $event)" />
          </SettingRow>
        </div>
        </section>

        <section v-for="name in ROW_PAGES" :key="name" :data-section="name" data-tk-part="settings.section">
        <h2>{{ name }}</h2>
        <div class="group"><PanelRows :rows="PANEL_ROWS[name]!" /></div>
        </section>

        <section data-section="Sound" data-tk-part="settings.section">
        <h2>Sound</h2>
        <SoundSettings />
        <NotificationSettings />

        </section>

        <section data-section="Shortcuts" data-tk-part="settings.section">
        <h2>Keyboard shortcuts</h2>
        <ShortcutSettings />

        </section>

        <section data-section="Files" data-tk-part="settings.section">
        <h2>Files</h2>
        <div v-if="settings.file" class="group">
          <SettingRow
            label="Settings file"
            :description="settings.file" tip="Saved edits apply right away, except the “plugins” section, which is only read at startup."
          >
            <button type="button" class="tk-icon-button" title="Edit" aria-label="Edit the settings file" data-testid="edit-settings" @click="editSettingsFile"><AppIcon :icon="{ path: UI_ICONS.rename }" :size="16" /></button>
            <button type="button" class="tk-icon-button" title="Show in folder" aria-label="Show the settings file in its folder" @click="reveal(settings.file!)"><AppIcon :icon="{ path: UI_ICONS.folder }" :size="16" /></button>
          </SettingRow>
        </div>
        <p v-else class="hint">Settings files on disk are off, so changes last until Tinkr closes. See the Console.</p>

        </section>

        <section ref="about" data-section="About" data-tk-part="settings.section">
        <h2>About</h2>
        <div class="group">
          <SettingRow label="Version" :description="versionDescription" tip="Tinkr doesn't update itself; newer versions are on GitHub.">
            <button type="button" class="tk-button" data-testid="latest-release" :disabled="isLatest" :title="isLatest ? 'You have the latest version' : undefined" @click="openReleases">Latest release</button>
          </SettingRow>
          <SettingRow label="What's new" description="What changed in this and earlier versions.">
            <button type="button" class="tk-button" data-testid="open-whats-new" @click="showWhatsNew">Open</button>
          </SettingRow>
        </div>
        </section>
        </div>
      </div>
    </div>
    </div>
  </section>
</template>

<style scoped>
.settings { flex: 1; min-height: 0; display: flex; flex-direction: column; font-size: calc(13px * var(--tk-text-scale)); container-type: inline-size; position: relative; }
/* Narrow: one row above the settings. Wide: a list down the side. */
.bar { display: flex; align-items: center; gap: 4px; padding: 5px 6px 9px; border-bottom: 1px solid var(--tk-border); }
.bar .tk-input { flex: 1; width: 0; }
.jump { flex: 1; min-width: 0; margin-right: auto; border: 0; background: none; color: var(--tk-text); font-weight: 600; }
.side { display: none; }
.pane, .tinkr { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; }
nav { display: flex; flex-direction: column; gap: 2px; }
nav button { flex: none; overflow: hidden; padding: var(--tk-row-padding) 10px; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); text-align: left; text-overflow: ellipsis; white-space: nowrap; }
nav button:hover { background: var(--tk-surface-2); color: var(--tk-text); }
nav button[aria-pressed='true'] { background: var(--tk-selection); color: var(--tk-text); }
nav .plugins { position: relative; margin-top: 9px; }
nav .plugins::before { content: ''; position: absolute; left: 6px; right: 6px; top: -6px; height: 1px; background: var(--tk-border); }
nav .plugins { overflow: visible; }
.scroll { flex: 1; min-height: 0; overflow: auto; padding: 0 12px 24px; }
.column { max-width: 640px; margin: 0 auto; }
.link { padding: 0; border: 0; background: none; color: var(--tk-accent); }
@container (min-width: 520px) {
  .bar { display: none; }
  .side { display: flex; flex-direction: column; gap: 6px; position: absolute; inset: 0 auto 0 0; width: 170px; padding: 8px; overflow-y: auto; border-right: 1px solid var(--tk-border); }
  .search { flex: none; width: 100%; }
  .pane, .error { margin-left: 170px; }
}
.panel-jump { flex: none; margin: 8px 12px 0; }
.panel-list { display: none; }
@container (min-width: 700px) {
  .tinkr { flex-direction: row; }
  .panel-jump { display: none; }
  .panel-list { display: flex; flex: none; width: 130px; padding: 8px; overflow-y: auto; border-right: 1px solid var(--tk-border); }
}
/* The search hides rows, which set their own `display`. */
.tinkr :deep([hidden]) { display: none !important; }
h2 { margin: 0; padding: 16px 2px 6px; font-size: calc(12px * var(--tk-text-scale)); text-transform: uppercase; letter-spacing: 0.05em; color: var(--tk-text-muted); }
h3.sub { margin: 0; padding: 16px 2px 2px; font-size: calc(12px * var(--tk-text-scale)); text-transform: uppercase; letter-spacing: 0.05em; color: var(--tk-text-muted); }
.sub-note { margin: 0 2px 8px; }
.lang-group { margin-bottom: 10px; }
.lang-group h4 { margin: 0; padding: 8px 12px 4px; font-size: calc(11px * var(--tk-text-scale)); font-weight: 600; text-transform: uppercase; letter-spacing: 0.04em; color: var(--tk-text-muted); }
.group { border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; overflow-wrap: anywhere; }
.hint { color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.error { margin: 0; padding: 6px 12px; background: var(--tk-danger-bg); color: var(--tk-danger); }
</style>
