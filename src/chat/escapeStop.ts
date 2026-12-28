// Esc in the message box stops the running reply, and its sub-agents with it, so one press
// only warns: a second press soon after does it.

import { ref } from 'vue'

/** How long the second press has. */
export const ESCAPE_AGAIN_MS = 3000

export function escapeStop(stop: () => void, waitMs = ESCAPE_AGAIN_MS) {
  /** A first press is waiting for its second: the warning is showing. */
  const armed = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  function disarm() {
    clearTimeout(timer)
    armed.value = false
  }

  function press() {
    if (armed.value) {
      disarm()
      stop()
      return
    }
    armed.value = true
    timer = setTimeout(disarm, waitMs)
  }

  return { armed, press, disarm }
}
