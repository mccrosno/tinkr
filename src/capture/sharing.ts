// How many Window views are watching something, for the dot on the panel's rail icon.
// Each copy of the panel counts its own watching in and out.

import { computed, ref } from 'vue'

const watching = ref(0)

export const viewSharing = computed(() => watching.value > 0)

/** A view started watching; the function it returns says it stopped (counted once, however often it is called). */
export function startedSharing(): () => void {
  watching.value++
  let counted = true
  return () => {
    if (!counted) return
    counted = false
    watching.value--
  }
}
