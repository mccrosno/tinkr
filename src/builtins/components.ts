// The built-in "components" plugin: registers Tinkr's own components (`tk-*`) through the
// same `api.components.register` plugins use, and the Components gallery panel.

import { BUILT_IN_COMPONENTS } from '../kit/components'
import { registerGallery } from '../kit/gallery'
import type { BuiltInPlugin } from '../plugins/loader'

export const components: BuiltInPlugin = {
  manifest: { name: 'components', displayName: 'Components', version: 'built-in' },
  activate(api) {
    for (const def of BUILT_IN_COMPONENTS) api.components.register(def)
    registerGallery(api)
  },
}
