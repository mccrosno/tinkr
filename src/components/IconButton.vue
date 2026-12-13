<script setup lang="ts">
// A button that shows an icon, named by `label`, which every such button must have: it is
// the button's name for screen readers, its tooltip (with the shortcut when `command` is
// given), and the words "Controls show" puts beside or instead of the icon.
// test/iconButtonNames.test.ts keeps every <IconButton> labelled, and every raw icon <button>
// named by more than a title. See docs/design/skins-3.1.0.md §6.2.
//
// Attributes on the tag (class, data-testid, data-tk-part, aria-*) land on the <button>, and
// the default slot goes after the icon (a badge, or words shown beside it).
//
// This is plain Vue unless a skin other than Tinkr's draws `tk-icon-button` (then it is the
// kit's tk-icon-button, through <Tk>): there are hundreds of these, so Tinkr's own look
// doesn't pay for the kit host. In the skinned branch class, style, data-* and listeners go
// to the button; aria-* attributes and the default slot are dropped (the kit button has its
// own aria props and no port for a slot), and the element is wrapped in a `display: contents`
// span, which is then the component's `$el`.
import { computed, ref, useAttrs } from 'vue'
import AppIcon from './AppIcon.vue'
import Tk from './Tk'
import { useSkinned } from './skinned'
import { iconRevision } from './iconRevision'
import { iconPath } from '../kit/icons'
import type { Icon } from '../plugins/icons'
import { useKeybindings } from '../stores/keybindings'

const props = withDefaults(
  defineProps<{
    /** An icon's name ("plus"), path data on a 24x24 grid, or an AppIcon icon ({ path } or { url }). */
    icon?: string | Icon | null
    /** What the button does, in a few words: its name, and its tooltip unless `title` is given. */
    label: string
    /** A longer tooltip, when the label alone says too little. */
    title?: string
    /** A command id: its shortcut is added to the tooltip ("New chat (Ctrl+N)"). */
    command?: string
    /** A toggle's state (aria-pressed); left out, the button is not a toggle. */
    pressed?: boolean
    /** Whether the menu or list the button opens is open (aria-expanded). */
    expanded?: boolean
    /** What the button opens (aria-haspopup). */
    haspopup?: 'menu' | 'dialog' | 'listbox' | 'tree' | 'grid'
    disabled?: boolean
    /** The icon's size in pixels. */
    size?: number
    /**
     * 'auto': "Controls show" puts the label beside or instead of the icon in panel headers
     * and toolbars, as for every icon button there. 'always': anywhere.
     */
    showLabel?: 'auto' | 'always'
  }>(),
  { icon: null, title: undefined, command: undefined, pressed: undefined, expanded: undefined, haspopup: undefined, disabled: false, size: 18, showLabel: 'auto' },
)

defineOptions({ inheritAttrs: false })

const keys = useKeybindings()
const attrs = useAttrs()
const skinned = useSkinned('tk-icon-button')

/** What the kit button is given of the attributes: everything but aria-* (it sets its own). */
const forwarded = computed(() => Object.fromEntries(Object.entries(attrs).filter(([key]) => !key.startsWith('aria-'))))
/** The kit draws path data and names; a file icon ({ url }) isn't one, so its button shows the label's letter. */
const skinIcon = computed(() => {
  if (props.icon === null || typeof props.icon === 'string') return props.icon
  return 'path' in props.icon ? props.icon.path : null
})

/** A name or path data goes through the icon registry, so a theme or plugin that redraws a name changes it here too. */
const drawn = computed<Icon | null>(() => {
  if (props.icon === null || typeof props.icon === 'object') return props.icon
  void iconRevision.value
  const d = iconPath(props.icon)
  return d === undefined ? null : { path: d }
})
const tooltip = computed(() => {
  const text = props.title ?? props.label
  return props.command ? keys.hint(text, props.command) : text
})

const root = ref<HTMLElement | null>(null)
/**
 * The <button> itself, under either look: an anchor for a popover or an outside-click check.
 * (`$el` is a display: contents wrapper while a skin draws it, which has no box.)
 */
const button = (): HTMLButtonElement | null =>
  root.value instanceof HTMLButtonElement ? root.value : (root.value?.querySelector('button') ?? null)
defineExpose({ button })
</script>

<template>
  <span v-if="skinned" ref="root" class="tk-icon-button-host" style="display: contents">
    <Tk
      name="icon-button"
      :icon="skinIcon ?? undefined"
      :label="label"
      :title="tooltip"
      :pressed="pressed"
      :expanded="expanded"
      :haspopup="haspopup"
      :disabled="disabled"
      :size="size"
      :show-label="showLabel"
      v-bind="forwarded"
    />
  </span>
  <button
    v-else
    ref="root"
    type="button"
    class="tk-icon-button"
    :aria-label="label"
    :title="tooltip"
    :aria-pressed="pressed"
    :aria-expanded="expanded"
    :aria-haspopup="haspopup"
    :disabled="disabled"
    :data-tk-label="showLabel === 'always' ? '' : undefined"
    v-bind="attrs"
  >
    <AppIcon :icon="drawn" :title="label" :size="size" />
    <slot />
  </button>
</template>
