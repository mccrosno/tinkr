// Language servers that don't ship inside Tinkr but are one command away. When you open a file of one of these languages and its server
// isn't installed, a small notice offers to install it (like VS Code's recommended extensions). Nothing is installed without the click on
// "Install", and the notice says which command will run. The command is the language's own package manager (`dotnet tool`, `pip`,
// `rustup`, `go install`), so what it downloads is checked by that tool, and Tinkr has no downloader of its own.
//
// Servers already installed are found at startup and registered like any bundled one; a freshly installed one is registered at once.

import { watch } from 'vue'
import { prefs } from '../app/preferences'
import type { ProgramJob } from '../plugins/api'
import type { BuiltInPlugin } from '../plugins/loader'
import { SERVER_SPAWN_OPTIONS } from '../editor/lsp/transport'
import { useEditor } from '../stores/editor'

export interface Recommended {
  id: string
  name: string
  /** Editor language ids (languages.ts). */
  languages: string[]
  /** The program the server runs as, and how to ask it if it is there. */
  program: string
  versionArgs: string[]
  rootMarkers: string[]
  /** What has to be on the computer first (`dotnet`, `python`...), as programs to try in turn, and how to say it is missing. */
  needs: { programs: string[]; versionArgs: string[]; name: string; where: string }
  /** The command that installs it, run with the first of `needs.programs` that works. */
  install: { args: string[] }
  /** Plain words for the notice: where it comes from. */
  source: string
}

export const RECOMMENDED: Recommended[] = [
  {
    id: 'csharp',
    name: 'C#',
    languages: ['csharp'],
    program: 'csharp-ls',
    versionArgs: ['--version'],
    rootMarkers: [],
    needs: { programs: ['dotnet'], versionArgs: ['--version'], name: 'the .NET SDK', where: 'https://dotnet.microsoft.com/download' },
    install: { args: ['tool', 'install', '--global', 'csharp-ls'] },
    source: 'NuGet',
  },
  {
    id: 'python',
    name: 'Python',
    languages: ['python'],
    program: 'pylsp',
    versionArgs: ['--version'],
    rootMarkers: ['pyproject.toml', 'setup.py', 'requirements.txt'],
    needs: { programs: ['python', 'python3'], versionArgs: ['--version'], name: 'Python', where: 'https://www.python.org/downloads/' },
    install: { args: ['-m', 'pip', 'install', '--user', 'python-lsp-server'] },
    source: 'PyPI',
  },
  {
    id: 'rust',
    name: 'Rust',
    languages: ['rust'],
    program: 'rust-analyzer',
    versionArgs: ['--version'],
    rootMarkers: ['Cargo.toml'],
    needs: { programs: ['rustup'], versionArgs: ['--version'], name: 'Rust (rustup)', where: 'https://rustup.rs' },
    install: { args: ['component', 'add', 'rust-analyzer'] },
    source: 'the Rust toolchain',
  },
  {
    id: 'go',
    name: 'Go',
    languages: ['go'],
    program: 'gopls',
    versionArgs: ['version'],
    rootMarkers: ['go.mod'],
    needs: { programs: ['go'], versionArgs: ['version'], name: 'Go', where: 'https://go.dev/dl/' },
    install: { args: ['install', 'golang.org/x/tools/gopls@latest'] },
    source: 'the Go module proxy',
  },
]

/** The command the notice shows: what will run, exactly. */
export const installCommand = (r: Recommended) => [r.needs.programs[0], ...r.install.args].join(' ')

/** The recommendation for a language, if there is one. */
export const recommendationFor = (language: string) => RECOMMENDED.find((r) => r.languages.includes(language))

/** What the package manager's failure says, cut to what fits in a notice. */
export function failureNote(stderr: string, stdout: string): string {
  const lines = `${stderr}\n${stdout}`.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)
  return lines.slice(-3).join(' ').slice(0, 300) || 'it did not say why'
}

