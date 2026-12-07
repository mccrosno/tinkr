<script setup lang="ts">
// The Settings panel, in two pages. "Tinkr": how Tinkr behaves, one section at a time,
// picked from a side list with a search box above it (a drop-down instead of the list in
// a narrow panel); searching shows the matches from every section. "Plugin settings":
// each plugin's own, like a game's mod menu.
import { computed, onMounted, ref, watch } from 'vue'
import type { SubagentModel } from '../../shared/subagentModel'
import { openUrl, revealItemInDir } from '@tauri-apps/plugin-opener'
import { matchesQuery } from '../app/paletteSearch'
import { EFFORT_LABELS, groupModels, modelLabel } from '../chat/models'
import { INDENT_SIZES, LINK_TARGETS, ACCEPT_CHANGES, OPEN_ON_CHANGE, SEARCH_ENGINES, SEND_KEYS, START_CARD_LAYOUTS, type StartCardLayout, SUBAGENT_MODEL_OPTIONS, prefs, type NumberPreference, type Option, type Preference } from '../app/preferences'
import { newVersion, RELEASES_PAGE } from '../app/updates'
import type { ChatMode, EffortLevel } from '../agent/types'
import { SAFE_MODE_KEYS, setSafeMode } from '../plugins/safeMode'
import { TINKR_VERSION } from '../plugins/version'
import { useAppearance } from '../stores/appearance'
import { useBrowser } from '../stores/browser'
import { CHAT_MODES, KEY_DEFAULT_MODE, useChat } from '../stores/chat'
import { useEditor } from '../stores/editor'
import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import { useRail } from '../stores/rail'
import { useSettings } from '../stores/settings'
import { useSettingsView, type SettingsPage } from '../stores/settingsView'
import AgentAccounts from './settings/AgentAccounts.vue'
import AccountSettings from './settings/AccountSettings.vue'
import AgentSettings from './settings/AgentSettings.vue'
import MemorySettings from './settings/MemorySettings.vue'
import PluginSettings from './settings/PluginSettings.vue'
import SettingRow from './settings/SettingRow.vue'
import ShortcutSettings from './settings/ShortcutSettings.vue'
import NotificationSettings from './settings/NotificationSettings.vue'
import PictureSitesSettings from './settings/PictureSitesSettings.vue'
import SoundSettings from './settings/SoundSettings.vue'
import TransparencySettings from './TransparencySettings.vue'

const appearance = useAppearance()
const browser = useBrowser()
const chat = useChat()
const editor = useEditor()
const layout = useLayout()
const plugins = usePlugins()
const rail = useRail()
const settings = useSettings()
const view = useSettingsView()

const PAGES: { value: SettingsPage; label: string }[] = [
  { value: 'tinkr', label: 'Tinkr' },
  { value: 'plugins', label: 'Plugin settings' },
]

const SECTIONS = ['General', 'Account', 'Agents', 'Memory', 'Chat', 'Editor', 'Terminal', 'Browser', 'Sound', 'Appearance', 'Shortcuts', 'Files', 'About'] as const
/** What the "Clear browsing data" button last did. */
const cleared = ref('')
async function clearBrowsingData() {
  cleared.value = 'Clearing…'
  cleared.value = await browser.clearData().then(() => 'Cleared.', (e) => `Couldn't clear it: ${e}`)
}

const scroller = ref<HTMLElement>()
const currentSection = ref<string>(SECTIONS[0])
const query = ref('')
const nothingFound = ref(false)

function goTo(section: string) {
  query.value = ''
  currentSection.value = section
}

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
      row.hidden = !whole && !matchesQuery(row.textContent ?? '', q)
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

/** A <select>'s choice, as the option's own value (the DOM only has text). */
function pick<T>(pref: Preference<T>, options: Option<T>[], e: Event) {
  const chosen = options[select(e).selectedIndex]
  if (chosen) pref.set(chosen.value)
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
  if (chat.defaultEffortLevels.length) return 'How hard the model works on a reply, in new chats.'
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
  return openUrl(page).catch(report(`open ${page}`))
}
const versionDescription = computed(() =>
  newVersion.value
    ? `Tinkr ${TINKR_VERSION}. Version ${newVersion.value.version} is available on GitHub.`
    : `Tinkr ${TINKR_VERSION}. It doesn't update itself; newer versions are on GitHub.`,
)
const reveal = (path: string) => revealItemInDir(path).catch(report(`show ${path}`))
</script>

