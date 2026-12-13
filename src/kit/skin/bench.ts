// Measuring skins against the budgets in docs/design/skins-3.1.0.md §5. Runs anywhere there is
// a DOM: in `bun test` on happy-dom (a rough number: no style or layout engine) and in the app
// through the dev hook (`window.__tinkrSkins.bench()`), which is the number that counts.

import { createBinder } from '../model/bundle'
import { createRowMemo, rowInput, rowItems, type LogRow, type RowContext } from '../../views/message/input'
import type { ChatMessage } from '../../stores/chat'
import { BUDGETS, now } from './budget'
import { checkStructure } from './conformance'
import { hostSkin } from './host'
import { orreryVariant, type OrreryFiles } from './orrery'
import { SkinRegistry } from './registry'
import { MESSAGE_FIXTURE_INPUTS, MESSAGE_PORTS, MESSAGE_OPTIONAL_PORTS, messageTarget, messageVM, type MessageActions } from './targets/message'
import { segmentedFixture } from './targets/segmentedContract'
import { segmentedTarget } from './targets/segmented'
import { stopTarget } from './targets/stop'
import { TITLEBAR_EXAMPLE_INPUT, TITLEBAR_PORTS, titleBarTarget, titleBarVM, type TitleBarActions, type TitleBarVM } from './targets/titlebar'
import { compileTemplate } from './template/compile'
import type { SkinTarget } from './types'

export interface BenchRow {
  op: string
  /** The budget in ms (p95), when §5 has one. */
  budget: number | null
  n: number
  p50: number
  p95: number
  max: number
  ok: boolean | null
}

