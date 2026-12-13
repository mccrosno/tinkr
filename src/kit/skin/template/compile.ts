// Skin templates, step two: a parsed template checked against its target's contract, and
// turned into the instructions the renderer follows (../render.ts). Everything that can be
// known before anything is drawn is decided here, with the line and column:
//
//  - every path exists in the VM, and is bound to something it can be (a bundle to tk-bind,
//    an icon to <tk-icon>, words to {{ }} or <tk-text>, a number or choice to tk-style);
//  - a field that can be null is only read inside a tk-if that checks it;
//  - every required bundle is placed exactly once, on the element it needs (a <button>…);
//  - every required port is placed once, outside any tk-if or tk-for (ports never move on a patch);
//  - protected templates (permission cards, Stop) have no words of their own, and their action
//    buttons hold only icons, because Tinkr writes each action's word.
//
// What can't be known here (a list that's empty, a tk-base drawing the default) is checked when
// the skin renders (../conformance.ts). No DOM.

import { major, type Contract, type ObjectShape, type Shape } from '../contract'
import { parseTemplate, TemplateError, type CompareOp, type Cond, type Literal, type PathExpr, type Pos, type TElement, type TNode } from './parse'

/** Where a value comes from: the VM (frame -1) or a tk-for's item (frame = loop depth), then fields. */
export interface Ref {
  readonly frame: number
  readonly special: 'index' | 'count' | null
  readonly segs: readonly string[]
}

export interface CCond {
  readonly ref: Ref
  readonly not: boolean
  readonly op: CompareOp | null
  readonly value: Literal
}

export interface CElement {
  readonly kind: 'element'
  readonly tag: string
  readonly svg: boolean
  readonly classes: readonly string[]
  /** Static attributes, already checked: data-*, aria-hidden, role, svg drawing, style (custom properties). */
  readonly attrs: readonly (readonly [string, string])[]
  /** A bundle (HTML elements), an icon (tk-icon) or words (tk-text). */
  readonly bind: Ref | null
  /** The bundle's shape is an action of a protected target. */
  readonly action: boolean
  readonly dataBinds: readonly { readonly name: string; readonly ref: Ref }[]
  readonly classBinds: readonly { readonly name: string; readonly cond: CCond }[]
  readonly styles: readonly { readonly name: string; readonly ref: Ref }[]
  /** tk-port's name. */
  readonly port: string | null
  readonly children: readonly CNode[]
  /** Nothing in it changes: built once and cloned. */
  readonly fixed: boolean
}

export interface CText {
  readonly kind: 'text'
  readonly parts: readonly (string | Ref)[]
}

/** tk-if, and its tk-else when there is one (`cond` null). */
export interface CIf {
  readonly kind: 'if'
  readonly branches: readonly { readonly cond: CCond | null; readonly node: CElement }[]
}

export interface CFor {
  readonly kind: 'for'
  readonly list: Ref
  readonly body: CElement
  /** The body reads something besides its item, $index and $count: it can't be skipped when its item kept its identity. */
  readonly outer: boolean
}

export type CNode = CElement | CText | CIf | CFor

export interface CompiledTemplate {
  readonly target: string
  readonly contract: string
  readonly nodes: readonly CNode[]
  /** It draws the default skin somewhere (<tk-base>). */
  readonly usesBase: boolean
  readonly ports: readonly string[]
  readonly elements: number
}

export interface CompileOptions {
  /** Names the template in errors ("ring.html"). */
  file?: string
  /** The skin declared `base: true`, so it may use <tk-base>. */
  base?: boolean
  /** The contract major the skin was written for. */
  contract?: string
}

interface Count {
  min: number
  max: number
}
type Counts = Map<string, Count>

interface Var {
  name: string
  shape: ObjectShape
  canonical: string
  frame: number
}

