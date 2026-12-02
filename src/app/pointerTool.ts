// Answers Claude's move_pointer tool. The sidecar has asked the user where Tinkr's rules
// say to; the pointer's own rules are in pointer/controller.ts and pointer.rs.

import { pointerControl } from '../pointer'
import { usePlugins } from '../stores/plugins'
import type { Report } from './manage'

const failure = (text: string): Report => ({ text, isError: true })

export async function movePointer({ panel, x, y }: { panel?: string; x?: number; y?: number }): Promise<Report> {
  const control = pointerControl()
  if (!control?.supported) return failure("Moving the pointer isn't supported on this system.")
  const point = x !== undefined && y !== undefined
  if ((panel !== undefined) === point) return failure('Give `panel`, or both `x` and `y`.')
  if (panel !== undefined && !usePlugins().panels.has(panel)) return failure(`There's no panel "${panel}". list_panels shows the ones there are.`)
  try {
    await control.move(panel !== undefined ? { part: 'panel', panel } : { x: x!, y: y! })
  } catch (e) {
    return failure(`The pointer wasn't moved: ${e instanceof Error ? e.message : String(e)}.`)
  }
  return { text: `The pointer is now ${panel !== undefined ? `in the middle of the "${panel}" panel` : `at (${x}, ${y})`}.`, isError: false }
}
