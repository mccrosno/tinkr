// Skin templates and skin CSS, without a page: what the parser lets in, what the compiler
// checks against a contract, and how a skin's CSS is scoped (docs/design/skins-3.1.0.md §2.1).

import { describe, expect, test } from 'bun:test'
import { scopeSkinCss } from '../src/kit/skin/css'
import { compileTemplate } from '../src/kit/skin/template/compile'
import { MAX_STATIC_TEXT, MAX_TEMPLATE_CHARS, MAX_TEMPLATE_DEPTH, MAX_TEMPLATE_ELEMENTS, parseTemplate, TemplateError } from '../src/kit/skin/template/parse'
import { readRemote } from '../src/theme/remote'
import { segmentedContract } from '../src/kit/skin/targets/segmentedContract'
import { stopContract } from '../src/kit/skin/targets/stop'
import { titleBarContract } from '../src/kit/skin/targets/titlebar'

const RING = `<div class="r" tk-bind="root">
  <button tk-for="opt in options" tk-bind="opt.button">{{ opt.label }}</button>
</div>`
const ok = (t: string, base = false) => compileTemplate(t, segmentedContract, { file: 't.html', base })
const refused = (t: string, base = false) => {
  try {
    ok(t, base)
  } catch (e) {
    expect(e).toBeInstanceOf(TemplateError)
    return (e as Error).message
  }
  throw new Error('compiled, but should have been refused')
}
/** A ring with something extra inside the root. */
const withInside = (inner: string) => `<div tk-bind="root">${inner}<button tk-for="opt in options" tk-bind="opt.button"></button></div>`

describe('elements', () => {
  test('layout, text, svg and Tinkr\'s elements are allowed', () => {
    expect(() => ok(withInside('<header><nav><section><ul><li><p><strong>a</strong><em>b</em><small>c</small><kbd>d</kbd></p></li></ul></section></nav></header><hr><footer><span></span></footer>'))).not.toThrow()
    expect(() => ok(withInside('<svg viewBox="0 0 10 10"><g><path d="M0 0L10 10" stroke="var(--tk-accent)"/><circle cx="5" cy="5" r="2"/><text x="1" y="9">x</text></g></svg>'))).not.toThrow()
  })
  test.each(['a', 'img', 'input', 'script', 'style', 'iframe', 'form', 'label', 'template', 'slot', 'foreignObject', 'use', 'image', 'marker', 'object', 'video'])('<%s> is refused', (tag) => {
    expect(refused(withInside(`<${tag}></${tag}>`))).toContain(`<${tag}> isn't allowed in a skin template`)
  })
  test('unknown elements are refused with the list of known ones', () => {
    expect(refused(withInside('<blink></blink>'))).toContain("<blink> isn't an element skin templates know")
  })
  test('a <button> is only for bundles, and can\'t hold another', () => {
    expect(refused(withInside('<button></button>'))).toContain('give it tk-bind')
    expect(refused('<div tk-bind="root"><button tk-for="opt in options" tk-bind="opt.button"><button tk-bind="root"></button></button></div>')).toContain('`root` isn\'t something to press')
  })
})

