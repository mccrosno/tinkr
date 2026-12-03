// Pictures in Claude's replies. A Markdown image is fetched as soon as it's drawn, so a
// reply steered by something Claude read (a web page, a file) could send data out in the
// picture's address without anyone clicking. Only pictures embedded as data: are drawn;
// any other becomes a link that shows its address, to be opened on purpose.

import type MarkdownIt from 'markdown-it'

export function linkRemoteImages(md: MarkdownIt) {
  const draw = md.renderer.rules.image!
  md.renderer.rules.image = (tokens, index, options, env, self) => {
    const token = tokens[index]!
    const src = token.attrGet('src') ?? ''
    if (/^data:/i.test(src)) return draw(tokens, index, options, env, self)

    const alt = self.renderInlineAsText(token.children ?? [], options, env)
    const label = md.utils.escapeHtml(alt ? `Image: ${alt}` : 'Image')
    // Inside a link already (a badge, say): a link can't hold another, so just name it.
    const before = tokens.slice(0, index)
    const opened = before.filter((t) => t.type === 'link_open').length
    const closed = before.filter((t) => t.type === 'link_close').length
    if (opened > closed) return label

    const address = md.utils.escapeHtml(src)
    return `<a href="${address}">${label} (${address})</a>`
  }
}
