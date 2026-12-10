// The database connections the user made in Settings (data-connections.json). A card or an
// agent names one (`from: db:<name>`) and can't make or change one: this is only written by
// the Settings page, it isn't a setting an agent can reach, and the sidecar refuses edits
// to the file. No password is ever kept.

import { keptText } from '../app/cardFiles'

export type Connection =
  | { name: string; kind: 'sqlite'; file: string }
  | { name: string; kind: 'sqlserver'; server: string; database: string }
  | { name: string; kind: 'postgres'; host: string; port: number; database: string; user: string }

export type ConnectionKind = Connection['kind']

export const KIND_LABELS: Record<ConnectionKind, string> = { sqlite: 'SQLite', sqlserver: 'SQL Server', postgres: 'PostgreSQL' }

export const connectionsFile = keptText()

const NAME = /^[a-z0-9][a-z0-9_-]{0,39}$/i
/** One line, and not something a program would read as an option or a connection string. */
const plain = (value: unknown) => typeof value === 'string' && /^[^-\n\r=][^\n\r=]*$/.test(value.trim())

/** Why a connection can't be saved, or null. `others` are the names already taken. */
export function connectionProblem(c: Connection, others: string[] = []): string | null {
  if (!NAME.test(c.name)) return 'A name is letters, digits, "-" and "_", with no spaces.'
  if (others.some((o) => o.toLowerCase() === c.name.toLowerCase())) return `There is already a connection called "${c.name}".`
  if (c.kind === 'sqlite') return typeof c.file === 'string' && c.file.trim() ? null : 'Choose the database file.'
  if (c.kind === 'sqlserver') return plain(c.server) && plain(c.database) ? null : 'Give the server and the database.'
  if (c.kind !== 'postgres') return 'That kind of database isn\'t known.'
  if (!plain(c.host) || !plain(c.database) || !plain(c.user)) return 'Give the server, the database and the user.'
  return Number.isInteger(c.port) && c.port > 0 && c.port < 65536 ? null : 'The port is a number from 1 to 65535.'
}

/** The saved text as connections, leaving out anything that isn't one. */
export function readConnections(text: string | null): Connection[] {
  let list: unknown
  try {
    list = JSON.parse(text ?? '[]')
  } catch {
    return []
  }
  if (!Array.isArray(list)) return []
  const names: string[] = []
  return list.filter((c): c is Connection => {
    if (!c || typeof c !== 'object' || typeof (c as Connection).name !== 'string' || connectionProblem(c as Connection, names)) return false
    names.push((c as Connection).name)
    return true
  })
}

export const connections = () => readConnections(connectionsFile.get())

export const connectionNamed = (name: string) => connections().find((c) => c.name.toLowerCase() === name.toLowerCase())

export const saveConnections = (list: Connection[]) => connectionsFile.set(`${JSON.stringify(list, null, 2)}\n`)
