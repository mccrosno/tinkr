// How Claude Code's MCP servers are doing, for `/mcp` and the dot under the message box.
// Only names, states and (cleaned) errors go to the app: never a server's configuration,
// which can hold commands, URLs, headers and keys.

import type { McpServerStatus } from '@anthropic-ai/claude-agent-sdk'
import type { McpServerInfo, McpState } from '../../shared/protocol'

const STATES: ReadonlySet<string> = new Set<McpState>(['connected', 'needs-auth', 'failed', 'pending', 'disabled'])

/** Errors are cut to this many characters. */
export const MAX_ERROR = 300

/**
 * `text` with anything that looks like a secret replaced by "…": credentials in URLs, query
 * strings, auth headers, key=value pairs named like secrets, known token shapes and long
 * random-looking strings. Over-eager on purpose: an error is only shown to explain a failure.
 */
export function redactSecrets(text: string): string {
  return (
    text
      // user:password@ in a URL
      .replace(/(\b[a-z][a-z0-9+.-]*:\/\/)[^\s/@]+@/gi, '$1…@')
      // a URL's query string and fragment
      .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^\s?#"'<>]*)[?#][^\s"'<>]*/gi, '$1?…')
      // Authorization: Bearer xyz, Basic xyz
      .replace(/\b(bearer|basic|token)\s+[A-Za-z0-9._~+/=-]{6,}/gi, '$1 …')
      // key=value / key: value where the key names a secret
      .replace(/\b([\w-]*(?:key|token|secret|password|passwd|pwd|auth|credential|session|cookie|signature)[\w-]*)(\s*["']?\s*[:=]\s*["']?)[^\s"',;&}]+/gi, '$1$2…')
      // well-known token shapes (sk-..., ghp_..., xoxb-..., AKIA..., JWTs)
      .replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}/g, '…')
      .replace(/\b(?:gh[pousr]|github_pat|xox[abposr]|glpat)[-_][A-Za-z0-9_-]{8,}/g, '…')
      .replace(/\bAKIA[0-9A-Z]{12,}/g, '…')
      .replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}(?:\.[A-Za-z0-9_-]+)?/g, '…')
      // anything else long and random-looking (hex, base64)
      .replace(/\b[A-Fa-f0-9]{32,}\b/g, '…')
      .replace(/[A-Za-z0-9+/_-]{40,}={0,2}/g, '…')
  )
}

function cleanError(error: string | undefined): string | undefined {
  if (!error?.trim()) return undefined
  const text = redactSecrets(error.trim().replace(/\s+/g, ' '))
  return text.length > MAX_ERROR ? `${text.slice(0, MAX_ERROR - 1)}…` : text
}

/**
 * One server as the app sees it; null for Tinkr's own in-process servers (source "sdk"),
 * which the user didn't configure and can't fix.
 */
export function toMcpInfo(s: Pick<McpServerStatus, 'name' | 'status' | 'error' | 'scope' | 'source' | 'tools'>): McpServerInfo | null {
  if (s.source === 'sdk' || s.scope === 'sdk') return null
  const status: McpState = STATES.has(s.status) ? s.status : 'pending'
  const error = status === 'failed' ? cleanError(s.error) : undefined
  return {
    name: s.name.slice(0, 120),
    status,
    ...(s.scope ? { scope: s.scope } : {}),
    ...(error ? { error } : {}),
    ...(status === 'connected' && s.tools ? { tools: s.tools.length } : {}),
  }
}

export const toMcpList = (list: Pick<McpServerStatus, 'name' | 'status' | 'error' | 'scope' | 'source' | 'tools'>[]): McpServerInfo[] =>
  list.flatMap((s) => toMcpInfo(s) ?? []).sort((a, b) => a.name.localeCompare(b.name))

/** A turn's init message lists its servers with a state only. */
export const fromInit = (list: { name: string; status: string; source?: string }[] | undefined): McpServerInfo[] =>
  toMcpList((list ?? []).map((s) => ({ name: s.name, status: s.status as McpState, source: s.source })))

/** Some server is still connecting. */
export const anyPending = (list: McpServerInfo[]) => list.some((s) => s.status === 'pending')
