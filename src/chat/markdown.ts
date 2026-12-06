// The Markdown renderers (MessageBody.vue and the text inside reply blocks). Raw HTML is
// escaped (html: false), so model output can't inject markup, and nothing in a reply is
// fetched just by showing it. Two of them: replies, and the user's own messages, where a
// single line break is kept, since that's how they were typed.

import MarkdownIt from 'markdown-it'
import { UI_ICONS } from '../builtins/icons'
import { highlightHtml } from './highlight'
import { linkRemoteImages } from './images'
import { linkFullAddressesOnly } from './links'
import { mathPlugin } from './math'

// The button is part of the rendered HTML (a component can't go inside `v-html`); it
// holds both icons, and CSS shows one.
const icon = (name: 'copy' | 'check') => `<svg class="${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${UI_ICONS[name]}"/></svg>`
const BUTTON = `<button type="button" class="code-copy" aria-label="Copy code" title="Copy code">${icon('copy')}${icon('check')}</button>`

function makeMarkdown(breaks: boolean): MarkdownIt {
  const md = new MarkdownIt({ html: false, linkify: true, breaks, highlight: highlightHtml })
  linkRemoteImages(md)
  linkFullAddressesOnly(md)
  mathPlugin(md)
  // Both kinds of code block: fenced (```) and indented.
  for (const kind of ['fence', 'code_block'] as const) {
    const render = md.renderer.rules[kind]!
    md.renderer.rules[kind] = (...args) => `<div class="code-block">${BUTTON}${render(...args)}</div>`
  }
  // A heading can be pressed to sort its column (tables.ts), with the keyboard too.
  md.renderer.rules.th_open = (tokens, i, options, _env, self) => {
    tokens[i]!.attrSet('tabindex', '0')
    return self.renderToken(tokens, i, options)
  }
  return md
}

export const replyMarkdown = makeMarkdown(false)
/** The user's own messages: each line break they typed stays one. */
export const userMarkdown = makeMarkdown(true)
