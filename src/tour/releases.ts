// What each release has to show, newest first: the card after an update and its tour.
// A release without anything worth showing isn't listed. When adding one, replace the
// old pictures in src/assets/whats-new rather than piling them up: they ship in the app.

import type { RunningTour } from '../stores/tour'
import { useLayout } from '../stores/layout'
import aboutPicture from '../assets/whats-new/project-about.webp'
import foldersPicture from '../assets/whats-new/project-folders.webp'

export interface Release {
  version: string
  /** The card's big line. */
  headline: string
  /** A few short lines under it: what the tour will show. */
  highlights: string[]
  /** Made anew each time, since a tour may remember what it changed. */
  tour(): RunningTour
}

function tour260(): RunningTour {
  const layout = useLayout()
  // The first step floats the Files panel to show what floating is. It is put back
  // afterwards, but a float the user already had is theirs and is left alone.
  let floated: { wasInLayout: boolean } | null = null
  const unfloat = () => {
    if (!floated || !layout.floatOf('files')) return
    // With the chat's own layout, closing the float would close the panel too.
    if (layout.hasOwnLayout && floated.wasInLayout) layout.dock('files')
    else layout.closeFloat('files')
    floated = null
  }

  return {
    onEnd: unfloat,
    steps: [
      {
        title: 'Panels can float',
        text: 'This is the Files panel, floating in this chat. Drag its title bar to move it, or an edge to resize it.\n\nAny panel but the chat can float, in one chat or everywhere: use the ··· menu on its tab.',
        target: { part: 'float', panel: 'files' },
        before() {
          if (layout.floatOf('files')) return
          const wasInLayout = layout.state('files') !== 'closed'
          if (layout.float('files', 'chat')) floated = { wasInLayout }
        },
      },
      {
        title: 'A chat can keep its own layout',
        text: 'Choose "Just for this chat" in the layout menu, and this chat remembers where its panels are. Other chats are not affected.',
        target: 'titlebar.layout',
        before: unfloat,
        action: { label: 'Open the layout menu', run: () => document.querySelector<HTMLButtonElement>('[data-tk-part~="titlebar.layout"]')?.click() },
      },
      {
        title: 'Project chats start in the right folder',
        text: 'A chat project now has a main folder, and new chats start in it. Press a folder\'s pin to change which one.\n\nA chat in the wrong place can be moved: "Move to folder…" in its ··· menu.',
        target: { part: 'panel', panel: 'chats' },
        image: foldersPicture,
        before: () => layout.show('chats'),
      },
      {
        title: 'Tidier projects',
        text: "A project's About and memory notes are drawn as Markdown, and a long About folds away.\n\nWhen an agent adds several files to a project, you now approve them all on one card.",
        image: aboutPicture,
      },
      {
        title: 'And a few smaller things',
        text: "While you are at the bottom of a chat, it stays there as replies and pictures load.\n\nA chat whose saved file is gone can now be deleted, and a plugin's file settings can limit which file types Browse offers.",
      },
    ],
  }
}

export const RELEASES: Release[] = [
  {
    version: '2.6.0',
    headline: 'Panels that float where you need them',
    highlights: ['Float any panel in one chat, or in every chat', 'Give a chat a layout of its own', 'Project chats start in the right folder'],
    tour: tour260,
  },
]
