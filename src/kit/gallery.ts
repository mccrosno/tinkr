// The Components panel (built-in plugin "components"): every registered component with a
// live example, its props and a copyable snippet. The panel is gallery/view.ts; what it
// shows is worked out in gallery/model.ts and describe.ts.

import tokensCss from '../styles/tokens.css?raw'
import { PANEL_ICONS } from '../builtins/icons'
import type { TinkrApi } from '../plugins/api'
import { Gallery } from './gallery/view'

export function registerGallery(api: TinkrApi): void {
  api.panels.register({
    id: 'components',
    title: 'Components',
    location: 'right',
    icon: PANEL_ICONS.components,
    mount(el, ctx) {
      // `mount` runs as soon as the panel is registered; the gallery waits until it's on screen.
      const gallery = new Gallery(
        {
          components: api.components,
          plugins: api.plugins,
          addStyle: (css) => api.styles.add(css),
          tokensCss,
        },
        ctx,
      )
      el.append(gallery.root)
      return () => gallery.dispose()
    },
  })
  api.commands.register({ id: 'view.components', title: 'View: Components', run: () => api.layout.show('components') })
}
