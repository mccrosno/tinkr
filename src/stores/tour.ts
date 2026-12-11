// The guided tour on screen (Tinkr's own "What's new", or a plugin's through
// `api.ui.showTour`) and the card offering one after an update.

import { defineStore } from 'pinia'
import { ref, shallowRef } from 'vue'
import { TINKR_VERSION } from '../plugins/version'
import { prefs } from '../app/preferences'
import type { TourStep } from '../plugins/api'
import { releaseToOffer, SEEN_KEY } from '../tour/whatsNew'
import type { Release } from '../tour/releases'
import { usePlugins } from './plugins'
import { useSettings } from './settings'

export interface RunningTour {
  steps: TourStep[]
  /** The plugin whose tour it is (its display name), shown on the card. */
  source?: string
  /** Called once, however it ends. */
  onEnd?(): void
}

export const useTour = defineStore('tour', () => {
  /** The release whose card is up, asking if the user wants the tour. */
  const offer = shallowRef<Release | null>(null)
  const running = shallowRef<RunningTour | null>(null)
  const index = ref(0)

  /** A step's own code failing mustn't leave the tour stuck. */
  async function attempt(what: string, fn: () => unknown) {
    try {
      await fn()
    } catch (e) {
      usePlugins().addLog('tinkr', 'warn', `${what} failed: ${String(e)}`)
    }
  }

  function enter() {
    const step = running.value?.steps[index.value]
    if (step?.before) void attempt(`preparing the tour step "${step.title}"`, () => step.before!())
  }

  /** One tour at a time: starting another ends the one that is up. */
  function start(tour: RunningTour) {
    end()
    offer.value = null
    if (!tour.steps.length) return
    running.value = tour
    index.value = 0
    enter()
  }

  function go(to: number) {
    const tour = running.value
    if (!tour || to < 0) return
    if (to >= tour.steps.length) return end()
    index.value = to
    enter()
  }

  function end() {
    const tour = running.value
    if (!tour) return
    running.value = null
    index.value = 0
    if (tour.onEnd) void attempt('ending the tour', () => tour.onEnd!())
  }

  const act = () => {
    const step = running.value?.steps[index.value]
    if (step?.action) void attempt(`"${step.action.label}"`, () => step.action!.run())
  }

  // --- What's new ---------------------------------------------------------------

  const markSeen = () => useSettings().setAppValue(SEEN_KEY, TINKR_VERSION)

  /** Once at startup, after the panels are there. */
  function offerAfterUpdate(releases: Release[], usedBefore: boolean) {
    const found = releaseToOffer(releases, TINKR_VERSION, useSettings().appValue<unknown>(SEEN_KEY, undefined), usedBefore)
    if (found && prefs.showWhatsNew.get()) offer.value = found
    // Nothing to offer: remember this version, so turning the setting back on later
    // doesn't announce something old.
    else markSeen()
  }

  /** Asked for (a command, or Settings), so it shows whatever was seen before. */
  function showOffer(release: Release) {
    end()
    offer.value = release
  }

  function dismissOffer() {
    offer.value = null
    markSeen()
  }

  function startOffered() {
    const release = offer.value
    if (!release?.tour) return
    dismissOffer()
    start(release.tour())
  }

  return { offer, running, index, start, go, end, act, offerAfterUpdate, showOffer, dismissOffer, startOffered }
})
