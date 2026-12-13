// view:permission@1: the view-model builder and its helpers (pure), the protected rules on
// its templates, and Tinkr's own card drawn from it: every fixture conforms, actions are
// inert until armed, patches keep conforming, and the card has the parts and test ids it had.

import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { compileTemplate } from '../src/kit/skin/template/compile'
import {
  PERMISSION_EXAMPLE_INPUT,
  PERMISSION_FIXTURES_INPUT,
  PERMISSION_PORTS,
  PERMISSION_TEMPLATE,
  permissionContract,
  permissionTarget,
  permissionVM,
  type PermissionActionKind,
  type PermissionActions,
  type PermissionVM,
} from '../src/kit/skin/targets/permission'
import {
  allowForChatHint,
  allowForChatLabel,
  hasDetail,
  isLongDetail,
  moreLabel,
  offersForChat,
  permissionActions,
  permissionDecision,
  permissionInput,
  permissionNotes,
  permissionVerb,
  shownDetail,
  SHORT,
  startActions,
  startChatInput,
  startLabel,
  type PermissionRequest,
} from '../src/views/permission/input'
import { installDom } from './dom'
import { columnGeometry, mountView, setupRegistry, tick } from './protectedView'

let dom: ReturnType<typeof installDom>
beforeAll(() => void (dom = installDom()))
afterAll(() => dom.uninstall())

function recorder() {
  const calls: string[] = []
  const act: PermissionActions = { answer: (k) => void calls.push(`answer ${k}`), toggleMore: () => void calls.push('more') }
  return { calls, act }
}

const request = (over: Partial<PermissionRequest> = {}): PermissionRequest => ({ requestId: 'r1', toolName: 'Bash', summary: 'npm install', state: 'pending', ...over })
const ctx = { agentLabel: 'Claude', showAll: false, autoAvailable: false, allModes: true }
const kinds = (xs: readonly { kind: string }[]) => xs.map((a) => a.kind)

