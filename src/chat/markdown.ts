// The Markdown renderer for replies (MessageBody.vue and the text inside reply blocks). Raw
// HTML is escaped (html: false), so model output can't inject markup, and nothing in a reply
// is fetched just by showing it.

import MarkdownIt from 'markdown-it'
import { UI_ICONS } from '../builtins/icons'
import { highlightHtml } from './highlight'
import { linkRemoteImages } from './images'
import { linkFullAddressesOnly } from './links'
import { mathPlugin } from './math'

export const replyMarkdown = new MarkdownIt({ html: false, linkify: true, breaks: false, highlight: highlightHtml })
linkRemoteImages(replyMarkdown)
linkFullAddressesOnly(replyMarkdown)
mathPlugin(replyMarkdown)

// The button is part of the rendered HTML (a component can't go inside `v-html`); it
// holds both icons, and CSS shows one.
const icon = (name: 'copy' | 'check') => `<svg class="${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${UI_ICONS[name]}"/></svg>`
const BUTTON = `<button type="button" class="code-copy" aria-label="Copy code" title="Copy code">${icon('copy')}${icon('check')}</button>`
// Both kinds of code block: fenced (```) and indented.
for (const kind of ['fence', 'code_block'] as const) {
  const render = replyMarkdown.renderer.rules[kind]!
  replyMarkdown.renderer.rules[kind] = (...args) => `<div class="code-block">${BUTTON}${render(...args)}</div>`
}
// A heading can be pressed to sort its column (tables.ts), with the keyboard too.
replyMarkdown.renderer.rules.th_open = (tokens, i, options, _env, self) => {
  tokens[i]!.attrSet('tabindex', '0')
  return self.renderToken(tokens, i, options)
}
