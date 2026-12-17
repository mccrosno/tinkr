// The language servers that ship inside Tinkr: TypeScript and JavaScript, HTML, CSS and JSON. They register through the same
// `api.editor.registerLanguageServer` any plugin uses. The programs are in `electron/lsp` (a checkout) or `resources/lsp` (installed) and
// run on the Node that comes with Tinkr (`bundledNode`), so they work on a computer with no Node installed.

import { host } from '../host'
import { restartLanguageServers } from '../editor/lsp/service'
import { useSettings } from '../stores/settings'
import { useWorkspace } from '../stores/workspace'
import { samePath } from '../workspace/fs'
import type { ProgramJob, TinkrApi } from '../plugins/api'
import type { BuiltInPlugin } from '../plugins/loader'
import { SERVER_SPAWN_OPTIONS } from '../editor/lsp/transport'
import { joinPath, parentOf } from '../workspace/fs'

/** Where the servers' packages are, or null if this copy has none. Asked once. */
let folder: Promise<string | null> | null = null
const bundledFolder = () => (folder ??= host.app.lspDir().catch(() => null))

const ext = (path: string) => path.slice(path.lastIndexOf('.') + 1).toLowerCase()

/** The language id the protocol wants for a script file: React forms are their own ids. */
export function scriptLanguageId(path: string, editorLanguage: string): string {
  switch (ext(path)) {
    case 'jsx':
      return 'javascriptreact'
    case 'tsx':
      return 'typescriptreact'
    case 'js':
    case 'mjs':
    case 'cjs':
      return 'javascript'
    case 'vue':
      return 'vue'
    case 'ts':
    case 'mts':
    case 'cts':
      return 'typescript'
    default:
      return editorLanguage
  }
}

/** Whether a project depends on Vue: only then is the TypeScript server given the Vue plugin. */
async function usesVue(root: string | null): Promise<boolean> {
  if (!root) return false
  try {
    const manifest = JSON.parse(await host.fs.readText({ path: joinPath(root, 'package.json') })) as Record<string, Record<string, string> | undefined>
    return !!(manifest.dependencies?.vue || manifest.devDependencies?.vue || manifest.peerDependencies?.vue)
  } catch {
    return false
  }
}

export const styleLanguageId = (path: string, editorLanguage: string) => (['scss', 'less'].includes(ext(path)) ? ext(path) : editorLanguage)
export const jsonLanguageId = (path: string, editorLanguage: string) => (ext(path) === 'jsonc' ? 'jsonc' : editorLanguage)

/** A path inside the bundled folder written with that folder's own slashes: TypeScript works out its version from the path and is thrown by a mix. */
function inBundle(relative: string): string {
  const back = bundledDir.includes(String.fromCharCode(92))
  return back ? `${bundledDir}${String.fromCharCode(92)}${relative.split('/').join(String.fromCharCode(92))}` : `${bundledDir}/${relative}`
}

const TRUST_KEY = 'editor.trustedProjectTypeScript'
/** The project folders whose own TypeScript the user said to use (a choice kept in settings.json, not offered to agents). */
const trustedProjects = () => {
  const saved = useSettings().appValue<unknown>(TRUST_KEY, [])
  return Array.isArray(saved) ? saved.filter((p): p is string => typeof p === 'string') : []
}
export const isTrusted = (root: string | null) => !!root && trustedProjects().some((p) => samePath(p, root))

/** The TypeScript the server runs: Tinkr's own, unless the user trusted this project and it has one (the project's copy is code from the project). */
async function tsserverFor(root: string | null): Promise<string> {
  if (isTrusted(root)) {
    const project = joinPath(root!, 'node_modules/typescript/lib/tsserver.js').split('/').join(root!.includes(String.fromCharCode(92)) ? String.fromCharCode(92) : '/')
    if (await host.fs.exists({ path: project }).catch(() => false)) return project
  }
  return inBundle('typescript/lib/tsserver.js')
}

/** Where the folder was found, once a server has started (the options below are read after `start` has finished). */
let bundledDir = ''

/** Starts one of the bundled servers: Tinkr's own Node running the package's script, speaking over stdio. */
async function launch(api: TinkrApi, script: string, root: string | null): Promise<ProgramJob> {
  const dir = await bundledFolder()
  if (!dir) throw new Error('this copy of Tinkr has no bundled language servers (in a checkout, run `npm ci --prefix electron/lsp`)')
  bundledDir = dir
  const args = [joinPath(dir, script), '--stdio']
  const options = { ...SERVER_SPAWN_OPTIONS, bundledNode: true }
  if (!root) return api.programs.spawn('node', args, options)
  try {
    return api.programs.spawn('node', args, { ...options, cwd: root })
  } catch {
    // The project is outside the open folder, where programs can't run: the server finds the project from the file's address.
    return api.programs.spawn('node', args, options)
  }
}