export const recommendedServers: BuiltInPlugin = {
  manifest: { name: 'recommended-servers', displayName: 'Recommended language servers', version: 'built-in' },
  activate(api) {
    const registered = new Set<string>()
    const offered = new Set<string>()
    const editor = useEditor()

    const works = async (program: string, args: string[]) => {
      try {
        return (await api.programs.run(program, args, { timeoutMs: 10_000 })).code === 0
      } catch {
        return false
      }
    }

    function register(r: Recommended) {
      if (registered.has(r.id)) return
      registered.add(r.id)
      api.editor.registerLanguageServer({
        id: r.id,
        name: r.name,
        languages: r.languages,
        rootMarkers: r.rootMarkers,
        start: ({ root }): ProgramJob => {
          try {
            return api.programs.spawn(r.program, [], { ...SERVER_SPAWN_OPTIONS, ...(root ? { cwd: root } : {}) })
          } catch {
            return api.programs.spawn(r.program, [], SERVER_SPAWN_OPTIONS)
          }
        },
      })
    }

    async function install(r: Recommended) {
      let runner: string | null = null
      for (const candidate of r.needs.programs) {
        if (await works(candidate, r.needs.versionArgs)) {
          runner = candidate
          break
        }
      }
      if (!runner) {
        void api.alerts.fire({ toast: true, icon: 'warning', title: `${r.name} needs ${r.needs.name}`, text: `Install ${r.needs.name} first (${r.needs.where}), then open a ${r.name} file again.`, timer: 0, confirmButton: 'OK' })
        return
      }
      const note = api.notifications.info(`Installing the ${r.name} language server…`, { duration: 0 })
      try {
        const done = await api.programs.run(runner, r.install.args, { timeoutMs: 600_000 })
        note.dismiss()
        if (done.code !== 0) {
          void api.alerts.fire({ toast: true, icon: 'error', title: `The ${r.name} server did not install`, text: failureNote(done.stderr, done.stdout), timer: 0, confirmButton: 'OK' })
          return
        }
        if (await works(r.program, r.versionArgs)) {
          register(r)
          void api.alerts.fire({ toast: true, icon: 'success', title: `${r.name} language server installed`, text: 'Suggestions and errors start with the next file you open or change.' })
        } else {
          void api.alerts.fire({ toast: true, icon: 'warning', title: `${r.name} server installed, but not found`, text: `It was installed, but "${r.program}" is not on your PATH. Add its folder to PATH and restart Tinkr.`, timer: 0, confirmButton: 'OK' })
        }
      } catch (e) {
        note.dismiss()
        void api.alerts.fire({ toast: true, icon: 'error', title: `The ${r.name} server did not install`, text: e instanceof Error ? e.message : String(e), timer: 0, confirmButton: 'OK' })
      }
    }

    /** The notice's content: why, the exact command in a code chip, and one row of buttons. */
    function offerBody(r: Recommended, choose: (c: 'install' | 'later' | 'never') => void) {
      return (el: HTMLElement) => {
        el.style.cssText = 'display:flex;flex-direction:column;gap:8px;min-width:0;text-align:left'
        const why = document.createElement('div')
        why.textContent = `Tinkr can add a ${r.name} language server. It downloads a program from ${r.source} and runs it with your file access.`
        why.style.cssText = 'color:var(--tk-text-muted);font-size:calc(12.5px * var(--tk-text-scale));line-height:1.4'
        const command = document.createElement('code')
        command.textContent = installCommand(r)
        command.title = 'The command Tinkr will run'
        command.style.cssText = 'display:block;padding:5px 8px;border:1px solid var(--tk-border);border-radius:var(--tk-radius-sm);background:var(--tk-surface-2);color:var(--tk-text);font-family:var(--tk-mono,monospace);font-size:calc(12px * var(--tk-text-scale));overflow-wrap:anywhere'
        const row = document.createElement('div')
        row.style.cssText = 'display:flex;align-items:center;gap:6px;flex-wrap:nowrap'
        const button = (label: string, kind: 'install' | 'later' | 'never', className: string) => {
          const b = document.createElement('button')
          b.type = 'button'
          b.textContent = label
          b.className = className
          b.addEventListener('click', () => choose(kind))
          return b
        }
        const never = button(`Don't ask again`, 'never', '')
        never.style.cssText = 'margin-left:auto;border:0;background:none;padding:2px 4px;color:var(--tk-text-muted);font-size:calc(12px * var(--tk-text-scale));white-space:nowrap'
        never.title = `Stop offering a ${r.name} language server`
        row.append(button('Install', 'install', 'tk-button primary'), button('Not now', 'later', 'tk-button'), never)
        el.append(why, command, row)
      }
    }

    async function offer(r: Recommended) {
      const choice = await new Promise<'install' | 'later' | 'never'>((resolve) => {
        const alert = api.alerts.fire({
          toast: true,
          icon: 'question',
          title: `Add ${r.name} suggestions and errors?`,
          mount: offerBody(r, (c) => {
            resolve(c)
            alert.close()
          }),
          confirmButton: false,
          cancelButton: false,
          denyButton: false,
          dismissOnClick: false,
          timer: 0,
        })
        // Closed some other way (its cross, Escape): the same as "Not now".
        void alert.then(() => resolve('later'))
      })
      if (choice === 'install') await install(r)
      else if (choice === 'never') prefs.dismissedServerOffers.set([...prefs.dismissedServerOffers.get(), r.id])
    }

    // Servers that are already on the computer work like the bundled ones.
    void (async () => {
      for (const r of RECOMMENDED) if (await works(r.program, r.versionArgs)) register(r)
    })()

    // A file of a language with a recommendation, and no server for it: offer once a session.
    // A built-in lives as long as the window, so the watcher is never stopped.
    watch(
      () => editor.tabs.map((t) => t.language).join(),
      () => {
        if (!prefs.offerServers.get() || !prefs.languageServers.get()) return
        for (const tab of editor.tabs) {
          const r = recommendationFor(tab.language)
          if (!r || registered.has(r.id) || offered.has(r.id) || prefs.dismissedServerOffers.get().includes(r.id)) continue
          offered.add(r.id)
          void (async () => {
            // Ask the computer first, so a server that is installed is never offered.
            if (await works(r.program, r.versionArgs)) return register(r)
            await offer(r)
          })()
        }
      },
      { immediate: true },
    )
  },
}
