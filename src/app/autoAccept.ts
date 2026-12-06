// Whether Claude's changes to a file are kept without review. They are on disk already
// when Tinkr hears of them; "accepting" only stops listing them under "Changes to review".
// Rejecting later isn't possible once they're accepted, which is why the default is only the
// modes where the user has already said not to be asked: Auto and Bypass.

import type { AcceptChanges } from './preferences'

/** `mode` is the mode of the chat the change came from; null if it isn't known. */
export function acceptsWithoutReview(choice: AcceptChanges, mode: string | null): boolean {
  if (choice === 'always') return true
  if (choice === 'never') return false
  return mode === 'auto' || mode === 'bypass'
}
