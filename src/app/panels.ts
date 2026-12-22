// Answers Claude's tools for the dock (list_panels and change_layout) in text Claude can
// act on. The changes are the ones the user can make by hand, through the layout store.
// By the time one gets here, the sidecar has asked the user where Tinkr's rules say to.
//
// Every call is about the chat that asks, which needn't be the one on screen. The chat on
// screen is arranged live. A chat that isn't is arranged on a dock that isn't on screen
// (`forChat` in the layout store) and saved as that chat's own layout, so a chat working in
// the background can't move what the user is looking at. It is given a layout of its own
// first if it had none, since the shared one is the chat on screen's too. Panels floating
// over every chat are the window's, so a background chat leaves them alone.
//
// What a chat does stays in that chat. The chat on screen without a layout of its own would be
// rearranging the layout every chat shares, so it is given one first (`fromScreen`). Reaching
// the shared layout takes `scope` "window", which the user is asked about, with a box on the
// card that keeps it to this chat (app/layoutPicks.ts).

import type { LayoutChange } from '@shared/protocol'
import type { Axis } from '../layout/dock'
import { useLayout, type ChatRef } from '../stores/layout'
import { takeLayoutPick } from './layoutPicks'
import { usePlugins } from '../stores/plugins'
import type { Report } from './manage'

/** Where Claude asks the user things, so Claude may not take it off the screen. */
const CHAT = 'chat'

const done = (text: string): Report => ({ text, isError: false })
const failure = (text: string): Report => ({ text, isError: true })

/** Said under every answer to a chat that isn't on screen, set by the call being answered. */
let elsewhere = ''
const NOT_ON_SCREEN_SHARED = "This chat isn't on screen, and the user allowed this for every chat: it was done on the layout every chat shares, so the user sees it in the chats that use that layout."
const NOT_ON_SCREEN ="This chat isn't on screen: only its own view of the panels was read or changed, and what the user is looking at didn't move."

/** Every card with its panels, then the closed panels and the presets. */
function describeLayout(): string {
  const layout = useLayout()
  const panels = usePlugins().panels
  const cards = layout.view()?.cards ?? []
  const name = (id: string) => {
    const title = panels.get(id)?.title
    return title ? `${id} ("${title}")` : id
  }
  const open = cards.filter((c) => !c.hidden)
  // The cards reach the dock's edges, so the farthest ones give its size.
  const width = Math.max(0, ...open.map((c) => c.box.x + c.box.width))
  const height = Math.max(0, ...open.map((c) => c.box.y + c.box.height))
  const groups = layout.view()?.groups ?? []
  const lines = cards.map((c) => {
    const tabs = c.tabs.map((id) => (c.tabs.length > 1 && id === c.front ? `${name(id)} [in front]` : name(id))).join(', ')
    if (c.hidden) return `- hidden: ${tabs}`
    if (c.covered) return `- covered by the full screen card: ${tabs}`
    if (c.fullScreen) return `- full screen: ${tabs}: ${c.box.width} x ${c.box.height}`
    const inGroup = groups.find((g) => g.id === c.group)
    return `- ${tabs}: ${c.box.width} x ${c.box.height} at (${c.box.x}, ${c.box.y})${inGroup ? ` [in the group "${inGroup.name}"]` : ''}`
  })
  const floating = layout.floats.map((f) => {
    const where = f.scope === 'window' ? 'over every chat' : 'in this chat'
    const how = f.hidden ? ', hidden' : f.collapsed ? ', rolled up' : ''
    return `- floating ${where}${how}: ${name(f.panel)}: ${Math.round(f.width)} x ${Math.round(f.height)}`
  })
  const placed = new Set([...cards.flatMap((c) => c.tabs), ...layout.floats.map((f) => f.panel)])
  const closed = [...panels.keys()].filter((id) => !placed.has(id)).map(name)
  return [
    `The dock is ${width} x ${height} pixels. Each line is a card; panels on one line are its tabs. Cards in a group are moved, sized and hidden as one.`,
    ...(lines.length ? lines : ['(nothing)']),
    ...floating,
    layout.hasOwnLayout ? 'This chat keeps its own layout.' : 'This chat uses the shared layout that every chat without its own layout has.',
    `Closed: ${closed.join(', ') || 'none'}`,
    `Layout presets: ${layout.presets.map((p) => `${p.id} ("${p.name}")${p.id === layout.active?.id ? ' [current]' : ''}`).join(', ')}`,
    ...(elsewhere ? [elsewhere] : []),
  ].join('\n')
}

