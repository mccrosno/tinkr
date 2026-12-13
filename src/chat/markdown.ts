// The Markdown renderers (MessageBody.vue and the text inside reply blocks). Raw HTML is
// escaped (html: false), so model output can't inject markup, and nothing in a reply is
// fetched just by showing it. Two of them: replies, and the user's own messages, where a
// single line break is kept, since that's how they were typed.

import MarkdownIt from 'markdown-it'
import { UI_ICONS } from '../builtins/icons'
import { highlightHtml } from './highlight'
import { linkRemoteImages } from './images'
import { inlineMarks } from './inline/rule'
import { linkFullAddressesOnly } from './links'
import { mathPlugin } from './math'

// The button is part of the rendered HTML (a component can't go inside `v-html`); it
// holds both icons, and CSS shows one.
const icon = (name: 'copy' | 'check' | 'preview' | 'code') => `<svg class="${name}" viewBox="0 0 24 24" aria-hidden="true"><path d="${UI_ICONS[name]}"/></svg>`
const BUTTON = `<button type="button" class="code-copy" aria-label="Copy code" title="Copy code">${icon('copy')}${icon('check')}</button>`
// A Markdown block can be read as a document. Pressed, it shows the "source" icon.
const PREVIEW = `<button type="button" class="code-preview" aria-label="Preview this Markdown" title="Preview this Markdown" aria-pressed="false">${icon('preview')}${icon('code')}</button>`

function makeMarkdown(breaks: boolean): MarkdownIt {
  const md = new MarkdownIt({ html: false, linkify: true, breaks, highlight: highlightHtml })
  linkRemoteImages(md)
  linkFullAddressesOnly(md)
  mathPlugin(md)
  // A code span written `prefix:Value` is a plugin's inline mark, if one is registered for it.
  inlineMarks(md)
  // Both kinds of code block: fenced (```) and indented.
  for (const kind of ['fence', 'code_block'] as const) {
    const render = md.renderer.rules[kind]!
    md.renderer.rules[kind] = (...args) => {
      const language = args[0][args[1]]!.info.trim().split(/\s+/)[0]!.toLowerCase()
      const preview = language === 'md' || language === 'markdown'
      return `<div class="code-block" data-tk-part="chat.code"${preview ? ' data-markdown' : ''}>${BUTTON}${preview ? PREVIEW : ''}${render(...args)}</div>`
    }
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

/**
 * Markdown for a component outside the chat (src/kit's tk-markdown), by the reply renderer
 * and its rules (HTML escaped, only data: pictures drawn). No plugin inline marks: the
 * surface named here is none a mark is drawn on, since nothing outside a reply answers a
 * hover or a press on one. `inline` draws text without blocks (no paragraphs or lists).
 */
export function componentMarkdownHtml(text: string, inline = false): string {
  const env = { surface: 'component' }
  return inline ? replyMarkdown.renderInline(text, env) : replyMarkdown.render(text, env)
}

/**
 * A Markdown file shown as a document. Pictures become placeholders that MessageBody fills
 * by the same rule as pictures in cards: a file in the folder is shown, a web one waits to
 * be pressed.
 */
export const documentMarkdown = makeMarkdown(false)
documentMarkdown.renderer.rules.image = (tokens, i, options, env, self) => {
  const token = tokens[i]!
  const escape = documentMarkdown.utils.escapeHtml
  const alt = self.renderInlineAsText(token.children ?? [], options, env)
  return `<span class="md-picture" data-src="${escape(token.attrGet('src') ?? '')}" data-alt="${escape(alt)}"></span>`
}