<template>
  <section class="settings" data-testid="settings">
    <div class="pages" role="group" aria-label="Settings pages">
      <button v-for="p in PAGES" :key="p.value" type="button" :data-page="p.value" :aria-pressed="view.page === p.value" @click="view.page = p.value">{{ p.label }}</button>
    </div>
    <p v-if="settings.error" class="error" role="alert">{{ settings.error }}</p>
    <PluginSettings v-if="view.page === 'plugins'" />
    <!-- Hidden rather than removed, so it keeps its place while the other page shows. -->
    <div v-show="view.page === 'tinkr'" class="tinkr">
      <div class="side">
        <input v-model="query" type="search" class="tk-input search" placeholder="Search settings" aria-label="Search settings" data-testid="settings-search" />
        <nav aria-label="Settings sections">
          <button v-for="n in SECTIONS" :key="n" type="button" :data-go="n" :aria-pressed="!query.trim() && currentSection === n" @click="goTo(n)">{{ n }}</button>
        </nav>
        <select class="jump" aria-label="Go to section" :value="currentSection" @change="goTo(select($event).value)">
          <option v-for="n in SECTIONS" :key="n" :value="n">{{ n }}</option>
        </select>
      </div>
      <div ref="scroller" class="scroll">
        <div class="column">
        <p v-if="nothingFound" class="hint">No setting matches “{{ query }}”.</p>
        <section data-section="General">
        <h2>General</h2>
        <div class="group">
          <SettingRow
            v-slot="{ bind }"
            label="Reopen the last folder"
            description="Open the folder you were working in when Tinkr starts."
            :changed="!prefs.reopenFolder.isDefault()"
            @reset="prefs.reopenFolder.reset()"
          >
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="reopen-folder" :checked="prefs.reopenFolder.get()" @change="prefs.reopenFolder.set(input($event).checked)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Check for new versions"
            description="At startup, ask GitHub whether a newer Tinkr has been released, and say so if one has. Nothing is downloaded or installed."
            :changed="!prefs.checkForUpdates.isDefault()"
            @reset="prefs.checkForUpdates.reset()"
          >
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="check-for-updates" :checked="prefs.checkForUpdates.get()" @change="prefs.checkForUpdates.set(input($event).checked)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Safe mode"
            :description="`Keeps plugins off and shows the System theme, for when one of them breaks Tinkr. ${SAFE_MODE_KEYS} does the same from anywhere.`"
            :changed="!!plugins.safeMode"
            @reset="setSafeMode(false)"
          >
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="safe-mode-setting" :checked="!!plugins.safeMode" @change="setSafeMode(input($event).checked)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Show the side bar" description="The strip of pinned panels on the left." :changed="rail.collapsed" @reset="rail.toggleCollapsed()">
            <input v-bind="bind" type="checkbox" class="tk-switch" :checked="!rail.collapsed" @change="rail.toggleCollapsed()" />
          </SettingRow>
        </div>

        </section>

        <section data-section="Account">
        <h2>Account</h2>
        <AccountSettings />
        <AgentAccounts />

        </section>

        <section data-section="Agents">
        <h2>Agents</h2>
        <AgentSettings />

        </section>

        <section data-section="Memory">
        <h2>Memory</h2>
        <MemorySettings :shown="view.page === 'tinkr' && (currentSection === 'Memory' || !!query.trim())" />

        </section>

        <section data-section="Chat">
        <h2>Chat</h2>
        <div class="group">
          <SettingRow
            v-slot="{ bind }"
            label="Default mode"
            :description="`What new chats start in. ${defaultModeDescription}`"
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
            description="In auto mode, Claude changes plugin files without asking first. A plugin that’s on runs the new code as soon as it’s saved, before you can review it. Turning on a new plugin, or letting one run a new program, still asks. Applies from your next message."
            :changed="!prefs.autoPluginEdits.isDefault()"
            @reset="prefs.autoPluginEdits.reset()"
          >
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="auto-plugin-edits" :checked="prefs.autoPluginEdits.get()" @change="prefs.autoPluginEdits.set(input($event).checked)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Model for sub-agents"
            description="The model Claude’s background sub-agents run on. Auto picks by what a mistake would cost. A model you ask for in a message still wins. Applies from your next message."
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
            description="Tabs shows each chat’s instructions. Compact shows their names, with a button to review the instructions."
            :changed="!prefs.startCard.isDefault()"
            @reset="prefs.startCard.reset()"
          >
            <select v-bind="bind" data-testid="start-card" :value="prefs.startCard.get()" @change="prefs.startCard.set(input($event).value as StartCardLayout)">
              <option v-for="o in START_CARD_LAYOUTS" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Deepest chat nesting"
            description="How many levels of chats can be nested under a chat in the Chats list, from 1 to 5."
            :changed="!prefs.chatDepth.isDefault()"
            @reset="prefs.chatDepth.reset()"
          >
            <input v-bind="bind" type="number" data-testid="chat-depth" :min="prefs.chatDepth.min" :max="prefs.chatDepth.max" step="1" :value="prefs.chatDepth.get()" @change="setNumber(prefs.chatDepth, $event)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Autocompact size"
            description="How many tokens a chat grows to before Claude compacts it by itself, for every model and every chat. 0 leaves it to Claude Code, which compacts 1M models at 1M. Otherwise at least 100000, for example 400000. Applies from your next message."
            :changed="!prefs.autoCompactWindow.isDefault()"
            @reset="prefs.autoCompactWindow.reset()"
          >
            <input v-bind="bind" type="number" data-testid="auto-compact-window" :min="prefs.autoCompactWindow.min" :max="prefs.autoCompactWindow.max" :step="prefs.autoCompactWindow.step" :value="prefs.autoCompactWindow.get()" @change="setNumber(prefs.autoCompactWindow, $event)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Default model"
            description="What new chats start with. The picker under the message box changes just that chat."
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
            :description="effortDescription"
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
          <SettingRow v-slot="{ bind }" label="Text size" description="Messages and the message box, in pixels." :changed="!prefs.chatFontSize.isDefault()" @reset="prefs.chatFontSize.reset()">
            <input v-bind="bind" type="number" :min="prefs.chatFontSize.min" :max="prefs.chatFontSize.max" :step="prefs.chatFontSize.step" :value="prefs.chatFontSize.get()" @change="setNumber(prefs.chatFontSize, $event)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Show cost estimates"
            description="The estimated cost under each reply. On a subscription it isn't a charge."
            :changed="!prefs.showCost.isDefault()"
            @reset="prefs.showCost.reset()"
          >
            <input v-bind="bind" type="checkbox" class="tk-switch" :checked="prefs.showCost.get()" @change="prefs.showCost.set(input($event).checked)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Show Claude's questions one at a time"
            description="When Claude asks several questions, shows them a page each, with Back and Next. Off lists them all on one card."
            :changed="!prefs.pagedQuestions.isDefault()"
            @reset="prefs.pagedQuestions.reset()"
          >
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="paged-questions" :checked="prefs.pagedQuestions.get()" @change="prefs.pagedQuestions.set(input($event).checked)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Show what Claude is doing, step by step"
            description="Names the file or command in progress, shows the end of Claude's thinking and what sub-agents are up to, and folds runs of tool calls into one line. Off keeps the short 'Thinking…' line and a plain list of tool calls."
            :changed="!prefs.progressDetail.isDefault()"
            @reset="prefs.progressDetail.reset()"
          >
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="progress-detail" :checked="prefs.progressDetail.get()" @change="prefs.progressDetail.set(input($event).checked)" />
          </SettingRow>
        </div>
        <PictureSitesSettings />

        </section>

        <section data-section="Editor">
        <h2>Editor</h2>
        <div class="group">
          <SettingRow
            v-slot="{ bind }"
            label="Open when Claude changes a file"
            description="Changed files are always listed above the message box, where you can open and review them."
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
            description="The changes are already in your files when you see them; accepting only clears them from the list above the message box. Never: you press Accept all (or Reject all) each time. Auto and Bypass: nothing is waiting for you when you've said not to be asked."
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
          <SettingRow v-slot="{ bind }" label="Indent with" description="What Tab and automatic indentation insert." :changed="!prefs.indentSize.isDefault()" @reset="prefs.indentSize.reset()">
            <select v-bind="bind" :value="prefs.indentSize.get()" @change="pick(prefs.indentSize, INDENT_SIZES, $event)">
              <option v-for="o in INDENT_SIZES" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Wrap long lines" :changed="!prefs.wordWrap.isDefault()" @reset="prefs.wordWrap.reset()">
            <input v-bind="bind" type="checkbox" class="tk-switch" data-testid="word-wrap" :checked="prefs.wordWrap.get()" @change="prefs.wordWrap.set(input($event).checked)" />
          </SettingRow>
        </div>

        </section>

        <section data-section="Terminal">
        <h2>Terminal</h2>
        <div class="group">
          <SettingRow v-slot="{ bind }" label="Font size" description="In pixels." :changed="!prefs.terminalFontSize.isDefault()" @reset="prefs.terminalFontSize.reset()">
            <input v-bind="bind" type="number" :min="prefs.terminalFontSize.min" :max="prefs.terminalFontSize.max" :step="prefs.terminalFontSize.step" :value="prefs.terminalFontSize.get()" @change="setNumber(prefs.terminalFontSize, $event)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Scrollback" description="Lines kept above the screen." :changed="!prefs.terminalScrollback.isDefault()" @reset="prefs.terminalScrollback.reset()">
            <input v-bind="bind" type="number" :min="prefs.terminalScrollback.min" :max="prefs.terminalScrollback.max" :step="prefs.terminalScrollback.step" :value="prefs.terminalScrollback.get()" @change="setNumber(prefs.terminalScrollback, $event)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Blinking cursor" :changed="!prefs.cursorBlink.isDefault()" @reset="prefs.cursorBlink.reset()">
            <input v-bind="bind" type="checkbox" class="tk-switch" :checked="prefs.cursorBlink.get()" @change="prefs.cursorBlink.set(input($event).checked)" />
          </SettingRow>
        </div>

        </section>

        <section data-section="Browser">
        <h2>Browser</h2>
        <div class="group">
          <SettingRow
            v-slot="{ bind }"
            label="Web links open"
            description="Links in the chat and terminal. Ctrl or middle click on a chat link always uses the system browser."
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
            description="Where words typed in the address bar go."
            :changed="!prefs.browserSearch.isDefault()"
            @reset="prefs.browserSearch.reset()"
          >
            <select v-bind="bind" :value="prefs.browserSearch.get()" @change="pick(prefs.browserSearch, SEARCH_ENGINES, $event)">
              <option v-for="o in SEARCH_ENGINES" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Browsing data" :description="cleared || 'Cookies, cache and sign-ins of the Browser panel.'" :changed="false">
            <button v-bind="bind" class="tk-button" :disabled="!browser.supported" @click="clearBrowsingData">Clear browsing data</button>
          </SettingRow>
        </div>
        </section>

        <section data-section="Sound">
        <h2>Sound</h2>
        <SoundSettings />
        <NotificationSettings />

        </section>

        <section data-section="Appearance">
        <h2>Appearance</h2>
        <div class="group">
          <SettingRow v-slot="{ bind }" label="Theme" :changed="appearance.selectedId !== 'system'" @reset="appearance.select('system')">
            <select v-bind="bind" data-testid="setting-theme" :value="appearance.theme.id" @change="appearance.select(select($event).value)">
              <option v-for="t in appearance.themes" :key="t.id" :value="t.id">{{ t.name }}</option>
            </select>
            <button type="button" class="tk-button" @click="plugins.executeCommand('view.appearance')">Previews…</button>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Reduce effects" description="Turns off the blur over a theme’s picture.">
            <input v-bind="bind" type="checkbox" class="tk-switch" :checked="appearance.reduceEffects === true" @change="appearance.setReduceEffects(input($event).checked)" />
          </SettingRow>
        </div>

        <TransparencySettings class="see-through" />

        </section>

        <section data-section="Shortcuts">
        <h2>Keyboard shortcuts</h2>
        <div class="group"><ShortcutSettings /></div>

        </section>

        <section data-section="Files">
        <h2>Files</h2>
        <div v-if="settings.file" class="group">
          <SettingRow
            label="Settings file"
            :description="`${settings.file}. Saved edits apply right away, except the “plugins” section, which is only read at startup.`"
          >
            <button type="button" class="tk-button" data-testid="edit-settings" @click="editSettingsFile">Edit</button>
            <button type="button" class="tk-button" @click="reveal(settings.file!)">Show</button>
          </SettingRow>
          <SettingRow v-if="appearance.folder" label="Theme files" :description="`${appearance.folder.dir}. Each .json file there is a theme.`">
            <button type="button" class="tk-button" @click="reveal(appearance.folder!.dir)">Show</button>
          </SettingRow>
        </div>
        <p v-else class="hint">Settings files on disk are off, so changes last until Tinkr closes. See the Console.</p>

        </section>

        <section data-section="About">
        <h2>About</h2>
        <div class="group">
          <SettingRow label="Version" :description="versionDescription">
            <button type="button" class="tk-button" data-testid="latest-release" @click="openReleases">Latest release</button>
          </SettingRow>
        </div>
        </section>
        </div>
      </div>
    </div>
  </section>