/** What this file needs of the chat list, which the chat store provides (it can't import the store). */
export interface ChatNames {
  /** A chat an agent named (a session id, or a chat id from start_chat), if there is one. */
  find(name: string): ChatRef | undefined
  title(ref: ChatRef): string
}
let names: ChatNames | null = null
export function setChatNames(next: ChatNames | null) {
  names = next
}

const idOf = (ref: ChatRef) => ref.sessionId ?? ref.key
/** A chat an agent named: one the chat store knows, or one list_panels shows (a chat gone from memory can still keep a layout). */
const resolveChat = (name: string): ChatRef | undefined => names?.find(name) ?? useLayout().recordedChats().find((r) => idOf(r.ref) === name)?.ref
const titleOf = (ref: ChatRef) => names?.title(ref) ?? idOf(ref)
const NO_CHAT = "There's no chat with that id. list_panels names the chats that keep something of their own, and chats_search finds any other."
/** The most other chats list_panels names: a long list is a wall of text. */
const MOST_OTHERS = 15

/** The other chats that keep a layout of their own or panels floating in them, so an agent can find one to fix. */
function otherChats(): string[] {
  const rows = useLayout().recordedChats()
  if (!rows.length) return []
  const lines = rows.slice(0, MOST_OTHERS).map((r) => {
    const parts = [r.layout ? `its own layout (${r.panels.join(', ') || 'no panels'})` : '', r.floats.length ? `floating in it: ${r.floats.join(', ')}` : ''].filter(Boolean)
    return `- ${idOf(r.ref)} "${titleOf(r.ref)}": ${parts.join('; ')}`
  })
  return ['', 'Other chats that keep something of their own (pass one as `chat_id` to read or change its panels):', ...lines, ...(rows.length > MOST_OTHERS ? [`…and ${rows.length - MOST_OTHERS} more.`] : [])]
}

/** The panels as the chat that asks sees them, or as another chat (`chatId`) does. */
export function listPanels(asking: ChatRef | null = null, chatId?: string): Report {
  const layout = useLayout()
  if (!layout.view()) return failure("Tinkr's panels aren't laid out yet.")
  const named = chatId ? resolveChat(chatId) : undefined
  if (chatId && !named) return failure(NO_CHAT)
  const target = named ?? asking ?? layout.chatRef
  elsewhere = layout.isOnScreen(target) ? '' : NOT_ON_SCREEN
  try {
    const text = layout.forChat(target, describeLayout)
    return done(named ? `The panels of the chat "${titleOf(named)}":\n${text}` : [text, ...otherChats()].join('\n'))
  } finally {
    elsewhere = ''
  }
}

/** A change in a few words, for the card that asks about it. */
function changeText(c: Partial<LayoutChange>): string {
  const target = [c.panel, c.layout].filter(Boolean).join(' ')
  const detail = [c.to ? `${c.side ?? 'next'} of ${c.to}` : c.side ? `the ${c.side} edge` : '', c.width ? `width ${c.width}` : '', c.height ? `height ${c.height}` : ''].filter(Boolean).join(', ')
  return `${c.op ?? 'change'}${target ? ` ${target}` : ''}${detail ? ` (${detail})` : ''}`
}

/**
 * Before the user is asked about changing another chat's panels: which chat it is, or why it
 * can't be. What this says is what the card shows, so it names the chat and the change.
 */
export function checkLayoutChat(change: Partial<LayoutChange> & { chatId: string }): Report {
  const named = resolveChat(change.chatId)
  if (!named) return failure(NO_CHAT)
  if (change.scope === 'window') return failure('`scope` "window" is for the chat that asks. Leave it out to change that chat\'s own panels.')
  return done(`${changeText(change)} in the chat "${titleOf(named)}"`)
}

