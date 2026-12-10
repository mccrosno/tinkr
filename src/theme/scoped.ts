// Themes for one folder, chat project or chat, over the theme used everywhere. These are
// the rules; saving them is app/scopedThemes.ts.

import { samePath } from '../workspace/fs'

/** The most specific first: that one wins. */
export const THEME_SCOPES = ['chat', 'project', 'folder'] as const
export type ThemeScope = (typeof THEME_SCOPES)[number]

/** Where the chat on screen is. */
export interface ThemePlace {
  chatKey: string
  /** Null until the chat has started. */
  sessionId: string | null
  projectId: string | null
  folder: string | null
  /** The folder a worktree was made from. */
  sourceFolder?: string
}

/** Theme ids by chat (session id), project id and folder path. */
export type ThemeRules = Record<ThemeScope, Record<string, string>>

export interface ScopedTheme {
  scope: ThemeScope
  /** The rule's chat, project or folder. Empty for a chat that hasn't started. */
  key: string
  id: string
}

/** How many of each are kept; the oldest go first. */
export const MAX_RULES = 200

const strings = (value: unknown): Record<string, string> =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value).filter((e): e is [string, string] => !!e[0] && typeof e[1] === 'string' && !!e[1]).slice(-MAX_RULES))
    : {}

/** What's in settings.json, without anything that isn't a rule. */
export function cleanRules(value: unknown): ThemeRules {
  const saved = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  return { chat: strings(saved.chat), project: strings(saved.project), folder: strings(saved.folder) }
}

const parent = (path: string) => {
  const trimmed = path.replace(/[\\/]+$/, '')
  const cut = Math.max(trimmed.lastIndexOf('/'), trimmed.lastIndexOf('\\'))
  return cut > 0 ? trimmed.slice(0, cut) : null
}

/** The rule for a folder or the nearest folder above it. */
function folderRule(rules: ThemeRules, folder: string | null | undefined, usable: (id: string) => boolean): ScopedTheme | null {
  for (let at = folder ?? null; at; at = parent(at)) {
    const key = Object.keys(rules.folder).find((f) => samePath(f, at!))
    if (key && usable(rules.folder[key])) return { scope: 'folder', key, id: rules.folder[key] }
  }
  return null
}

/**
 * The rule one scope has for this place, or null. A rule whose theme can't be used (its
 * plugin is off or gone) is passed over, and comes back when the theme does.
 */
export function ruleAt(scope: ThemeScope, rules: ThemeRules, place: ThemePlace, draft: string | undefined, usable: (id: string) => boolean): ScopedTheme | null {
  if (scope === 'folder') return folderRule(rules, place.folder, usable) ?? folderRule(rules, place.sourceFolder, usable)
  const key = (scope === 'chat' ? place.sessionId : place.projectId) ?? ''
  const id = key ? rules[scope][key] : scope === 'chat' ? draft : undefined
  return id && usable(id) ? { scope, key, id } : null
}

/** The rule in effect here, or null: then it's the theme used everywhere. */
export function scopedTheme(rules: ThemeRules, place: ThemePlace, draft: string | undefined, usable: (id: string) => boolean): ScopedTheme | null {
  for (const scope of THEME_SCOPES) {
    const found = ruleAt(scope, rules, place, draft, usable)
    if (found) return found
  }
  return null
}

/** The rules with one set, or removed if `id` is undefined. */
export function setRule(rules: ThemeRules, scope: ThemeScope, key: string, id: string | undefined): ThemeRules {
  const others = Object.entries(rules[scope]).filter(([k]) => (scope === 'folder' ? !samePath(k, key) : k !== key))
  return { ...rules, [scope]: Object.fromEntries((id ? [...others, [key, id]] : others).slice(-MAX_RULES)) }
}