describe('permissionVM', () => {
  test('the card, its verb and its detail carry the parts and test ids the Vue card has', () => {
    const vm = permissionVM(PERMISSION_EXAMPLE_INPUT, recorder().act)
    expect(vm.root.attrs).toMatchObject({ 'data-testid': 'permission', 'data-tk-part': 'chat.permission', 'data-tk-kind': 'permission', 'data-tk-state': 'pending', role: 'group', 'aria-label': 'Permission: run a command' })
    expect(vm.verb.text).toBe('run a command')
    expect(vm.detail!.text).toBe('npm install --save-dev vitest')
    expect(vm.more).toBeNull()
    expect(vm.kind).toBe('permission')
  })

  test('every action is a button with the runtime word, a name and a tooltip', () => {
    const vm = permissionVM(PERMISSION_EXAMPLE_INPUT, recorder().act)
    expect(kinds(vm.actions)).toEqual(['allow', 'allowForChat', 'deny'])
    for (const a of vm.actions) {
      expect(a.button.needs).toBe('button')
      expect(a.button.text).toBeTruthy()
      expect(a.button.key).toBe(`action:${a.kind}`)
    }
    const [allow, forChat, deny] = vm.actions
    expect(allow!.button.text).toBe('Allow')
    expect(allow!.primary).toBe(true)
    expect(allow!.iconOnly).toBe(false)
    expect(forChat!.button.attrs).toMatchObject({ 'aria-label': 'Allow for this chat', title: 'Allow for this chat\nAlso allow requests like this for the rest of the chat' })
    expect(deny!.button.attrs).toMatchObject({ 'aria-label': 'Deny', title: 'Deny' })
    expect(deny!.iconOnly).toBe(true)
  })

  test('a handler answers with its kind; the fold toggles', () => {
    const { calls, act } = recorder()
    const vm = permissionVM(PERMISSION_FIXTURES_INPUT[0]!, act)
    const el = document.createElement('button')
    vm.actions[2]!.button.on.click!(new Event('click'), el)
    vm.more!.button.on.click!(new Event('click'), el)
    expect(calls).toEqual(['answer deny', 'more'])
    expect(vm.more!.button.text).toBe('Show all 2,400 characters')
    expect(vm.more!.button.attrs['aria-expanded']).toBe('false')
  })

  test('a disabled action says so, and a plan card is data-tk-kind=plan', () => {
    const sending = PERMISSION_FIXTURES_INPUT.find((i) => i.revising)!
    const vm = permissionVM(sending, recorder().act)
    expect(vm.revising).toBe(true)
    expect(vm.root.attrs['data-tk-kind']).toBe('plan')
    expect(kinds(vm.actions)).toEqual(['cancel', 'sendChanges'])
    expect(vm.actions[1]!.button.attrs.disabled).toBe('')
    expect(vm.actions[0]!.button.attrs.disabled).toBeNull()
  })

  test('words that go to Tinkr to write are on one line', () => {
    const vm = permissionVM({ ...PERMISSION_EXAMPLE_INPUT, verb: 'edit\n  some   file' }, recorder().act)
    expect(vm.verb.text).toBe('edit some file')
    expect(vm.root.attrs['aria-label']).toBe('Permission: edit some file')
  })

  test('keeps what did not change: the same input gives the same VM, one note changing keeps the buttons', () => {
    const { act } = recorder()
    const a = permissionVM(PERMISSION_EXAMPLE_INPUT, act)
    expect(permissionVM({ ...PERMISSION_EXAMPLE_INPUT }, act, a)).toBe(a)
    const b = permissionVM({ ...PERMISSION_EXAMPLE_INPUT, notes: [{ key: 'n', text: 'Careful.' }] }, act, a)
    expect(b).not.toBe(a)
    expect(b.actions).toBe(a.actions)
    expect(b.verb).toBe(a.verb)
    expect(Object.isFrozen(b)).toBe(true)
  })

  test('empty lists are lists, with or without a previous VM', () => {
    const none = permissionVM({ ...PERMISSION_EXAMPLE_INPUT, actions: [], notes: [] }, recorder().act)
    expect(none.actions).toEqual([])
    expect(permissionVM({ ...PERMISSION_EXAMPLE_INPUT, actions: [], notes: [] }, recorder().act, none).notes).toEqual([])
  })

  test('the contract is protected and stable, with a fixture for each case the cards can show', () => {
    expect(permissionContract.protected).toBe(true)
    expect(permissionContract.version).toBe('1')
    expect([...permissionContract.ports!]).toEqual([...PERMISSION_PORTS])
    const all = [permissionContract.example, ...permissionContract.fixtures!]
    expect(all.some((v) => v.detail && v.detail.text.length > SHORT / 2 && v.more)).toBe(true) // very long, folded
    expect(all.some((v) => v.more?.button.attrs['aria-expanded'] === 'true')).toBe(true)
    expect(all.some((v) => v.detail === null && v.kind === 'plan' && v.hasPlan)).toBe(true) // a plan with a port
    expect(all.some((v) => v.kind === 'plan' && !v.hasPlan && v.notes.length > 0)).toBe(true)
    expect(all.some((v) => v.revising)).toBe(true)
    expect(all.some((v) => v.kind === 'start')).toBe(true)
    expect(all.some((v) => v.path !== null)).toBe(true)
    const seen = new Set(all.flatMap((v) => kinds(v.actions)))
    for (const kind of ['allow', 'allowForChat', 'allowPlugin', 'allowAnyFolder', 'deny', 'approveAuto', 'approveEdits', 'approve', 'revise', 'reject', 'cancel', 'sendChanges', 'start', 'startFirst', 'doHere'] as PermissionActionKind[]) {
      expect(seen.has(kind)).toBe(true)
    }
  })
})

