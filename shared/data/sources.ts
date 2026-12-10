// Sources that run something when read: a database connection (`from: db:<name>`) or one a
// plugin added (`from: <name>:…`). Both sides use this to tell them from files, because
// they are only ever run after the user says so.

export interface GatedSource {
  /** "db", or the name a plugin registered. */
  kind: string
  /** What follows the colon: a connection's name, or the plugin source's own text. */
  rest: string
}

/** A name without the quotes or brackets around it, as the steps read names. */
export const unquote = (name: string) => name.trim().replace(/^(["'`])(.*)\1$/, '$2').replace(/^\[(.*)\]$/, '$1')

/** Null for a file. A drive letter ("C:\…") and a web address ("https://…") aren't sources. */
export function gatedSource(from: string | null): GatedSource | null {
  const m = /^([a-z][a-z0-9-]+):(?![\\/])(.*)$/i.exec(from?.trim() ?? '')
  return m ? { kind: m[1]!.toLowerCase(), rest: m[2]!.trim() } : null
}

/** The gated source named in a block's text (or `query_data`'s), if there is one. */
export function gatedFrom(text: string): string | null {
  for (const line of text.split('\n')) {
    // Typed rows and a query take the rest of the text, which is then not lines of ours.
    if (/^\s*(rows|query)\s*:/i.test(line)) break
    const m = /^\s*from\s*:\s*(.*)$/i.exec(line)
    const from = m ? unquote(m[1]!) : null
    if (from !== null && gatedSource(from)) return from
  }
  return null
}

/**
 * Why a query can't be run, or null. The command-line programs have commands of their own
 * that run other programs (psql's "\!", sqlcmd's ":!!"), so no line may start one.
 */
export function queryProblem(kind: 'sqlite' | 'sqlserver' | 'postgres', query: string): string | null {
  if (!query.trim()) return 'The query is empty.'
  if (query.length > 20_000) return 'The query is too long.'
  if (/^\s*(\\|:|!!)/m.test(query)) return 'A line can\'t start with "\\", ":" or "!!": those are commands of the database program, not SQL.'
  if (kind === 'sqlite') {
    const first = query.replace(/\/\*[\s\S]*?\*\/|--[^\n]*/g, ' ').trim()
    if (!/^(select|with)\b/i.test(first)) return 'A SQLite query starts with SELECT or WITH: it is read-only.'
  }
  return null
}
