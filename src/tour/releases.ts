// What each release has to show, newest first: the card after an update, its tour, and
// the versions the card can be browsed back through. The newest one listed here is what
// gets offered after an update, so a patch with nothing worth announcing isn't listed.
// Tours are kept, to be taken again from Settings > About, so a step must still make sense
// in later versions: change or drop one whose feature has changed. Their pictures ship in
// the app, so keep them few and small.

import type { RunningTour } from '../stores/tour'
import { PAST_RELEASES } from './pastReleases'
import { useLayout } from '../stores/layout'
import aboutPicture from '../assets/whats-new/project-about.webp'
import foldersPicture from '../assets/whats-new/project-folders.webp'

export interface Release {
  version: string
  /** The card's big line: a few words for the update as a whole, not one feature of it. */
  headline: string
  /** Everything in the release, one short line each. A list with nothing in it isn't shown. */
  features: string[]
  enhancements: string[]
  fixes: string[]
  /** Made anew each time, since a tour may remember what it changed. */
  tour?(): RunningTour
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
        text: "While you are at the bottom of a chat, it stays there as replies and pictures load.\n\nA chat whose saved file is gone can now be deleted, and a plugin's file settings can limit which file types Browse offers.\n\nA theme can also bring its own app icon, for the title bar and the taskbar.",
      },
    ],
  }
}

function tour270(): RunningTour {
  const layout = useLayout()
  return {
    steps: [
      {
        title: 'Ready-made parts for plugins',
        text: 'Plugins used to each draw their own switches, tabs, tables and charts. Tinkr now ships them: 27 small components (tk-switch, tk-tabs, tk-table, tk-line-chart...) that every plugin can use, and that follow your theme, light or dark.\n\nThis tour shows where to see them.',
      },
      {
        title: 'The Components panel',
        text: 'Every component, live. Each one has an example you can click, its settings, the parts a theme can restyle, and a snippet to copy.\n\nOpen it any time from the command palette: "View: Components".',
        target: { part: 'panel', panel: 'components' },
        before: () => layout.show('components'),
      },
      {
        title: 'Try it at different sizes',
        text: 'At the top of the panel, pick a width (200, 400, 800 or Fill) to see how a component copes in a narrow panel, and Light or Dark to check it in both.\n\nPlugins that are off, or missing a component they need, are listed too, with the reason.',
        target: { part: 'panel', panel: 'components' },
      },
      {
        title: 'Claude knows about them',
        text: 'When you ask Claude to write a plugin, it can look the components up (a "list_components" tool) and use them instead of drawing its own, so new plugins look and behave like the rest of Tinkr.',
      },
      {
        title: 'And for plugin authors',
        text: 'Plugins can also start a program and read its output as it runs, with a Cancel that stops everything it started (api.programs.spawn), time parts of themselves (api.perf), save settings in batches (api.settings.store), and offer Claude a long job with start, status and cancel tools.',
      },
    ],
  }
}

export const RELEASES: Release[] = [
  {
    version: '2.7.0',
    headline: 'Replies with pictures beside the words',
    features: [
      'Claude can put a chart, stats, steps or a small picture beside the text it explains',
      'A setting for how wide the chat is, for large panels',
      'Plugins can mark up words in replies, scoped to one project',
      'Plugins can offer completions in the message box and links in the terminal',
      'Plugins can keep a table of rows in their settings',
      'A Components panel and 27 ready-made parts for plugins: switches, tabs, tables, charts and more',
      'Plugins can run a program, stream its output and cancel it, including everything it started',
    ],
    enhancements: [
      'Claude can draw small pictures (SVG) in a reply; scripts and links in them are removed',
      'On a narrow chat, a picture beside the text drops between paragraphs',
      'Plugins can read your memory notes and project files, if you allow it',
      'Plugins hear which lines of a file Claude changed',
    ],
    fixes: [],
    tour: tour270,
  },
  {
    version: '2.6.0',
    headline: 'Your workspace, your way',
    features: [
      'Floating panels, in one chat or in all of them',
      'A chat can have a layout of its own',
      'Move a chat to another folder',
      'Themes can set their own app icon',
      'This "What’s new" screen and tour',
    ],
    enhancements: [
      "Project chats start in the project's main folder",
      "Markdown in a project's About and memory notes",
      'One approval to add several project files',
      'Plugin file settings can filter by file type',
      'Checks for new versions every hour, not only at startup',
      'Long chats use less memory: off-screen previews unload',
    ],
    fixes: ['A chat stays at the bottom while it loads', 'Chats whose saved file is gone can be deleted', 'The context ring follows your Autocompact size'],
    tour: tour260,
  },
  ...PAST_RELEASES,
]