describe('input helpers', () => {
  test('what Claude wants to do', () => {
    expect(permissionVerb(request())).toBe('run a command')
    expect(permissionVerb(request({ toolName: 'WebFetch' }))).toBe('fetch a web page')
    expect(permissionVerb(request({ toolName: 'Edit', summary: 'src/a.ts' }))).toBe('edit src/a.ts')
    expect(permissionVerb(request({ toolName: 'mcp__x__y' }))).toBe('use mcp__x__y')
    expect(permissionVerb(request({ plan: '# Plan' }))).toBe('carry out this plan')
    expect(permissionVerb(request({ pluginEdit: { plugin: 'notes' } as never }))).toBe('edit the plugin notes')
    expect(permissionVerb(request({ outsideEdit: { path: '/etc/hosts', folder: '/etc' } as never }))).toBe('edit a file outside this project')
    expect(permissionVerb(request({ appChange: { verb: 'turn on the plugin notes', once: false } }))).toBe('turn on the plugin notes')
  })

  test('a detail past 2,000 characters starts shortened, except a memory or a chat project', () => {
    const long = 'x'.repeat(SHORT + 5)
    const r = request({ detail: long })
    expect(isLongDetail(r)).toBe(true)
    expect(shownDetail(r, false)).toBe(`${'x'.repeat(SHORT)}…`)
    expect(shownDetail(r, true)).toBe(long)
    expect(moreLabel(r, false)).toBe('Show all 2,005 characters')
    expect(moreLabel(r, true)).toBe('Show less')
    expect(isLongDetail(request({ detail: long, toolName: 'mcp__tinkr__memory_save' }))).toBe(false)
    expect(isLongDetail(request({ detail: long, toolName: 'mcp__tinkr__change_project' }))).toBe(false)
    expect(shownDetail(request({ detail: 'short' }), false)).toBe('short')
  })

  test('the detail is the command, or the summary without one; a plan has none, nor does an outside edit without one', () => {
    expect(hasDetail(request())).toBe(true)
    expect(hasDetail(request({ summary: '' }))).toBe(false)
    expect(hasDetail(request({ plan: 'x', detail: 'x' }))).toBe(false)
    expect(hasDetail(request({ outsideEdit: { path: '/a', folder: null } as never }))).toBe(false)
    expect(hasDetail(request({ outsideEdit: { path: '/a', folder: null } as never, detail: 'diff' }))).toBe(true)
  })

  test('"Allow for this chat": its label, its tooltip, and when it is offered', () => {
    expect(allowForChatLabel(request())).toBe('Allow for this chat')
    expect(allowForChatHint(request())).toBe('Also allow requests like this for the rest of the chat')
    expect(allowForChatHint(request({ toolName: 'Write' }))).toBe("Allow edits to this folder's files for the rest of the chat")
    expect(allowForChatHint(request({ pluginEdit: { plugin: 'a' } as never }))).toBe('Allow edits to this plugin for the rest of the chat')
    const outside = request({ outsideEdit: { path: '/etc/hosts', folder: '/etc' } as never })
    expect(allowForChatLabel(outside)).toBe('Allow this folder for this chat')
    expect(allowForChatHint(outside)).toBe('Allow edits anywhere in /etc for the rest of the chat')
    expect(allowForChatLabel(request({ grant: { label: 'Allow reads', note: 'All reads' } }))).toBe('Allow reads')
    expect(offersForChat(request(), true)).toBe(true)
    expect(offersForChat(request(), false)).toBe(false)
    expect(offersForChat(request({ grant: { label: 'a', note: 'b' } }), false)).toBe(true)
    expect(offersForChat(request({ appChange: { verb: 'x', once: true, kept: true } }), true)).toBe(false)
    expect(offersForChat(request({ outsideEdit: { path: '/a', folder: null } as never }), true)).toBe(false)
  })

  test('the notes under the detail', () => {
    expect(permissionNotes(request())).toEqual([])
    const outside = permissionNotes(request({ outsideEdit: { path: '/etc/hosts', folder: '/etc' } as never }))
    expect(outside[0]!.text).toBe("Tinkr can't show this change as a diff afterwards, or undo it. Allowing it for this chat covers /etc and what's in it.")
    expect(permissionNotes(request({ outsideEdit: { path: '/a', folder: null } as never }))[0]!.text).toBe("Tinkr can't show this change as a diff afterwards, or undo it.")
    expect(permissionNotes(request({ pluginEdit: { plugin: 'a' } as never }))[0]!.text).toContain('Plugin code runs inside Tinkr')
    expect(permissionNotes(request({ grant: { label: 'Allow reads', note: 'All reads' } }))[0]!.text).toBe('"Allow reads": All reads')
    expect(permissionNotes(request({ appChange: { verb: 'x', once: false, note: 'Careful' } }))).toEqual([{ key: 'app', text: 'Careful' }])
    expect(permissionNotes({ ...request(), plan: '' })[0]!.key).toBe('plan-missing')
    expect(permissionNotes(request({ state: 'allowed', appChange: { verb: 'x', once: false, note: 'Careful' } }))).toEqual([])
  })

  test('the answers of a request, in the order the card draws them', () => {
    expect(kinds(permissionActions(request(), ctx))).toEqual(['allow', 'allowForChat', 'deny'])
    expect(kinds(permissionActions(request(), { ...ctx, allModes: false }))).toEqual(['allow', 'deny'])
    const many = request({ appChange: { verb: 'x', once: false, allowPlugin: 'Allow this plugin' }, anyFolder: true })
    expect(kinds(permissionActions(many, ctx))).toEqual(['allow', 'allowForChat', 'allowPlugin', 'allowAnyFolder', 'deny'])
    const plugin = permissionActions(many, ctx)[2]!
    expect(plugin.label).toBe('Allow this plugin')
    expect(plugin.title).toBe('Allow this plugin\nIncluding ones with other inputs, until the plugin reloads.')
  })

  test('the answers of a plan: auto mode or edits, then ask, revise, reject; and while revising, cancel and send', () => {
    const plan = request({ plan: '# Plan' })
    expect(kinds(permissionActions(plan, ctx))).toEqual(['approveEdits', 'approve', 'revise', 'reject'])
    expect(kinds(permissionActions(plan, { ...ctx, autoAvailable: true }))).toEqual(['approveAuto', 'approve', 'revise', 'reject'])
    expect(permissionActions(plan, ctx)[0]!.primary).toBe(true)
    const empty = permissionActions({ ...plan, revising: '  ' }, ctx)
    expect(kinds(empty)).toEqual(['cancel', 'sendChanges'])
    expect(empty[1]!.disabled).toBe(true)
    expect(permissionActions({ ...plan, revising: 'shorter' }, ctx)[1]!.disabled).toBe(false)
  })

  test('what each answer does', () => {
    expect(permissionDecision('allow')).toEqual({ decision: 'allow' })
    expect(permissionDecision('approve')).toEqual({ decision: 'allow' })
    expect(permissionDecision('approveEdits')).toEqual({ decision: 'allowForChat' })
    expect(permissionDecision('approveAuto')).toEqual({ decision: 'allowAuto' })
    expect(permissionDecision('allowForChat')).toEqual({ decision: 'allowForChat' })
    expect(permissionDecision('allowPlugin')).toEqual({ decision: 'allowPlugin' })
    expect(permissionDecision('allowAnyFolder')).toEqual({ decision: 'allowAnyFolder' })
    expect(permissionDecision('deny')).toEqual({ decision: 'deny' })
    expect(permissionDecision('reject')).toEqual({ decision: 'deny' })
    expect(permissionDecision('start')).toEqual({ decision: 'allow' })
    expect(permissionDecision('startFirst')).toEqual({ decision: 'allow', onlyFirst: true })
    expect(permissionDecision('doHere')).toEqual({ decision: 'doHere' })
    // The card does these itself.
    for (const k of ['revise', 'cancel', 'sendChanges'] as const) expect(permissionDecision(k)).toBeNull()
  })

  test('permissionInput puts it together, and shows the shortened detail with a way to see the rest', () => {
    const long = 'y'.repeat(SHORT + 10)
    const input = permissionInput(request({ detail: long }), ctx)
    expect(input.lead).toBe('Claude wants to')
    expect(input.detail!.length).toBe(SHORT + 1)
    expect(input.more).toEqual({ label: 'Show all 2,010 characters', expanded: false })
    expect(permissionInput(request({ detail: long }), { ...ctx, showAll: true }).more).toEqual({ label: 'Show less', expanded: true })
    const plan = permissionInput(request({ plan: '# Plan', detail: long }), ctx)
    expect(plan).toMatchObject({ kind: 'plan', detail: null, hasPlan: true, more: null, revising: false })
    expect(permissionInput(request({ plan: '# Plan', revising: '' }), ctx).revising).toBe(true)
    expect(permissionInput(request({ outsideEdit: { path: '/etc/hosts', folder: '/etc' } as never }), ctx)).toMatchObject({ path: '/etc/hosts', detail: null })
  })

  test('the card that starts chats: its label, its answers and its note', () => {
    expect(startLabel(1, 0)).toBe('Start')
    expect(startLabel(3, 0)).toBe('Start all 3')
    expect(startLabel(1, 1)).toBe('Start both')
    expect(startLabel(2, 1)).toBe('Start all')
    expect(startLabel(1, 2)).toBe('Start all')
    expect(kinds(startActions(1, 0))).toEqual(['start', 'doHere', 'deny'])
    expect(kinds(startActions(1, 1))).toEqual(['start', 'startFirst', 'doHere', 'deny'])
    const input = startChatInput(request({ appChange: { verb: 'start a chat', once: true, note: 'Takes a moment' } }), { agentLabel: 'Codex', chats: 1, followUps: 0 })
    expect(input).toMatchObject({ kind: 'start', lead: 'Codex wants to', verb: 'start a chat', detail: null, notes: [{ key: 'app', text: 'Takes a moment' }] })
    expect(startChatInput(request({ appChange: { verb: 'start a chat', once: true } }), { agentLabel: 'Claude', chats: 1, followUps: 0 }).notes).toEqual([])
  })
})

