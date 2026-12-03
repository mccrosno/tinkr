<script setup lang="ts">
// The Settings panel, in two pages. "Tinkr": how Tinkr behaves, in sections, ending
// with the keyboard shortcuts and the files it all lives in (theme previews are in
// Appearance). "Plugin settings": each plugin's own, like a game's mod menu.
import { computed, ref } from 'vue'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { groupModels, modelLabel } from '../chat/models'
import { INDENT_SIZES, OPEN_ON_CHANGE, SEND_KEYS, prefs, type NumberPreference, type Option, type Preference } from '../app/preferences'
import type { ChatMode, EffortLevel } from '../agent/types'
import { SAFE_MODE_KEYS, setSafeMode } from '../plugins/safeMode'
import { createSounds } from '../sound/player'
import { loadBytes, webAudio } from '../sound/webAudio'
import { useAppearance } from '../stores/appearance'
import { CHAT_MODES, KEY_DEFAULT_MODE, useChat } from '../stores/chat'
import { useEditor } from '../stores/editor'
import { useLayout } from '../stores/layout'
import { usePlugins } from '../stores/plugins'
import { useRail } from '../stores/rail'
import { useSettings } from '../stores/settings'
import { useSettingsView, type SettingsPage } from '../stores/settingsView'
import PluginSettings from './settings/PluginSettings.vue'
import SettingRow from './settings/SettingRow.vue'
import ShortcutSettings from './settings/ShortcutSettings.vue'
import TransparencySettings from './TransparencySettings.vue'

const appearance = useAppearance()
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

const SECTIONS = ['General', 'Chat', 'Editor', 'Terminal', 'Sound', 'Appearance', 'Shortcuts', 'Files'] as const
const scroller = ref<HTMLElement>()

