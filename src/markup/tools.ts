// The markup tools: their names, keys and icons, and what a drag with each one draws.
// No DOM here (test/markup.test.ts).

import type { Point, Shape } from './model'

export type ToolId = 'select' | 'pen' | 'highlighter' | 'line' | 'arrow' | 'box' | 'ellipse' | 'text' | 'pin' | 'area' | 'crop'

export type AreaForm = 'box' | 'lasso'

export interface Tool {
  id: ToolId
  label: string
  key: string
  /** SVG path data, 24x24, drawn as lines (see AppIcon.vue). */
  icon: string
}

export const TOOLS: readonly Tool[] = [
  { id: 'select', label: 'Select and move', key: 'v', icon: 'M6 3l12 10h-7l-5 6z' },
  { id: 'pen', label: 'Pen', key: 'p', icon: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4' },
  { id: 'highlighter', label: 'Highlighter', key: 'h', icon: 'M8 12l8-8 5 5-8 8H8zM8 12l-2 6h7M4 21h16' },
  { id: 'line', label: 'Line', key: 'l', icon: 'M5 19L19 5' },
  { id: 'arrow', label: 'Arrow', key: 'a', icon: 'M5 19L19 5M10 5h9v9' },
  { id: 'box', label: 'Box', key: 'b', icon: 'M4 6h16v12H4z' },
  { id: 'ellipse', label: 'Ellipse', key: 'e', icon: 'M12 5c5 0 9 3 9 7s-4 7-9 7-9-3-9-7 4-7 9-7z' },
  { id: 'text', label: 'Text', key: 't', icon: 'M5 7V5h14v2M12 5v14M9 19h6' },
  { id: 'pin', label: 'Numbered pin', key: 'n', icon: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM10 9.500l2.500-1.500v8' },
  { id: 'area', label: 'Select an area', key: 's', icon: 'M4 8V4h4M16 4h4v4M20 16v4h-4M8 20H4v-4M11 4h2M11 20h2M4 11v2M20 11v2' },
  { id: 'crop', label: 'Crop', key: 'c', icon: 'M7 2v15h15M2 7h15v15' },
]

export const toolForKey = (key: string) => TOOLS.find((t) => t.key === key.toLowerCase())?.id ?? null

/** What a press with a drawing tool starts. Null for the tools that don't draw by dragging. */
export function startShape(tool: ToolId, at: Point, style: { id: number; color: string; width: number }, form: AreaForm): Shape | null {
  switch (tool) {
    case 'pen':
      return { ...style, kind: 'pen', points: [at] }
    case 'highlighter':
      return { ...style, kind: 'highlight', points: [at] }
    case 'line':
    case 'arrow':
    case 'ellipse':
      return { ...style, kind: tool, a: at, b: at }
    case 'box':
      return { ...style, kind: 'rect', a: at, b: at }
    case 'area':
      return form === 'box' ? { ...style, kind: 'area', form, a: at, b: at, note: '' } : { ...style, kind: 'area', form, points: [at], note: '' }
    case 'pin':
      return { ...style, kind: 'pin', at, note: '' }
    default:
      return null
  }
}

/**
 * The shape being drawn, with the pointer now at `to`. A freehand line gets a new point
 * only once the pointer is `step` from the last one, which keeps long strokes light.
 */
export function dragShape(s: Shape, to: Point, step: number): Shape {
  if (s.kind === 'text') return s
  if (s.kind === 'pin') return { ...s, at: to }
  if ('points' in s) {
    const last = s.points.at(-1)!
    return Math.hypot(to.x - last.x, to.y - last.y) < step ? s : { ...s, points: [...s.points, to] }
  }
  return { ...s, b: to }
}
