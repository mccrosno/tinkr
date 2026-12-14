<script setup lang="ts">
// Settings, Data connections: the databases a card or an agent may name (`from: db:<name>`).
// This page is the only thing that writes them (data/connections.ts), and no password is kept.
import { nextTick, onBeforeUnmount, ref } from 'vue'
import { host } from '../../host'
import { UI_ICONS } from '../../builtins/icons'
import { connectionProblem, connections, connectionsFile, KIND_LABELS, saveConnections, type Connection, type ConnectionKind } from '../../data/connections'
import { forgetResults, testConnection } from '../../data/gated'
import AppIcon from '../AppIcon.vue'

const list = ref(connections())
onBeforeUnmount(connectionsFile.onOpen(() => (list.value = connections())))

const where = (c: Connection) =>
  c.kind === 'sqlite' ? c.file : c.kind === 'sqlserver' ? `${c.server} · ${c.database}` : `${c.host}:${c.port} · ${c.database} · ${c.user}`

function save(next: Connection[]) {
  saveConnections(next)
  list.value = next
  // What was read came from the old connection.
  forgetResults()
}

interface Draft {
  kind: ConnectionKind
  name: string
  file: string
  server: string
  database: string
  host: string
  port: number
  user: string
}
const draft = ref<Draft | null>(null)
/** The name being edited, or null for a new connection. */
let editing: string | null = null
const message = ref<{ text: string; failed: boolean } | null>(null)
const testing = ref(false)
const box = ref<HTMLFormElement>()

async function edit(c?: Connection) {
  editing = c?.name ?? null
  message.value = null
  draft.value = { kind: 'sqlite', name: '', file: '', server: '', database: '', host: 'localhost', port: 5432, user: '', ...c }
  await nextTick()
  box.value?.querySelector('input')?.focus()
}

/** Only the fields its kind has. */
function connectionOf(d: Draft): Connection {
  const name = d.name.trim()
  if (d.kind === 'sqlite') return { name, kind: 'sqlite', file: d.file.trim() }
  if (d.kind === 'sqlserver') return { name, kind: 'sqlserver', server: d.server.trim(), database: d.database.trim() }
  return { name, kind: 'postgres', host: d.host.trim(), port: Number(d.port), database: d.database.trim(), user: d.user.trim() }
}

const problemWith = (c: Connection) => connectionProblem(c, list.value.map((o) => o.name).filter((n) => n !== editing))

function submit() {
  const connection = connectionOf(draft.value!)
  const problem = problemWith(connection)
  if (problem) return void (message.value = { text: problem, failed: true })
  save(editing === null ? [...list.value, connection] : list.value.map((c) => (c.name === editing ? connection : c)))
  draft.value = null
}

async function test() {
  const connection = connectionOf(draft.value!)
  const problem = problemWith(connection)
  if (problem) return void (message.value = { text: problem, failed: true })
  testing.value = true
  message.value = { text: 'Connecting…', failed: false }
  try {
    await testConnection(connection)
    message.value = { text: 'It works.', failed: false }
  } catch (e) {
    message.value = { text: e instanceof Error ? e.message : String(e), failed: true }
  } finally {
    testing.value = false
  }
}

async function chooseFile() {
  const picked = await host.dialog.open({ multiple: false, filters: [{ name: 'SQLite', extensions: ['db', 'sqlite', 'sqlite3', 'db3'] }, { name: 'All files', extensions: ['*'] }] })
  if (typeof picked === 'string' && draft.value) draft.value.file = picked
}

async function remove(c: Connection) {
  if (await host.dialog.ask({ message: `Remove the connection “${c.name}”?\n\nCards that use it can’t be run again. The database isn’t touched.`, title: 'Remove connection', okLabel: 'Remove', cancelLabel: 'Cancel' }))
    save(list.value.filter((o) => o.name !== c.name))
}
</script>

