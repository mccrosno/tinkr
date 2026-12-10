<script setup lang="ts">
// The Browser panel: the toolbar, messages and console. The page itself isn't an element
// here: it's a native view that the browser store keeps over `.view`.
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import ActionSlot from './ActionSlot.vue'
import { UI_ICONS } from '../builtins/icons'
import PopupBox from './PopupBox.vue'
import { isLocalUrl } from '../browser/address'
import type { PanelContext } from '../plugins/api'
import { slotItems } from '../plugins/menuActions'
import { cropBox, toBase64 } from '../app/screenshot'
import { elementRef, sameRef } from '../chat/refs'
import { useChat } from '../stores/chat'
import { useBrowser } from '../stores/browser'
import { imageItem, useViewer } from '../stores/viewer'

const props = defineProps<{ ctx: PanelContext }>()
const browser = useBrowser()

const view = ref<HTMLElement>()
const address = ref<HTMLInputElement>()
const draft = ref('')
const editing = ref(false)
const consoleOpen = ref(false)
const menu = ref<{ x: number; y: number } | null>(null)
const moreButton = ref<HTMLButtonElement>()

const errors = computed(() => (browser.errorCount ? `${browser.errorCount} error${browser.errorCount === 1 ? '' : 's'}` : ''))

const picturing = ref(false)
/** A still of the page in the picture viewer, where it can be drawn on and added to a message. */
async function markUp() {
  picturing.value = true
  try {
    const png = new Uint8Array(await browser.picture())
    useViewer().open(imageItem({ src: `data:image/png;base64,${toBase64(png)}`, title: browser.title || 'Web page' }, 'tinkr'))
  } catch (e) {
    browser.notice = { text: `Couldn't take a picture of the page: ${e instanceof Error ? e.message : String(e)}`, url: '' }
  } finally {
    picturing.value = false
  }
}

// Picking an element. Windows only, like the agents' clicking (it needs the DevTools protocol).
const canPick = navigator.userAgent.includes('Windows')
const chat = useChat()
const togglePick = () => (browser.picking ? browser.stopPick() : browser.startPick())

/** The element's part of a picture of the page, as a file to attach. */
async function cropped(png: ArrayBuffer, place: NonNullable<NonNullable<typeof browser.picked>['place']>, name: string) {
  const bitmap = await createImageBitmap(new Blob([png], { type: 'image/png' }))
  try {
    const box = cropBox(bitmap, { cssWidth: place.page.width, cssHeight: place.page.height, scale: bitmap.width / place.page.width }, place.rect)
    if (!box) return null
    const canvas = document.createElement('canvas')
    canvas.width = box.w
    canvas.height = box.h
    canvas.getContext('2d')!.drawImage(bitmap, box.x, box.y, box.w, box.h, 0, 0, box.w, box.h)
    const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, 'image/png'))
    return blob && new File([blob], name, { type: 'image/png' })
  } finally {
    bitmap.close()
  }
}

watch(() => browser.picked, async (pick) => {
  if (!pick) return
  browser.picked = null
  const added = elementRef(pick.element)
  // The keyboard goes back to Tinkr, for typing the question.
  await browser.action('unfocus')
  // Other agents take no attachments: they get the text alone.
  const file = pick.png && pick.place && chat.features.attachments ? await cropped(pick.png, pick.place, `page-${pick.element.tag}.png`).catch(() => null) : null
  // Picked again: the new picture takes the old one's place.
  const before = chat.draftRefs.find((r) => sameRef(r, added))?.attachment
  const attached = file ? await chat.putAttachment(file, before) : null
  if (!file && before !== undefined) chat.removeAttachment(before)
  chat.addRef(attached ? { ...added, attachment: attached.id } : added)
})

// Esc while Tinkr has the keyboard (the page's own Esc is handled by the store).
function onEscape(e: KeyboardEvent) {
  if (e.key !== 'Escape' || !browser.picking) return
  e.preventDefault()
  e.stopPropagation()
  void browser.stopPick()
}
onMounted(() => window.addEventListener('keydown', onEscape, true))
onBeforeUnmount(() => window.removeEventListener('keydown', onEscape, true))

const shownUrl = computed(() => (browser.url === 'about:blank' ? '' : browser.url))
watch(shownUrl, (url) => { if (!editing.value) draft.value = url }, { immediate: true })

async function focusAddress() {
  await browser.action('unfocus')
  await nextTick()
  address.value?.focus()
  address.value?.select()
}
watch(() => browser.addressFocus, focusAddress)

function submit() {
  editing.value = false
  address.value?.blur()
  void browser.go(draft.value)
}
function cancelEdit() {
  draft.value = shownUrl.value
  address.value?.blur()
}

// The last page comes back the first time the panel is seen, not before.
function restore(visible: boolean) {
  if (visible) browser.restore()
}
watch(() => browser.supported, () => restore(props.ctx.visible))