/** A change that was made: what happened, then how things stand now. */
const changed = (what: string) => done(`${what}\n\n${describeLayout()}`)

const cardWith = (id: string) => useLayout().view()?.cards.find((c) => c.tabs.includes(id))

/** Said when a panel ends up in front of the chat, so Claude can tell the user. */
function covering(panel: string) {
  const card = cardWith(panel)
  return panel !== CHAT && card?.front === panel && card.tabs.includes(CHAT)
    ? ' It is now in front of the chat, on the same card, so the user has to click the Chat tab to see your messages.'
    : ''
}

function switchLayout(wanted: string | undefined): Report {
  const layout = useLayout()
  if (!wanted) return failure('use_layout needs `layout`: a preset id or name.')
  const lower = wanted.toLowerCase()
  const preset = layout.presets.find((p) => p.id === wanted) ?? layout.presets.find((p) => p.name.toLowerCase() === lower)
  if (!preset) return failure(`There's no layout "${wanted}". list_panels shows the ones there are.`)
  if (preset.id === layout.active?.id) return changed(`The layout "${preset.name}" is already the current one.`)
  layout.switchTo(preset.id)
  // A saved or plugin preset may leave the chat out, and this conversation is in it.
  if (layout.state(CHAT) !== 'open') layout.show(CHAT, { activate: false })
  return changed(`Switched to the layout "${preset.name}".`)
}

function resize(panel: string, { width, height }: LayoutChange): Report {
  const layout = useLayout()
  if (width === undefined && height === undefined) return failure('resize needs `width`, `height` or both.')
  if (layout.state(panel) !== 'open') return failure(`"${panel}" is ${layout.state(panel)}, so it has no size. Show it first.`)
  const results: string[] = []
  let any = false
  const wanted: [Axis, number | undefined][] = [
    ['width', width],
    ['height', height],
  ]
  for (const [axis, length] of wanted) {
    if (length === undefined) continue
    const got = layout.resize(panel, axis, length)
    if (got === null) results.push(`Its ${axis} can't change: nothing is beside it that way.`)
    else {
      any = true
      results.push(got === length ? `Its ${axis} is now ${got}.` : `Its ${axis} is now ${got}, not ${length}: that's as far as it and its neighbors can go.`)
    }
  }
  return any ? changed(results.join(' ')) : failure(results.join(' '))
}

function float(panel: string, { scope = 'chat', width, height }: LayoutChange, asking: ChatRef | null): Report {
  const layout = useLayout()
  if (panel === CHAT) return failure("The chat can't float: it is what a chat's floating panels float in.")
  const chat = asking ?? undefined
  if (!layout.float(panel, scope, { chat, width, height })) return failure(`"${panel}" couldn't be floated.`)
  if (scope === 'window') return changed(`"${panel}" is floating over every chat.`)
  return changed(`"${panel}" is floating in this chat.${elsewhere ? ' The user sees it when they open this chat.' : ''}`)
}

function move(panel: string, { to, side }: LayoutChange): Report {
  const layout = useLayout()
  if (!side) return failure('move needs `side`.')
  if (to === undefined && side === 'tab') return failure('"tab" needs `to`: the panel whose card to join.')
  if (to === panel) return failure('`to` must be a different panel.')
  if (to !== undefined && layout.state(to) !== 'open') return failure(`"${to}" isn't open, so nothing can be put next to it. Show it first.`)
  // A closed or hidden panel is brought onto the screen, then moved.
  const wasOpen = layout.state(panel) === 'open'
  if (!wasOpen) layout.show(panel, { activate: false })
  const moved = to === undefined ? side !== 'tab' && layout.move(panel, { edge: side }) : layout.move(panel, { beside: to, side })
  if (!moved && wasOpen) return changed(`"${panel}" is already there, so nothing moved.`)
  return changed(`Moved "${panel}".${covering(panel)}`)
}

