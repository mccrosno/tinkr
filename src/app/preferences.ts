// Tinkr's own settings that the Settings panel changes, kept in settings.json. (The
// default chat mode is the chat store's, since the store is what uses it.)

import { useSettings } from '../stores/settings'
import { relativeTo } from '../workspace/fs'

/** When a file Claude changed is opened in the editor. */
export type OpenOnChange = 'always' | 'notPlugins' | 'never'

export const OPEN_ON_CHANGE: { value: OpenOnChange; label: string }[] = [
  { value: 'always', label: 'Always' },
  { value: 'notPlugins', label: 'Not for plugin files' },
  { value: 'never', label: 'Never' },
]

const KEY_OPEN_ON_CHANGE = 'editor.openOnChange'

export function openOnChange(): OpenOnChange {
  const saved = useSettings().appValue<unknown>(KEY_OPEN_ON_CHANGE, 'always')
  return OPEN_ON_CHANGE.find((o) => o.value === saved)?.value ?? 'always'
}

export function setOpenOnChange(value: OpenOnChange) {
  useSettings().setAppValue(KEY_OPEN_ON_CHANGE, value)
}

/** Should the editor open `path`, which Claude just changed? */
export function opensOnChange(path: string, pluginsDir: string | null) {
  const choice = openOnChange()
  if (choice !== 'notPlugins') return choice === 'always'
  // `relativeTo` gives the path back unchanged when it isn't inside the folder.
  return !pluginsDir || relativeTo(pluginsDir, path) === path
}