interface Scope {
  vars: Var[]
  /** Canonical paths of nullable fields a surrounding tk-if made sure aren't null. */
  guards: Set<string>
  inLoop: boolean
  inCond: boolean
  inButton: boolean
  /** Frames read by the current tk-for's body (to decide `outer`). */
  reads: Set<number> | null
}

const HTML_TEXT_TAGS = new Set(['div', 'span', 'p', 'header', 'footer', 'nav', 'section', 'article', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'ul', 'ol', 'li', 'strong', 'em', 'small', 'kbd', 'button'])
const FOCUSABLE_TAGS = new Set(['button', 'div', 'span', 'li'])
const describe = (shape: Shape) => (shape.kind === 'enum' ? `one of ${shape.values.map((v) => `'${v}'`).join(', ')}` : shape.kind === 'object' ? 'an object' : shape.kind === 'list' ? 'a list' : shape.kind === 'icon' ? 'an icon' : `a ${shape.kind}`)

/** Parse and compile, or throw a TemplateError. */
export function compileTemplate(source: string, contract: Contract, options: CompileOptions = {}): CompiledTemplate {
  const file = options.file ?? 'template'
  const label = `${contract.target}@${contract.version}`
  if (options.contract !== undefined && major(options.contract) !== major(contract.version)) {
    throw new TemplateError(`The skin is written for ${contract.target}@${options.contract}, but Tinkr's is ${label}`, null, file)
  }
  const parsed = parseTemplate(source, file)
  const isProtected = !!contract.protected
  const knownPorts = new Set([...(contract.ports ?? []), ...(contract.optionalPorts ?? [])])
  let usesBase = false
  const fail = (reason: string, pos: Pos | null): never => {
    throw new TemplateError(reason, pos, file)
  }

  // ---- paths ---------------------------------------------------------------------

  function resolve(p: PathExpr, scope: Scope): { ref: Ref; shape: Shape; canonical: string } {
    const [first, ...rest] = p.segs as [string, ...string[]]
    let shape: Shape
    let canonical: string
    let frame: number
    let special: Ref['special'] = null
    if (first === '$index' || first === '$count') {
      if (!scope.inLoop) fail(`${first} only means something inside tk-for`, p.pos)
      frame = scope.vars[scope.vars.length - 1]!.frame
      scope.reads?.add(frame)
      return { ref: { frame, special: first === '$index' ? 'index' : 'count', segs: [] }, shape: { kind: 'number' }, canonical: first }
    }
    const loop = [...scope.vars].reverse().find((v) => v.name === first)
    if (loop) {
      shape = loop.shape
      canonical = loop.canonical
      frame = loop.frame
    } else {
      const field = contract.vm.fields[first]
      if (!field) fail(`\`${first}\` isn't in ${label}'s view-model. It has: ${Object.keys(contract.vm.fields).join(', ')}`, p.pos)
      shape = field!
      canonical = first
      frame = -1
      if (shape.kind === 'object' && shape.nullable && rest.length && !scope.guards.has(canonical)) {
        fail(`\`${canonical}\` can be null: read \`${p.text}\` inside tk-if="${canonical}"`, p.pos)
      }
    }
    scope.reads?.add(frame)
    for (const seg of rest) {
      if (shape.kind === 'list') fail(`\`${canonical}\` is a list: repeat it with tk-for="item in ${canonical}"`, p.pos)
      if (shape.kind !== 'object') fail(`\`${canonical}\` is ${describe(shape)}, so \`${p.text}\` means nothing`, p.pos)
      const obj = shape as ObjectShape
      const next = obj.fields[seg]
      if (!next) fail(`\`${p.text}\` isn't in ${label}'s view-model: \`${canonical}\` has ${Object.keys(obj.fields).join(', ')}`, p.pos)
      canonical = `${canonical}.${seg}`
      shape = next!
      if (shape.kind === 'object' && shape.nullable && seg !== rest[rest.length - 1] && !scope.guards.has(canonical)) {
        fail(`\`${canonical}\` can be null: read \`${p.text}\` inside tk-if="${canonical}"`, p.pos)
      }
    }
    return { ref: { frame, special, segs: frame === -1 ? p.segs : rest }, shape, canonical }
  }

  function condition(c: Cond, scope: Scope): { cond: CCond; canonical: string; shape: Shape } {
    const { ref, shape, canonical } = resolve(c.path, scope)
    if (c.op) {
      const v = c.value
      const nullable = 'nullable' in shape && shape.nullable
      const ok =
        (v === null && (nullable || shape.kind === 'object')) ||
        (typeof v === 'number' && shape.kind === 'number') ||
        (typeof v === 'boolean' && shape.kind === 'boolean') ||
        (typeof v === 'string' && (shape.kind === 'string' || (shape.kind === 'enum' && shape.values.includes(v))))
      if (!ok) fail(`tk-if "${c.text}": \`${canonical}\` is ${describe(shape)}${nullable ? ' or null' : ''}, so it can't be compared with ${v === null ? 'null' : typeof v === 'string' ? `'${v}'` : String(v)}`, c.path.pos)
      if ((c.op !== '==' && c.op !== '!=') && typeof v !== 'number') fail(`tk-if "${c.text}": < and > compare numbers`, c.path.pos)
    } else if (shape.kind === 'bundle') {
      fail(`tk-if "${c.text}": \`${canonical}\` is a bundle, which is always there`, c.path.pos)
    }
    return { cond: { ref, not: c.not, op: c.op, value: c.value }, canonical, shape }
  }

  /** A nullable field the branch makes sure is there: tk-if="x", "x != null", or the tk-else of "!x" / "x == null". */
  function guarded(c: Cond, canonical: string, shape: Shape, branch: 'if' | 'else'): string | null {
    if (!('nullable' in shape) || !shape.nullable) return null
    const present = (!c.op && !c.not) || (c.op === '!=' && c.value === null)
    const absent = (!c.op && c.not) || (c.op === '==' && c.value === null)
    return (branch === 'if' && present) || (branch === 'else' && absent) ? canonical : null
  }

  // ---- counting placements -------------------------------------------------------

  const add = (into: Counts, from: Counts) => {
    for (const [k, c] of from) {
      const was = into.get(k)
      into.set(k, was ? { min: was.min + c.min, max: was.max + c.max } : { ...c })
    }
  }

  // ---- nodes ---------------------------------------------------------------------

  function nodes(list: readonly TNode[], scope: Scope): { out: CNode[]; counts: Counts } {
    const out: CNode[] = []
    const counts: Counts = new Map()
    for (let i = 0; i < list.length; i++) {
      const n = list[i]!
      if (n.kind === 'text') {
        out.push(text(n.parts, n.pos, scope))
        continue
      }
      if (n.otherwise) fail('tk-else has to come right after an element with tk-if', n.pos)
      if (n.each) {
        const made = loop(n, scope)
        out.push(made.node)
        add(counts, made.counts)
        continue
      }
      if (n.cond) {
        const next = list[i + 1]
        const otherwise = next && next.kind === 'element' && next.otherwise ? next : null
        if (otherwise) i++
        const made = branch(n, otherwise, scope)
        out.push(made.node)
        add(counts, made.counts)
        continue
      }
      const made = element(n, scope)
      out.push(made.node)
      add(counts, made.counts)
    }
    return { out, counts }
  }

  function text(parts: readonly (string | PathExpr)[], pos: Pos, scope: Scope): CText {
    const out: (string | Ref)[] = []
    for (const part of parts) {
      if (typeof part === 'string') {
        if (isProtected && part.trim()) fail(`A protected template (${contract.target}) has no words of its own: every word comes from the view-model`, pos)
        out.push(part)
        continue
      }
      const { ref, shape, canonical } = resolve(part, scope)
      if (shape.kind !== 'string' && shape.kind !== 'number' && shape.kind !== 'enum') fail(`\`${canonical}\` is ${describe(shape)}: {{ }} shows words or numbers`, part.pos)
      out.push(ref)
    }
    return { kind: 'text', parts: out }
  }

  function branch(yes: TElement, no: TElement | null, scope: Scope): { node: CIf; counts: Counts } {
    const c = condition(yes.cond!, scope)
    const inner = { ...scope, inCond: true }
    const guardYes = guarded(yes.cond!, c.canonical, c.shape, 'if')
    const guardNo = guarded(yes.cond!, c.canonical, c.shape, 'else')
    const a = element(yes, { ...inner, guards: guardYes ? new Set([...scope.guards, guardYes]) : scope.guards })
    const b = no ? element(no, { ...inner, guards: guardNo ? new Set([...scope.guards, guardNo]) : scope.guards }) : null
    const counts: Counts = new Map()
    const keys = new Set([...a.counts.keys(), ...(b?.counts.keys() ?? [])])
    for (const k of keys) {
      const ca = a.counts.get(k) ?? { min: 0, max: 0 }
      const cb = b?.counts.get(k) ?? { min: 0, max: 0 }
      // A bundle under a field the branch checks is there whenever that field is.
      const underYes = guardYes !== null && k.startsWith(`${guardYes}.`)
      const underNo = guardNo !== null && k.startsWith(`${guardNo}.`)
      const min = underYes ? ca.min : underNo ? cb.min : Math.min(ca.min, cb.min)
      counts.set(k, { min, max: Math.max(ca.max, cb.max) })
    }
    const branches: { cond: CCond | null; node: CElement }[] = [{ cond: c.cond, node: a.node }]
    if (b) branches.push({ cond: null, node: b.node })
    return { node: { kind: 'if', branches }, counts }
  }

  function loop(n: TElement, scope: Scope): { node: CFor; counts: Counts } {
    const { item, path } = n.each!
    if (contract.vm.fields[item] || scope.vars.some((v) => v.name === item)) fail(`tk-for's name "${item}" is already a name here: pick another`, n.pos)
    const { ref, shape, canonical } = resolve(path, scope)
    if (shape.kind !== 'list') fail(`tk-for repeats a list, and \`${canonical}\` is ${describe(shape)}`, path.pos)
    const listShape = shape as Extract<Shape, { kind: 'list' }>
    const frame = scope.vars.length
    const reads = new Set<number>()
    const inner: Scope = { ...scope, vars: [...scope.vars, { name: item, shape: listShape.of, canonical: `${canonical}[]`, frame }], inLoop: true, reads }
    const made = element(n, inner)
    // What the parent loop's body reads includes what this one reads outside itself.
    if (scope.reads) for (const f of reads) if (f !== frame) scope.reads.add(f)
    const counts: Counts = new Map()
    for (const [k, c] of made.counts) {
      // Its own items' bundles are placed once per item; anything else would be placed once per item too.
      counts.set(k, k.startsWith(`${canonical}[]`) ? c : { min: 0, max: c.max ? Infinity : 0 })
    }
    return { node: { kind: 'for', list: ref, body: made.node, outer: [...reads].some((f) => f !== frame) }, counts }
  }

  function element(n: TElement, scope: Scope): { node: CElement; counts: Counts } {
    const counts: Counts = new Map()
    const once = (key: string) => counts.set(key, { min: 1, max: 1 })
    let bind: Ref | null = null
    let action = false

    if (n.tag === 'tk-port') {
      const name = n.name!
      if (!knownPorts.has(name)) fail(`${label} has no port "${name}". Its ports are ${[...knownPorts].join(', ') || 'none'}`, n.pos)
      if (scope.inLoop || scope.inCond) fail(`<tk-port name="${name}"> can't be inside tk-if, tk-else or tk-for: ports are placed once and never move`, n.pos)
      once(`port:${name}`)
    } else if (n.tag === 'tk-base') {
      if (isProtected) fail(`A protected template (${contract.target}) draws all of it or none: no <tk-base>`, n.pos)
      if (!options.base) fail('<tk-base> needs the skin to say "base": true', n.pos)
      if (scope.inLoop) fail('<tk-base> can\'t be inside tk-for', n.pos)
      usesBase = true
      counts.set('base', { min: 1, max: 1 })
    } else if (n.tag === 'tk-icon') {
      const r = resolve(n.bind!, scope)
      if (r.shape.kind !== 'icon') fail(`<tk-icon> draws an icon, and \`${r.canonical}\` is ${describe(r.shape)}`, n.bind!.pos)
      bind = r.ref
    } else if (n.tag === 'tk-text') {
      const r = resolve(n.bind!, scope)
      if (r.shape.kind !== 'string' && r.shape.kind !== 'number' && r.shape.kind !== 'enum') fail(`<tk-text> shows words, and \`${r.canonical}\` is ${describe(r.shape)}`, n.bind!.pos)
      bind = r.ref
    } else if (n.bind) {
      const r = resolve(n.bind, scope)
      if (r.shape.kind !== 'bundle') {
        const hint = r.shape.kind === 'icon' ? ' Draw it with <tk-icon>.' : r.shape.kind === 'string' || r.shape.kind === 'number' ? ` Show it with {{ ${n.bind.text} }} or <tk-text>.` : ''
        fail(`tk-bind on <${n.tag}> places a bundle, and \`${r.canonical}\` is ${describe(r.shape)}.${hint}`, n.bind.pos)
      }
      const needs = (r.shape as Extract<Shape, { kind: 'bundle' }>).needs
      const tag = n.tag
      if (needs === 'button' && tag !== 'button') fail(`\`${n.bind.text}\` needs a \`<button>\`, found \`<${tag}>\``, n.pos)
      if (needs === 'focusable' && !FOCUSABLE_TAGS.has(tag)) fail(`\`${n.bind.text}\` needs a <button>, or a <div>, <span> or <li> it can make focusable; found <${tag}>`, n.pos)
      if ((needs === 'region' || needs === 'any') && !HTML_TEXT_TAGS.has(tag) && tag !== 'hr') fail(`\`${n.bind.text}\` goes on an HTML element, not <${tag}>`, n.pos)
      if (tag === 'button' && needs !== 'button' && needs !== 'focusable') fail(`\`${n.bind.text}\` isn't something to press, so it can't be a <button>`, n.pos)
      action = !!(r.shape as Extract<Shape, { kind: 'bundle' }>).action
      bind = r.ref
      once(r.canonical)
    }
    if (n.tag === 'button') {
      if (!n.bind) fail('A <button> is only for a control\'s bundles: give it tk-bind', n.pos)
      if (scope.inButton) fail('A <button> can\'t be inside another <button>', n.pos)
    }
    if (action) {
      for (const child of n.children) {
        const blank = child.kind === 'text' && child.parts.every((p) => typeof p === 'string' && !p.trim())
        if (!blank && !(child.kind === 'element' && child.tag === 'tk-icon')) fail(`\`${n.bind!.text}\` is an action: its <button> may hold only <tk-icon>, because Tinkr writes its word`, child.pos)
      }
    }

    const dataBinds = n.attrs.map(({ name, path }) => {
      const r = resolve(path, scope)
      if (!['string', 'number', 'enum', 'boolean'].includes(r.shape.kind)) fail(`tk-attr:${name} takes words, a number or yes/no, and \`${r.canonical}\` is ${describe(r.shape)}`, path.pos)
      return { name, ref: r.ref }
    })
    const styles = n.styles.map(({ name, path }) => {
      const r = resolve(path, scope)
      if (r.shape.kind !== 'number' && r.shape.kind !== 'enum') fail(`tk-style:${name} takes a number or one of a fixed set of words, and \`${r.canonical}\` is ${describe(r.shape)}`, path.pos)
      return { name, ref: r.ref }
    })
    const classBinds = n.classBinds.map(({ name, cond }) => ({ name, cond: condition(cond, scope).cond }))

    const inner: Scope = { ...scope, inButton: scope.inButton || n.tag === 'button' }
    const kids = nodes(n.children, inner)
    add(counts, kids.counts)

    const attrs: [string, string][] = [...n.data.map(([k, v]) => [k, v] as [string, string]), ...n.svg.map(([k, v]) => [k, v] as [string, string])]
    if (n.ariaHidden) attrs.push(['aria-hidden', 'true'])
    if (n.role) attrs.push(['role', n.role])
    if (n.vars.length) attrs.push(['style', n.vars.map(([k, v]) => `${k}: ${v}`).join('; ')])

    const dynamic = bind !== null || dataBinds.length > 0 || styles.length > 0 || classBinds.length > 0 || n.tag.startsWith('tk-')
    const fixed = !dynamic && kids.out.every((k) => k.kind === 'element' ? k.fixed : k.kind === 'text' ? k.parts.every((p) => typeof p === 'string') : false)
    const node: CElement = {
      kind: 'element',
      tag: n.tag,
      svg: SVG_TAGS.has(n.tag),
      classes: n.classes,
      attrs,
      bind,
      action,
      dataBinds,
      classBinds,
      styles,
      port: n.tag === 'tk-port' ? n.name : null,
      children: kids.out,
      fixed,
    }
    return { node, counts }
  }

  const top: Scope = { vars: [], guards: new Set(), inLoop: false, inCond: false, inButton: false, reads: null }
  const { out, counts } = nodes(parsed.nodes, top)

  // ---- what has to be placed -------------------------------------------------------

  const where = (canonical: string) => (canonical.includes('[]') ? `${canonical.replace(/\[\]/g, '')} (in tk-for)` : canonical)
  for (const [key, c] of counts) {
    if (c.max > 1) {
      if (key.startsWith('port:')) fail(`The port "${key.slice(5)}" is placed more than once`, null)
      if (key !== 'base') fail(`\`${where(key)}\` is placed more than once: a bundle goes on one element`, null)
    }
  }
  const required: string[] = []
  const walk = (shape: ObjectShape, prefix: string) => {
    for (const [name, field] of Object.entries(shape.fields)) {
      const canonical = prefix ? `${prefix}.${name}` : name
      if (field.kind === 'bundle' && field.required !== false) required.push(canonical)
      else if (field.kind === 'object') walk(field, canonical)
      else if (field.kind === 'list') walk(field.of, `${canonical}[]`)
    }
  }
  walk(contract.vm, '')
  // With <tk-base>, the default skin may place them: the renderer's check confirms it.
  if (!usesBase) {
    for (const canonical of required) {
      const c = counts.get(canonical)
      if (!c || c.max < 1) {
        const list = canonical.indexOf('[]')
        fail(list > 0 ? `\`${canonical.slice(0, list)}\` has to be repeated with tk-for, and each item's \`${canonical.slice(list + 3)}\` placed with tk-bind` : `\`${canonical}\` has to be placed: put tk-bind="${canonical}" on an element`, null)
      }
      if (c!.min < 1) fail(`\`${where(canonical)}\` is only placed under a tk-if: the control would lose it when the condition is false`, null)
    }
  }
  for (const name of contract.ports ?? []) {
    if (!counts.has(`port:${name}`) && !usesBase) fail(`${label} needs the port "${name}": put <tk-port name="${name}"></tk-port> somewhere`, null)
  }

  return { target: contract.target, contract: contract.version, nodes: out, usesBase, ports: [...counts.keys()].filter((k) => k.startsWith('port:')).map((k) => k.slice(5)), elements: parsed.elements }
}

const SVG_TAGS = new Set(['svg', 'g', 'path', 'rect', 'circle', 'ellipse', 'line', 'polyline', 'polygon', 'text', 'tspan', 'defs', 'linearGradient', 'radialGradient', 'stop', 'clipPath', 'title', 'desc'])
