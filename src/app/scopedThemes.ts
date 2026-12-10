// Where the themes for folders, projects and chats are kept: settings.json under
// `appearance.scopedThemes` (the rules are in theme/scoped.ts). A chat that hasn't started
// has no id to save one under, so its choice waits in memory until it does.

import { reactive } from 'vue'
import { useSettings } from '../stores/settings'
import { cleanRules, setRule, type ThemeRules, type ThemeScope } from '../theme/scoped'

const KEY = 'appearance.scopedThemes'

/** Themes picked for chats that haven't started, by chat key. */
const drafts = reactive(new Map<string, string>())

export const scopedThemes = {
  rules: (): ThemeRules => cleanRules(useSettings().appValue<unknown>(KEY, {})),
  set(scope: ThemeScope, key: string, id: string | undefined) {
    const next = setRule(this.rules(), scope, key, id)
    const empty = Object.values(next).every((r) => !Object.keys(r).length)
    useSettings().setAppValue(KEY, empty ? undefined : next)
  },

  draft: (chatKey: string) => drafts.get(chatKey),
  setDraft(chatKey: string, id: string | undefined) {
    if (id) drafts.set(chatKey, id)
    else drafts.delete(chatKey)
  },
  /** The chat has started: save what was picked for it. */
  started(chatKey: string, sessionId: string) {
    const id = drafts.get(chatKey)
    if (!id) return
    drafts.delete(chatKey)
    this.set('chat', sessionId, id)
  },

  /** A forked chat looks like the one it came from. */
  copyChat(from: string, to: string) {
    const id = this.rules().chat[from]
    if (id) this.set('chat', to, id)
  },
  /** A chat or project was deleted. */
  forget(scope: 'chat' | 'project', id: string) {
    if (this.rules()[scope][id]) this.set(scope, id, undefined)
  },
}
