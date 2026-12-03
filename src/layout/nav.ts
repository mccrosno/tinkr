// The side bar's two forms. A theme picks with the `nav` token (--tk-nav): "stacked" is
// labelled and sits above the Chats or Files card, "rail" is the narrow strip of icons.
// Stacked needs room (layout/dock.ts `makeHead`) and falls back to the rail without it.

import { ref, shallowRef } from 'vue'
import type { Box } from './geometry'

export type NavStyle = 'stacked' | 'rail'

/** A `--tk-nav` value; anything but "rail" is the default. */
export const readNav = (value: string): NavStyle => (value.trim().replace(/^["']|["']$/g, '') === 'rail' ? 'rail' : 'stacked')

/** The height the labelled side bar's contents need (PanelRail.vue measures it). */
export const navHeight = ref(0)

/** Where the dock made room for it, relative to the dock; null = show the rail. */
export const navBox = shallowRef<Box | null>(null)
