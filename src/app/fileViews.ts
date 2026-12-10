// The viewer's content for a project file that isn't a picture, sound, video or page:
// text drawn as text, and for anything else, buttons to open it outside Tinkr.

import { invoke } from '@tauri-apps/api/core'
import MarkdownIt from 'markdown-it'
import { linkRemoteImages } from '../chat/images'
import { linkFullAddressesOnly } from '../chat/links'
import type { FileView } from '../chat/filePreview'
import { useNotifications } from '../stores/notifications'
import type { ViewerItem } from '../stores/viewer'
import { showInFileManager } from './fileManager'
import { openWebLink } from './openLink'

// Not the chat's renderer: its code blocks carry buttons only a reply wires up. Raw HTML is
// escaped and nothing is fetched by showing it, as in replies.
const markdown = new MarkdownIt({ html: false, linkify: true })
linkRemoteImages(markdown)
linkFullAddressesOnly(markdown)

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const el = document.createElement(tag)
  el.className = className
  if (text !== undefined) el.textContent = text
  return el
}

function drawText(el: HTMLElement, view: Extract<FileView, { kind: 'text' }>) {
  const body = el.appendChild(element('div', view.markdown ? 'tk-file-text md' : 'tk-file-text'))
  if (view.markdown) {
    body.innerHTML = markdown.render(view.text)
    // A link followed in the window itself would replace Tinkr with the page.
    const follow = (e: MouseEvent) => {
      const a = (e.target as Element).closest('a')
      if (!a) return
      e.preventDefault()
      const href = a.getAttribute('href') ?? ''
      if (/^https?:\/\//i.test(href)) void openWebLink(href, { outside: e.ctrlKey || e.metaKey || e.button === 1 })
    }
    body.addEventListener('click', follow)
    body.addEventListener('auxclick', follow)
  } else body.appendChild(element('pre', '', view.text))
  if (view.cut) body.appendChild(element('p', 'tk-file-cut', 'Only the start of this file is shown.'))
}

function drawFile(el: HTMLElement, view: Extract<FileView, { kind: 'file' }>) {
  const card = el.appendChild(element('div', 'tk-file-card'))
  card.appendChild(element('strong', '', view.title))
  card.appendChild(element('p', '', 'Tinkr can’t preview this kind of file.'))
  const row = card.appendChild(element('div', 'tk-file-actions'))
  const button = (label: string, run: () => void) => {
    const b = row.appendChild(element('button', 'tk-button', label))
    b.type = 'button'
    b.addEventListener('click', run)
  }
  if (view.openable) {
    button('Open', () => {
      void invoke('open_document', { path: view.path, ...(view.folder ? { folder: view.folder } : {}) }).catch((e) => useNotifications().show({ level: 'warn', text: `Couldn’t open ${view.title}: ${String(e)}` }))
    })
  }
  button('Show in file manager', () => void showInFileManager(view.path))
}

export function fileViewItem(view: FileView): ViewerItem {
  return {
    title: view.title,
    owner: 'tinkr',
    size: view.kind === 'text' ? 'fill' : 'fit',
    mount: (el) => {
      if (view.kind === 'text') drawText(el, view)
      else drawFile(el, view)
      return () => el.replaceChildren()
    },
  }
}
