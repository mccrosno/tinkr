// Saving where plugins show (the rules are in plugins/places.ts). A chat that hasn't
// started has no id to save one under, so its choices wait in memory until it does.

import { reactive, watch } from 'vue'
import { hiddenPlugins } from '../plugins/hidden'
import { cleanPlaces, setPlace, shownAt, type ChatDraft } from '../plugins/places'
import { useAppearance } from '../stores/appearance'
import { usePluginStyles } from '../stores/pluginStyles'
import { useSettings } from '../stores/settings'
import { THEME_SCOPES, type ThemePlace, type ThemeScope } from '../theme/scoped'
import { uiHost } from '../ui/overlays'

const KEY = 'plugins.places'
const drafts = reactive(new Map<string, ChatDraft>())

export const pluginPlaces = {
  rules: () => cleanPlaces(useSettings().appValue<unknown>(KEY, {})),
  save(next: ReturnType<typeof cleanPlaces>) {
    useSettings().setAppValue(KEY, Object.keys(next).length ? next : undefined)
  },

  shown: (plugin: string, place: ThemePlace | null, scope: ThemeScope | '' = 'chat') => shownAt(pluginPlaces.rules(), plugin, place, place ? drafts.get(place.chatKey) : undefined, scope),
  /** Every plugin that is off at this place. */
  hiddenAt(place: ThemePlace | null): Set<string> {
    const names = new Set([...Object.keys(this.rules()), ...Object.keys((place && drafts.get(place.chatKey)) || {})])
    return new Set([...names].filter((name) => !this.shown(name, place)))
  },

  /** Turn a plugin on or off for the folder, project or chat at `place`, or ("") everywhere. */
  set(plugin: string, scope: ThemeScope | '', place: ThemePlace | null, value: 'on' | 'off' | undefined) {
    if (!scope) return this.save(setPlace(this.rules(), plugin, '', '', value))
    if (!place) return
    if (scope === 'chat' && !place.sessionId) {
      const { [plugin]: _old, ...rest } = drafts.get(place.chatKey) ?? {}
      drafts.set(place.chatKey, value ? { ...rest, [plugin]: value } : rest)
      return
    }
    const key = scope === 'chat' ? place.sessionId : scope === 'project' ? place.projectId : (place.sourceFolder ?? place.folder)
    if (key) this.save(setPlace(this.rules(), plugin, scope, key, value))
  },

  /** The chat has started: save what was picked for it. */
  started(chatKey: string, sessionId: string) {
    const draft = drafts.get(chatKey)
    if (!draft) return
    drafts.delete(chatKey)
    this.save(Object.entries(draft).reduce((all, [plugin, value]) => setPlace(all, plugin, 'chat', sessionId, value), this.rules()))
  },
  /** The chat is about to start a new session (a hand off): its choices wait under its key. */
  restarting(sessionId: string, chatKey: string) {
    const own = Object.entries(this.rules()).flatMap(([plugin, r]) => (r.chat[sessionId] ? [[plugin, r.chat[sessionId] as 'on' | 'off']] : []))
    if (own.length) drafts.set(chatKey, Object.fromEntries(own))
  },
  /** A forked or handed-off chat shows what the one it came from did. */
  copyChat(from: string, to: string) {
    this.save(Object.entries(this.rules()).reduce((all, [plugin, r]) => (r.chat[from] ? setPlace(all, plugin, 'chat', to, r.chat[from] as 'on' | 'off') : all), this.rules()))
  },
  /** A chat or project was deleted. */
  forget(scope: ThemeScope, key: string) {
    const rules = this.rules()
    if (Object.values(rules).some((r) => THEME_SCOPES.includes(scope) && r[scope][key])) this.save(Object.keys(rules).reduce((all, plugin) => setPlace(all, plugin, scope, key, undefined), rules))
  },
}

/** Follow the chat on screen: hide what is off there, show it again elsewhere. */
export function startPluginPlaces() {
  watch(
    () => [...pluginPlaces.hiddenAt(useAppearance().place)].sort().join('\n'),
    (names) => {
      hiddenPlugins.value = new Set(names ? names.split('\n') : [])
      usePluginStyles().applyHidden()
      uiHost().dirty()
    },
    { immediate: true },
  )
}
