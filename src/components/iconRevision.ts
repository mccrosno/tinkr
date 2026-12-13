// One counter, bumped when a plugin or theme registers or removes icons. Vue components that
// draw icons by name, or from Tinkr's own paths, read it in a computed so they draw again.
// One listener for the whole window, rather than one per mounted icon.
import { ref, type Ref } from 'vue'
import { onIconsChange } from '../kit/icons'

const revision = ref(0)
onIconsChange(() => revision.value++)

export const iconRevision: Readonly<Ref<number>> = revision
