// What `reload_card` answers: whether a template reads, and what its script throws when it
// is run. Running it needs the user's say-so as drawing it does, so one they haven't
// allowed is asked about first.

import { host } from '../../host'
import { scrollColors } from '../../app/pageView'
import { BLOCK_NAME } from '../blocks/registry'
import type { CardTemplate } from './draw'
import { readFrameMessage, templateDocument } from './frame'
import { paramValues } from './manifest'
import { allowTemplate, cardTemplate, isAllowed, reloadTemplates, templateProblems, templatesDir } from './templates'

/** Run it out of sight for a moment, with its default settings, and listen. */
function trial(template: CardTemplate, wait = 1500): Promise<{ errors: string[]; height: number }> {
  const { manifest } = template
  const frame = document.createElement('iframe')
  frame.setAttribute('sandbox', 'allow-scripts')
  frame.setAttribute('referrerpolicy', 'no-referrer')
  frame.setAttribute('aria-hidden', 'true')
  frame.style.cssText = 'position:fixed;left:-10000px;top:0;width:600px;height:400px;visibility:hidden'
  const errors: string[] = []
  let height = 0
  const heard = (event: MessageEvent) => {
    if (event.source !== frame.contentWindow) return
    const message = readFrameMessage(event.data)
    if (message?.type === 'error' && errors.length < 5) errors.push(message.text)
    if (message?.type === 'height') height = message.value
  }
  window.addEventListener('message', heard)
  frame.srcdoc = templateDocument(
    template.html,
    { params: paramValues(manifest, {}, undefined, undefined), data: manifest.data ? { columns: [], rows: [] } : null, state: null, muted: true, visible: true, max: manifest.height.max },
    { tokens: {}, scroll: scrollColors(), skin: '' },
  )
  document.body.append(frame)
  return new Promise((done) =>
    setTimeout(() => {
      window.removeEventListener('message', heard)
      frame.remove()
      done({ errors, height })
    }, wait),
  )
}

export async function reportTemplate(name: string): Promise<{ text: string; isError: boolean }> {
  const failure = (text: string) => ({ text, isError: true })
  if (!BLOCK_NAME.test(name)) return failure('A template name is lowercase letters, digits and "-", starting with a letter.')
  await reloadTemplates()
  const problem = templateProblems().find((p) => p.name === name)
  if (problem) return failure(`The "${name}" card template can't be used: ${problem.problem}.`)
  const template = cardTemplate(name)
  if (!template) return failure(`There is no card template "${name}": it needs card.json and card.html in ${templatesDir() ?? 'the cards folder'}/${name}.`)

  if (!isAllowed(template)) {
    const yes = await host.dialog.ask({
      message: `Run the card template "${template.manifest.title}" (${name})?\n\nIt runs its own code in a sandbox that can't reach your files, your chats or Tinkr. A changed version asks again.`,
      title: 'New card template',
      kind: 'warning',
      okLabel: 'Allow',
      cancelLabel: 'Not now',
    })
    if (!yes) return { text: `"${name}" reads fine, but the user hasn't allowed it to run, so its script wasn't checked. A card of it shows an Allow button.`, isError: false }
    allowTemplate(template)
  }
  const { errors, height } = await trial(template)
  if (errors.length) return failure(`"${name}" loaded, but its script reported:\n${errors.join('\n')}`)
  const { min, max } = template.manifest.height
  return {
    text: `"${name}" loaded and ran with its default settings${template.manifest.data ? ' and no rows' : ''} without errors. Its content was ${Math.round(height)}px tall at 600px wide (the card is kept between ${min} and ${max}).`,
    isError: false,
  }
}
