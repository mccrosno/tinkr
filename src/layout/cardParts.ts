// Part names (src/ui/parts.ts) for the elements dockview makes: each card, its header
// and its tabs. DockLayout.vue calls this whenever the layout changes.

/** Name `card` (dockview's group element) and what's in its header; `front` is its front panel. */
export function stampCard(card: HTMLElement, front: string | undefined) {
  name(card, 'card', front)
  const header = card.querySelector<HTMLElement>(':scope > .dv-tabs-and-actions-container')
  if (!header) return
  header.dataset.tkPart = 'card.header'
  for (const tab of header.querySelectorAll<HTMLElement>('.dv-tab')) {
    // PanelTab.vue says which panel the tab is for.
    const id = tab.querySelector<HTMLElement>('[data-tk-tab]')?.dataset.tkTab
    if (id === undefined) continue
    name(tab, 'tab', id)
    if (id === front) tab.dataset.tkState = 'active'
    else delete tab.dataset.tkState
  }
}

function name(el: HTMLElement, part: string, panel: string | undefined) {
  el.dataset.tkPart = part
  if (panel === undefined) delete el.dataset.tkPanel
  else el.dataset.tkPanel = panel
}
