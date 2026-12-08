// Clicking, typing and scrolling in the Browser panel for an agent. Mouse and keys go in as
// real input over the DevTools protocol (the user's own pointer isn't touched). The scripts
// here only find things and draw the agent's cursor. They run in the page, so the page can
// lie to them: what they return is untrusted, like everything else a page says.

/** Send one DevTools command to the page (browser.rs allows only a few). */
export type Devtools = (method: string, params: object) => Promise<unknown>

/** The most elements listed for an agent. */
export const MAX_ELEMENTS = 150
const GLIDE_MS = 350

export interface Element {
  ref: number
  kind: string
  label: string
  value?: string
}
export interface Target extends Element {
  x: number
  y: number
  password: boolean
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms))

// Shared by the scripts. A number stays with its element for as long as the page is loaded.
const HELPERS = `
  const state = (window.__tinkrAgent ||= { next: 1, byRef: new Map(), refs: new WeakMap() });
  const refOf = (el) => {
    let ref = state.refs.get(el);
    if (!ref) { ref = state.next++; state.refs.set(el, ref); state.byRef.set(ref, el); }
    return ref;
  };
  const kindOf = (el) => {
    const tag = el.tagName.toLowerCase();
    if (tag === 'input') return (el.type || 'text') + ' field';
    return { a: 'link', textarea: 'text box', select: 'dropdown', button: 'button', summary: 'button' }[tag] || el.getAttribute('role') || (el.isContentEditable ? 'text box' : tag);
  };
  // A label wrapped round its field holds the field's own words too (a dropdown's choices).
  const named = (label) => {
    if (!label) return '';
    const copy = label.cloneNode(true);
    copy.querySelectorAll('select, textarea').forEach((c) => c.remove());
    return copy.textContent.trim();
  };
  const labelOf = (el) => {
    const text = el.getAttribute('aria-label') || named(el.labels && el.labels[0]) || el.getAttribute('placeholder')
      || (el.tagName === 'SELECT' ? '' : el.innerText) || el.getAttribute('title') || el.getAttribute('name')
      || (/^(button|submit|reset)$/.test(el.type) ? el.value : '') || '';
    return String(text).replace(/\\s+/g, ' ').trim().slice(0, 80);
  };
  const describe = (el) => {
    const out = { ref: refOf(el), kind: kindOf(el), label: labelOf(el) };
    if (el.tagName === 'SELECT') out.value = Array.from(el.options).slice(0, 30).map((o) => (o.selected ? '*' : '') + o.text.trim()).join(' | ').slice(0, 300);
    else if (/^(checkbox|radio)$/.test(el.type)) out.value = el.checked ? 'checked' : 'not checked';
    else if (el.type !== 'password' && el.type !== 'hidden' && typeof el.value === 'string' && el.value && /^(INPUT|TEXTAREA)$/.test(el.tagName)) out.value = el.value.slice(0, 80);
    return out;
  };
`

const LIST = `(() => {${HELPERS}
  const wanted = 'a[href], button, input:not([type=hidden]), textarea, select, summary, [role=button], [role=link], [role=tab], [role=checkbox], [role=menuitem], [role=option], [contenteditable=""], [contenteditable=true], [onclick]';
  const seen = Array.from(document.querySelectorAll(wanted)).filter((el) => {
    const box = el.getBoundingClientRect();
    return box.width > 0 && box.height > 0 && getComputedStyle(el).visibility !== 'hidden' && !el.disabled;
  });
  return { url: location.href, total: seen.length, elements: seen.slice(0, ${MAX_ELEMENTS}).map(describe) };
})()`

const find = (ref: number, scroll: boolean) => `(() => {${HELPERS}
  const el = state.byRef.get(${Number(ref)});
  if (!el || !el.isConnected) return null;
  if (${scroll}) el.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' });
  const box = el.getBoundingClientRect();
  return { ...describe(el), x: Math.round(box.x + box.width / 2), y: Math.round(box.y + box.height / 2), password: el.type === 'password' };
})()`

