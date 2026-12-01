// Checking what a plugin asks new terminals to start with (`api.terminal.registerStartup`).

import { joinPath } from '../workspace/fs'

/**
 * The full path of a startup script given relative to the plugin's folder. Throws for
 * anything that isn't a .ps1 file inside that folder.
 */
export function startupScript(dir: string | null, path: unknown): string {
  if (!dir) throw new Error('only a plugin with a folder of its own can run a startup script')
  const refuse = (why: string) => new Error(`registerStartup: "powershell" ${why}`)
  if (typeof path !== 'string' || !/\.ps1$/i.test(path)) throw refuse("should be the path of a .ps1 file in the plugin's folder")
  // ":" would be a drive ("C:x.ps1"), and the paths are sent one per line.
  if (/^[\\/]|:|[\r\n\0]/.test(path)) throw refuse("should be relative to the plugin's folder")
  const parts = path.split(/[\\/]/).filter((p) => p !== '' && p !== '.')
  if (parts.includes('..')) throw refuse(`can't use ".."`)
  return joinPath(dir, parts.join(dir.includes('\\') ? '\\' : '/'))
}

/** A copy of the variables, checked: names and values the system accepts. */
export function startupEnv(env: unknown): Record<string, string> {
  if (env === undefined) return {}
  if (!env || typeof env !== 'object' || Array.isArray(env)) throw new Error('registerStartup: "env" should be an object of texts')
  return Object.fromEntries(
    Object.entries(env).map(([name, value]) => {
      if (!name || /[=\0]/.test(name)) throw new Error(`registerStartup: ${JSON.stringify(name)} can't be a variable's name`)
      if (typeof value !== 'string' || value.includes('\0')) throw new Error(`registerStartup: the value of "${name}" should be text`)
      return [name, value]
    }),
  )
}