describe('attributes', () => {
  test('class, data-*, aria-hidden, role=presentation, custom properties and svg drawing are allowed', () => {
    expect(() => ok(withInside('<span class="a b-c _d" data-shape="moon" aria-hidden="true" role="presentation" style="--r: 12px; --c: #fff; --t: var(--tk-accent); --a: 45deg"></span>'))).not.toThrow()
  })
  test.each([
    ['id="x"', 'can\'t write "id"'],
    ['title="Allow"', 'can\'t write "title"'],
    ['tabindex="0"', 'can\'t write "tabindex"'],
    ['aria-label="Allow"', 'can\'t write "aria-label"'],
    ['aria-checked="true"', 'can\'t write "aria-checked"'],
    ['role="button"', 'role may only be "presentation" or "none"'],
    ['onclick="x()"', 'can\'t have handlers'],
    ['href="https://evil.example"', 'can\'t write "href"'],
    ['src="x.png"', 'can\'t write "src"'],
    ['disabled', 'can\'t write "disabled"'],
    ['data-tk-key="option:a"', 'data-tk-* attributes come from bundles'],
    ['data-x="a:b"', 'has a ":" or "("'],
    ['aria-hidden="false"', 'aria-hidden may only be "true"'],
    ['style="color: red"', 'style may only set custom properties'],
    ['style="--x: url(https://evil.example/a.png)"', "isn't a value a template's style may give --x"],
    ['style="--x: \\75 rl(https://evil.example)"', "isn't a value"],
    ['style="--x: image-set(\'a.png\' 1x)"', "isn't a value"],
    ['style="--x: expression(alert(1))"', "isn't a value"],
    ['class="a b c d e f g h i"', 'more than 8 classes'],
    ['class="bad.name"', "isn't a class name"],
    ['tk-attr:title="opt.label"', 'tk-attr can only set data-*'],
    ['tk-style:color="count"', 'tk-style can only set custom properties'],
    ['tk-on="x"', 'isn\'t a template directive'],
  ])('%s is refused', (attr, why) => {
    expect(refused(withInside(`<span ${attr}></span>`))).toContain(why)
  })
  test('svg attributes are checked by kind, and can\'t point elsewhere', () => {
    expect(refused(withInside('<svg><path d="javascript:alert(1)"/></svg>'))).toContain('"d" isn\'t allowed')
    expect(refused(withInside('<svg><rect fill="url(#x)"/></svg>'))).toContain('"fill" isn\'t allowed')
    expect(refused(withInside('<svg><rect clip-path="url(#x)"/></svg>'))).toContain('"clip-path" isn\'t allowed')
    expect(refused(withInside('<svg><use href="#x"/></svg>'))).toContain('<use> isn\'t allowed')
  })
  test('entities are decoded once, and can\'t sneak markup in', () => {
    const t = ok(withInside('<span>&lt;img src=x&gt; &amp; &#65;</span>'))
    const span = (t.nodes[0] as unknown as { children: { kind: string; children?: { parts: string[] }[] }[] }).children[0]!
    expect(span.children![0]!.parts.join('')).toBe('<img src=x> & A')
  })
})

describe('grammar errors say where', () => {
  test.each([
    ['<div tk-bind="root"', 'The <div> tag is never closed (t.html 1:1)'],
    ['<div tk-bind="root"><span></div>', '</div> doesn\'t match the tag that is open (<span>) (t.html 1:27)'],
    ['<div tk-bind="root">{{ count </div>', 'A "{{" is never closed with "}}" (t.html 1:21)'],
    ['<div tk-bind="root">\n  {{ count + 1 }}</div>', 'The binding "count + 1" isn\'t a path: write dotted names, like opt.label (t.html 2:5)'],
    ['<div tk-bind="root" tk-if="count >> 2"></div>', 'isn\'t a value a condition can compare with'],
    ['<div tk-bind="root" tk-for="options"></div>', 'tk-for is written "item in path"'],
    ['<div tk-bind="root"><span tk-else></span></div>', 'tk-else has to come right after an element with tk-if'],
    ['<div tk-bind="root"><span tk-for="o in options" tk-if="o.selected"></span></div>', 'tk-for and tk-if (or tk-else) can\'t be on one element'],
    ['<!DOCTYPE html><div></div>', 'A doctype, CDATA'],
    ['<div tk-bind="root" class=x></div>', 'needs quotes'],
  ])('%s', (source, message) => {
    expect(refused(source)).toContain(message)
  })
})

describe('limits', () => {
  test('size, elements, depth and static text', () => {
    expect(() => parseTemplate('x'.repeat(MAX_TEMPLATE_CHARS + 1))).toThrow('longer than')
    expect(() => parseTemplate('<span></span>'.repeat(MAX_TEMPLATE_ELEMENTS + 1))).toThrow('more than 400 elements')
    expect(() => parseTemplate('<div>'.repeat(MAX_TEMPLATE_DEPTH + 1) + '</div>'.repeat(MAX_TEMPLATE_DEPTH + 1))).toThrow('nests deeper than 32')
    expect(() => parseTemplate(`<p>${'a'.repeat(MAX_STATIC_TEXT + 1)}</p>`)).toThrow('more than 200 characters of its own text')
  })
})

