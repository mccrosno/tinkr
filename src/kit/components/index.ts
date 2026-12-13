// Tinkr's own components. Each is an ordinary `ComponentDefinition` registered through the
// public `api.components.register` by the built-in "components" plugin
// (src/builtins/components.ts), exactly as a plugin on disk would. Add a component by
// writing its file here and listing it below.

import type { ComponentDefinition } from '../../plugins/api'
import { CHART_COMPONENTS } from './charts'
import { DATA_COMPONENTS } from './data'
import { DISPLAY_COMPONENTS } from './display'
import { INPUT_COMPONENTS } from './inputs'
import { LAYOUT_COMPONENTS } from './layout'
import { dockTab } from './dockTab'
import { iconButton } from './iconButton'
import { segmented } from './segmented'

export const BUILT_IN_COMPONENTS: ComponentDefinition[] = [segmented, iconButton, dockTab, ...DISPLAY_COMPONENTS, ...INPUT_COMPONENTS, ...LAYOUT_COMPONENTS, ...CHART_COMPONENTS, ...DATA_COMPONENTS]
