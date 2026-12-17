// What a person asked the debugger to stop at, and what the adapters said about it. Plain data and functions (no Vue, no DOM): the store keeps
// the list, the session sends it to the adapter, and tests need nothing running.

export interface BreakpointSpec {
  /** Stable for as long as the breakpoint exists (lines move, this doesn't). */
  id: string
  path: string
  /** 1-based; follows the text as it is edited. */
  line: number
  enabled: boolean
  /** Only stop when this is true (an expression in the debugged language). */
  condition?: string
  /** Only stop on the Nth time (adapter-specific text such as "5" or ">= 10"). */
  hitCondition?: string
  /** Don't stop: print this instead (`{x}` is replaced by the value of x). A log point. */
  logMessage?: string
}

export interface FunctionBreakpointSpec {
  id: string
  name: string
  enabled: boolean
  condition?: string
}

/** What an adapter said about one breakpoint it was given. */
export interface BreakpointState {
  verified: boolean
  message?: string
  /** Where it really is, if the adapter moved it to a line that can be stopped at. */
  line?: number
}

/** What a session needs to know about the breakpoints; the store answers it. */
export interface BreakpointSource {
  /** Files that have at least one breakpoint (also the ones where every breakpoint is off: the adapter must be told to clear them). */
  files(): string[]
  /** The breakpoints of one file, in line order. */
  forFile(path: string): BreakpointSpec[]
  functions(): FunctionBreakpointSpec[]
  /** The exception filters that are on (`raised`, `uncaught`...); null = no choice made yet, so the adapter's defaults apply. */
  exceptionFilters(): string[] | null
  /** What the adapter said, for the breakpoints it was given (same order). */
  report(path: string, specs: BreakpointSpec[], states: BreakpointState[]): void
  reportFunctions(specs: FunctionBreakpointSpec[], states: BreakpointState[]): void
}

export const emptyBreakpoints: BreakpointSource = {
  files: () => [],
  forFile: () => [],
  functions: () => [],
  exceptionFilters: () => null,
  report() {},
  reportFunctions() {},
}

/** The `setBreakpoints` arguments for one file: only the enabled ones are sent, and the optional fields only when set and supported. */
export function setBreakpointsArguments(path: string, specs: readonly BreakpointSpec[], caps: { supportsConditionalBreakpoints?: boolean; supportsHitConditionalBreakpoints?: boolean; supportsLogPoints?: boolean }) {
  const sent = specs.filter((s) => s.enabled)
  return {
    sent,
    args: {
      source: { path },
      breakpoints: sent.map((s) => ({
        line: s.line,
        ...(caps.supportsConditionalBreakpoints && s.condition?.trim() ? { condition: s.condition.trim() } : {}),
        ...(caps.supportsHitConditionalBreakpoints && s.hitCondition?.trim() ? { hitCondition: s.hitCondition.trim() } : {}),
        ...(caps.supportsLogPoints && s.logMessage?.trim() ? { logMessage: s.logMessage } : {}),
      })),
      // Older adapters read this instead of `breakpoints`.
      lines: sent.map((s) => s.line),
      sourceModified: false,
    },
  }
}

/** Moves breakpoints for an edit: `move` says where each old line went. One that lands on the same line as another is dropped (two stops there say nothing more). */
export function moveBreakpoints(list: readonly BreakpointSpec[], path: string, move: (line: number) => number): BreakpointSpec[] {
  const seen = new Set<number>()
  const out: BreakpointSpec[] = []
  for (const bp of list) {
    if (bp.path !== path) {
      out.push(bp)
      continue
    }
    const line = move(bp.line)
    if (line < 1 || seen.has(line)) continue
    seen.add(line)
    out.push(line === bp.line ? bp : { ...bp, line })
  }
  return out
}