describe('checked against the contract', () => {
  test('Orrery\'s ring compiles: every path exists, bundles on buttons, tk-base allowed with base', () => {
    const t = ok(`<tk-base tk-if="count > 8"></tk-base>
<div tk-else class="orr-ring" tk-bind="root" tk-style:--n="count" tk-attr:data-size="size">
  <button tk-for="opt in options" tk-bind="opt.button" tk-style:--i="$index"><tk-icon tk-if="opt.showIcon" tk-bind="opt.icon"></tk-icon></button>
</div>`, true)
    expect(t.usesBase).toBe(true)
  })
  test('unknown paths, wrong kinds and lists read without tk-for', () => {
    expect(refused(withInside('{{ nope }}'))).toContain("`nope` isn't in tk-segmented@1's view-model. It has: root, size")
    expect(refused(withInside('{{ root }}'))).toContain('`root` is a bundle: {{ }} shows words or numbers')
    expect(refused(withInside('<span tk-bind="count"></span>'))).toContain('tk-bind on <span> places a bundle, and `count` is a number. Show it with {{ count }} or <tk-text>.')
    expect(refused(withInside('{{ options.label }}'))).toContain('`options` is a list: repeat it with tk-for')
    expect(refused(withInside('<tk-icon tk-bind="size"></tk-icon>'))).toContain("<tk-icon> draws an icon, and `size` is one of 's', 'm'")
    expect(refused(withInside('<span tk-style:--x="disabled"></span>'))).toContain('tk-style:--x takes a number or one of a fixed set of words')
    expect(refused(withInside('<span tk-if="size == \'xl\'"></span>'))).toContain("can't be compared with 'xl'")
    expect(refused(withInside('<span tk-if="size > 2"></span>'))).toContain("can't be compared with 2")
    expect(refused(withInside('{{ $index }}'))).toContain('$index only means something inside tk-for')
  })
  test('every required bundle placed once; a list repeated', () => {
    expect(refused('<div tk-bind="root"></div>')).toContain('`options` has to be repeated with tk-for, and each item\'s `button` placed with tk-bind')
    expect(refused('<div><button tk-for="opt in options" tk-bind="opt.button"></button></div>')).toContain('`root` has to be placed')
    expect(refused('<div tk-bind="root"><span tk-bind="root"></span><button tk-for="opt in options" tk-bind="opt.button"></button></div>')).toContain('`root` is placed more than once')
    expect(refused('<div tk-bind="root"><button tk-for="opt in options" tk-bind="opt.button"><span tk-bind="root"></span></button></div>')).toContain('placed more than once')
    expect(refused('<div tk-if="count > 0" tk-bind="root"></div><button tk-for="opt in options" tk-bind="opt.button"></button>')).toContain('`root` is only placed under a tk-if')
    // tk-if / tk-else that place it either way are fine.
    expect(() => ok('<div tk-if="count > 0" tk-bind="root"><button tk-for="opt in options" tk-bind="opt.button"></button></div><div tk-else tk-bind="root"><button tk-for="opt in options" tk-bind="opt.button"></button></div>')).not.toThrow()
  })
  test('tk-base needs base: true', () => {
    expect(refused('<tk-base></tk-base>')).toContain('<tk-base> needs the skin to say "base": true')
  })
  test('a field that can be null is read only inside a tk-if that checks it', () => {
    const bar = (inner: string) => () => compileTemplate(TITLEBAR_MIN(inner), titleBarContract, { file: 'h.html' })
    expect(bar('{{ branch.name }}')).toThrow('`branch` can be null: read `branch.name` inside tk-if="branch"')
    expect(bar('<span tk-if="branch">{{ branch.name }}</span>')).not.toThrow()
    expect(bar('<span tk-if="!branch"></span><span tk-else>{{ branch.name }}</span>')).not.toThrow()
  })
  test('ports are known, placed once, never under tk-if or tk-for, and required ones are there', () => {
    const t = (inner: string, ports = true) => () => compileTemplate(TITLEBAR_MIN(inner, ports), titleBarContract, { file: 'h.html' })
    expect(t('<tk-port name="moon"></tk-port>')).toThrow('has no port "moon"')
    expect(t('<tk-port name="run"></tk-port>')).toThrow('The port "run" is placed more than once')
    expect(t('', false)).toThrow('needs the port "logoMark"')
    expect(() => compileTemplate(TITLEBAR_MIN('', false).replace('<tk-port name="run"></tk-port>', '<div tk-if="branch"><tk-port name="run"></tk-port></div>'), titleBarContract)).toThrow()
  })
  test('a skin for another contract major is refused', () => {
    expect(() => compileTemplate(RING, segmentedContract, { contract: '2' })).toThrow('written for tk-segmented@2')
  })
})

