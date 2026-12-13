// Contracts make their example and edge-case view-models by running the real model on props,
// so a fixture can't drift from what the model produces. The model is given a context that
// does nothing (handlers in such a VM are live, but nothing listens to them) and is stopped
// at once, so it leaves no icon listener behind.

import type { ModelContext, ModelInstance } from '../../model/context'
import type { ControlLabels } from '../../model/items'

export function fixtureVM<VM>(model: (props: Record<string, unknown>, ctx: ModelContext) => ModelInstance<VM>, props: Record<string, unknown>, labels: ControlLabels = 'icons'): VM {
  const stop = new AbortController()
  const ctx: ModelContext = {
    emit() {},
    changed() {},
    focus() {},
    focused: () => null,
    keyOf: () => null,
    labels: () => labels,
    signal: stop.signal,
  }
  const vm = model(props, ctx).vm
  stop.abort()
  return vm
}
