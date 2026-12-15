<script setup lang="ts">
// A `:::name` container of a reply, arranged by its registered layout (chat/layouts/).
// The layout makes the elements and says where the children go (`mount`); each place is
// filled by a Teleport, so the children stay in Vue's tree (pictures, cards and nested
// layouts work as anywhere else) and follow the reply as it streams, without the layout
// being asked to draw again. A layout that is gone, or throws, shows its content plainly.
import { computed, onBeforeUnmount, onMounted, shallowRef, watch } from 'vue'
import type { LayoutRow, ReplyRow } from '../chat/blocks/split'
import { resolveProps } from '../chat/layouts/props'
import { layoutFor } from '../chat/layouts/registry'
import type { LayoutChild } from '../plugins/api'
import ReplyNodes from './ReplyNodes.vue'

const props = defineProps<{ row: LayoutRow; streaming?: boolean }>()
const host = shallowRef<HTMLElement>()

interface Place {
  parent: HTMLElement
  which: (child: LayoutChild) => boolean
}
const places = shallowRef<Place[]>([])

const described = computed(() =>
  props.row.children.map(({ slot, row }, index) => ({
    row,
    child: Object.freeze<LayoutChild>({ kind: row.kind === 'html' ? 'text' : row.kind === 'layout' ? 'layout' : 'card', name: row.kind === 'block' ? row.block.name : row.kind === 'layout' ? row.name : undefined, slot, index }),
  })),
)

/** What the layout drew with: when this changes it draws again, otherwise the children just follow. */
const signature = computed(() => [props.row.name, props.row.props, ...described.value.map(({ child }) => `${child.kind}:${child.name ?? ''}:${child.slot}`)].join('|'))

function rowsFor(place: Place): ReplyRow[] {
  return described.value
    .filter(({ child }) => {
      try {
        return place.which(child)
      } catch {
        return false
      }
    })
    .map(({ row }) => row)
}

let cleanup: void | (() => void)
function undraw() {
  try {
    cleanup?.()
  } catch {
    // tidying up is the layout's own business
  }
  cleanup = undefined
  places.value = []
  const el = host.value
  if (!el) return
  el.replaceChildren()
  // What the last render set on the container (data-* flags, custom properties) must not outlive it:
  // a columns layout that first had one section and then two would stay in flowing mode.
  for (const name of el.getAttributeNames()) if (name.startsWith('data-') && name !== 'data-layout' && name !== 'data-tk-part') el.removeAttribute(name)
  el.removeAttribute('style')
}

const everything = () => true

function draw() {
  const el = host.value
  if (!el) return
  undraw()
  const plain = (error?: string) => {
    el.replaceChildren()
    if (error) el.dataset.error = error
    places.value = [{ parent: el, which: everything }]
  }
  const entry = layoutFor(props.row.name)
  if (!entry) return plain()
  const list: Place[] = []
  try {
    cleanup = entry.def.render(el, {
      props: Object.freeze(resolveProps(props.row.props, entry.def.props)),
      children: Object.freeze(described.value.map(({ child }) => child)),
      streaming: !!props.streaming,
      mount(parent, which = everything) {
        if (!(parent instanceof HTMLElement)) throw new Error('mount needs an element to put the children in')
        list.push({ parent, which })
        places.value = [...list]
      },
    })
  } catch (e) {
    cleanup = undefined
    plain(e instanceof Error ? e.message : String(e))
  }
}

onMounted(draw)
watch(signature, draw, { flush: 'post' })
// A layout registered or removed (a plugin loaded, or turned off).
watch(() => layoutFor(props.row.name)?.token, draw, { flush: 'post' })
onBeforeUnmount(undraw)
</script>

<template>
  <div ref="host" class="reply-layout" :class="`layout-${row.name}`" :data-layout="row.name" data-tk-part="chat.layout" />
  <Teleport v-for="(place, i) in places" :key="i" :to="place.parent">
    <ReplyNodes :rows="rowsFor(place)" :streaming="streaming" />
  </Teleport>
</template>

<style>
/* Unscoped: a layout's elements are made by its render function, not by this template. */
.reply-layout { min-width: 0; margin: 0.6em 0; clear: both; }
.reply-layout .reply-block { margin: 0; }
.reply-layout .md-part > :first-child { margin-top: 0; }
.reply-layout .md-part > :last-child { margin-bottom: 0; }
.reply-layout[data-error]::before { content: attr(data-error); display: block; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }

/* beside: a card (or several) next to the text that goes with it, lined up as the reply says */
.reply-layout[data-layout='beside'] { display: grid; grid-template-columns: minmax(0, 1fr) min(var(--tk-layout-aside, 260px), 45%); gap: 0.4em 1.1em; align-items: var(--tk-layout-align, center); }
.reply-layout[data-layout='beside'][data-plain] { grid-template-columns: minmax(0, 1fr); }
.reply-layout[data-layout='beside'][data-side='left'] { grid-template-columns: min(var(--tk-layout-aside, 260px), 45%) minmax(0, 1fr); }
.reply-layout[data-layout='beside'][data-align='start'] { --tk-layout-align: start; }
.reply-layout[data-layout='beside'][data-align='end'] { --tk-layout-align: end; }
.reply-layout[data-layout='beside'] > .tk-layout-main { grid-column: 1; grid-row: 1; min-width: 0; }
.reply-layout[data-layout='beside'] > .tk-layout-aside { grid-column: 2; grid-row: 1; min-width: 0; display: grid; gap: 0.6em; }
.reply-layout[data-layout='beside'][data-side='left'] > .tk-layout-main { grid-column: 2; }
.reply-layout[data-layout='beside'][data-side='left'] > .tk-layout-aside { grid-column: 1; }
@container md-reply (max-width: 560px) {
  .reply-layout[data-layout='beside'] { grid-template-columns: minmax(0, 1fr); }
  .reply-layout[data-layout='beside'] > .tk-layout-aside, .reply-layout[data-layout='beside'][data-side='left'] > .tk-layout-aside { grid-column: 1; grid-row: 1; }
  .reply-layout[data-layout='beside'] > .tk-layout-main, .reply-layout[data-layout='beside'][data-side='left'] > .tk-layout-main { grid-column: 1; grid-row: 2; }
}

/* columns: the sections side by side, or one text flowing in columns */
.reply-layout[data-layout='columns'] { display: grid; grid-template-columns: repeat(var(--tk-layout-columns, 2), minmax(0, 1fr)); gap: 0.4em 1.4em; align-items: start; }
.reply-layout[data-layout='columns'][data-flow] { display: block; column-count: var(--tk-layout-columns, 2); column-gap: 1.4em; }
.reply-layout[data-layout='columns'] > .tk-layout-col { min-width: 0; }
@container md-reply (max-width: 560px) {
  .reply-layout[data-layout='columns'] { grid-template-columns: minmax(0, 1fr); }
  .reply-layout[data-layout='columns'][data-flow] { column-count: 1; }
}

/* row: each child in a cell, as many across as fit */
.reply-layout[data-layout='row'] { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(var(--tk-layout-min, 220px), 100%), 1fr)); gap: 0.8em; align-items: var(--tk-layout-align, stretch); }
.reply-layout[data-layout='row'][data-align='start'] { --tk-layout-align: start; }
.reply-layout[data-layout='row'][data-align='center'] { --tk-layout-align: center; }
.reply-layout[data-layout='row'] > .tk-layout-cell { min-width: 0; }
.reply-layout[data-layout='row'] > .tk-layout-cell > .reply-block { height: 100%; }
</style>