let visibility: { dispose(): void } | null = null
onMounted(() => {
  browser.attach(view.value ?? null)
  visibility = props.ctx.onDidChangeVisibility((visible) => {
    restore(visible)
    if (!visible) void browser.stopPick()
    // After the page has been redrawn, so the view moves (or hides) with it.
    void nextTick(browser.sync)
  })
  restore(props.ctx.visible)
})
onBeforeUnmount(() => {
  visibility?.dispose()
  browser.attach(null)
  void browser.close()
})

function openMenu() {
  const r = moreButton.value!.getBoundingClientRect()
  menu.value = menu.value ? null : { x: r.right - 200, y: r.bottom + 4 }
}
const pluginItems = computed(() => (menu.value ? slotItems('browser.menu', { kind: 'page', url: shownUrl.value, title: browser.title }) : []))
function choose(run: () => unknown) {
  menu.value = null
  void run()
}
</script>

<template>
  <div class="browser" data-tk-part="browser">
    <div class="toolbar" data-tk-part="browser.toolbar">
      <button class="tk-icon-button" title="Back" aria-label="Back" :disabled="!browser.canBack" @click="browser.action('back')">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6" /></svg>
      </button>
      <button class="tk-icon-button forward" title="Forward" aria-label="Forward" :disabled="!browser.canForward" @click="browser.action('forward')">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
      </button>
      <button
        class="tk-icon-button reload"
        :title="browser.loading ? 'Stop loading' : 'Reload'"
        :aria-label="browser.loading ? 'Stop loading' : 'Reload'"
        :disabled="!browser.open"
        @click="browser.action(browser.loading ? 'stop' : 'reload')"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true">
          <path :d="browser.loading ? 'M6 6l12 12M18 6L6 18' : 'M20 11a8 8 0 1 0-2.3 6.3M20 5v6h-6'" />
        </svg>
      </button>
      <form class="address" @submit.prevent="submit">
        <input
          ref="address"
          v-model="draft"
          class="tk-input"
          data-tk-part="browser.address"
          aria-label="Address or search"
          placeholder="Address or search"
          spellcheck="false"
          autocomplete="off"
          :title="browser.title"
          :disabled="browser.supported === false"
          @focus="editing = true; address?.select()"
          @blur="editing = false"
          @keydown.esc.prevent="cancelEdit"
        />
      </form>
      <button
        v-if="canPick"
        class="tk-icon-button pick"
        :class="{ on: browser.picking }"
        :title="browser.picking ? 'Stop picking (Esc)' : 'Pick an element for the chat'"
        aria-label="Pick an element for the chat"
        :aria-pressed="browser.picking"
        :disabled="!browser.open"
        data-testid="browser-pick"
        @click="togglePick"
      >
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 10V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h5M12 12l9 3.500-4 1.500-1.500 4z" /></svg>
      </button>
      <ActionSlot slot-name="browser.toolbar" />
      <button ref="moreButton" class="tk-icon-button" :title="errors ? `More (${errors})` : 'More'" :aria-label="errors ? `More (${errors})` : 'More'" aria-haspopup="menu" @click="openMenu">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path :d="UI_ICONS.more" /></svg>
        <span v-if="errors" class="dot" />
      </button>
    </div>

    <p v-if="browser.notice" class="notice" role="status">
      <span>{{ browser.notice.text }}</span>
      <button v-if="browser.notice.url" class="tk-button" @click="browser.openOutside(browser.notice.url)">Open in system browser</button>
      <button class="tk-button" @click="browser.notice = null">Dismiss</button>
    </p>
    <p v-if="browser.crashed" class="notice" role="alert">
      <span>The page stopped working.</span>
      <button class="tk-button" @click="browser.crashed = false; browser.action('reload')">Reload</button>
    </p>

    <!-- The native view covers this. What's written in it shows only while there is none. -->
    <div ref="view" class="view" data-tk-part="browser.view">
      <p v-if="browser.supported === false" class="tk-empty">The browser isn't available on this system yet. Links open in your system browser.</p>
      <p v-else-if="!browser.open" class="tk-empty">Type an address above, or follow a link in the chat.</p>
    </div>

    <section v-if="consoleOpen" class="console" aria-label="Page console">
      <header>
        <span>Console</span>
        <button type="button" @click="consoleOpen = false">Close</button>
      </header>
      <label v-if="browser.url && !isLocalUrl(browser.url)" class="capture">
        <input v-model="browser.captureAnyway" type="checkbox" class="tk-switch" />
        <span>Capture on sites too (some sites then think you're a bot)</span>
      </label>
      <p v-if="!browser.entries.length" class="tk-empty">{{ browser.capturing ? 'Nothing yet. Reload to see what happens at startup.' : 'Capture is off for this site.' }}</p>
      <ul v-else>
        <li v-for="(entry, i) in browser.entries" :key="i" :class="entry.level">
          <span class="message">{{ entry.text }}</span>
          <span v-if="entry.where" class="where">{{ entry.where }}</span>
        </li>
      </ul>
    </section>

    <PopupBox v-if="menu" :x="menu.x" :y="menu.y" :anchor="moreButton" label="Browser" @close="menu = null">
      <button class="tk-menu-item" data-tk-part="menu.item" role="menuitem" :disabled="!browser.canForward" @click="choose(() => browser.action('forward'))">Forward</button>
      <button class="tk-menu-item" data-tk-part="menu.item" role="menuitem" :disabled="!browser.open" @click="choose(() => browser.action(browser.loading ? 'stop' : 'reload'))">{{ browser.loading ? 'Stop loading' : 'Reload' }}</button>
      <div class="tk-menu-sep" role="separator" />
      <button v-if="canPick" class="tk-menu-item" data-tk-part="menu.item" role="menuitem" :disabled="!browser.open" @click="choose(togglePick)">{{ browser.picking ? 'Stop picking' : 'Pick an element' }}</button>
      <button class="tk-menu-item" data-tk-part="menu.item" role="menuitem" data-testid="browser-markup" :disabled="!browser.open || picturing" @click="choose(markUp)">Mark up page</button>
      <button class="tk-menu-item" data-tk-part="menu.item" role="menuitem" title="The page's console and failed requests" @click="choose(() => (consoleOpen = !consoleOpen))">
        {{ consoleOpen ? 'Hide console' : 'Console' }}
        <span v-if="errors" class="errors">{{ errors }}</span>
      </button>
      <div class="tk-menu-sep" role="separator" />
      <button class="tk-menu-item" data-tk-part="menu.item" role="menuitem" :disabled="!browser.open" @click="choose(() => browser.action('devtools'))">Developer tools</button>
      <button class="tk-menu-item" data-tk-part="menu.item" role="menuitem" :disabled="!shownUrl" @click="choose(() => browser.openOutside())">Open in system browser</button>
      <button class="tk-menu-item" data-tk-part="menu.item" role="menuitem" :disabled="!browser.supported" @click="choose(browser.clearData)">Clear browsing data</button>
      <template v-for="item in pluginItems" :key="item.action">
        <div v-if="item.separator" class="tk-menu-sep" role="separator" />
        <button class="tk-menu-item" data-tk-part="menu.item" role="menuitem" :data-action="item.action" :title="item.title" :disabled="item.disabled" @click="choose(item.run!)">{{ item.label }}</button>
      </template>
    </PopupBox>
  </div>
</template>

<style scoped>
.browser { flex: 1; min-width: 0; min-height: 0; display: flex; flex-direction: column; container-type: size; }
.toolbar { display: flex; align-items: center; gap: 4px; padding: 6px 6px 8px; border-bottom: 1px solid var(--tk-border); min-width: 0; }
.toolbar > button { flex: none; }
svg { width: 16px; height: 16px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
.address { flex: 1; min-width: 0; }
.address input { width: 100%; box-sizing: border-box; }
.pick.on { color: var(--tk-accent); }
.dot { position: absolute; top: 4px; right: 3px; width: 7px; height: 7px; border-radius: 50%; background: var(--tk-danger); }
.errors { color: var(--tk-danger); }
.console header { display: flex; justify-content: space-between; padding: 4px 8px; color: var(--tk-text-muted); }
.console header button { padding: 0; border: 0; background: none; color: inherit; cursor: pointer; }
.console header button:hover { color: var(--tk-text); }
.notice { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 0; padding: 4px 8px; font-size: calc(12px * var(--tk-text-scale)); background: var(--tk-surface-2); }
.notice span { flex: 1; min-width: 120px; overflow-wrap: anywhere; }
/* Room on three sides, so the card's rounded corners and the window's edges stay free. */
.view { flex: 1; min-height: 0; margin: 4px; display: flex; flex-direction: column; justify-content: center; overflow: auto; }
.console { max-height: 45%; overflow: auto; border-top: 1px solid var(--tk-border); font-size: calc(12px * var(--tk-text-scale)); }
.capture { display: flex; align-items: center; gap: 8px; padding: 6px 8px; }
.console ul { list-style: none; margin: 0; padding: 0; font-family: var(--tk-font-mono); }
.console li { display: flex; flex-wrap: wrap; gap: 2px 8px; padding: 3px 8px; border-bottom: 1px solid var(--tk-border); user-select: text; }
.console li.error .message { color: var(--tk-danger); }
.console li.warning .message { color: var(--tk-warn); }
.message { flex: 1 1 200px; min-width: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.where { color: var(--tk-text-muted); overflow-wrap: anywhere; }
/* Narrow: Forward and Reload are in the menu, so the toolbar stays one row. */
@container (max-width: 300px) {
  .forward, .reload, .pick { display: none; }
}
</style>
