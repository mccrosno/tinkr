// Git, for installing plugins from a repository (SPEC.md "Distribution"). Tinkr runs the
// user's own `git`, without a shell, so their saved logins work for private repositories.

import type { ProgramResult } from './api'
import type { ProgramRunner } from './programs'

/** Settings for every git command Tinkr runs, over whatever git's own config says. */
export const SAFE = [
  // "ext::" URLs make git run a command written in the URL.
  '-c', 'protocol.ext.allow=never',
  // No hooks, and no file-system monitor (a setting that names a program to run).
  '-c', 'core.hooksPath=/dev/null',
  '-c', 'core.fsmonitor=false',
]
const LOCAL_MS = 60_000
/** Cloning and fetching can wait on a slow network, or on a login window. */
const NETWORK_MS = 5 * 60_000

/** What a version name turned out to be. */
export type RefType = 'branch' | 'tag' | 'commit'

export interface Version {
  /** The branch or tag name, or the commit's full hash. */
  ref: string
  refType: RefType
  /** The full hash of the commit it stands for. */
  commit: string
}

/** Where an installed plugin came from, kept in settings.json. */
export interface InstalledFrom extends Version {
  url: string
}

/** Why Tinkr won't clone this URL, or null if it will. */
export function urlProblem(url: string): string | null {
  if (!url) return "Enter the repository's URL."
  // A token in the URL would be saved in settings.json and shown in the Plugins panel.
  if (/^https:\/\/[^/]*@/i.test(url) || /^[a-z]+:\/\/[^/@]*:[^/@]*@/i.test(url)) {
    return "Leave the user name, password or token out of the URL. Git uses the login you've already saved."
  }
  const web = /^(https|ssh|file):\/\/\S+$/i
  const scp = /^[\w.-]+@[\w.-]+:(?!\/\/)\S+$/ // git@github.com:owner/repo.git
  const folder = /^([a-zA-Z]:[\\/]|\\\\|\/)[^\r\n]*$/
  if (web.test(url) || scp.test(url) || folder.test(url)) return null
  return 'Use an https:// or ssh:// URL, git@host:owner/repo, or the full path of a folder.'
}

/** Why this can't be a tag, branch or commit, or null if it can. */
export function refProblem(ref: string): string | null {
  return /^[A-Za-z0-9_][A-Za-z0-9._/+@-]*$/.test(ref) && !ref.includes('..') ? null : `"${ref}" isn't a tag, branch or commit name.`
}

/** A short form of a commit hash, for showing. */
export const shortHash = (commit: string) => commit.slice(0, 7)

/** What git said went wrong: its "fatal:" and "error:" lines, else the end of its output. */
function complaint({ stderr, stdout, code }: ProgramResult) {
  const lines = (stderr || stdout).split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  const errors = lines.filter((l) => /^(fatal|error):/i.test(l))
  return (errors.length ? errors : lines.slice(-3)).join('\n') || `git failed (exit code ${code})`
}

export class Git {
  constructor(private run: ProgramRunner) {}

  private exec(args: string[], cwd: string | null, timeoutMs = LOCAL_MS) {
    // Without this, git can wait for a password typed into a terminal nobody sees.
    const env = { GIT_TERMINAL_PROMPT: '0' }
    return this.run({ program: 'git', args: [...SAFE, ...args], cwd, input: null, timeoutMs, env })
  }

  private async output(args: string[], cwd: string | null, timeoutMs?: number) {
    const result = await this.exec(args, cwd, timeoutMs)
    if (result.code !== 0) throw new Error(complaint(result))
    return result.stdout.replace(/\s+$/, '')
  }

  /** Copy a repository into `dir` (which mustn't exist), without checking out any files yet. */
  async clone(url: string, dir: string) {
    // `--template=`: none of the user's template files. Links in the repository become
    // plain files (`core.symlinks`), so none can point outside the plugin's folder.
    const options = ['--quiet', '--no-checkout', '--template=', '-c', 'core.symlinks=false', '-c', 'core.autocrlf=false']
    await this.output(['clone', ...options, '--', url, dir], null, NETWORK_MS)
  }

  /** The repository in `dir`. */
  repo(dir: string) {
    const sep = dir.includes('\\') && !dir.includes('/') ? '\\' : '/'
    // Named outright: otherwise git, finding no repository here, would use one further up.
    const at = [`--git-dir=${dir}${sep}.git`, `--work-tree=${dir}`]
    const git = (args: string[], timeoutMs?: number) => this.output([...at, ...args], dir, timeoutMs)
    /** The commit a name stands for, or null if there's no such name. */
    const commitOf = async (name: string) => {
      const result = await this.exec([...at, 'rev-parse', '--verify', '--quiet', `${name}^{commit}`], dir)
      return result.code === 0 ? result.stdout.trim() : null
    }
    const lines = (text: string) => (text ? text.split(/\r?\n/) : [])

    return {
      /** The commit that's checked out. */
      head: () => git(['rev-parse', '--verify', 'HEAD']),

      /**
       * Find a version: a tag, a branch (as the server has it) or a commit. Without a
       * name, the repository's main branch. With `only`, nothing but that kind.
       */
      async resolve(wanted?: string, only?: RefType): Promise<Version> {
        const name = wanted || (await git(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).replace(/^origin\//, '')
        const kinds: [RefType, string | null][] = [
          ['tag', `refs/tags/${name}`],
          ['branch', `refs/remotes/origin/${name}`],
          ['commit', /^[0-9a-f]{7,64}$/i.test(name) ? name : null],
        ]
        for (const [refType, full] of kinds) {
          if (!full || (only && refType !== only)) continue
          const commit = await commitOf(full)
          if (commit) return { ref: refType === 'commit' ? commit : name, refType, commit }
        }
        throw new Error(`The repository has no ${only ?? 'tag, branch or commit'} "${name}".`)
      },

      async checkout(commit: string) {
        await git(['checkout', '--quiet', '--detach', commit])
      },

      /** Get new commits, branches and tags (and drop those the server no longer has). */
      async fetch() {
        await git(['fetch', '--quiet', '--prune', '--prune-tags', '--tags', '--force', 'origin'], NETWORK_MS)
      },

      /** Files of the checked-out version that were changed on this computer. */
      changedFiles: async () => lines(await git(['status', '--porcelain', '--untracked-files=no'])).map((l) => l.slice(3)),

      /** A file's text as it is in `commit`. */
      show: (commit: string, path: string) => git(['show', `${commit}:${path}`]),

      /** The newest commits in `to` that `from` doesn't have, one line each. */
      newCommits: async (from: string, to: string, limit = 20) =>
        lines(await git(['log', `--max-count=${limit}`, '--format=%h %s', `${from}..${to}`])),

      /** How many commits `to` has that `from` doesn't. */
      count: async (from: string, to: string) => Number(await git(['rev-list', '--count', `${from}..${to}`])),

      /** The files that differ, as "M path" (changed), "A path" (new) or "D path" (removed). */
      differences: async (from: string, to: string) =>
        lines(await git(['diff', '--name-status', '--no-renames', from, to])).map((l) => l.replace('\t', ' ')),
    }
  }
}
