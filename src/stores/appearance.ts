// Appearance: which theme is on, how see-through things are, and whether to reduce
// effects. Themes come from plugins (the built-in ones from the "themes" built-in plugin); the choice is kept in
// settings.json. If the chosen theme's plugin is gone or off, "System" is shown, and
// the choice comes back when the plugin does. A folder, chat project or chat can have a
// theme of its own, which is on while a chat there is on screen (theme/scoped.ts).

import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'
import { scopedThemes } from '../app/scopedThemes'
import { DEFAULT_GAP } from '../layout/gap'
import { isGroupStyle, type GroupStyle } from '../layout/geometry'
import type { NavStyle } from '../layout/nav'
import type { PanelColors } from '../layout/panelColors'
import { SYSTEM_THEME, applyTheme, forScheme, type ResolvedTheme } from '../theme/apply'
import { iconFollower, loadIcon } from '../theme/icon'
import { backdropSetter, supportedBackdrops } from '../theme/backdrop'
import { allLooks, familyOf, findLook } from '../theme/styles'
import { ruleAt, scopedTheme, type ThemePlace, type ThemeScope } from '../theme/scoped'
import { amount, readChoices, resolveTransparency, type Backdrop, type Transparency } from '../theme/transparency'
import { updateWindowIcon } from '../theme/windowIcon'
import { SLOW_FRAME_MS, measureFrames } from '../theme/probe'
import type { ThemeFolder, UserThemes } from '../theme/userThemes'
import { useNotifications } from './notifications'
import { cleanTokens, usePluginStyles } from './pluginStyles'
import { usePlugins } from './plugins'
import { registerIcons } from '../kit/icons'
import { skinRegistry } from '../kit/skin/registry'
import { useSettings } from './settings'

const KEY_THEME = 'appearance.theme'
/** The look last picked of each theme that has styles: theme id → look id. */
const KEY_STYLES = 'appearance.themeStyles'
/** For each theme that loads from other hosts, the hosts the user was last told about. */
const KEY_REMOTE_SEEN = 'appearance.remoteSeen'
const KEY_REDUCE = 'appearance.reduceEffects'
const KEY_PROBE = 'appearance.blurProbe'
const KEY_BACKDROP = 'appearance.backdrop'
const KEY_PANELS = 'appearance.translucency'
const KEY_FRAME = 'appearance.frameTranslucency'
const KEY_PANEL = 'appearance.panelTranslucency'
const KEY_CONTROLS = 'appearance.controlLabels'
const KEY_GROUP_STYLE = 'appearance.groupStyle'
/** The user's skin for each target they picked one for: target → skin id, or "default" for Tinkr's look. */
const KEY_SKINS = 'appearance.skins'

/** What a control with an icon shows: just the icon (the default), the icon and its name, or only the name. */
export const CONTROL_LABELS = ['icons', 'both', 'text'] as const
export type ControlLabels = (typeof CONTROL_LABELS)[number]