function goTo(section: string) {
  const box = scroller.value
  const target = box?.querySelector<HTMLElement>(`[data-section="${section}"]`)
  // Not `scrollIntoView`: that can also scroll the dock around the panel.
  if (box && target) box.scrollTo({ top: box.scrollTop + target.getBoundingClientRect().top - box.getBoundingClientRect().top })
}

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
const EFFORT_LABELS: Record<EffortLevel, string> = { low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Extra high', max: 'Max' }
/** The saved model may not be in the list (it isn't loaded yet, or is no longer offered). */
const unlistedModel = computed(() => (chat.models.some((m) => m.value === chat.model) ? null : chat.model))
const unlistedLabel = computed(() => {
  if (chat.model === 'default') return 'Default'
  // A typed model id has a name; an alias that is gone is shown as it was saved.
  return chat.modelOption?.value === chat.model ? chat.modelOption.displayName : chat.model
})
const modelGroups = computed(() => groupModels(chat.models))

const effortDescription = computed(() => {
  if (chat.effortLevels.length) return 'How hard the model works on a reply.'
  return chat.models.length ? 'This model has no effort levels.' : 'The choices appear once the agent has started.'
})

// The "Test" button plays through the same path as a plugin's sound.
const testSounds = createSounds({
  out: webAudio,
  settings: { enabled: () => prefs.soundEnabled.get(), volume: () => prefs.soundVolume.get() / 100 },
  fileUrl: (path) => path,
  load: loadBytes,
  warn: (message) => plugins.addLog('tinkr', 'warn', message),
}).api

const report = (what: string) => (e: unknown) => plugins.addLog('tinkr', 'error', `couldn't ${what}: ${String(e)}`)

async function editSettingsFile() {
  const path = settings.file
  if (!path) return
  await settings.flush() // so the file exists and is up to date
  if (await editor.open(path)) layout.show('editor')
}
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
      <nav aria-label="Settings sections">
        <button v-for="s in SECTIONS" :key="s" type="button" @click="goTo(s)">{{ s }}</button>
      </nav>
      <div ref="scroller" class="scroll">
        <h2 data-section="General">General</h2>
        <div class="group">
          <SettingRow
            v-slot="{ bind }"
            label="Reopen the last folder"
            description="Open the folder you were working in when Tinkr starts."
            :changed="!prefs.reopenFolder.isDefault()"
            @reset="prefs.reopenFolder.reset()"
          >
            <input v-bind="bind" type="checkbox" data-testid="reopen-folder" :checked="prefs.reopenFolder.get()" @change="prefs.reopenFolder.set(input($event).checked)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Safe mode"
            :description="`Keeps plugins off and shows the System theme, for when one of them breaks Tinkr. ${SAFE_MODE_KEYS} does the same from anywhere.`"
            :changed="!!plugins.safeMode"
            @reset="setSafeMode(false)"
          >
            <input v-bind="bind" type="checkbox" data-testid="safe-mode-setting" :checked="!!plugins.safeMode" @change="setSafeMode(input($event).checked)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Show the side bar" description="The strip of pinned panels on the left." :changed="rail.collapsed" @reset="rail.toggleCollapsed()">
            <input v-bind="bind" type="checkbox" :checked="!rail.collapsed" @change="rail.toggleCollapsed()" />
          </SettingRow>
        </div>

        <h2 data-section="Chat">Chat</h2>
        <div class="group">
          <SettingRow
            v-slot="{ bind }"
            label="Default mode"
            :description="`What new chats start in. ${defaultModeDescription}`"
            :changed="chat.defaultMode !== 'auto'"
            @reset="settings.setAppValue(KEY_DEFAULT_MODE, undefined)"
          >
            <select v-bind="bind" data-testid="default-mode" :value="chat.defaultMode" @change="settings.setAppValue(KEY_DEFAULT_MODE, select($event).value as ChatMode)">
              <option v-for="m in CHAT_MODES" :key="m.value" :value="m.value">{{ m.label }}</option>
            </select>
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Let auto mode edit plugins without asking"
            description="In auto mode, Claude changes plugin files without asking first. A plugin that’s on runs the new code as soon as it’s saved, before you can review it. Turning on a new plugin, or letting one run a new program, still asks. Applies from your next message."
            :changed="!prefs.autoPluginEdits.isDefault()"
            @reset="prefs.autoPluginEdits.reset()"
          >
            <input v-bind="bind" type="checkbox" data-testid="auto-plugin-edits" :checked="prefs.autoPluginEdits.get()" @change="prefs.autoPluginEdits.set(input($event).checked)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Model"
            description="Used for the next message, same as the picker in the message box."
            :changed="chat.model !== 'default'"
            @reset="chat.setModel('default')"
          >
            <select v-bind="bind" data-testid="setting-model" :value="chat.model" @change="chat.setModel(select($event).value)">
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
            label="Effort"
            :description="effortDescription"
            :changed="chat.effort !== null"
            @reset="chat.setEffort(null)"
          >
            <select
              v-bind="bind"
              :disabled="!chat.effortLevels.length"
              :value="chat.effectiveEffort ?? ''"
              @change="chat.setEffort((select($event).value || null) as EffortLevel | null)"
            >
              <option value="">Default</option>
              <option v-for="e in chat.effortLevels" :key="e" :value="e">{{ EFFORT_LABELS[e] }}</option>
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
            <input v-bind="bind" type="checkbox" :checked="prefs.showCost.get()" @change="prefs.showCost.set(input($event).checked)" />
          </SettingRow>
          <SettingRow
            v-slot="{ bind }"
            label="Show what Claude is doing, step by step"
            description="Names the file or command in progress, shows the end of Claude's thinking and what sub-agents are up to, and folds runs of tool calls into one line. Off keeps the short 'Thinking…' line and a plain list of tool calls."
            :changed="!prefs.progressDetail.isDefault()"
            @reset="prefs.progressDetail.reset()"
          >
            <input v-bind="bind" type="checkbox" data-testid="progress-detail" :checked="prefs.progressDetail.get()" @change="prefs.progressDetail.set(input($event).checked)" />
          </SettingRow>
        </div>

        <h2 data-section="Editor">Editor</h2>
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
          <SettingRow v-slot="{ bind }" label="Font size" description="In pixels." :changed="!prefs.editorFontSize.isDefault()" @reset="prefs.editorFontSize.reset()">
            <input v-bind="bind" type="number" data-testid="editor-font-size" :min="prefs.editorFontSize.min" :max="prefs.editorFontSize.max" :step="prefs.editorFontSize.step" :value="prefs.editorFontSize.get()" @change="setNumber(prefs.editorFontSize, $event)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Indent with" description="What Tab and automatic indentation insert." :changed="!prefs.indentSize.isDefault()" @reset="prefs.indentSize.reset()">
            <select v-bind="bind" :value="prefs.indentSize.get()" @change="pick(prefs.indentSize, INDENT_SIZES, $event)">
              <option v-for="o in INDENT_SIZES" :key="o.value" :value="o.value">{{ o.label }}</option>
            </select>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Wrap long lines" :changed="!prefs.wordWrap.isDefault()" @reset="prefs.wordWrap.reset()">
            <input v-bind="bind" type="checkbox" data-testid="word-wrap" :checked="prefs.wordWrap.get()" @change="prefs.wordWrap.set(input($event).checked)" />
          </SettingRow>
        </div>

        <h2 data-section="Terminal">Terminal</h2>
        <div class="group">
          <SettingRow v-slot="{ bind }" label="Font size" description="In pixels." :changed="!prefs.terminalFontSize.isDefault()" @reset="prefs.terminalFontSize.reset()">
            <input v-bind="bind" type="number" :min="prefs.terminalFontSize.min" :max="prefs.terminalFontSize.max" :step="prefs.terminalFontSize.step" :value="prefs.terminalFontSize.get()" @change="setNumber(prefs.terminalFontSize, $event)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Scrollback" description="Lines kept above the screen." :changed="!prefs.terminalScrollback.isDefault()" @reset="prefs.terminalScrollback.reset()">
            <input v-bind="bind" type="number" :min="prefs.terminalScrollback.min" :max="prefs.terminalScrollback.max" :step="prefs.terminalScrollback.step" :value="prefs.terminalScrollback.get()" @change="setNumber(prefs.terminalScrollback, $event)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Blinking cursor" :changed="!prefs.cursorBlink.isDefault()" @reset="prefs.cursorBlink.reset()">
            <input v-bind="bind" type="checkbox" :checked="prefs.cursorBlink.get()" @change="prefs.cursorBlink.set(input($event).checked)" />
          </SettingRow>
        </div>

        <h2 data-section="Sound">Sound</h2>
        <div class="group">
          <SettingRow v-slot="{ bind }" label="Play sounds" description="Tinkr makes none by itself: these are plugins’ sounds." :changed="!prefs.soundEnabled.isDefault()" @reset="prefs.soundEnabled.reset()">
            <input v-bind="bind" type="checkbox" data-testid="sound-enabled" :checked="prefs.soundEnabled.get()" @change="prefs.soundEnabled.set(input($event).checked)" />
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Volume" description="In percent." :changed="!prefs.soundVolume.isDefault()" @reset="prefs.soundVolume.reset()">
            <input v-bind="bind" type="number" :min="prefs.soundVolume.min" :max="prefs.soundVolume.max" :step="prefs.soundVolume.step" :value="prefs.soundVolume.get()" @change="setNumber(prefs.soundVolume, $event)" />
            <button type="button" class="tk-button" :disabled="!prefs.soundEnabled.get()" @click="testSounds.play('done')">Test</button>
          </SettingRow>
        </div>

        <h2 data-section="Appearance">Appearance</h2>
        <div class="group">
          <SettingRow v-slot="{ bind }" label="Theme" :changed="appearance.selectedId !== 'system'" @reset="appearance.select('system')">
            <select v-bind="bind" data-testid="setting-theme" :value="appearance.theme.id" @change="appearance.select(select($event).value)">
              <option v-for="t in appearance.themes" :key="t.id" :value="t.id">{{ t.name }}</option>
            </select>
            <button type="button" class="tk-button" @click="plugins.executeCommand('view.appearance')">Previews…</button>
          </SettingRow>
          <SettingRow v-slot="{ bind }" label="Reduce effects" description="Turns off the blur over a theme’s picture.">
            <input v-bind="bind" type="checkbox" :checked="appearance.reduceEffects === true" @change="appearance.setReduceEffects(input($event).checked)" />
          </SettingRow>
        </div>

        <TransparencySettings class="see-through" />

      <h2 data-section="Shortcuts">Keyboard shortcuts</h2>
        <div class="group"><ShortcutSettings /></div>

        <h2 data-section="Files">Files</h2>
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
.tinkr { flex: 1; min-height: 0; display: flex; flex-direction: column; }
nav { display: flex; flex-wrap: wrap; gap: 2px; padding: 4px 8px; border-bottom: 1px solid var(--tk-border); }
nav button { padding: 2px 8px; border: 0; border-radius: var(--tk-radius-sm); background: none; color: var(--tk-text-muted); font-size: 12px; }
nav button:hover { background: var(--tk-surface-2); color: var(--tk-text); }
.scroll { flex: 1; min-height: 0; overflow: auto; padding: 0 12px 24px; }
h2 { margin: 0; padding: 16px 2px 6px; font-size: 12px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--tk-text-muted); }
.group { max-width: 640px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; overflow-wrap: anywhere; }
.see-through { margin-top: 10px; }
.hint { color: var(--tk-text-muted); font-size: 12px; }
.error { margin: 0; padding: 6px 12px; background: var(--tk-danger-bg); color: var(--tk-danger); }
</style>