// Is the field the one that has the keyboard now, and not a password? The page can move
// the focus when something is clicked, so this is asked just before typing.
const readyToType = (ref: number, replace: boolean) => `(() => {${HELPERS}
  const el = state.byRef.get(${Number(ref)});
  let active = document.activeElement;
  while (active && active.shadowRoot && active.shadowRoot.activeElement) active = active.shadowRoot.activeElement;
  if (!el || !active || !(el === active || el.contains(active))) return 'elsewhere';
  if (${replace}) {
    if (typeof active.select === 'function') active.select();
    else document.execCommand('selectAll');
  }
  return active.type === 'password' ? 'password' : 'ready';
})()`

const choose = (ref: number, wanted: string) => `(() => {${HELPERS}
  const el = state.byRef.get(${Number(ref)});
  const want = ${JSON.stringify(wanted)}.trim().toLowerCase();
  const option = Array.from(el.options).find((o) => o.text.trim().toLowerCase() === want || o.value.toLowerCase() === want);
  if (!option) return false;
  el.value = option.value;
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
  return true;
})()`

/** The agent's cursor and name: drawn in the page, over everything, never in the way of a click. */
const cursor = (x: number, y: number, press: boolean, who: string) => `(() => {
  let c = window.__tinkrCursor;
  if (!c || !c.host.isConnected) {
    const host = document.createElement('div');
    host.setAttribute('aria-hidden', 'true');
    host.style.cssText = 'position:fixed;left:0;top:0;width:0;height:0;z-index:2147483647;pointer-events:none';
    const root = host.attachShadow({ mode: 'closed' });
    root.innerHTML = '<style>.c{position:fixed;left:0;top:0;transition:transform ${GLIDE_MS}ms cubic-bezier(.3,.7,.2,1),opacity .4s;filter:drop-shadow(0 2px 4px rgba(0,0,0,.4))}'
      + '.r{position:absolute;left:-14px;top:-14px;width:28px;height:28px;border-radius:50%;border:2px solid #8b6cf6;opacity:0}.p .r{animation:p .45s ease-out}'
      + '.n{position:absolute;left:16px;top:20px;padding:2px 8px;border-radius:9px;background:#8b6cf6;color:#fff;font:600 12px/16px system-ui,sans-serif;white-space:nowrap}'
      + '@keyframes p{from{transform:scale(.3);opacity:1}to{transform:scale(1.4);opacity:0}}</style>'
      + '<div class="c"><div class="r"></div><svg width="22" height="26" viewBox="0 0 22 26" style="position:absolute;left:-2px;top:-2px"><path d="M2 2v19l5-4.5 3.2 7.5 3.8-1.6-3.2-7.4H18z" fill="#8b6cf6" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg><span class="n"></span></div>';
    document.documentElement.appendChild(host);
    c = window.__tinkrCursor = { host, dot: root.querySelector('.c'), name: root.querySelector('.n') };
    c.dot.style.transform = 'translate(' + Math.round(innerWidth / 2) + 'px,' + Math.round(innerHeight / 2) + 'px)';
    c.dot.getBoundingClientRect();
  }
  c.name.textContent = ${JSON.stringify(who)};
  c.name.style.display = c.name.textContent ? '' : 'none';
  c.dot.style.opacity = '1';
  c.dot.style.transform = 'translate(${Math.round(x)}px,${Math.round(y)}px)';
  if (${press}) { c.dot.classList.remove('p'); c.dot.getBoundingClientRect(); c.dot.classList.add('p'); }
  clearTimeout(c.idle);
  c.idle = setTimeout(() => { c.dot.style.opacity = '0'; }, 6000);
})()`