export const useAppearance = defineStore('appearance', () => {
  const plugins = usePlugins()
  const settings = useSettings()
  const styles = usePluginStyles()

  /** Whether the computer is in light mode; null where there's no page to ask (tests). */
  const scheme = typeof matchMedia === 'function' ? matchMedia('(prefers-color-scheme: light)') : null
  const osLight = ref(scheme?.matches ?? false)

  /**
   * Every theme to choose from: System first, then what plugins registered. The built-in
   * "themes" plugin registers System too, with the user's settings for it.
   */
  const themes = computed<ResolvedTheme[]>(() =>
    [plugins.themes.find((t) => t.id === 'system') ?? SYSTEM_THEME, ...plugins.themes.filter((t) => t.id !== 'system')].map((t) => ({
      ...forScheme(t, osLight.value),
      ...(t.styles ? { styles: t.styles.map((s) => forScheme(s, osLight.value)) } : {}),
    })),
  )
  /** Every look there is to choose: a theme's styles each count. */
  const looks = computed(() => allLooks(themes.value))
  /** The look a theme's card shows and picks: the last one chosen, or its first. */
  function lookOf(theme: ResolvedTheme) {
    const id = settings.appValue<Record<string, string>>(KEY_STYLES, {})?.[theme.id]
    return theme.styles?.find((s) => s.id === id) ?? theme.styles?.[0] ?? theme
  }
  function rememberStyle(id: string) {
    const family = themes.value.find((t) => t.id === familyOf(id))
    if (!family?.styles) return
    settings.setAppValue(KEY_STYLES, { ...settings.appValue<Record<string, string>>(KEY_STYLES, {}), [family.id]: id })
  }
  const selectedId = computed(() => settings.appValue<string>(KEY_THEME, 'system'))
  /** null = never decided (the blur check decides the first time a theme uses blur). */
  const reduceEffects = computed(() => settings.appValue<boolean | null>(KEY_REDUCE, null))
  /** What tabs, segmented controls and card buttons with an icon show. Components key their CSS on `data-tk-controls` on the page, so a panel can override it for its own part. */
  const controlLabels = computed<ControlLabels>(() => {
    const v = settings.appValue<string>(KEY_CONTROLS, 'icons')
    return (CONTROL_LABELS as readonly string[]).includes(v) ? (v as ControlLabels) : 'icons'
  })
  function setControlLabels(v: ControlLabels) {
    settings.setAppValue(KEY_CONTROLS, v)
  }
  /** How a group of cards is drawn: "frame" (a title strip with its name) or "compact" (only a border, for the most room). */
  const groupStyle = computed<GroupStyle>(() => {
    const v = settings.appValue<unknown>(KEY_GROUP_STYLE, 'frame')
    return isGroupStyle(v) ? v : 'frame'
  })
  function setGroupStyle(v: GroupStyle) {
    settings.setAppValue(KEY_GROUP_STYLE, v)
  }
  /** The user's skin choices (settings.json is written by hand: only text values count). */
  const skinChoices = computed<Record<string, string>>(() => {
    const raw = settings.appValue<unknown>(KEY_SKINS, {})
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
    return Object.fromEntries(Object.entries(raw).filter((e): e is [string, string] => typeof e[1] === 'string' && !!e[1]))
  })
  /** Tinkr's own look for everything that has a skin, whatever the theme says. */
  function useTinkrLook() {
    const targets = new Set([...skinRegistry.allSkins().map((d) => d.target), ...Object.keys(skinChoices.value)])
    settings.setAppValue(KEY_SKINS, targets.size ? Object.fromEntries([...targets].map((t) => [t, 'default'])) : undefined)
  }
  /** Forget every skin choice: the theme decides again. */
  const followThemeSkins = () => settings.setAppValue(KEY_SKINS, undefined)
  /** Pick the skin for a target (`undefined`: follow the theme again). */
  function setSkin(target: string, id: string | undefined) {
    const next = { ...skinChoices.value }
    if (id === undefined) delete next[target]
    else next[target] = id
    settings.setAppValue(KEY_SKINS, Object.keys(next).length ? next : undefined)
  }
  /** Where the chat on screen is (main.ts keeps it up to date). */
  const place = shallowRef<ThemePlace | null>(null)
  const usable = (id: string) => !!findLook(themes.value, id)
  const draftOf = () => (place.value ? scopedThemes.draft(place.value.chatKey) : undefined)
  /** The folder's, project's or chat's theme that's on here, or null. */
  const scoped = computed(() => (place.value ? scopedTheme(scopedThemes.rules(), place.value, draftOf(), usable) : null))
  const theme = computed(() => findLook(themes.value, scoped.value?.id ?? selectedId.value) ?? SYSTEM_THEME)
  /** Bumped after each apply, for things that copy colors out of CSS (the terminal). */
  const revision = ref(0)
  const probing = ref(false)
  /** The user's themes folder (null if files on disk are off), and what loads it. */
  const folder = shallowRef<ThemeFolder | null>(null)
  const userThemes = shallowRef<UserThemes | null>(null)

  /** What this system can show behind the window. */
  const supported = supportedBackdrops()
  /** The user's see-through choices; whatever isn't chosen follows the theme. */
  const choices = computed(() =>
    readChoices({
      backdrop: settings.appValue<unknown>(KEY_BACKDROP, undefined),
      panels: settings.appValue<unknown>(KEY_PANELS, undefined),
      frame: settings.appValue<unknown>(KEY_FRAME, undefined),
      panel: settings.appValue<unknown>(KEY_PANEL, undefined),
    }),
  )
  const transparency = computed(() => resolveTransparency(theme.value, choices.value, supported))
  /** Colors for panels with their own amount of see-through (DockLayout.vue puts them on). */
  const panelColors = shallowRef<PanelColors>({})
  /** The theme's gap between panel cards, in px. */
  const gap = ref(DEFAULT_GAP)
  /** The theme's form of side bar. */
  const nav = ref<NavStyle>('stacked')
  const setBackdrop = backdropSetter((message) => plugins.addLog('tinkr', 'error', message))

  /** The theme's own icon once it has loaded, or null for Tinkr's mark. */
  const icon = shallowRef<{ url: string; width: number; height: number; pixelated: boolean } | null>(null)
  /** Whether the theme last applied draws its icon as pixel art. */
  let pixelated = false
  const followIcon = iconFollower(
    loadIcon,
    (url, picture) => {
      icon.value = url && picture ? { url, width: picture.naturalWidth, height: picture.naturalHeight, pixelated } : null
      void updateWindowIcon(picture, pixelated)
    },
    (message) => plugins.addLog(theme.value.plugin, 'warn', message),
  )

  const chooseBackdrop = (value: Backdrop | 'off' | undefined) => settings.setAppValue(KEY_BACKDROP, value)
  const setPanels = (value: number | undefined) => {
    settings.setAppValue(KEY_PANELS, amount(value))
  }
  const setFrame = (value: number | undefined) => settings.setAppValue(KEY_FRAME, amount(value))
  function setPanel(id: string, value: number | undefined) {
    const next = { ...choices.value.panel }
    const usable = amount(value)
    if (usable === undefined) delete next[id]
    else next[id] = usable
    settings.setAppValue(KEY_PANEL, Object.keys(next).length ? next : undefined)
  }

  function select(id: string) {
    rememberStyle(id)
    settings.setAppValue(KEY_THEME, id === 'system' ? undefined : id)
  }

  /** The rule a scope has for where the chat on screen is. */
  const ruleFor = (scope: ThemeScope) => (place.value ? ruleAt(scope, scopedThemes.rules(), place.value, draftOf(), usable) : null)

  /**
   * Set the theme for a scope where the chat on screen is (null: everywhere). With no `id`,
   * remove that scope's own theme.
   */
  function setFor(scope: ThemeScope | null, id: string | undefined) {
    if (!scope) return select(id ?? 'system')
    if (id) rememberStyle(id)
    const at = place.value
    if (!at) return
    if (scope === 'chat') {
      if (at.sessionId) scopedThemes.set('chat', at.sessionId, id)
      else scopedThemes.setDraft(at.chatKey, id)
      return
    }
    // A worktree's choice is its source folder's, which outlives it. Removing takes away
    // the rule in effect, which may be a folder above.
    const key = scope === 'project' ? at.projectId : id ? (at.sourceFolder ?? at.folder) : ruleFor('folder')?.key
    if (key) scopedThemes.set(scope, key, id)
  }

  /** Change the theme on screen: wherever it was set is where the new one goes. */
  const selectShown = (id: string) => setFor(scoped.value?.scope ?? null, id)

  function setReduceEffects(on: boolean) {
    settings.setAppValue(KEY_REDUCE, on)
  }

  /**
   * What goes on the page: the chosen theme with plugins' token overrides on top. They're
   * merged here, not into `theme`, so they stay out of the blur check and "Copy this
   * theme to a file". In safe mode it's the System theme and nothing of the user's
   * see-through choices, so the window is readable whatever a theme file says.
   */
  function shown(): { theme: ResolvedTheme; see: Transparency } {
    const safe = !!plugins.safeMode
    const base = safe ? SYSTEM_THEME : theme.value
    const see = safe ? resolveTransparency(SYSTEM_THEME, { panel: {} }, supported) : transparency.value
    // Both with full names, so "accent" and "--tk-accent" are one token.
    const tokens = { ...cleanTokens(base.tokens), ...styles.tokens() }
    return { theme: { ...base, tokens }, see }
  }

  let stopThemeIcons: (() => void) | null = null

  function apply() {
    const { theme: on, see } = shown()
    const applied = applyTheme(on, reduceEffects.value === true, see)
    // The theme's icons by name, only while it is on.
    stopThemeIcons?.()
    stopThemeIcons = on.icons ? registerIcons(`theme ${on.id}`, on.icons) : null
    if (controlLabels.value === 'icons') delete document.documentElement.dataset.tkControls
    else document.documentElement.dataset.tkControls = controlLabels.value
    panelColors.value = applied.panels
    gap.value = applied.gap
    nav.value = applied.nav
    void setBackdrop(see.backdrop, on.kind)
    revision.value++
    pixelated = !!on.iconPixelated
    void followIcon(on.icon)
  }

  /** Plugins may change styles many times in a row: apply once per frame. */
  let waiting = false
  function applySoon() {
    if (waiting) return
    waiting = true
    const run = () => {
      waiting = false
      apply()
    }
    if (typeof requestAnimationFrame === 'function') requestAnimationFrame(run)
    else queueMicrotask(run)
  }

  /**
   * The first time a theme with blur is on: time ~1 s of frames with the blurred page
   * redrawing. If it's slow, turn effects down (and say so); either way, remember.
   */
  async function probeIfNeeded() {
    const t = theme.value
    if (probing.value || reduceEffects.value !== null || !t.blur || !t.background || !t.translucency) return
    probing.value = true
    try {
      const layer = document.querySelector<HTMLElement>('.tk-background')
      const p95 = await measureFrames(1000, (frame) => {
        // A sub-pixel shift: invisible, but everything under the blur must redraw.
        if (layer) layer.style.transform = frame % 2 ? 'translateX(0.5px)' : ''
      })
      if (layer) layer.style.transform = ''
      const slow = p95 > SLOW_FRAME_MS
      settings.setAppValue(KEY_PROBE, { p95: Math.round(p95 * 10) / 10, at: Date.now() })
      setReduceEffects(slow)
      if (slow)
        useNotifications().show({
          level: 'info',
          text: `Blur is turned off: this computer draws it slowly (${Math.round(p95)} ms a frame). You can turn it back on in Appearance.`,
        })
    } finally {
      probing.value = false
    }
  }

  /** Start following the settings: apply now and after every change. */
  function start() {
    // The transparency as text: it's a new object whenever any setting changes.
    watch([theme, reduceEffects, controlLabels, () => JSON.stringify(transparency.value), () => plugins.safeMode], apply, { immediate: true })
    // Plugins' stylesheets and token overrides.
    watch(() => styles.version, applySoon)
    // Re-apply when the OS switches light/dark (the System theme follows it, "system" themes
    // swap their light and dark parts, and others read base colors).
    scheme?.addEventListener('change', (e) => {
      osLight.value = e.matches
      apply()
    })
    watch(theme, () => setTimeout(() => void probeIfNeeded(), 1500), { immediate: true })
    // Skins: the user's choices win over the theme's (kit/skin/registry.ts, rules 5 and 6).
    watch(skinChoices, (c) => skinRegistry.setUser(c), { immediate: true })
    watch(() => theme.value.skins, (s) => skinRegistry.setTheme(s ?? {}), { immediate: true })
    // Once the settings are read: they hold which themes the user was already told about.
    watch([theme, () => settings.loaded], ([t]) => tellRemote(t), { immediate: true })
  }

  /** The first time a theme that loads files from other hosts is on (or its list changes), say which. */
  function tellRemote(t: ResolvedTheme) {
    if (!t.remote?.length || !settings.loaded) return
    const seen = settings.appValue<Record<string, string>>(KEY_REMOTE_SEEN, {})
    const hosts = t.remote.join(', ')
    // Once for the theme, not again for each of its styles.
    const family = familyOf(t.id)
    if (seen[family] === hosts) return
    settings.setAppValue(KEY_REMOTE_SEEN, { ...seen, [family]: hosts })
    useNotifications().show({ level: 'info', text: `The ${t.name} theme loads files from ${hosts}. Only use themes and plugins from people you trust.` })
  }

  return {
    themes, looks, lookOf, theme, selectedId, place, scoped, ruleFor, setFor, selectShown, reduceEffects, revision, probing, folder, userThemes, select, setReduceEffects, controlLabels, setControlLabels, groupStyle, setGroupStyle, skinChoices, setSkin, useTinkrLook, followThemeSkins, start, probeIfNeeded,
    supported, choices, transparency, panelColors, gap, nav, icon, setBackdrop: chooseBackdrop, setPanels, setFrame, setPanel,
  }
})