</template>

<style scoped>
.settings { flex: 1; min-height: 0; display: flex; flex-direction: column; font-size: 13px; }
.pages { display: flex; flex-wrap: wrap; gap: 4px; padding: 6px 8px; border-bottom: 1px solid var(--tk-border); }
.pages button { padding: 4px 14px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); font-weight: 600; }
.pages button:hover { color: var(--tk-text); }
.pages button[aria-pressed='true'] { border-color: var(--tk-accent); background: var(--tk-surface-2); color: var(--tk-text); }
.tinkr { position: relative; flex: 1; min-height: 0; display: flex; flex-direction: column; container-type: inline-size; }
/* Narrow: search and a drop-down above the settings. Wide: a list down the side. */
.side { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px; border-bottom: 1px solid var(--tk-border); }
.search, .jump { flex: 1 1 120px; min-width: 0; }
.jump { height: var(--tk-control-height); padding: 0 6px; background: var(--tk-bg); color: var(--tk-text); border: 1px solid var(--tk-border); border-radius: var(--tk-radius-sm); }
nav { display: none; }
nav button { overflow: hidden; padding: var(--tk-row-padding) 10px; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); text-align: left; text-overflow: ellipsis; white-space: nowrap; }
nav button:hover { background: var(--tk-surface-2); color: var(--tk-text); }
nav button[aria-pressed='true'] { background: var(--tk-selection); color: var(--tk-text); }
.scroll { flex: 1; min-height: 0; overflow: auto; padding: 0 12px 24px; }
.column { max-width: 640px; margin: 0 auto; }
@container (min-width: 520px) {
  .tinkr > .side { flex-direction: column; flex-wrap: nowrap; width: 170px; height: 100%; overflow-y: auto; border-right: 1px solid var(--tk-border); border-bottom: 0; }
  .search { flex: none; width: 100%; }
  .jump { display: none; }
  nav { display: flex; flex-direction: column; gap: 2px; }
  .tinkr > .scroll { position: absolute; inset: 0 0 0 170px; }
}
/* The search hides rows, which set their own `display`. */
.tinkr :deep([hidden]) { display: none !important; }
h2 { margin: 0; padding: 16px 2px 6px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--tk-text-muted); }
.group { border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; overflow-wrap: anywhere; }
.see-through { margin-top: 10px; }
.hint { color: var(--tk-text-muted); font-size: 12px; }
.error { margin: 0; padding: 6px 12px; background: var(--tk-danger-bg); color: var(--tk-danger); }
</style>
