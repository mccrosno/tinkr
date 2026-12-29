// What a block's renderer is given besides its element: its text, a way to draw Markdown
// and pictures safely, and somewhere to keep what the user changed.

import { parseFence } from '../../../shared/data/query'
import { gatedSource } from '../../../shared/data/sources'
import { host } from '../../host'
import { outsidePictures } from '../../app/outsidePictures'
import { pictureSites } from '../../app/pictureSites'
import { NeedsApproval } from '../../data/gated'
import { loadData } from '../../data/load'
import { runBox } from './runBox'
import { useChat } from '../../stores/chat'
import { answerOf, replyCard, type CardSurface } from '../cardSurface'
import { imageItem, useViewer, webImageItem } from '../../stores/viewer'
import { useWorkspace } from '../../stores/workspace'
import { openInEditor, openOutsideFile } from '../../app/openFile'
import { replyLink } from '../links'
import { cardRef } from '../refs'
import type { DiffContext } from './diff'
import { noteCardError } from './errorNotes'
import { blockFor } from './registry'
import { templateOf } from '../templates/templates'
import { hostFs } from '../../workspace/fs'
import { watch } from 'vue'
import { replyMarkdown } from '../markdown'
import { isLastReply, onlyWaiting } from './next'
import type { BuiltInContext, FrameHost } from './nextCard'
import { hoverCardFor } from './hover'
import { loadPicture } from './picture'
import { isAllowedSite } from './sites'
import { shownPicture } from './shown'
import { blockKey, blockState } from './state'
import { applyStyling, takeStyling, type StyleRule } from './styling'

/** What the card around a block gives its context. */
export interface BlockHost {
  onCleanup(cleanup: () => void): void
  fail(error: unknown): void
  offerData(table: { columns: string[]; rows: unknown[][] }): void
  /** The folder `from:` is read in, when it isn't the open one (a pinned card). */
  folder?: () => string | null
  /** Drawn inside another card, so it can't hold cards of its own. */
  inside?: boolean
  /** The text the renderer reads, when its styling lines were taken out of `source`. */
  body?: string
  looks?: StyleRule[]
  /** For a card template (draw.ts). */
  frame?: FrameHost
  /** Set when the card is drawn in a plugin's element, not in a chat. */
  surface?: CardSurface
}