export const languageServers: BuiltInPlugin = {
  manifest: { name: 'language-servers', displayName: 'Language servers', version: 'built-in' },
  activate(api) {
    api.commands.register({
      id: 'editor.useProjectTypeScript',
      title: "Language servers: use or stop using this project's own TypeScript…",
      async run() {
        const root = useWorkspace().root
        if (!root) {
          void api.alerts.fire({ toast: true, icon: 'info', title: 'Open a folder first', text: 'This choice is made for the open folder.' })
          return
        }
        const on = isTrusted(root)
        const answer = await api.alerts.fire({
          icon: on ? 'question' : 'warning',
          title: on ? "Stop using this project's TypeScript?" : "Use this project's own TypeScript?",
          text: on
            ? "The language server goes back to the TypeScript that ships with Tinkr."
            : "The language server will run the TypeScript in this project's node_modules, so suggestions match the version the project builds with. That is code from the project, and its tsconfig can load plugins too. Only do this for projects you trust.",
          confirmButton: on ? 'Use the built-in one' : 'Use the project’s',
          cancelButton: 'Cancel',
        })
        if (!answer.isConfirmed) return
        const rest = trustedProjects().filter((p) => !samePath(p, root))
        useSettings().setAppValue(TRUST_KEY, on ? rest : [...rest, root])
        await restartLanguageServers()
      },
    })
    api.editor.registerLanguageServer({
      id: 'typescript',
      name: 'TypeScript and JavaScript',
      languages: ['javascript', 'typescript'],
      rootMarkers: ['tsconfig.json', 'jsconfig.json', 'package.json'],
      languageId: scriptLanguageId,
      start: ({ root }) => launch(api, 'typescript-language-server/lib/cli.mjs', root),
      // The TypeScript that ships with Tinkr, not one found in the project: a project's own copy is code from the project.
      initializationOptions: async ({ root }) => ({
        tsserver: { path: await tsserverFor(root) },
        // Teaches TypeScript what a `.vue` file is, so a script can import a component and know its props. Only for a project that uses Vue.
        plugins: (await usesVue(root)) ? [{ name: '@vue/typescript-plugin', location: parentOf(bundledDir), languages: ['vue'], configNamespace: 'typescript' }] : [],
      }),
    })
    api.editor.registerLanguageServer({
      id: 'vue',
      name: 'Vue',
      // `.vue` files are colored as HTML. This server takes them (the HTML server leaves them alone); the TypeScript server is told about them too and asked
      // about their script code through the relay.
      languages: ['html'],
      rootMarkers: ['tsconfig.json', 'jsconfig.json', 'package.json'],
      accepts: (path) => ext(path) === 'vue',
      languageId: () => 'vue',
      alsoOpenIn: ['typescript'],
      forwardTsserverTo: 'typescript',
      start: ({ root }) => launch(api, '@vue/language-server/bin/vue-language-server.js', root),
      initializationOptions: () => ({ typescript: { tsdk: inBundle('typescript/lib') } }),
    })
    api.editor.registerLanguageServer({
      id: 'html',
      name: 'HTML',
      languages: ['html'],
      // `.vue` files are colored as HTML but are not HTML: a Vue server will take them.
      accepts: (path) => ext(path) !== 'vue',
      start: ({ root }) => launch(api, 'vscode-langservers-extracted/bin/vscode-html-language-server', root),
      initializationOptions: () => ({ provideFormatter: true, embeddedLanguages: { css: true, javascript: true } }),
    })
    api.editor.registerLanguageServer({
      id: 'css',
      name: 'CSS, SCSS and Less',
      languages: ['css'],
      languageId: styleLanguageId,
      start: ({ root }) => launch(api, 'vscode-langservers-extracted/bin/vscode-css-language-server', root),
    })
    api.editor.registerLanguageServer({
      id: 'json',
      name: 'JSON',
      languages: ['json'],
      languageId: jsonLanguageId,
      start: ({ root }) => launch(api, 'vscode-langservers-extracted/bin/vscode-json-language-server', root),
      initializationOptions: () => ({ provideFormatter: true }),
    })
  },
}