/** Run one of the scripts above and give back what it returned. */
async function run<T>(devtools: Devtools, expression: string): Promise<T> {
  const answer = (await devtools('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })) as {
    result?: { value?: unknown }
    exceptionDetails?: { text?: string; exception?: { description?: string } }
  }
  const failed = answer.exceptionDetails
  if (failed) throw new Error(failed.exception?.description ?? failed.text ?? 'The script failed.')
  return answer.result?.value as T
}

export const listElements = (devtools: Devtools) => run<{ url: string; total: number; elements: Element[] }>(devtools, LIST)
export const findElement = (devtools: Devtools, ref: number, scroll = false) => run<Target | null>(devtools, find(ref, scroll))

export const elementLine = (e: Element) => `[${e.ref}] ${e.kind}${e.label ? ` "${e.label}"` : ''}${e.value ? ` = ${e.value}` : ''}`

const GONE = "That number isn't on the page any more. Use browser_read to list what is there now."

/** What the cursor's tag says. The element's name is the page's own; what is typed is never shown. */
export function tag(who: string, doing: string, element = '') {
  const name = element.length > 30 ? `${element.slice(0, 29)}…` : element
  return `${who ? `${who} · ` : ''}${doing}${name ? ` “${name}”` : ''}`
}

async function target(devtools: Devtools, ref: number, saying: (found: Target) => string) {
  const found = await findElement(devtools, ref, true)
  if (!found) throw new Error(GONE)
  const says = saying(found)
  await run(devtools, cursor(found.x, found.y, false, says))
  await pause(GLIDE_MS + 50)
  return { ...found, says }
}

async function press(devtools: Devtools, { x, y }: Target, who: string) {
  await run(devtools, cursor(x, y, true, who))
  const at = { x, y, button: 'left', clickCount: 1 }
  await devtools('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  await devtools('Input.dispatchMouseEvent', { type: 'mousePressed', ...at })
  await devtools('Input.dispatchMouseEvent', { type: 'mouseReleased', ...at })
}

export async function click(devtools: Devtools, ref: number, who: string, still: () => void) {
  const found = await target(devtools, ref, (e) => tag(who, 'Clicking', e.label))
  still()
  await press(devtools, found, found.says)
  return found
}

export async function type(devtools: Devtools, ref: number, text: string, options: { submit: boolean; who: string; allowPassword: boolean }, still: () => void) {
  const found = await target(devtools, ref, (e) => tag(options.who, e.kind === 'dropdown' ? 'Choosing in' : 'Typing in', e.label))
  // Only a card that said "password field" allows one: the page could have changed the field since.
  const refusal = 'Not typed: this became a password field after the user was asked. Try again, so they are asked about that.'
  if (found.password && !options.allowPassword) throw new Error(refusal)
  still()
  if (found.kind === 'dropdown') {
    if (!(await run<boolean>(devtools, choose(ref, text)))) throw new Error('The dropdown has no such choice.')
    return found
  }
  await press(devtools, found, found.says)
  await pause(80)
  still()
  const ready = await run<string>(devtools, readyToType(ref, true))
  if (ready === 'password' && !options.allowPassword) throw new Error(refusal)
  if (ready !== 'ready' && ready !== 'password') throw new Error('Not typed: clicking that did not put the keyboard in it. Is it a text field?')
  if (text) await devtools('Input.insertText', { text })
  else await key(devtools, 'Delete', 46)
  if (options.submit) {
    still()
    await key(devtools, 'Enter', 13, '\r')
  }
  return found
}

async function key(devtools: Devtools, name: string, code: number, text?: string) {
  const event = { key: name, code: name, windowsVirtualKeyCode: code }
  await devtools('Input.dispatchKeyEvent', { type: text ? 'keyDown' : 'rawKeyDown', ...event, ...(text ? { text } : {}) })
  await devtools('Input.dispatchKeyEvent', { type: 'keyUp', ...event })
}

export async function scroll(devtools: Devtools, direction: 'up' | 'down', ref: number | null, who: string, still: () => void) {
  const says = tag(who, `Scrolling ${direction}`)
  const found = ref === null ? null : await target(devtools, ref, () => says)
  const size = await run<{ x: number; y: number }>(devtools, '({ x: Math.round(innerWidth / 2), y: Math.round(innerHeight / 2) })')
  const at = found ?? size
  if (!found) await run(devtools, cursor(at.x, at.y, false, says))
  still()
  await devtools('Input.dispatchMouseEvent', { type: 'mouseWheel', x: at.x, y: at.y, deltaX: 0, deltaY: (direction === 'down' ? 1 : -1) * Math.round(size.y * 1.6) })
}

/** The agent's own code, which the user has read and allowed. What it returns, as text. */
export async function runScript(devtools: Devtools, code: string) {
  const value = await run<unknown>(devtools, code)
  return value === undefined ? 'undefined' : JSON.stringify(value, null, 2)
}