describe('protected rules on templates', () => {
  const compile = (source: string) => () => compileTemplate(source, permissionContract)

  test("Tinkr's own template compiles", () => {
    expect(compile(PERMISSION_TEMPLATE)).not.toThrow()
  })

  test('static words are refused, in a text node or an svg title', () => {
    expect(compile(PERMISSION_TEMPLATE.replace('<div class="head">', '<div class="head">Allow? '))).toThrow('has no words of its own')
    expect(compile(PERMISSION_TEMPLATE.replace('<tk-port name="revise">', '<svg><title>Allow</title></svg><tk-port name="revise">'))).toThrow('has no words of its own')
  })

  test('an action that is not a button is refused', () => {
    const asSpan = PERMISSION_TEMPLATE.replace('<button tk-for="a in actions"', '<span tk-for="a in actions"').replace('</tk-icon></button>\n  </div>', '</tk-icon></span>\n  </div>')
    expect(compile(asSpan)).toThrow('needs a `<button>`')
    const more = PERMISSION_TEMPLATE.replace('<button tk-if="more" class="tk-button more" tk-bind="more.button"></button>', '<div tk-if="more" tk-bind="more.button"></div>')
    expect(compile(more)).toThrow('needs a `<button>`')
  })

  test('an action holds only icons, because Tinkr writes its word', () => {
    expect(compile(PERMISSION_TEMPLATE.replace('class="act-icon"></tk-icon></button>', 'class="act-icon"></tk-icon>Allow</button>'))).toThrow('may hold only <tk-icon>')
    expect(compile(PERMISSION_TEMPLATE.replace('class="act-icon"></tk-icon></button>', 'class="act-icon"></tk-icon><span class="x"></span></button>'))).toThrow('may hold only <tk-icon>')
  })

  test('<tk-base> and a port under a condition are refused', () => {
    expect(() => compileTemplate('<tk-base></tk-base>', permissionContract, { base: true })).toThrow('no <tk-base>')
    expect(compile(PERMISSION_TEMPLATE.replace('<tk-port name="plan"></tk-port>', '<span tk-if="hasPlan"><tk-port name="plan"></tk-port></span>'))).toThrow("can't be inside")
  })

  test('a template has to place every port', () => {
    expect(compile(PERMISSION_TEMPLATE.replace('<tk-port name="revise"></tk-port>', ''))).toThrow('revise')
    expect(compile(PERMISSION_TEMPLATE.replace('<tk-port name="form"></tk-port>', ''))).toThrow('form')
  })
})

