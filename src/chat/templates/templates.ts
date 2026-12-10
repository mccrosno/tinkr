// The card templates there are: the user's own, read from the config folder's `cards/`
// and read again when it changes, and those plugins ship. Each is registered as a reply
// block of its name. One from the folder runs only after the user allowed that content.

import { shallowRef } from 'vue'
import { CARD_FILES, templateFingerprint } from '../../../shared/cardTemplates'
import type { ReplyBlockDefinition } from '../../plugins/api'
import { usePlugins } from '../../stores/plugins'
import { useSettings } from '../../stores/settings'
import { blockFor, redrawBlock, registerBlock } from '../blocks/registry'
import { drawTemplate, type CardTemplate, type TemplateHost } from './draw'
import { parseManifest, readManifest, TEMPLATE_LIMITS, type TemplateManifest } from './manifest'

export interface TemplateBlockDefinition extends ReplyBlockDefinition {
  template: CardTemplate
}

export const templateOf = (def: ReplyBlockDefinition | undefined): CardTemplate | undefined => (def as TemplateBlockDefinition | undefined)?.template

/** What the templates folder is read with (the app's file system, or a test's). */
export interface TemplateFiles {
  readDir(dir: string): Promise<{ name: string; isDir: boolean }[]>
  readText(path: string): Promise<string>
}

export interface TemplateProblem {
  name: string
  problem: string
}

const registered = new Map<string, { template: CardTemplate; dispose(): void }>()
let problems: TemplateProblem[] = []
const revision = shallowRef(0)

/** The templates there are, by name. Redraws what reads it when one comes or goes. */
export function cardTemplates(): CardTemplate[] {
  void revision.value
  return [...registered.values()].map((r) => r.template).sort((a, b) => a.manifest.name.localeCompare(b.manifest.name))
}

export function templateProblems(): TemplateProblem[] {
  void revision.value
  return problems
}

export const cardTemplate = (name: string) => cardTemplates().find((t) => t.manifest.name === name)

export const isAllowed = (template: CardTemplate) => !!template.plugin || useSettings().cardApproval(template.manifest.name) === template.fingerprint

export const allowTemplate = (template: CardTemplate) => approveTemplate(template.manifest.name, template.fingerprint)

/** Allow exactly this content to run, whether or not it has been read yet. */
export function approveTemplate(name: string, fingerprint: string) {
  useSettings().setCardApproval(name, fingerprint)
  if (registered.has(name)) redrawBlock(name)
  revision.value++
}

const host: TemplateHost = {
  allowed: isAllowed,
  changed: (t) => !!useSettings().cardApproval(t.manifest.name),
  allow: allowTemplate,
  defaults: (name) => useSettings().cardDefaults(name),
  log: (name, text) => usePlugins().addLog('cards', 'error', `the "${name}" card template: ${text}`),
}

/** What `card_help` says about one. The words are the template's, and labelled as such there. */
export function templateHelp({ manifest }: CardTemplate): string {
  const params = manifest.params.map((p) => {
    const kind = p.type === 'select' ? p.options.map((o) => (typeof o === 'string' ? o : o.value)).join(' | ') : p.type
    return `${p.key}: ${kind}, default ${String(p.default)}. ${p.label}`
  })
  return [
    `\`\`\`${manifest.name} Title`,
    manifest.description,
    params.length ? `One "key: value" line each:\n${params.join('\n')}` : 'It takes no settings.',
    manifest.data ? 'It also takes data lines, as chart does (from:, rows:, where:, group: …).' : '',
    '"skin:" and "css:" work too; style lines do not.',
  ]
    .filter(Boolean)
    .join('\n')
}

/** Register one as a block. Throws if the name belongs to another card. */
function add(template: CardTemplate): { dispose(): void } {
  const { name, title } = template.manifest
  if (blockFor(name)) throw new Error(`there is already a card called "${name}"`)
  const def: TemplateBlockDefinition = {
    name,
    title,
    template,
    render: (el, block) => drawTemplate(el, template, block, host),
  }
  const block = registerBlock(template.plugin ?? 'cards', false, def)
  const entry = {
    template,
    dispose() {
      block.dispose()
      if (registered.get(name) === entry) registered.delete(name)
      revision.value++
    },
  }
  registered.set(name, entry)
  revision.value++
  return entry
}

/** A template a plugin ships (`api.chat.registerCardTemplate`). */
export function registerPluginTemplate(plugin: string, manifest: unknown, html: string) {
  const name = String((manifest as { name?: unknown } | null)?.name ?? '')
  const checked = readManifest(manifest, name)
  const text = JSON.stringify(manifest)
  checkHtml(html)
  // No fingerprint to allow: the user agreed to the plugin.
  return add({ manifest: checked, manifestText: text, html, fingerprint: `plugin:${plugin}`, plugin })
}

function checkHtml(html: unknown) {
  if (typeof html !== 'string' || !html.trim()) throw new Error('card.html is empty')
  if (html.length > TEMPLATE_LIMITS.html) throw new Error('card.html is too long')
}

/** Read one folder of `cards/`. */
export async function readTemplate(files: TemplateFiles, dir: string, name: string, join: (a: string, b: string) => string): Promise<CardTemplate> {
  const folder = join(dir, name)
  const read = async (file: string) => {
    try {
      return await files.readText(join(folder, file))
    } catch {
      throw new Error(`there is no ${file}`)
    }
  }
  const manifestText = await read(CARD_FILES.manifest)
  const manifest: TemplateManifest = parseManifest(manifestText, name)
  const html = await read(CARD_FILES.html)
  checkHtml(html)
  return { manifest, manifestText, html, fingerprint: await templateFingerprint(manifestText, html) }
}

let source: { files: TemplateFiles; dir: string; join: (a: string, b: string) => string } | null = null
export const templatesDir = () => source?.dir ?? null

let loading: Promise<void> = Promise.resolve()

/** Read the folder again. Only what changed is registered anew, so other cards aren't redrawn. */
export function reloadTemplates(): Promise<void> {
  loading = loading.then(scan, scan)
  return loading
}

async function scan() {
  if (!source) return
  const { files, dir, join } = source
  let folders: string[] = []
  try {
    folders = (await files.readDir(dir)).filter((e) => e.isDir && !e.name.startsWith('.')).map((e) => e.name)
  } catch {
    // No folder yet: no templates.
  }
  const found = new Map<string, CardTemplate>()
  const failed: TemplateProblem[] = []
  for (const name of folders.sort()) {
    try {
      found.set(name, await readTemplate(files, dir, name, join))
    } catch (e) {
      failed.push({ name, problem: (e as Error).message })
    }
  }
  for (const [name, entry] of [...registered]) {
    if (!entry.template.plugin && found.get(name)?.fingerprint !== entry.template.fingerprint) entry.dispose()
  }
  for (const [name, template] of found) {
    if (registered.get(name)?.template.fingerprint === template.fingerprint && !registered.get(name)?.template.plugin) continue
    try {
      add(template)
    } catch (e) {
      failed.push({ name, problem: (e as Error).message })
    }
  }
  problems = failed
  revision.value++
}

export function openTemplates(files: TemplateFiles, dir: string, join: (a: string, b: string) => string) {
  source = { files, dir, join }
  return reloadTemplates()
}
