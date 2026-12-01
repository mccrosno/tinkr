// What's being dragged out of the dock, for the parts of the window that take a drop of
// their own. DockLayout.vue does the dragging (with pointer events, so it behaves the
// same in every webview); an element marked `data-pin-target` (the rail) pins a panel
// dropped on it.

import { ref } from 'vue'

/** A panel is being dragged over the place that pins it. */
export const overPinTarget = ref(false)
