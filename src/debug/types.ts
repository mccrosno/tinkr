// The parts of the Debug Adapter Protocol Tinkr uses, as the adapter sends them. Only the fields read are named; adapters send more.

export interface Capabilities {
  supportsConfigurationDoneRequest?: boolean
  supportsFunctionBreakpoints?: boolean
  supportsConditionalBreakpoints?: boolean
  supportsHitConditionalBreakpoints?: boolean
  supportsLogPoints?: boolean
  supportsEvaluateForHovers?: boolean
  supportsSetVariable?: boolean
  supportsSetExpression?: boolean
  supportsRestartRequest?: boolean
  supportsTerminateRequest?: boolean
  supportsTerminateDebuggee?: boolean
  supportsStepBack?: boolean
  supportsCompletionsRequest?: boolean
  supportsExceptionInfoRequest?: boolean
  supportsDelayedStackTraceLoading?: boolean
  supportsStepInTargetsRequest?: boolean
  supportsValueFormattingOptions?: boolean
  exceptionBreakpointFilters?: ExceptionFilter[]
}

export interface ExceptionFilter {
  filter: string
  label: string
  description?: string
  default?: boolean
  supportsCondition?: boolean
}

export interface DapSource {
  name?: string
  path?: string
  sourceReference?: number
  presentationHint?: 'normal' | 'emphasize' | 'deemphasize'
}

export interface DapBreakpoint {
  id?: number
  verified: boolean
  message?: string
  source?: DapSource
  line?: number
}

export interface DapThread {
  id: number
  name: string
}

export interface DapStackFrame {
  id: number
  name: string
  source?: DapSource
  line: number
  column: number
  endLine?: number
  presentationHint?: 'normal' | 'label' | 'subtle'
}

export interface DapScope {
  name: string
  variablesReference: number
  expensive?: boolean
}

export interface DapVariable {
  name: string
  value: string
  type?: string
  variablesReference: number
  evaluateName?: string
  indexedVariables?: number
  namedVariables?: number
}

export interface StoppedEvent {
  reason: string
  description?: string
  text?: string
  threadId?: number
  allThreadsStopped?: boolean
  hitBreakpointIds?: number[]
}

export interface OutputEvent {
  category?: 'console' | 'important' | 'stdout' | 'stderr' | 'telemetry' | string
  output: string
  variablesReference?: number
  source?: DapSource
  line?: number
}

export interface ExceptionInfo {
  exceptionId: string
  description?: string
  breakMode: string
  details?: { message?: string; typeName?: string; stackTrace?: string }
}