function group(panel: string, { to, side }: LayoutChange): Report {
  const layout = useLayout()
  if (!to) return failure('group needs `to`: a panel on the card to group it with.')
  if (to === panel) return failure('`to` must be a different panel.')
  if (side === 'tab') return failure('group needs a side (left, right, top or bottom), not "tab".')
  if (layout.state(to) !== 'open') return failure(`"${to}" isn't open, so nothing can be grouped with it. Show it first.`)
  if (layout.floatOf(panel) || layout.floatOf(to)) return failure('A floating panel can\'t be in a group. Dock it first.')
  if (cardWith(panel)?.id === cardWith(to)?.id) return failure(`"${panel}" and "${to}" are tabs on one card, so there's nothing to group: a group is made of separate cards.`)
  if (layout.state(panel) !== 'open') layout.show(panel, { activate: false })
  if (!layout.groupWith(panel, to, side)) return changed(`"${panel}" is already grouped with "${to}", so nothing changed.`)
  return changed(`Grouped "${panel}" with "${to}".`)
}

function ungroup(panel: string): Report {
  const layout = useLayout()
  const id = layout.groupOfPanel(panel)
  if (!id) return changed(`"${panel}" isn't in a group.`)
  layout.ungroup(id)
  return changed('Took the group apart. Its cards stay where they were.')
}

/** Open a panel in the layout every chat shares (what show used to do). */
function showEverywhere(panel: string): Report {
  useLayout().show(panel)
  return changed(`"${panel}" is showing, in the layout every chat shares.${covering(panel)}`)
}

/**
 * Open a panel for the chat that asks and no other: docked in this chat's own layout (the
 * caller gave the chat one if it had none), or brought forward if it is open. It floats only
 * when asked to (op float). The shared layout is left as it is, so the chat on screen isn't
 * rearranged by another.
 */
function showHere(panel: string): Report {
  const layout = useLayout()
  if (panel === CHAT) return changed('The chat is always showing.')
  if (layout.state(panel) === 'open') {
    // Bringing a docked card forward changes the arrangement: only one this chat may arrange.
    if (layout.floatOf(panel) || !sharedOnly) layout.show(panel)
    return changed(`"${panel}" is open in this chat.${covering(panel)}`)
  }
  layout.show(panel)
  return changed(`"${panel}" is open, docked, in this chat only.${covering(panel)}${elsewhere ? ' The user sees it when they open this chat.' : ''}`)
}

/** True while a chat that is not on screen and has no layout of its own is being answered: its docked arrangement is the shared one. */
let sharedOnly = false

/** What happens to a panel in the chat that asks; the chat is the one the layout store is showing (or is pretending to). */
function operate(change: LayoutChange, asking: ChatRef | null): Report {
  const layout = useLayout()
  const { op, panel } = change
  if (op === 'use_layout') return switchLayout(change.layout)
  if (!panel) return failure(`${op} needs \`panel\`: a panel id from list_panels.`)
  if (!usePlugins().panels.has(panel)) return failure(`There's no panel "${panel}". list_panels shows the ones there are.`)

  switch (op) {
    case 'float':
      return float(panel, change, asking)
    case 'dock':
      if (!layout.floatOf(panel)) return changed(`"${panel}" isn't floating.`)
      layout.dock(panel)
      return changed(`Docked "${panel}".${covering(panel)}`)
    case 'show':
      // For this chat only, unless `scope` says every chat.
      return change.scope === 'window' ? showEverywhere(panel) : showHere(panel)
    case 'hide':
      if (cardWith(panel)?.tabs.includes(CHAT)) return failure(`"${panel}" wasn't hidden: hiding takes its whole card, and the chat is on it.`)
      if (layout.state(panel) !== 'open') return changed(`"${panel}" is already ${layout.state(panel)}.`)
      layout.hide(panel)
      return changed(`The card with "${panel}" is hidden.`)
    case 'close':
      if (panel === CHAT) return failure("The chat can't be closed: it's where the user sees your messages and questions.")
      if (layout.state(panel) === 'closed') return changed(`"${panel}" is already closed.`)
      layout.close(panel)
      return changed(`Closed "${panel}".`)
    case 'resize':
      return resize(panel, change)
    case 'move':
      return move(panel, change)
    case 'group':
      return group(panel, change)
    case 'ungroup':
      return ungroup(panel)
    default:
      return failure(`There's no layout operation "${String(op)}".`)
  }
}

