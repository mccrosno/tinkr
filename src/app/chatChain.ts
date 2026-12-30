// A handed-off chat is one chat over several saved sessions. This keeps which session
// carries on from which, so they are listed once and read back together.

import { useSettings } from '../stores/settings'

const KEY = 'chat.continues'
type Chain = Record<string, string>

const read = (): Chain => useSettings().appValue<Chain>(KEY, {}) ?? {}
const write = (chain: Chain) => useSettings().setAppValue(KEY, Object.keys(chain).length ? chain : undefined)

export const chatChain = {
  /** `next` carries on from `previous`. */
  add(next: string, previous: string) {
    write({ ...read(), [next]: previous })
  },
  /** The sessions of a chat, oldest first, ending with `id`. */
  of(id: string): string[] {
    const chain = read()
    const ids = [id]
    for (let at = chain[id]; at && !ids.includes(at); at = chain[at]) ids.unshift(at)
    return ids
  },
  /** Sessions another one carries on from: never listed by themselves. */
  superseded: (): Set<string> => new Set(Object.values(read())),
  /** The whole chat ending at `id` is gone. */
  forget(id: string) {
    const chain = { ...read() }
    for (const session of this.of(id)) delete chain[session]
    write(chain)
  },
}