/** A title bar template with every required bundle and port, plus `inner`. */
function TITLEBAR_MIN(inner: string, ports = true) {
  const p = ports ? '<tk-port name="logoMark"></tk-port><tk-port name="collapsedRail"></tk-port><tk-port name="run"></tk-port><tk-port name="actions"></tk-port><tk-port name="layout"></tk-port><tk-port name="end"></tk-port>' : '<tk-port name="run"></tk-port>'
  return `<header tk-bind="root"><div tk-bind="drag"></div>
<button tk-bind="logo.button"></button><button tk-bind="railToggle.button"></button><button tk-bind="folder.button"></button><button tk-bind="search.button"></button>
<div tk-if="window"><button tk-bind="window.minimize"></button><button tk-bind="window.maximize"></button><button tk-bind="window.close"></button></div>
<button tk-if="branch" tk-bind="branch.button"></button>
${p}${inner}</header>`
}

describe('protected templates', () => {
  test('no words of their own, no tk-base, actions hold only icons', () => {
    expect(() => compileTemplate('<button tk-bind="stop"><tk-icon tk-bind="icon"></tk-icon></button>', stopContract)).not.toThrow()
    expect(() => compileTemplate('<div><span>Allow</span><button tk-bind="stop"></button></div>', stopContract)).toThrow('has no words of its own')
    expect(() => compileTemplate('<button tk-bind="stop">{{ quiet }}</button>', stopContract)).toThrow()
    expect(() => compileTemplate('<tk-base></tk-base>', stopContract, { base: true })).toThrow('no <tk-base>')
    expect(() => compileTemplate('<svg><title>Allow</title></svg><button tk-bind="stop"></button>', stopContract)).toThrow('has no words of its own')
  })
})

describe('skin CSS', () => {
  const none = readRemote(undefined).hosts
  test('every selector is scoped with :where() and put in @layer tinkr-skins', () => {
    const out = scopeSkinCss('.a, .b > .c:hover { color: red }\n@media (min-width: 10px) { .d { color: blue } }\n@keyframes spin { from { rotate: 0 } to { rotate: 1turn } }', 'orrery.ring', none)
    expect(out).toContain('@layer tinkr, tinkr-components, tinkr-skins;')
    expect(out).toContain('@layer tinkr-skins {')
    expect(out).toContain(':where(.tk-skin-orrery-ring) .a, :where(.tk-skin-orrery-ring) .b > .c:hover { color: red }')
    expect(out).toContain('@media (min-width: 10px) {\n:where(.tk-skin-orrery-ring) .d { color: blue }')
    expect(out).toContain('@keyframes spin { from { rotate: 0 } to { rotate: 1turn } }')
  })
  test('with a target, the scope is the id and the target together, so every target\'s "default" stays its own', () => {
    const rail = scopeSkinCss('.card { color: red }', 'default', none, 'view:rail')
    const card = scopeSkinCss('.card { color: blue }', 'default', none, 'view:permission')
    expect(rail).toContain(':where(.tk-skin-default.tk-skin-for-view-rail) .card { color: red }')
    expect(card).toContain(':where(.tk-skin-default.tk-skin-for-view-permission) .card { color: blue }')
  })
  test('a skin can\'t reach outside itself, import, or load from unlisted hosts', () => {
    expect(() => scopeSkinCss(':root { --tk-accent: red }', 'x', none)).toThrow('reaches outside the skin')
    expect(() => scopeSkinCss('body .a { color: red }', 'x', none)).toThrow('reaches outside the skin')
    expect(() => scopeSkinCss('@import url(x.css);', 'x', none)).toThrow("can't @import")
    expect(() => scopeSkinCss('.a { background: url(https://evil.example/a.png) }', 'x', none)).toThrow('evil.example')
    expect(() => scopeSkinCss('.a { background: \\75 rl(https://evil.example/a.png) }', 'x', none)).toThrow('evil.example')
    expect(() => scopeSkinCss('.a { background: url(./moon.png) }', 'x', none)).not.toThrow()
    expect(() => scopeSkinCss('.a { background: url(https://fonts.example/a.png) }', 'x', readRemote(['fonts.example']).hosts)).not.toThrow()
  })
})
