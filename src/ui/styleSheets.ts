// Plugins' stylesheets (`api.styles`): one <style> each in the page's head, kept in a
// fixed order so a plugin's styles win the same way after a restart as after a reload:
// after the theme's CSS (theme/apply.ts puts that before the first of these), sorted by
// plugin name, then in the order the plugin added them.

import type { StyleHandle } from '../plugins/api'

/** Marks a plugin's <style>; its value is the plugin's name. */
export const PLUGIN_STYLE = 'data-tk-plugin'

/** The parts of the document this uses (tests pass a fake). */
export interface StyleDocument<E extends StyleElement> {
  createElement(tag: 'style'): E
  head: { append(el: E): void; insertBefore(el: E, before: E): unknown }
}

export interface StyleElement {
  textContent: string | null
  setAttribute(name: string, value: string): void
  remove(): void
}

export class StyleSheets<E extends StyleElement = HTMLStyleElement> {
  /** In the order they're in the page. */
  private sheets: { plugin: string; el: E }[] = []

  constructor(
    private doc: () => StyleDocument<E>,
    /** Called after every change, so things that copy colors out of CSS can follow. */
    private changed: () => void,
    private off: (plugin: string) => boolean = () => false,
  ) {}

  /** Stop or start applying the sheets of plugins that are turned off here. */
  applyHidden() {
    for (const { plugin, el } of this.sheets) el.setAttribute('media', this.off(plugin) ? 'not all' : 'all')
    this.changed()
  }

  /** The <style> elements one plugin has in the page. */
  of(plugin: string) {
    return this.sheets.filter((s) => s.plugin === plugin).map((s) => s.el)
  }

  add(plugin: string, css: string): StyleHandle {
    const doc = this.doc()
    const el = doc.createElement('style')
    el.setAttribute(PLUGIN_STYLE, plugin)
    el.textContent = String(css)
    if (this.off(plugin)) el.setAttribute('media', 'not all')
    // Before the first sheet of a plugin that sorts after this one.
    const at = this.sheets.findIndex((s) => s.plugin > plugin)
    if (at < 0) {
      doc.head.append(el)
      this.sheets.push({ plugin, el })
    } else {
      doc.head.insertBefore(el, this.sheets[at].el)
      this.sheets.splice(at, 0, { plugin, el })
    }
    this.changed()
    let removed = false
    return {
      set: (next) => {
        if (removed || el.textContent === String(next)) return
        el.textContent = String(next)
        this.changed()
      },
      dispose: () => {
        if (removed) return
        removed = true
        el.remove()
        this.sheets = this.sheets.filter((s) => s.el !== el)
        this.changed()
      },
    }
  }
}
