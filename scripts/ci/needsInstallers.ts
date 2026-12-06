// Does a pull request need installers built on all three systems? Only when it touches
// what packaging depends on: the Rust side, dependencies or the build's configuration.
// The rest is covered by the checks job. A release always builds them.
//
//   git diff --no-renames -U0 HEAD^1 HEAD | bun scripts/ci/needsInstallers.ts
//
// prints "installers=true" or "installers=false".

const PACKAGING = [
  /^src-tauri\//,
  /^(sidecar\/)?package\.json$/,
  /^bun\.lock$/,
  /^vite\.config\.ts$/,
  /^vite\//,
  /^scripts\/ci\//,
  /^\.github\/workflows\//,
]

/** Files that hold Tinkr's version. A release raises it, which alone needs no installers. */
const VERSION_FILES = ['package.json', 'src-tauri/tauri.conf.json', 'src-tauri/Cargo.toml', 'src-tauri/Cargo.lock']
const VERSION_LINE = /^[+-](\s*"version": "[\d.]+",?|version = "[\d.]+")\r?$/

export function needsInstallers(diff: string): boolean {
  // One piece per file, each starting with its "diff --git" line.
  return diff.split(/^(?=diff --git )/m).some((piece) => {
    if (!piece.trim()) return false
    const path = /^diff --git a\/(.+?) b\//.exec(piece)?.[1]
    if (!path) return true // a header this can't read: build, to be safe
    if (!PACKAGING.some((pattern) => pattern.test(path))) return false
    if (!VERSION_FILES.includes(path)) return true
    // What follows the first "@@" is the change itself; a binary file or a mode change has none.
    const start = piece.search(/^@@/m)
    const changed = start < 0 ? [] : piece.slice(start).split('\n').filter((line) => /^[+-]/.test(line))
    return !changed.length || !changed.every((line) => VERSION_LINE.test(line))
  })
}

if (import.meta.main) console.log(`installers=${needsInstallers(await Bun.stdin.text())}`)
