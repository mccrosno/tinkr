// In-memory FileSystem + ProjectHost for store tests. Paths use '/'.

import type { DirEntry, FileSystem } from '../src/workspace/fs'
import type { ProjectHost } from '../src/stores/workspace'

export class FakeFs implements FileSystem {
  files = new Map<string, string>()
  /** Files written as bytes (`writeBytes`). A path is in this map or in `files`, never both. */
  binary = new Map<string, Uint8Array>()
  dirs = new Set<string>()
  writes: string[] = []
  private watchers: ((paths: string[]) => void)[] = []

  constructor(tree: Record<string, string | null>) {
    for (const [path, content] of Object.entries(tree)) {
      if (content === null) this.addDir(path)
      else this.put(path, content)
    }
  }

  private addDir(path: string) {
    for (let p = path; p && !this.dirs.has(p); p = p.slice(0, p.lastIndexOf('/'))) this.dirs.add(p)
  }
  put(path: string, content: string) {
    this.addDir(path.slice(0, path.lastIndexOf('/')))
    this.binary.delete(path)
    this.files.set(path, content)
  }
  /** Simulate another program changing a file, and fire the watcher. */
  externalWrite(path: string, content: string) {
    this.put(path, content)
    for (const w of this.watchers) w([path])
  }

  async readDir(dir: string): Promise<DirEntry[]> {
    if (!this.dirs.has(dir)) throw new Error(`no such folder: ${dir}`)
    const direct = (p: string) => p.startsWith(dir + '/') && !p.slice(dir.length + 1).includes('/')
    return [
      ...[...this.dirs].filter(direct).map((p) => ({ name: p.slice(dir.length + 1), path: p, isDir: true })),
      ...[...this.files.keys(), ...this.binary.keys()].filter(direct).map((p) => ({ name: p.slice(dir.length + 1), path: p, isDir: false })),
    ]
  }
  async readText(path: string) {
    const text = this.files.get(path)
    if (text === undefined) throw new Error(`no such file: ${path}`)
    return text
  }
  async readBytes(path: string) {
    return this.binary.get(path) ?? new TextEncoder().encode(await this.readText(path))
  }
  async writeBytes(path: string, bytes: Uint8Array) {
    this.writes.push(path)
    this.addDir(path.slice(0, path.lastIndexOf('/')))
    this.files.delete(path)
    this.binary.set(path, bytes)
  }
  async writeText(path: string, text: string) {
    this.writes.push(path)
    this.put(path, text)
  }
  private taken(path: string) {
    if (this.files.has(path) || this.binary.has(path) || this.dirs.has(path)) throw new Error(`already exists: ${path}`)
  }
  async createFile(path: string) {
    this.taken(path)
    await this.writeText(path, '')
  }
  async createDir(path: string) {
    this.taken(path)
    if (!this.dirs.has(path.slice(0, path.lastIndexOf('/')))) throw new Error(`no such folder: ${path}`)
    this.dirs.add(path)
  }
  async ensureDir(path: string) {
    this.addDir(path)
  }
  async rename(from: string, to: string) {
    const text = this.files.get(from)
    const bytes = this.binary.get(from)
    if (text === undefined && bytes === undefined) throw new Error(`no such file: ${from}`)
    this.files.delete(from)
    this.binary.delete(from)
    this.files.delete(to)
    this.binary.delete(to)
    if (text !== undefined) this.files.set(to, text)
    else this.binary.set(to, bytes!)
    this.writes.push(to)
  }
  async remove(path: string) {
    const empty = this.dirs.has(path) && ![...this.dirs, ...this.files.keys(), ...this.binary.keys()].some((p) => p.startsWith(path + '/'))
    if (!this.files.delete(path) && !this.binary.delete(path) && !(empty && this.dirs.delete(path))) throw new Error(`no such file: ${path}`)
    this.writes.push(path)
  }
  async size(path: string) {
    return (await this.readBytes(path)).length
  }
  async watch(_root: string, onChange: (paths: string[]) => void) {
    this.watchers.push(onChange)
    return () => (this.watchers = this.watchers.filter((w) => w !== onChange))
  }
}

export class FakeHost implements ProjectHost {
  lastProject: string | null = null
  constructor(private fs: FakeFs) {}
  async getConfig() {
    return { lastProject: this.lastProject, recentProjects: [] }
  }
  async openProject(path: string) {
    if (!this.fs.dirs.has(path)) throw new Error(`not a folder: ${path}`)
    this.lastProject = path
    return path
  }
  async closeProject() {
    this.lastProject = null
  }
  async pickFolder() {
    return null
  }
}