export function blockContext(name: string, title: string, source: string, host: BlockHost): BuiltInContext & DiffContext {
  const { onCleanup, fail, offerData } = host
  const folder = () => (host.folder ? host.folder() : useWorkspace().root)
  const body = host.body ?? source
  const { surface } = host
  const card = replyCard(name, title, source)
  // In a plugin's element, what was picked is kept apart, and some picks are told as they're kept.
  const kept = blockState(surface ? `${surface.stateKey()}/${name}` : name, source)
  const state = surface
    ? {
        get: kept.get,
        set(value: unknown) {
          kept.set(value)
          const answer = answerOf(name, !!templateOf(blockFor(name)?.def), value)
          if (answer) void surface.send({ type: 'change', card, value: answer.value })
        },
      }
    : kept
  return {
    looks: host.looks,
    inside: host.inside,
    frame: host.frame,
    source: body,
    title,
    fail,
    offerData,
    hoverCard: hoverCardFor(onCleanup),
    onThemeChange(listener) {
      // A theme is set on <html>: its variables in `style`, its kind in `data-tk-scheme`.
      const seen = new MutationObserver(() => listener())
      seen.observe(document.documentElement, { attributes: true, attributeFilter: ['style', 'class', 'data-tk-scheme'] })
      onCleanup(() => seen.disconnect())
    },
    tell(text) {
      if (surface) return void surface.send({ type: 'note', card, text })
      const chat = useChat()
      const note = cardRef(blockKey(name, source), title || name, text)
      if (note.text) return chat.addRef(note)
      const at = chat.draftRefs.findIndex((r) => r.path === note.path)
      if (at >= 0) chat.removeRef(at)
    },
    card(el, inner, innerSource, innerTitle = '') {
      const cleanups: (() => void)[] = []
      const stop = () => {
        for (const cleanup of cleanups.splice(0)) cleanup()
        el.replaceChildren()
      }
      const failed = (error: unknown) => {
        if (error instanceof NeedsApproval) {
          el.replaceChildren(runBox(error, () => (stop(), draw()), (cleanup) => cleanups.push(cleanup)))
          return
        }
        const message = error instanceof Error ? error.message : String(error)
        el.replaceChildren(Object.assign(document.createElement('div'), { className: 'tkb-section-error', textContent: `Couldn't draw this ${inner}: ${message}` }))
        // A pinned card isn't part of the chat on screen.
        if (!host.folder && !surface) noteCardError(name, title, source, `${innerTitle || inner}: ${message}`)
      }
      const entry = blockFor(inner)
      // A next or a form sends a message, so it stays a card of its own.
      if (host.inside || inner === 'next' || inner === 'form' || !entry) {
        failed(entry ? `A ${inner} can't be inside another card.` : `There is no "${inner}" card.`)
        return stop
      }
      const draw = () => {
        let styling
        try {
          styling = takeStyling(innerSource, inner === 'dashboard')
          const warning = Object.assign(document.createElement('div'), { className: 'tkb-section-error' })
          const own = templateOf(entry.def) ? { ...styling, css: '' } : styling
          cleanups.push(applyStyling(own, el.parentElement ?? el, el, (text) => ((warning.textContent = text), el.after(warning))), () => warning.remove())
        } catch (e) {
          return failed(e)
        }
        const nested = blockContext(inner, innerTitle || title, innerSource, {
          body: styling.source,
          // A dashboard's own style lines reach into its sections.
          looks: [...(host.looks ?? []), ...styling.rules],
          onCleanup: (cleanup) => cleanups.push(cleanup),
          fail: failed,
          offerData: () => {},
          folder: host.folder,
          surface,
          inside: true,
          // A section has no menu of its own, so a template in it takes only its lines.
          frame: { get: () => ({ skin: styling.skin, css: styling.css, params: {}, muted: false }), onChange: () => () => {} },
        })
        try {
          const cleanup = entry.def.render(el, nested)
          if (typeof cleanup === 'function') cleanups.push(cleanup)
        } catch (e) {
          failed(e)
        }
      }
      draw()
      onCleanup(stop)
      return stop
    },
    async data(options, from = body) {
      const { query, options: own } = parseFence(from, options)
      // The plugin can read what is drawn, so a card there reads files only if the plugin may.
      if (surface && !surface.files && query.from !== null && !gatedSource(query.from)) throw new Error(`the plugin ${surface.plugin} may not read files (it lacks "fs")`)
      return { ...(await loadData(query, folder())), options: own }
    },
    state,
    markdown(el, text) {
      // Safe as HTML: this renderer escapes any in the text.
      el.innerHTML = replyMarkdown.render(text)
    },
    reply: (text) => (surface ? surface.send({ type: 'reply', card, text }) : useChat().send(text)),
    canReply(onChange) {
      if (surface) return void onCleanup(watch(() => surface.listens(), onChange, { immediate: true, flush: 'post' }))
      const chat = useChat()
      const free = () => !chat.busy || onlyWaiting(chat.messages, chat.backgroundTasks)
      const can = () => free() && !chat.blocker && !chat.draftAttachments.length && !chat.draftRefs.length && isLastReply(chat.messages, source)
      onCleanup(watch(can, onChange, { immediate: true, flush: 'post' }))
    },
    openFile(path, line) {
      // As for a file link in a reply: one outside the open folder is asked about first.
      const link = replyLink(line ? `${path}:${line}` : path, useWorkspace().root)
      if (link.kind === 'file') void openInEditor(link.path, link.line)
      else if (link.kind === 'outside') void openOutsideFile(link.path, link.line)
    },
    onSendKey(press) {
      const chat = useChat()
      const listen = (e: KeyboardEvent) => {
        if (e.key !== 'Enter' || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey || e.repeat || e.isComposing) return
        // Anything typed is what Ctrl+Enter is for, and elsewhere (editor, terminal) it isn't ours.
        const target = e.target as Element
        // In a plugin's element the key is only the card's while the focus is in there.
        if (surface ? !surface.root.contains(target) : chat.draft.trim() || (target !== document.body && !target.closest('[data-tk-part~="chat"]'))) return
        if (!press()) return
        e.preventDefault()
        e.stopPropagation()
      }
      // Capture, so the empty message box doesn't take the key first.
      window.addEventListener('keydown', listen, true)
      onCleanup(() => window.removeEventListener('keydown', listen, true))
    },
    picture(el, address, alt = '') {
      drawPicture(el, address, alt, onCleanup, surface)
    },
  }
}

/** A picture by the rules for replies: also used for pictures in a previewed Markdown file. */
export function drawPicture(el: HTMLElement, address: string, alt: string, onCleanup: (cleanup: () => void) => void, surface?: CardSurface) {
  // "Allow for this chat" on a picture in a plugin's element covers that plugin, not a chat.
  const chat = surface ? `plugin:${surface.plugin}` : useChat().sessionId
  const files = {
    root: useWorkspace().root,
    read: surface && !surface.files ? () => Promise.reject(new Error(`the plugin ${surface.plugin} may not read files (it lacks "fs")`)) : hostFs.readBytes,
    outside: {
      allow: (path: string) => host.fs.allowFile({ path }),
      all: () => outsidePictures.has(chat),
      allowAll: () => outsidePictures.allow(chat),
      whenAll: (then: () => void) => watch(() => outsidePictures.has(chat), (yes) => yes && then()),
    },
    shown: (wanted: string) => (surface ? null : shownPicture(useChat().messages, wanted)),
    allowed: (host: string) => pictureSites.autoLoad.get() || isAllowedSite(host, pictureSites.get()),
    remember: (host: string) => pictureSites.allow(host),
    // A web picture is only drawn after the user pressed to load it (or allowed its site), so zooming it loads nothing new.
    enlarge: (src: string, title: string) =>
      useViewer().open(/^https?:/i.test(src) ? webImageItem({ src, title: title || 'Picture' }, 'tinkr') : imageItem({ src, title: title || 'Picture' }, 'tinkr')),
  }
  loadPicture(el, address, alt, files, onCleanup)
}
