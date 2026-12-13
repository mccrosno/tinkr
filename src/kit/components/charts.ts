// Tinkr's chart components for panels: line, area, sparkline, heatmap and ring gauge. They
// share the reply charts' engine instead of copying it: scales, ticks, stacking, shading,
// series colors, the gap rule, the value axis and label placing, the keyboard models and
// the hover card all come from chat/blocks (chart.ts, chartModel.ts, hover.ts), through the
// adapters in charts/data.ts that turn plain props ({ labels, series }) into the engine's model.

import type { ComponentDefinition } from '../../plugins/api'
import { heatmap } from './charts/heatmap'
import { ringGauge } from './charts/ring'
import { sparkline } from './charts/sparkline'
import { areaChart, lineChart } from './charts/xy'

export const CHART_COMPONENTS: ComponentDefinition[] = [lineChart, areaChart, sparkline, heatmap, ringGauge]
