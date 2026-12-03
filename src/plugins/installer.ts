// Installing plugins from a git repository and updating them, and deleting any plugin on disk.
//
// A new copy is cloned into a staging folder beside the plugins folder, checked, and
// then moved into place, so a failed install leaves nothing behind. From there it's an
// ordinary plugin folder: the loader asks the user before it runs. An update shows what
// would change and waits for a yes, because the new code runs as soon as it's there.
//
// Disk access goes through `InstallFs`, so tests can use real folders without Tauri.

import { useSettings } from '../stores/settings'
import { usePlugins } from '../stores/plugins'
import { joinPath } from '../workspace/fs'
import type { PluginManifest } from './api'
import { permissionsOf } from './approval'
import { refProblem, urlProblem, type Git, type InstalledFrom, type Version } from './git'
import { isPluginName, type PluginLoader } from './loader'
import { declaresOnlyThemes } from './themePlugins'

export interface InstallFs {
  /** Names of everything in a folder. */
  list(dir: string): Promise<string[]>
  exists(path: string): Promise<boolean>
  /** Create a folder (and its parents); fine if it's there already. */
  mkdir(path: string): Promise<void>
  rename(from: string, to: string): Promise<void>
  /** Delete a folder and everything in it. */
  removeFolder(path: string): Promise<void>
  readText(path: string): Promise<string>
}

/** What updating a plugin would do. */
export type UpdatePlan =
  | { name: string; upToDate: true; to: Version }
  | {
      name: string
      upToDate: false
      /** The commit installed now. */
      from: string
      to: Version
      /** The newest commits it would bring in. */
      commits: string[]
      /** How many installed commits the new version doesn't have (going back to an older one). */
      dropped: number
      files: string[]
      /** Permissions the new version asks for that the user hasn't agreed to. */
      newPermissions: string[]
    }

export interface InstallerParts {
  git: Git
  fs: InstallFs
  pluginsDir: string
  /** Where theme plugins go; without it they go in the plugins folder. */
  themesDir?: string
  /** Where clones are made; emptied before each install. On the same drive as the plugins. */
  stagingDir: string
  loader: Pick<PluginLoader, 'reload' | 'uninstall'>
}

const message = (e: unknown) => (e instanceof Error ? e.message : String(e))

/** plugin.json from a repository: at least an object whose "name" can be a folder. */
function readManifest(text: string): PluginManifest {
  let manifest: unknown
  try {
    manifest = JSON.parse(text)
  } catch (e) {
    throw new Error(`plugin.json isn't valid JSON: ${message(e)}`)
  }
  const name = (manifest as PluginManifest | null)?.name
  // No dot at the end either: Windows drops it, so "notes." would land on "notes".
  if (typeof name !== 'string' || !isPluginName(name) || name.endsWith('.')) {
    throw new Error('plugin.json needs a "name" made of letters, digits, "-", "_" or "." (not starting or ending with a dot).')
  }
  return manifest as PluginManifest
}

export class PluginInstaller {
  private busy = false

  constructor(private parts: InstallerParts) {}

  /** One change at a time: two at once could fight over a folder. */
  private async alone<T>(work: () => Promise<T>): Promise<T> {
    if (this.busy) throw new Error('Tinkr is still installing, updating or removing a plugin. Try again when it has finished.')
    this.busy = true
    try {
      return await work()
    } finally {
      this.busy = false
    }
  }

  /** The folders a plugin can be in. */
  private roots() {
    const { pluginsDir, themesDir } = this.parts
    return themesDir ? [pluginsDir, themesDir] : [pluginsDir]
  }

  /** The folder of an installed plugin (in the plugins folder if it's nowhere). */
  private async dirOf(name: string) {
    for (const root of this.roots()) if (await this.parts.fs.exists(joinPath(root, name))) return joinPath(root, name)
    return joinPath(this.parts.pluginsDir, name)
  }

  /** Is there a folder called this (give or take case) directly in `root`? */
  private async has(root: string, matches: (name: string) => boolean) {
    return (await this.parts.fs.exists(root)) && (await this.parts.fs.list(root)).some(matches)
  }

  /** Where an installed plugin came from; throws for a plugin that wasn't installed from git. */
  private sourceOf(name: string): InstalledFrom {
    const source = useSettings().source(name)
    if (!source) throw new Error(`"${name}" wasn't installed from a repository.`)
    return source
  }

  /** The record must outlast the app, or the plugin couldn't be updated. */
  private async remember(name: string, source: InstalledFrom) {
    const settings = useSettings()
    settings.setSource(name, source)
    await settings.flush()
  }

