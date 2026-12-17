// CSS classes: completion inside class="..." and a search in the command palette.
//
// The plugin reads the project's .css files itself (`api.workspace`), keeps a map from class
// name to where it is defined, and hands that to two parts of Tinkr:
//   - api.editor.registerCompletionSource: the suggestions while typing
//   - api.palette.registerSource: Ctrl+Shift+P, then type ".btn" to list and open classes

const SKIP = new Set(['node_modules', '.git', 'bin', 'obj', 'dist', 'build', 'target', '.next'])
const MAX_FILES = 400

/** @param {import('../tinkr-api').TinkrApi} api */
export function activate(api) {
  /** class name -> { file, line } of its first definition */
  let classes = new Map()
  let scanning = null

  async function cssFiles(root) {
    const found = []
    const folders = [root]
    for (let i = 0; i < folders.length && found.length < MAX_FILES; i++) {
      const entries = await api.workspace.readDir(folders[i]).catch(() => [])
      for (const e of entries) {
        const path = `${folders[i]}/${e.name}`
        if (e.isDir) {
          if (!SKIP.has(e.name)) folders.push(path)
        } else if (/\.css$/i.test(e.name) && !/\.min\.css$/i.test(e.name)) found.push(path)
      }
    }
    return found
  }

  async function scan() {
    const root = api.workspace.root()
    const next = new Map()
    if (root) {
      for (const file of await cssFiles(root)) {
        let css
        try {
          css = await api.workspace.readText(file)
        } catch {
          continue
        }
        // Comments and url(...) would otherwise give "classes" like .png.
        const clean = css.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' ')).replace(/url\([^)]*\)/g, (m) => ' '.repeat(m.length))
        const lines = clean.split('\n')
        lines.forEach((text, i) => {
          for (const m of text.matchAll(/\.(-?[_a-zA-Z][\w-]*)/g)) if (!next.has(m[1])) next.set(m[1], { file, line: i + 1 })
        })
      }
    }
    classes = next
    api.log.info(`found ${classes.size} CSS classes`)
  }

  const rescan = () => (scanning ??= scan().finally(() => (scanning = null)))
  rescan()
  api.workspace.onDidChangeRoot(() => rescan())
  api.workspace.onDidChangeFiles((paths) => {
    if (paths.some((p) => /\.css$/i.test(p))) rescan()
  })

  const relative = (file) => {
    const root = api.workspace.root() ?? ''
    return file.startsWith(root) ? file.slice(root.length).replace(/^[\/]+/, '') : file
  }

  // The suggestions: only inside the quotes of a class attribute.
  api.editor.registerCompletionSource({
    id: 'classes',
    languages: ['html', 'razor'],
    extensions: ['cshtml', 'vue'],
    complete({ pos, textBefore }) {
      const inside = /\bclass(?:Name)?\s*=\s*["']([^"']*)$/.exec(textBefore)
      if (!inside || !classes.size) return null
      const word = /[\w-]*$/.exec(inside[1])[0]
      const options = [...classes].map(([name, where]) => ({ label: name, type: 'class', detail: relative(where.file) }))
      return { from: pos - word.length, options }
    },
  })

  // The palette: ".btn" lists the classes with "btn" in them; Enter opens where one is defined.
  api.palette.registerSource({
    id: 'classes',
    title: 'CSS classes',
    prefix: '.',
    search(query) {
      const q = query.trim().toLowerCase()
      return [...classes]
        .filter(([name]) => name.toLowerCase().includes(q))
        .sort((a, b) => a[0].length - b[0].length || a[0].localeCompare(b[0]))
        .slice(0, 20)
        .map(([name, where]) => ({ id: name, title: `.${name}`, detail: `${relative(where.file)}:${where.line}` }))
    },
    run(item) {
      const where = classes.get(item.id)
      if (where) return api.editor.open(where.file, { line: where.line })
    },
  })

  api.commands.register({ id: 'rescan', title: 'CSS classes: rescan the project', run: rescan })
}