/** The ops that only touch a chat's own floats when the panel is one of them. */
const FLOAT_OPS = new Set(['show', 'hide', 'close', 'resize'])

/** A call from a chat that isn't on screen: its own view, never the one the user is looking at. */
function fromBackground(wanted: LayoutChange, asking: ChatRef): Report {
  const layout = useLayout()
  let change = wanted
  const view = <T>(fn: () => T) => layout.forChat(asking, fn)

  // For every chat: the user was asked on the card (`scope` "window" always is), so with the box
  // unticked it is done on the shared layout, wherever the chat asking sits. Ticked (or skipped),
  // it stays in this chat, as `scope` left out would.
  if (change.scope === 'window') {
    if (change.op === 'chat_layout' || change.op === 'use_layout')
      return failure('`scope` "window" does not apply to chat_layout or use_layout: they are always about this chat. Leave `scope` out.')
    if (!takeLayoutPick(asking.key)) {
      const report = layout.forShared(() => operate(change, asking))
      return report.isError ? report : { ...report, text: `${report.text}\n${NOT_ON_SCREEN_SHARED}` }
    }
    change = { ...change, scope: 'chat' }
  }
  const { op, panel } = change

  if (op === 'chat_layout') {
    const on = change.on !== false
    layout.setOwnLayout(on, asking)
    return view(() => changed(on ? 'This chat keeps its own layout now.' : 'This chat uses the shared layout again.'))
  }
  if (op === 'use_layout') {
    const wanted = change.layout
    if (!wanted) return failure('use_layout needs `layout`: a preset id or name.')
    const preset = layout.presets.find((p) => p.id === wanted) ?? layout.presets.find((p) => p.name.toLowerCase() === wanted.toLowerCase())
    if (!preset) return failure(`There's no layout "${wanted}". list_panels shows the ones there are.`)
    // The shared layout is the chat on screen's too, so this chat gets one of its own to change.
    const gave = !layout.hasLayoutOf(asking)
    if (gave) layout.setOwnLayout(true, asking)
    layout.setChatPreset(asking, preset.id)
    return view(() => {
      if (layout.state(CHAT) !== 'open') layout.show(CHAT, { activate: false })
      return changed(`${gave ? 'This chat now keeps its own layout, and it ' : 'This chat '}uses the layout "${preset.name}".`)
    })
  }
  if (!panel) return failure(`${op} needs \`panel\`: a panel id from list_panels.`)
  if (!usePlugins().panels.has(panel)) return failure(`There's no panel "${panel}". list_panels shows the ones there are.`)

  if (op === 'float') {
    if (panel === CHAT) return failure("The chat can't float: it is what a chat's floating panels float in.")
    if (!layout.float(panel, 'chat', { chat: asking, width: change.width, height: change.height })) return failure(`"${panel}" couldn't be floated.`)
    return view(() => changed(`"${panel}" is floating in this chat. The user sees it when they open this chat.`))
  }

  // A float of this chat's own is changed without touching any arrangement.
  const ownFloat = layout.chatFloats(asking).some((f) => f.panel === panel)
  let gave = false
  // Opening a panel docks it, so the chat needs a layout of its own (unless it is a float of this chat's own).
  if (!(ownFloat && FLOAT_OPS.has(op)) && !layout.hasLayoutOf(asking)) {
    // The shared layout is the chat on screen's too, so this chat gets one of its own to change.
    layout.setOwnLayout(true, asking)
    gave = true
  }
  sharedOnly = !layout.hasLayoutOf(asking)
  return view(() => {
    if (layout.floatOf(panel)?.scope === 'window')
      return failure(`"${panel}" is floating over every chat, so it isn't this chat's to change while another chat is on screen. Float it in this chat first (op "float", scope "chat").`)
    const report = operate(change, asking)
    return gave && !report.isError ? { ...report, text: `${report.text}\nThis chat had no layout of its own, so it now keeps one (chat_layout with on false goes back to the shared layout).` } : report
  })
}