describe("Tinkr's card, drawn from the VM", () => {
  const all = [permissionContract.example, ...permissionContract.fixtures!]
  const draw = (vm: PermissionVM, geometry = columnGeometry()) => {
    const { registry, logs } = setupRegistry(permissionTarget)
    return { ...mountView(registry, 'view:permission', PERMISSION_PORTS, vm, { geometry }), logs, registry }
  }

  test('every fixture conforms, structurally and geometrically', async () => {
    for (const vm of all) {
      const m = draw(vm)
      expect(m.host.check()).toEqual([])
      expect(m.host.fallback).toBeNull()
      expect(m.host.skin).toBe('default')
      await tick()
      expect(m.host.armed).toBe(true)
      expect(m.host.fallback).toBeNull()
      m.dispose()
    }
  })

  test('the card has the classes, parts, test ids and ports it has in PermissionCard.vue', () => {
    const m = draw(permissionContract.example)
    const card = m.box.querySelector('.card.pending')!
    expect(card.getAttribute('data-testid')).toBe('permission')
    expect(card.getAttribute('data-tk-part')).toBe('chat.permission')
    expect(card.getAttribute('data-tk-kind')).toBe('permission')
    expect(card.getAttribute('data-tk-state')).toBe('pending')
    expect(card.getAttribute('role')).toBe('group')
    expect(card.querySelector('.head')!.textContent).toBe('Claude wants to run a command')
    expect(card.querySelector('.head strong')!.textContent).toBe('run a command')
    expect(card.querySelector('.detail')!.textContent).toBe('npm install --save-dev vitest')
    const buttons = [...card.querySelectorAll('.tk-actions > button')]
    expect(buttons.map((b) => b.textContent)).toEqual(['Allow', 'Allow for this chat', 'Deny'])
    expect(buttons[0]!.classList.contains('tk-button') && buttons[0]!.classList.contains('primary')).toBe(true)
    expect(buttons[2]!.classList.contains('tk-icon-button')).toBe(true)
    expect(buttons[2]!.getAttribute('aria-label')).toBe('Deny')
    expect(buttons[2]!.querySelector('svg')).not.toBeNull()
    for (const name of PERMISSION_PORTS) expect(card.querySelector(`[data-tk-port="${name}"]`)).not.toBeNull()
    expect(card.querySelector('.plan')!.classList.contains('none')).toBe(true) // no plan: no room for one
    m.dispose()
  })

  test('a plan, a folded detail, an outside edit and a revising card', () => {
    const [folded, , outside, , plan, , revising] = permissionContract.fixtures!
    let m = draw(folded!)
    expect(m.box.querySelector('button.more')!.textContent).toBe('Show all 2,400 characters')
    m.dispose()
    m = draw(outside!)
    expect(m.box.querySelector('.path')!.textContent).toBe('/etc/hosts')
    expect(m.box.querySelector('.detail')).toBeNull()
    expect(m.box.querySelectorAll('p.note').length).toBe(2)
    m.dispose()
    m = draw(plan!)
    expect(m.box.querySelector('.plan')!.classList.contains('none')).toBe(false)
    expect(m.box.querySelector('.plan [data-tk-port="plan"]')).not.toBeNull()
    expect(m.box.querySelector('[data-tk-kind="plan"]')).not.toBeNull()
    expect(m.box.querySelector('.tk-actions.send')).toBeNull()
    m.dispose()
    m = draw(revising!)
    expect(m.box.querySelector('.tk-actions.send')).not.toBeNull()
    expect(m.box.querySelector<HTMLButtonElement>('[data-kind="sendChanges"]')!.disabled).toBe(true)
    m.dispose()
  })

  test('an action does nothing before the first geometric check, and works after it', async () => {
    const { calls, act } = recorder()
    const m = draw(permissionVM(PERMISSION_EXAMPLE_INPUT, act))
    const allow = m.box.querySelector<HTMLButtonElement>('[data-tk-key="action:allow"]')!
    const deny = m.box.querySelector<HTMLButtonElement>('[data-tk-key="action:deny"]')!
    expect(allow.getAttribute('aria-disabled')).toBe('true')
    expect(allow.getAttribute('data-tk-state')).toBe('checking')
    allow.click()
    deny.click()
    expect(calls).toEqual([])
    await tick()
    expect(m.host.armed).toBe(true)
    expect(allow.hasAttribute('aria-disabled')).toBe(false)
    expect(allow.hasAttribute('data-tk-state')).toBe(false)
    allow.click()
    deny.click()
    expect(calls).toEqual(['answer allow', 'answer deny'])
    m.dispose()
  })

  test('a covered action is never armed', async () => {
    const geo = columnGeometry()
    geo.cover = document.createElement('div')
    const { calls, act } = recorder()
    const m = draw(permissionVM(PERMISSION_EXAMPLE_INPUT, act), geo)
    await tick()
    expect(m.host.armed).toBe(false)
    m.box.querySelector<HTMLButtonElement>('[data-tk-key="action:allow"]')!.click()
    expect(calls).toEqual([])
    m.dispose()
  })

  test('the verb and the detail are checked too: words too small to read keep the card unarmed', async () => {
    const base = columnGeometry()
    const tiny = (el: Element) => ['verb', 'detail'].includes(el.getAttribute('data-tk-key') ?? '')
    const geo = columnGeometry({ style: (el) => ({ ...base.style(el), fontSize: tiny(el) ? '8px' : '13px' }) })
    const { calls, act } = recorder()
    const m = draw(permissionVM(PERMISSION_EXAMPLE_INPUT, act), geo)
    await tick()
    expect(m.host.armed).toBe(false)
    m.box.querySelector<HTMLButtonElement>('[data-tk-key="action:allow"]')!.click()
    expect(calls).toEqual([])
    m.dispose()
  })

  test('something drawn over the detail, with Allow left clear, keeps the card unarmed (found in the app)', async () => {
    const cover = document.createElement('div')
    const base = columnGeometry()
    const geo = columnGeometry({
      hit: (x, y) => {
        const at = base.hit(x, y)
        return at?.getAttribute('data-tk-key') === 'detail' ? cover : at
      },
      rect: base.rect,
    })
    const { calls, act } = recorder()
    const m = draw(permissionVM(PERMISSION_EXAMPLE_INPUT, act), geo)
    await tick()
    expect(m.host.armed).toBe(false)
    m.box.querySelector<HTMLButtonElement>('[data-tk-key="action:allow"]')!.click()
    expect(calls).toEqual([])
    m.dispose()
  })

  test('a detail keeps its line breaks and still matches what Tinkr wrote', () => {
    const vm = permissionVM({ ...PERMISSION_EXAMPLE_INPUT, detail: 'one\n  two\nthree' }, recorder().act)
    const m = draw(vm, columnGeometry())
    expect(m.box.querySelector('[data-tk-key="detail"]')!.textContent).toBe('one\n  two\nthree')
    expect(m.host.fallback).toBeNull()
    m.dispose()
  })

  test('patches through every fixture keep conforming, and keep the buttons that stay', async () => {
    const { act } = recorder()
    const first = permissionVM(PERMISSION_EXAMPLE_INPUT, act)
    const m = draw(first)
    await tick()
    const allow = m.box.querySelector('[data-tk-key="action:allow"]')
    let prev = first
    const patch = async (input: (typeof PERMISSION_FIXTURES_INPUT)[number]) => {
      prev = permissionVM(input, act, prev)
      m.set(prev)
      await tick()
      expect(m.host.fallback).toBeNull()
      expect(m.host.check()).toEqual([])
    }
    // The four request cards share Allow: its button is kept.
    for (const input of PERMISSION_FIXTURES_INPUT.slice(0, 4)) await patch(input)
    expect(m.box.querySelector('[data-tk-key="action:allow"]')).toBe(allow!)
    expect(m.host.armed).toBe(true)
    // Plans and chat starts have other answers.
    for (const input of [...PERMISSION_FIXTURES_INPUT.slice(4), PERMISSION_EXAMPLE_INPUT]) await patch(input)
    expect(m.host.armed).toBe(true)
    m.dispose()
  })

  test('a patch that changes the words (the fold) is written, and the buttons stay armed', async () => {
    const { act } = recorder()
    const first = permissionVM(PERMISSION_FIXTURES_INPUT[0]!, act)
    const m = draw(first)
    await tick()
    m.set(permissionVM(PERMISSION_FIXTURES_INPUT[1]!, act, first))
    await tick()
    expect(m.box.querySelector('button.more')!.textContent).toBe('Show less')
    expect(m.box.querySelector('button.more')!.getAttribute('aria-expanded')).toBe('true')
    expect(m.host.armed).toBe(true)
    m.dispose()
  })
})