const pct = (sorted: number[], q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0

function row(op: string, budget: number | null, samples: number[]): BenchRow {
  const s = [...samples].sort((a, b) => a - b)
  const p95 = pct(s, 0.95)
  return { op, budget, n: s.length, p50: pct(s, 0.5), p95, max: s[s.length - 1] ?? 0, ok: budget === null ? null : p95 <= budget }
}

function times(n: number, fn: (i: number) => void): number[] {
  const out: number[] = []
  for (let i = 0; i < n; i++) {
    const t = now()
    fn(i)
    out.push(now() - t)
  }
  return out
}

const inert: TitleBarActions = { openReleases() {}, toggleRail() {}, toggleFolderMenu() {}, toggleBranchMenu() {}, search() {}, dragWindows() {}, minimize() {}, toggleMaximize() {}, close() {} }

export interface BenchOptions {
  /** Samples per operation. */
  n?: number
  /** More rows measured by the caller (the dev hook mounts 500 IconButtons with Vue). */
  extra?: () => BenchRow[]
}

/** Every budget the prototype can measure, for Tinkr's skins and Orrery's. */
export function runBench(files: OrreryFiles, options: BenchOptions = {}): BenchRow[] {
  const n = options.n ?? 200
  const rows: BenchRow[] = []
  const registry = new SkinRegistry({ log() {}, notify() {} })
  for (const t of [segmentedTarget, titleBarTarget, stopTarget, messageTarget] as SkinTarget<unknown>[]) registry.addTarget(t)
  const orrery = orreryVariant(registry, 'orrery', files)
  for (const s of orrery.skins) registry.register(s)
  const box = document.createElement('div')
  box.style.cssText = 'position: fixed; left: -10000px; top: 0; width: 1200px'
  document.body.append(box)

  try {
    // Compiling, per 10k characters of template.
    for (const [name, file] of [['ring', 'ring.html'], ['horizon', 'horizon.html']] as const) {
      const source = files[file]!
      const target = name === 'ring' ? segmentedTarget.contract : titleBarTarget.contract
      const samples = times(Math.max(20, n / 4), () => compileTemplate(source, target, { base: name === 'ring', file }))
      rows.push(row(`compile ${file} (per 10k chars)`, BUDGETS.compilePer10k, samples.map((ms) => (ms * 10_000) / source.length)))
    }

    const mountMany = <VM>(target: string, skin: string, vms: VM[], ports?: () => Record<string, HTMLElement>, label = target) => {
      registry.setTheme(skin === 'default' ? {} : { [target]: skin })
      const view = target.startsWith('view:')
      const mounts: number[] = []
      const patches: number[] = []
      const checks: number[] = []
      for (let i = 0; i < n; i++) {
        const abort = new AbortController()
        let vm = vms[0]!
        const p = ports?.()
        let t = now()
        const host = hostSkin<VM>({ registry, target, vm: () => vm, binder: createBinder(), ports: p, signal: abort.signal, scoped: view, frame: () => () => {} })
        box.append(host.el)
        mounts.push(now() - t)
        vm = vms[1 + (i % (vms.length - 1))]!
        t = now()
        host.patch()
        patches.push(now() - t)
        const contract = registry.target(target)!.contract
        t = now()
        checkStructure(contract, vm, host.el, { ports: p })
        checks.push(now() - t)
        abort.abort()
        host.el.remove()
      }
      rows.push(row(`mount ${label} (${skin})`, view ? BUDGETS.mountView : BUDGETS.mountControl, mounts))
      rows.push(row(`patch ${label} (${skin})`, view ? BUDGETS.patchView : BUDGETS.patchControl, patches))
      rows.push(row(`structural check ${label} (${skin})`, BUDGETS.structuralCheck, checks))
    }

    const seg = [segmentedFixture([{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'c', label: 'C' }], 'a'), segmentedFixture([{ value: 'a', label: 'A' }, { value: 'b', label: 'B' }, { value: 'c', label: 'C' }], 'b')]
    mountMany('tk-segmented', 'default', seg)
    mountMany('tk-segmented', 'orrery.ring', seg)

    const ports = () => Object.fromEntries(TITLEBAR_PORTS.map((name) => {
      const el = document.createElement('div')
      el.className = 'tk-port'
      return [name, el]
    }))
    let bar: TitleBarVM | null = null
    const bars: TitleBarVM[] = []
    for (let i = 0; i < 4; i++) {
      bar = titleBarVM({ ...TITLEBAR_EXAMPLE_INPUT, railCollapsed: i % 2 === 1, branch: { ...TITLEBAR_EXAMPLE_INPUT.branch!, changed: i } }, inert, bar)
      bars.push(bar)
    }
    mountMany('view:titlebar', 'default', bars, ports)
    mountMany('view:titlebar', 'orrery.horizon', bars, ports)

    // The streaming row (step 5) has no target yet; the nearest stand-in is a text-only patch of a view.
    const text: TitleBarVM[] = []
    let prev: TitleBarVM | null = null
    for (let i = 0; i < 8; i++) {
      prev = titleBarVM({ ...TITLEBAR_EXAMPLE_INPUT, folderName: `folder ${'x'.repeat(i)}` }, inert, prev)
      text.push(prev)
    }
    mountMany('view:titlebar', 'default', text, ports, 'view:titlebar text-only')

    rows.push(...messageRows(registry, box, n))

    if (options.extra) rows.push(...options.extra())
  } finally {
    box.remove()
  }
  return rows
}

/** The rows as a Markdown table. */
export function benchTable(rows: BenchRow[]): string {
  const f = (ms: number) => (ms < 0.01 ? ms.toFixed(4) : ms.toFixed(3))
  return ['| Operation | Budget (ms) | n | p50 | p95 | max | Within |', '|---|---|---|---|---|---|---|', ...rows.map((r) => `| ${r.op} | ${r.budget ?? '—'} | ${r.n} | ${f(r.p50)} | ${f(r.p95)} | ${f(r.max)} | ${r.ok === null ? '—' : r.ok ? 'yes' : '**no**'} |`)].join('\n')
}

/** Just the chat log's row rows (what the streaming budget is about), without Orrery's files. */
export function runMessageBench(n = 200): BenchRow[] {
  const registry = new SkinRegistry({ log() {}, notify() {} })
  registry.addTarget(messageTarget as SkinTarget<unknown>)
  const box = document.createElement('div')
  box.style.cssText = 'position: fixed; left: -10000px; top: 0; width: 1200px'
  document.body.append(box)
  try {
    return messageRows(registry, box, n)
  } finally {
    box.remove()
  }
}

const noActs: MessageActions = { contextMenu() {}, toggleGroup() {}, fork() {}, rewind() {}, signIn() {} }

/** The chat log's row (docs/design/skins-3.1.0.md §5), drawn by Tinkr's own skin. */
function messageRows(registry: SkinRegistry, box: HTMLElement, n: number): BenchRow[] {
  const rows: BenchRow[] = []
  registry.setTheme({})
  const ports = () =>
    Object.fromEntries([...MESSAGE_PORTS, ...MESSAGE_OPTIONAL_PORTS].map((name) => {
      const el = document.createElement('div')
      el.className = 'tk-port'
      return [name, el]
    }))
  const ctx = (streamingId: number | null): RowContext => ({ streamingId, replies: new Set<number>(), opened: new Set<number>(), hasSession: true, busy: true, branching: false, rewindAsking: false, agentId: 'claude', formatMeta: () => '12 s' })
  const msg = (id: number, text: string, role: ChatMessage['role'] = 'assistant'): ChatMessage => ({ id, role, text })

  // Mounting a row, from a reply that streams.
  const streamed = messageVM(MESSAGE_FIXTURE_INPUTS.assistantStreaming!, noActs)
  const mounts: number[] = []
  for (let i = 0; i < n; i++) {
    const abort = new AbortController()
    const t = now()
    const host = hostSkin({ registry, target: 'view:message', vm: () => streamed, binder: createBinder(), ports: ports(), signal: abort.signal, scoped: true, frame: () => () => {} })
    box.append(host.el)
    mounts.push(now() - t)
    abort.abort()
    host.el.remove()
  }
  rows.push(row('mount view:message row (default)', BUDGETS.mountRow, mounts))

  // A token arrives: the row's input is read again from the message, and drawn again. The reply's
  // text is in a port, not the VM, so the VM is the one it was and the host has nothing to patch.
  const abort = new AbortController()
  let current = streamed
  const host = hostSkin({ registry, target: 'view:message', vm: () => current, binder: createBinder(), ports: ports(), signal: abort.signal, scoped: true, frame: () => () => {} })
  box.append(host.el)
  const memo = createRowMemo()
  let text = 'The quick brown fox'
  const context = ctx(4)
  const tokens = times(n, () => {
    text += ' jumps'
    const row: LogRow = { kind: 'message', message: msg(4, text) }
    current = memo.vm('4', rowInput(row, context), noActs)
    host.patch()
  })
  rows.push(row('patch streaming row, a token arrives (default)', BUDGETS.patchStreamingRow, tokens))

  // The VM does change: the reply finishes (streaming off, a line under it), and a tool group unfolds.
  const done = [messageVM(MESSAGE_FIXTURE_INPUTS.assistantStreaming!, noActs), messageVM({ ...MESSAGE_FIXTURE_INPUTS.assistantDone!, id: 4 }, noActs), messageVM({ ...MESSAGE_FIXTURE_INPUTS.assistantStopped!, id: 4 }, noActs)]
  const changes = times(n, (i) => {
    current = done[i % done.length]!
    host.patch()
  })
  rows.push(row('patch row, its VM changes (default)', BUDGETS.patchStreamingRow, changes))
  abort.abort()
  host.el.remove()

  // The whole log asked again as one token arrives: a row VM per message, kept while unchanged.
  const log: LogRow[] = Array.from({ length: 500 }, (_, i) => ({ kind: 'message', message: msg(i + 1, `message ${i}`, i % 2 ? 'assistant' : 'user') }))
  const logMemo = createRowMemo()
  const logCtx = ctx(500)
  rowItems(log, logCtx, noActs, logMemo)
  const last = log[499] as Extract<LogRow, { kind: 'message' }>
  const whole = times(Math.max(20, n / 4), (i) => {
    log[499] = { kind: 'message', message: { ...last.message, text: `${last.message.text} ${i}` } }
    rowItems(log, logCtx, noActs, logMemo)
  })
  rows.push(row('row VMs for 500 messages, a token arrives', null, whole))
  return rows
}
