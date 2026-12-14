// Closing the window throws away what's only in memory: unsaved edits, running shells
// and replies Claude is still working on. So Tinkr asks first (see main.ts for where
// this is attached to the window). Kept free of the host so it can be tested.

/** What closing the window now would lose. */
export interface AtStake {
  /** Editor tabs with unsaved changes. */
  files: number
  /** Terminals with a running shell. */
  shells: number
  /** Chats whose turn is still running, including ones waiting for an answer. */
  replies: number
}

export interface CloseQuestion {
  title: string
  message: string
  okLabel: string
}

/** The question to ask before closing, or null if nothing would be lost. */
export function closeQuestion({ files, shells, replies }: AtStake): CloseQuestion | null {
  const lines: string[] = []
  if (files) lines.push(`You have unsaved changes in ${files} file(s).`)
  if (replies) lines.push(`Claude is still working in ${replies} chat(s), and will be stopped.`)
  if (shells) lines.push(`${shells} open terminal(s) will be closed, stopping anything running in them.`)
  if (!lines.length) return null
  return {
    title: files ? 'Unsaved changes' : 'Close Tinkr',
    message: `${lines.join('\n')}\n\nClose Tinkr?`,
    okLabel: files ? 'Discard and close' : 'Close',
  }
}

/**
 * What to do when the window is asked to close. Calling `preventDefault` keeps it open;
 * returning without calling it lets it close.
 */
export function closeHandler(deps: {
  atStake(): AtStake
  ask(question: CloseQuestion): Promise<boolean>
  /** Write anything still waiting to be saved (layout, settings). */
  save(): Promise<void>
}) {
  let asking = false
  return async (event: { preventDefault(): void }) => {
    // Close pressed again while the question is up: the first one decides.
    if (asking) return event.preventDefault()
    asking = true
    try {
      const question = closeQuestion(deps.atStake())
      if (question && !(await deps.ask(question))) return event.preventDefault()
      await deps.save()
    } catch (e) {
      // Let it close: a window that can't be closed is worse than a missed question.
      console.error('closing without the usual checks', e)
    } finally {
      asking = false
    }
  }
}
