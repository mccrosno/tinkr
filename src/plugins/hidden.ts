// The plugins turned off where the chat on screen is. They keep running; what they add to
// the window is not shown. Kept up to date by app/pluginPlaces.ts.

import { shallowRef } from 'vue'

export const hiddenPlugins = shallowRef<ReadonlySet<string>>(new Set())
export const isHidden = (plugin: string | undefined) => !!plugin && hiddenPlugins.value.has(plugin)
