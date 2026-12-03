// Window-level UI state that isn't any store's business: whether the command palette is
// open, and requests to put the cursor in the Search panel's box (a counter: each request
// is a change, even when the panel is already showing), with what to search for, if the
// request brought it, and whether to show Replace.
import { reactive } from 'vue'

export const ui = reactive({ paletteOpen: false, searchFocus: 0, searchQuery: null as string | null, searchReplace: false })
