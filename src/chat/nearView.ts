// Whether something in the chat is on screen or close to it, so that what is expensive to
// keep running (a shown page, a video) can be let go when it has been scrolled far away.

import { onBeforeUnmount, ref, watch, type Ref } from 'vue'

/** This far above and below what is on screen still counts as near: two screens each way. */
const REACH = '200% 0px'

/**
 * False until the element has been seen to be near, so reopening a long chat doesn't load
 * everything in it at once. Always true where there is nothing to watch with.
 */
export function useNearView(element: Ref<HTMLElement | undefined>): Ref<boolean> {
  const can = typeof IntersectionObserver !== 'undefined'
  const near = ref(!can)
  let observer: IntersectionObserver | undefined

  watch(element, (el) => {
    observer?.disconnect()
    if (!el || !can) return
    // The margin only widens the box that scrolls the element, so that box has to be named.
    const root = el.closest('[data-tk-part="chat.messages"]')
    observer = new IntersectionObserver((seen) => (near.value = seen[seen.length - 1].isIntersecting), { root, rootMargin: REACH })
    observer.observe(el)
  })
  onBeforeUnmount(() => observer?.disconnect())

  return near
}