  /**
   * Install the plugin in `url`, at a tag, branch or commit (the main branch if none is
   * given). Resolves with its name once it's in the plugins folder; it runs after the
   * user approves it.
   */
  install(url: string, version = ''): Promise<string> {
    return this.alone(async () => {
      const { git, fs, stagingDir, pluginsDir, themesDir, loader } = this.parts
      url = url.trim()
      version = version.trim()
      const problem = urlProblem(url) ?? (version ? refProblem(version) : null)
      if (problem) throw new Error(problem)
      const settings = useSettings()
      if (settings.error) throw new Error(`Fix settings.json first, so Tinkr can record where the plugin came from. ${settings.error}`)

      // Left over if Tinkr was closed during an install.
      if (await fs.exists(stagingDir)) await fs.removeFolder(stagingDir)
      await fs.mkdir(stagingDir)
      const staged = joinPath(stagingDir, `install-${Date.now().toString(36)}`)
      try {
        await git.clone(url, staged)
        const repo = git.repo(staged)
        const found = await repo.resolve(version || undefined)
        await repo.checkout(found.commit)

        const manifestPath = joinPath(staged, 'plugin.json')
        if (!(await fs.exists(manifestPath))) throw new Error("There's no plugin.json at the top of this repository, so it isn't a Tinkr plugin.")
        const manifest = readManifest(await fs.readText(manifestPath))
        const { name } = manifest
        const target = themesDir && declaresOnlyThemes(manifest) ? themesDir : pluginsDir
        const taken = (other: string) => other.toLowerCase() === name.toLowerCase()
        if (usePlugins().plugins.some((p) => p.builtIn && taken(p.name))) throw new Error(`"${name}" is the name of a built-in plugin.`)
        if ((await Promise.all(this.roots().map((root) => this.has(root, taken)))).some(Boolean)) {
          throw new Error(`There's already a plugin called "${name}". Remove it, or rename its folder, before installing this one.`)
        }

        // An earlier plugin of the same name mustn't lend this one its approval or settings.
        settings.forgetPlugin(name)
        await this.remember(name, { url, ...found })
        try {
          await fs.mkdir(target)
          await fs.rename(staged, joinPath(target, name))
        } catch (e) {
          settings.forgetPlugin(name)
          throw new Error(`Couldn't move the plugin into ${target}: ${message(e)}`)
        }
        // Not awaited: it asks the user, and the install itself is done.
        void loader.reload(name)
        return name
      } finally {
        if (await fs.exists(staged).catch(() => false)) await fs.removeFolder(staged).catch(() => {})
      }
    })
  }

  private async refuseLocalChanges(repo: ReturnType<Git['repo']>) {
    const changed = await repo.changedFiles()
    if (!changed.length) return
    throw new Error(
      `This plugin's files were changed on this computer (${changed.slice(0, 5).join(', ')}${changed.length > 5 ? ', …' : ''}), ` +
        'and updating would lose the changes. Undo them or save a copy with git, then try again.',
    )
  }

  /**
   * Look for a newer version, without changing anything. With `version`, look at that
   * tag, branch or commit; without, at the newest of what was installed (a branch
   * moves on, a commit stays where it is).
   */
  check(name: string, version = ''): Promise<UpdatePlan> {
    return this.alone(async () => {
      version = version.trim()
      const problem = version ? refProblem(version) : null
      if (problem) throw new Error(problem)
      const source = this.sourceOf(name)
      const repo = this.parts.git.repo(await this.dirOf(name))
      await this.refuseLocalChanges(repo)
      await repo.fetch()
      const to = version ? await repo.resolve(version) : await repo.resolve(source.ref, source.refType)
      const from = await repo.head()
      if (to.commit === from) {
        // The same files under another name (a branch's commit now has a tag, say).
        if (to.ref !== source.ref || to.refType !== source.refType || to.commit !== source.commit) await this.remember(name, { url: source.url, ...to })
        return { name, upToDate: true, to }
      }
      const manifest = readManifest(await repo.show(to.commit, 'plugin.json'))
      if (manifest.name !== name) throw new Error(`That version calls the plugin "${manifest.name}". Remove "${name}" and install it afresh.`)
      const approved = useSettings().approvedPermissions(name) ?? []
      return {
        name,
        upToDate: false,
        from,
        to,
        commits: await repo.newCommits(from, to.commit),
        dropped: await repo.count(to.commit, from),
        files: await repo.differences(from, to.commit),
        newPermissions: permissionsOf(manifest).filter((p) => !approved.includes(p)),
      }
    })
  }

  /** Do the update `check` described. The plugin reloads with the new code. */
  update(plan: Extract<UpdatePlan, { upToDate: false }>) {
    return this.alone(async () => {
      const source = this.sourceOf(plan.name)
      const repo = this.parts.git.repo(await this.dirOf(plan.name))
      await this.refuseLocalChanges(repo)
      if ((await repo.head()) !== plan.from) throw new Error('The plugin changed since you looked. Check for updates again.')
      await repo.checkout(plan.to.commit)
      await this.remember(plan.name, { url: source.url, ...plan.to })
      void this.parts.loader.reload(plan.name)
    })
  }

  /**
   * Delete a plugin on disk, however it got there: its folder, its approval and its
   * settings. There's no undo, so the caller asks the user first.
   */
  uninstall(name: string) {
    return this.alone(async () => {
      // Only ever a folder that's directly in the plugins or themes folder, never a built-in.
      const builtIn = usePlugins().plugins.some((p) => p.builtIn && p.name === name)
      const found = isPluginName(name) && (await Promise.all(this.roots().map((root) => this.has(root, (n) => n === name)))).some(Boolean)
      if (builtIn || !found) {
        throw new Error(`There's no plugin "${name}" in the plugins folder to delete.`)
      }
      const dir = await this.dirOf(name)
      await this.parts.loader.uninstall(name, () => this.parts.fs.removeFolder(dir))
      const settings = useSettings()
      settings.forgetPlugin(name)
      await settings.flush()
    })
  }
}
