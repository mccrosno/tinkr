<script setup lang="ts">
// Settings > Cards: the card templates there are. Each can be looked at, saved as a zip to
// hand on, stopped from running, or deleted. They are written by asking an agent (or by hand
// in the cards folder), so nothing here edits one.
import { ref } from 'vue'
import { ask, save } from '@tauri-apps/plugin-dialog'
import { remove, writeFile } from '@tauri-apps/plugin-fs'
import { revealItemInDir } from '@tauri-apps/plugin-opener'
import { strToU8, zipSync } from 'fflate'
import { CARD_FILES } from '../../../shared/cardTemplates'
import { redrawBlock } from '../../chat/blocks/registry'
import type { CardTemplate } from '../../chat/templates/draw'
import { cardTemplates, isAllowed, reloadTemplates, templateProblems, templatesDir } from '../../chat/templates/templates'
import { useNotifications } from '../../stores/notifications'
import { useSettings } from '../../stores/settings'
import { joinPath } from '../../workspace/fs'
import ReplyBlock from '../ReplyBlock.vue'

const settings = useSettings()
/** The one being previewed. */
const shown = ref('')

const status = (t: CardTemplate) => (t.plugin ? `From the plugin ${t.plugin}` : isAllowed(t) ? 'Allowed' : 'Not allowed yet')
const failed = (what: string, e: unknown) => useNotifications().show({ level: 'warn', text: `${what}: ${String(e)}` })

async function openFolder() {
  const dir = templatesDir()
  if (dir) await revealItemInDir(dir).catch((e) => failed("Couldn't open the folder", e))
}

async function exportZip(t: CardTemplate) {
  const name = t.manifest.name
  try {
    const path = await save({ defaultPath: `${name}.zip`, filters: [{ name: 'Zip', extensions: ['zip'] }] })
    if (!path) return
    await writeFile(path, zipSync({ [`${name}/${CARD_FILES.manifest}`]: strToU8(t.manifestText), [`${name}/${CARD_FILES.html}`]: strToU8(t.html) }))
  } catch (e) {
    failed("Couldn't save the template", e)
  }
}

function forget(t: CardTemplate) {
  settings.setCardApproval(t.manifest.name, undefined)
  redrawBlock(t.manifest.name)
}

async function destroy(name: string) {
  const dir = templatesDir()
  if (!dir) return
  const yes = await ask(`Delete the card template "${name}"?\n\nCards of it in your chats will show their text instead.`, { title: 'Delete card template', kind: 'warning', okLabel: 'Delete', cancelLabel: 'Cancel' })
  if (!yes) return
  try {
    await remove(joinPath(dir, name), { recursive: true })
    settings.setCardApproval(name, undefined)
    settings.setCardDefaults(name, undefined)
    await reloadTemplates()
  } catch (e) {
    failed("Couldn't delete the template", e)
  }
}
</script>

<template>
  <div class="group">
    <p class="note">Cards of your own, used in a reply by name. Ask an agent to make one.</p>
    <p v-if="!cardTemplates().length && !templateProblems().length" class="note row">No templates yet.</p>
    <div v-for="t in cardTemplates()" :key="t.manifest.name" class="template" data-testid="card-template">
      <div class="head">
        <span class="title">{{ t.manifest.title }}</span>
        <code>{{ t.manifest.name }}</code>
        <span class="status">{{ status(t) }}</span>
      </div>
      <p v-if="t.manifest.description" class="description">{{ t.manifest.description }}</p>
      <div class="buttons">
        <button type="button" class="tk-button" :aria-expanded="shown === t.manifest.name" @click="shown = shown === t.manifest.name ? '' : t.manifest.name">
          {{ shown === t.manifest.name ? 'Hide preview' : 'Preview' }}
        </button>
        <button type="button" class="tk-button" @click="exportZip(t)">Export…</button>
        <button v-if="!t.plugin && isAllowed(t)" type="button" class="tk-button" @click="forget(t)">Stop allowing</button>
        <button v-if="!t.plugin" type="button" class="tk-button" @click="destroy(t.manifest.name)">Delete…</button>
      </div>
      <div v-if="shown === t.manifest.name" class="preview">
        <p v-if="t.manifest.data" class="note">This one draws data, so there's nothing to preview without a card.</p>
        <ReplyBlock v-else :name="t.manifest.name" title="" source="" :closed="true" :pinned="{ folder: null }" />
      </div>
    </div>
    <div v-for="p in templateProblems()" :key="p.name" class="template">
      <div class="head"><code>{{ p.name }}</code><span class="status bad">Can't be used</span></div>
      <p class="description">{{ p.problem }}</p>
      <div class="buttons"><button type="button" class="tk-button" @click="destroy(p.name)">Delete…</button></div>
    </div>
    <div class="template">
      <div class="buttons"><button type="button" class="tk-button" @click="openFolder">Open the folder</button></div>
    </div>
  </div>
</template>

<style scoped>
.group { max-width: 640px; border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; overflow-wrap: anywhere; }
.note { margin: 0; padding: 10px 12px; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.row { border-top: 1px solid var(--tk-border); }
.template { padding: 10px 12px; border-top: 1px solid var(--tk-border); }
.head { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; }
.title { font-weight: 600; }
code { font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.status { margin-left: auto; font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.bad { color: var(--tk-danger); }
.description { margin: 4px 0 0; font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); }
.buttons { display: flex; flex-wrap: wrap; gap: 6px; margin-top: 8px; }
.preview { margin-top: 10px; padding: 10px; border: 1px dashed var(--tk-border); border-radius: var(--tk-radius-sm); }
.preview .note { padding: 0; }
</style>