<template>
  <div class="setting data-connections">
    <p class="hint">
      A card or an agent can query a database you add here, as <code>from: db:name</code>. Nothing runs until you say so, and no password is stored.
    </p>
    <div v-if="list.length" class="group">
      <div v-for="c in list" :key="c.name" class="row" :data-connection="c.name">
        <span class="summary">
          <span class="name">{{ c.name }}</span>
          <small :title="where(c)">{{ KIND_LABELS[c.kind] }} · {{ where(c) }}</small>
        </span>
        <button type="button" class="tk-icon-button" title="Edit" aria-label="Edit" @click="edit(c)"><AppIcon :icon="{ path: UI_ICONS.rename }" :size="16" /></button>
        <button type="button" class="tk-icon-button" title="Remove" aria-label="Remove" @click="remove(c)"><AppIcon :icon="{ path: UI_ICONS.trash }" :size="16" /></button>
      </div>
    </div>
    <button type="button" class="tk-button add" data-testid="add-connection" @click="edit()"><AppIcon :icon="{ path: UI_ICONS.plus }" :size="14" />Add connection</button>

    <Teleport to="body">
      <div v-if="draft" class="veil" data-tk-floating @keydown.escape.stop="draft = null">
        <form ref="box" class="box" data-tk-part="dialog" role="dialog" aria-modal="true" aria-label="Database connection" @submit.prevent="submit">
          <b>{{ editing === null ? 'Add a connection' : 'Edit connection' }}</b>
          <div class="kinds" role="group" aria-label="Kind of database">
            <button v-for="(label, kind) in KIND_LABELS" :key="kind" type="button" class="tk-chip" :aria-pressed="draft.kind === kind" @click="draft.kind = kind; message = null">
              {{ kind === 'sqlite' ? 'SQLite file' : label }}
            </button>
          </div>
          <label>Name<input v-model="draft.name" class="tk-input" placeholder="ops-db" spellcheck="false" autocapitalize="off" /></label>
          <label v-if="draft.kind === 'sqlite'">
            File
            <span class="file">
              <input v-model="draft.file" class="tk-input" spellcheck="false" />
              <button type="button" class="tk-icon-button" title="Choose a file" aria-label="Choose a file" @click="chooseFile"><AppIcon :icon="{ path: UI_ICONS.folder }" :size="16" /></button>
            </span>
          </label>
          <template v-else-if="draft.kind === 'sqlserver'">
            <label>Server<input v-model="draft.server" class="tk-input" placeholder="localhost\SQLEXPRESS" spellcheck="false" /></label>
            <label>Database<input v-model="draft.database" class="tk-input" spellcheck="false" /></label>
            <label>Sign-in<span class="fixed">Your Windows account</span></label>
          </template>
          <template v-else>
            <label>Server<input v-model="draft.host" class="tk-input" spellcheck="false" /></label>
            <label>Port<input v-model.number="draft.port" type="number" class="tk-input" min="1" max="65535" /></label>
            <label>Database<input v-model="draft.database" class="tk-input" spellcheck="false" /></label>
            <label title="The password comes from your .pgpass file or PostgreSQL's own sign-in settings.">User<input v-model="draft.user" class="tk-input" spellcheck="false" /></label>
          </template>
          <p v-if="draft.kind !== 'sqlite'" class="warning">⚠ Tinkr can't make a server query read-only. Use a login that can only read.</p>
          <p v-if="draft.kind !== 'sqlite'" class="hint">Needs <code>{{ draft.kind === 'sqlserver' ? 'sqlcmd' : 'psql' }}</code> installed.</p>
          <p v-if="message" class="hint" :class="{ failed: message.failed }" role="status">{{ message.text }}</p>
          <div class="foot">
            <button type="button" class="tk-button test" :disabled="testing" @click="test">Test</button>
            <button type="button" class="tk-button" @click="draft = null">Cancel</button>
            <button type="submit" class="tk-button primary">{{ editing === null ? 'Add' : 'Save' }}</button>
          </div>
        </form>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.data-connections { min-width: 0; overflow-wrap: anywhere; }
.hint { margin: 8px 0; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.group { border: 1px solid var(--tk-border); border-radius: var(--tk-radius); background: var(--tk-surface); overflow: hidden; margin-bottom: 8px; }
.row { display: flex; align-items: center; gap: 4px; padding: var(--tk-row-padding) 10px; }
.row + .row { border-top: 1px solid var(--tk-border); }
.summary { flex: 1; min-width: 0; }
.name { display: block; }
small { display: block; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--tk-text-muted); font-size: calc(12px * var(--tk-text-scale)); }
.add { display: inline-flex; align-items: center; gap: 6px; }
.veil { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; background: var(--tk-alert-backdrop); }
.box { display: flex; flex-direction: column; gap: 8px; width: min(420px, calc(100vw - 32px)); max-height: calc(100vh - 32px); overflow-y: auto; padding: 12px; background: var(--tk-alert-bg); color: var(--tk-alert-text); border: 1px solid var(--tk-alert-border); border-radius: var(--tk-alert-radius); box-shadow: var(--tk-shadow); font-size: calc(13px * var(--tk-text-scale)); }
.kinds { display: flex; flex-wrap: wrap; gap: 6px; }
label { display: flex; flex-direction: column; gap: 3px; min-width: 0; font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text-muted); }
label .tk-input { width: 100%; min-width: 0; box-sizing: border-box; }
.file { display: flex; align-items: center; gap: 4px; }
.fixed { color: var(--tk-text); }
.warning { margin: 0; font-size: calc(12px * var(--tk-text-scale)); color: var(--tk-text); }
.box .hint { margin: 0; }
.failed { color: var(--tk-danger); }
.foot { display: flex; justify-content: flex-end; gap: 8px; }
.foot .tk-button { min-height: 0; height: 28px; min-width: 72px; }
.test { margin-right: auto; }
</style>