/** The ops that rearrange the docked cards, which for a chat without a layout of its own are every chat's. */
const ARRANGE_OPS = new Set(['hide', 'close', 'resize', 'move', 'group', 'ungroup', 'use_layout'])

/**
 * `change` for every chat, done on the shared layout and on this chat's own one, which is
 * what is on screen. Switching the preset is the exception: it is only this chat's.
 */
function forEveryChat(change: LayoutChange, asking: ChatRef | null): Report {
  if (change.op === 'use_layout') {
    const report = operate(change, asking)
    return report.isError ? report : { ...report, text: `${report.text}\nThis chat keeps its own layout, so only this chat uses it: the layout the other chats share is changed from the layout menu.` }
  }
  const layout = useLayout()
  const shared = layout.forShared(() => operate(change, asking))
  const here = operate(change, asking)
  if (!shared.isError || here.isError) return here
  return { ...here, text: `${here.text}\nIn the layout the other chats share it didn't work: ${shared.text.split('\n')[0]}` }
}

/** A change from the chat on screen: kept to this chat unless it is for every chat and the user said so. */
function fromScreen(change: LayoutChange, asking: ChatRef | null): Report {
  const layout = useLayout()
  const notes: string[] = []
  let wanted = change
  if (change.scope === 'window' && takeLayoutPick(asking?.key ?? layout.chatRef.key)) {
    wanted = { ...change, scope: 'chat' }
    notes.push('The user kept this to this chat, so it did not reach their other chats.')
  }
  const docked = !!wanted.panel && !layout.floatOf(wanted.panel)
  // Bringing a docked panel forward changes the shared arrangement only if it isn't in front already.
  // Opening a panel that isn't open docks it, which is a change to the arrangement too.
  const rearranges = (ARRANGE_OPS.has(wanted.op) && docked) || wanted.op === 'use_layout' || (wanted.op === 'show' && docked && !(layout.state(wanted.panel!) === 'open' && layout.shown[wanted.panel!]))
  if (rearranges && wanted.scope !== 'window' && !layout.hasOwnLayout) {
    layout.setOwnLayout(true, asking ?? undefined)
    notes.push("This chat had no layout of its own, so it now keeps one: the panels in the user's other chats did not move (chat_layout with on false goes back to the shared layout).")
  }
  const everywhere = wanted.scope === 'window' && layout.hasOwnLayout && (rearranges || wanted.op === 'show')
  const report = everywhere ? forEveryChat(wanted, asking) : operate(wanted, asking)
  return notes.length && !report.isError ? { ...report, text: `${report.text}\n${notes.join(' ')}` } : report
}

export function changeLayout(change: LayoutChange, asking: ChatRef | null = null): Report {
  const layout = useLayout()
  if (!layout.view()) return failure("Tinkr's panels aren't laid out yet.")
  if (change.chatId) {
    // Another chat's panels: done as that chat would, on its own view if it isn't on screen.
    const named = resolveChat(change.chatId)
    if (!named) return failure(NO_CHAT)
    if (change.scope === 'window') return failure('`scope` "window" is for the chat that asks. Leave it out to change that chat\'s own panels.')
    const { chatId: _chatId, ...own } = change
    const report = changeLayout(own, named)
    return { ...report, text: `The chat "${titleOf(named)}":\n${report.text}` }
  }
  const background = !!asking && !layout.isOnScreen(asking)
  elsewhere = background ? NOT_ON_SCREEN : ''
  try {
    if (background) return fromBackground(change, asking!)
    if (change.op === 'chat_layout') {
      const on = change.on !== false
      layout.setOwnLayout(on, asking ?? undefined)
      return changed(on ? 'This chat keeps its own layout now.' : 'This chat uses the shared layout again.')
    }
    return fromScreen(change, asking)
  } finally {
    elsewhere = ''
    sharedOnly = false
  }
}
