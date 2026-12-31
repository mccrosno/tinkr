// What each release has to show, newest first: the card after an update, its tour, and
// the versions the card can be browsed back through. The newest one listed here is what
// gets offered after an update, so a patch with nothing worth announcing isn't listed.
// Tours are kept, to be taken again from Settings > About, so a step must still make sense
// in later versions: change or drop one whose feature has changed. Their pictures ship in
// the app, so keep them few and small.

import type { RunningTour } from '../stores/tour'
import { PAST_RELEASES } from './pastReleases'
import { useBrowser } from '../stores/browser'
import { useChat } from '../stores/chat'
import { useLayout } from '../stores/layout'
import { useNotifications } from '../stores/notifications'
import aboutPicture from '../assets/whats-new/project-about.webp'
import browserToastPicture from '../assets/whats-new/browser-toast.webp'
import foldersPicture from '../assets/whats-new/project-folders.webp'
import limitPicture from '../assets/whats-new/project-limit.webp'
import limitSettingPicture from '../assets/whats-new/project-limit-setting.webp'
import panelGroupPicture from '../assets/whats-new/panel-group.webp'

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

function tour300(): RunningTour {
  const layout = useLayout()
  // The steps that point at a panel open it if it was closed, and close it again when
  // the tour moves on or ends. A panel the user already had is theirs and is left alone.
  const opened = new Set<'browser' | 'components'>()
  const open = (id: 'browser' | 'components') => {
    if (layout.state(id) === 'closed') opened.add(id)
    layout.show(id)
  }
  const putBack = () => {
    for (const id of opened) layout.close(id)
    opened.clear()
  }

  return {
    onEnd: putBack,
    steps: [
      {
        title: 'Tinkr now runs on Electron',
        text: 'Tinkr is built on Electron now, which brings its own Chromium. It looks and behaves the same on Windows, macOS and Linux, and on Linux the window follows your monitor\'s refresh rate instead of stopping at 60 frames a second.\n\nThe Browser panel, terminals, programs, map tiles and window pictures were rebuilt for it, with the same checks and limits.',
      },
      {
        title: 'Pictures beside the words',
        text: 'Claude can put a chart, stats, steps or a small picture beside the text it explains, and draw small pictures (SVG) of its own. On a narrow chat, the picture drops between paragraphs.\n\nSettings has a new chat width, for large panels.',
        target: 'chat',
        before: putBack,
      },
      {
        title: 'The Browser panel, rebuilt',
        text: 'This is the Browser panel on the new engine. Claude can open a page here, read it, and click and type in it, asking you first.',
        target: { part: 'panel', panel: 'browser' },
        before() {
          putBack()
          open('browser')
        },
      },
      {
        title: 'Ready-made parts for plugins',
        text: 'The Components panel shows 27 parts a plugin can use: switches, tabs, tables, charts and more, each with code to paste. Claude looks them up when it writes a plugin.\n\nPlugins can also run a program and follow its output, mark up words in replies, and offer completions in the message box.',
        target: { part: 'panel', panel: 'components' },
        before() {
          putBack()
          open('components')
        },
      },
      {
        title: 'And a few smaller things',
        text: 'Claude can read what changed in any version with tinkr_help (topic: releases), and take a picture of just one area of the window.\n\nPlugins can keep a table of rows in their settings, and read your memory notes and project files, if you allow it.',
        before: putBack,
      },
    ],
  }
}

function tour310(): RunningTour {
  const layout = useLayout()
  // The Appearance step opens the panel if it was closed, and closes it again when the
  // tour moves on or ends. A panel the user already had is theirs and is left alone.
  let opened = false
  const putBack = () => {
    if (opened) layout.close('appearance')
    opened = false
  }

  return {
    onEnd: putBack,
    steps: [
      {
        title: 'Skins: new looks for the parts of Tinkr',
        text: 'A theme or plugin can now redraw Tinkr\'s controls (buttons, tabs, switches, chips, sections), the title bar, the side bar, the message box\'s toolbar, the chat and its cards, while Tinkr keeps what each one does: keys, focus and names for screen readers.\n\nAppearance > Skins picks a look for each part, with a preview, and a theme can bring its own.',
        target: { part: 'panel', panel: 'appearance' },
        before() {
          putBack()
          if (layout.state('appearance') === 'closed') opened = true
          layout.show('appearance')
        },
      },
      {
        title: 'Back to Tinkr\'s own look, any time',
        text: 'If a skin isn\'t for you, the command "Appearance: use Tinkr\'s look" (Ctrl+Shift+P) puts every part back.\n\nThe Stop button and the cards where Claude asks you something are checked where they are drawn. A skin that hides or covers them is replaced by Tinkr\'s plain look, and the Console says why.',
        before: putBack,
      },
      {
        title: 'Arrange the side bar by dragging',
        text: 'Drag an icon in the side bar to reorder it, or drag it out into the dock to open that panel where you drop it. A tab dropped on the side bar pins its panel where the line shows.',
        target: 'rail',
        before: putBack,
      },
      {
        title: 'Projects and chats in your order',
        text: 'Drag a project by its row to move it, and reorder the chats inside a project. "Sort by date" only resets the ordinary list, so a project keeps its own order.',
        target: { part: 'panel', panel: 'chats' },
        before() {
          putBack()
          layout.show('chats')
        },
      },
      {
        title: 'For plugin and theme authors',
        text: 'Plugins can list what can be skinned and check a skin before using it (api.skins). tinkr-views.md in the plugins folder describes every part, for you and for Claude.',
        before: putBack,
      },
    ],
  }
}

function tour320(): RunningTour {
  const layout = useLayout()
  // The steps that point at a panel open it if it was closed, and close it again when the
  // tour moves on or ends. A panel the user already had open is theirs and is left alone.
  const opened = new Set<'chats' | 'settings'>()
  const putBack = () => {
    for (const panel of opened) layout.close(panel)
    opened.clear()
  }
  const show = (panel: 'chats' | 'settings') => {
    putBack()
    if (layout.state(panel) === 'closed') opened.add(panel)
    layout.show(panel)
  }

  return {
    onEnd: putBack,
    steps: [
      {
        title: 'A project no longer takes over the list',
        text: 'Before, opening a project could push every other chat off the screen. Now a project shows its first few chats (5, to start with) and a "Show more…" button for the rest. Here the limit is set to 2.\n\nThe chat you have open, and any chat waiting for you, always stay in view even past the limit, so nothing important hides behind the button.',
        target: { part: 'panel', panel: 'chats' },
        image: limitPicture,
        before: () => show('chats'),
      },
      {
        title: 'Pick your own number',
        text: 'In Settings, under Panels, on the Chats page, "Chats shown per project" sets how many to show. Put in 0 to show every chat in a project, the way it used to be.',
        target: { part: 'panel', panel: 'settings' },
        image: limitSettingPicture,
        before: () => show('settings'),
      },
      {
        title: 'Claude can see where chats belong',
        text: "Claude can now tell which chats are in a project, and sees each project's chats by name, so it can find, rename or move them for you.\n\nIt can also rename the files in a project, and the file list it shows now matches the folder even after you rename one outside Tinkr.",
        before: putBack,
      },
      {
        title: 'Memory notes are easier to keep tidy',
        text: 'Claude can now page through a long list of notes, list a whole group at a time, move a note between "this project" and "everywhere", and merge several into one.\n\nNotes can link to each other with [[a note\'s title]], and a note can hold 20,000 characters, up from 4,000.',
        before: putBack,
      },
      {
        title: 'For plugin authors',
        text: 'A plugin that lists "memory:project:<id>" in its permissions can search the notes of that one chat project with api.memory.search.\n\napi.chat.registerSkin, which 3.1.0 deprecated, is gone. Use api.skins.register({ target: "card:*", name, colors }) instead.',
        before: putBack,
      },
    ],
  }
}

function tour331(): RunningTour {
  const layout = useLayout()
  const browser = useBrowser()
  // The first step shows the Browser panel with a sample notification over a page. If the panel was closed, it is
  // closed again when the tour moves on or ends, and a blank page the tour loaded for it goes with it. A panel
  // (and a page) the user already had is theirs and is left alone.
  let opened = false
  let loadedBlank = false
  const putBack = () => {
    if (loadedBlank) void browser.close()
    if (opened) layout.close('browser')
    opened = loadedBlank = false
  }

  return {
    onEnd: putBack,
    steps: [
      {
        title: 'Notifications no longer cover the page',
        text: "Before, a notification from another chat could blank the Browser panel while it was up, because the page was a separate layer above all of Tinkr. Now the page is drawn inside the panel, so notifications, menus and dialogs sit on top of it like anything else.\n\nA sample notification is on its way up over the page here.",
        target: { part: 'panel', panel: 'browser' },
        image: browserToastPicture,
        async before() {
          putBack()
          if (layout.state('browser') === 'closed') opened = true
          layout.show('browser')
          if (!browser.open) {
            loadedBlank = true
            await browser.load('about:blank').catch(() => (loadedBlank = false))
          }
          useNotifications().show({ toast: true, level: 'info', title: 'Another chat finished', text: 'This is a sample notification.', position: 'bottom-end', duration: 6000 })
        },
      },
      {
        title: 'Claude can picture a panel that is not open',
        text: "The screenshot tool used to need the panel on screen. Now Claude can ask for a panel in a closed card, a background tab or one you never opened: Tinkr shows it for the picture and puts everything back the way it was.\n\nTry it: the button asks for a picture of the Terminal.",
        target: 'chat.composer',
        before: putBack,
        action: { label: 'Ask for the Terminal', run: () => useChat().insertDraft('Take a screenshot of the Terminal panel.') },
      },
      {
        title: 'One thing that changed',
        text: "Because the page is part of the panel now, moving the panel, or closing and opening it again, reloads the page. Its address comes back, but not where you had scrolled to or its back history.\n\nFor plugin authors: the page is a webview, so the old rule that menus must carry data-tk-floating to cut a hole in it no longer matters for the Browser panel.",
        before: putBack,
      },
    ],
  }
}

function tour340(): RunningTour {
  const layout = useLayout()
  return {
    steps: [
      {
        title: 'The editor now understands your code',
        text: 'For JavaScript, TypeScript, HTML, CSS and JSON, Tinkr starts a language server (the same kind of program VS Code uses) when you open a file. Type `document.` and it suggests what a page has; hold the pointer over a name to see its type; press F12 on one to jump to where it is defined, even in another file.\n\nRed and yellow underlines mark errors and warnings, and the language chip in the status bar beside the position shows which server is working.',
        target: 'editor.status',
      },
      {
        title: 'Talk instead of typing',
        text: 'The microphone button next to Send starts dictation. Words show up in the message box as you speak, faded until they settle. Pause, select and delete, type, then keep talking: new words go in at the cursor. Nothing is sent until you press Enter.',
        target: 'chat.voice',
      },
      {
        title: 'Switch it off, or change it, in Settings',
        text: 'Settings > Editor has "Code intelligence (language servers)", "Show errors and warnings" and "Smarter colors". With code intelligence off the editor works as it did before.',
        target: 'chat.composer',
        action: { label: 'Ask Claude what changed', run: () => useChat().insertDraft('What do language servers add to the Tinkr editor, and how do I turn them off?') },
      },
      {
        title: 'Panels can be grouped',
        text: 'Cards in a group move, size and hide as one, under a name. Open a card\'s ··· menu and choose "Group with…" (or hold Alt while you drop a tab on the side of another card), and the two sit in one frame with a title strip.\n\nBefore, getting Chat and Editor to a new place meant dragging each one. Now you drag the strip, and both go.',
        target: { part: 'panel', panel: 'chat' },
        image: panelGroupPicture,
        action: {
          label: 'Group Chat and Editor',
          run() {
            if (layout.state('editor') !== 'open') layout.show('editor', { activate: false })
            layout.groupWith('editor', 'chat')
          },
        },
      },
      {
        title: 'Drag a group by its strip',
        text: 'The strip along the top of a group is its handle: drag it to move the whole group, and double-click the name to rename it. Its ··· menu keeps the group\'s size, hides it, takes it apart ("Ungroup") or closes every panel in it.\n\nWant less padding? Settings > Appearance > Groups has "Compact border", which draws a group as only a thin border: drag the border to move the group, and right-click it for the same menu.\n\nA panel you open later never opens inside a group, so a new panel won\'t land between two you grouped.',
        target: 'group',
      },
      {
        title: 'For plugin authors, and for Claude',
        text: 'api.layout.group(panelId, withPanelId), ungroup and groupOf let a plugin group panels, and a layout\'s JSON can name a group with `group: { name }` on a row. Claude can do the same with change_layout: "group" and "ungroup".',
      },
    ],
  }
}

function tour350(): RunningTour {
  return {
    steps: [
      {
        title: 'Run and debug the file you are editing',
        text: 'Press Ctrl+F5 to run the open file, or F5 to debug it. Click beside a line number (or press F9) to set a breakpoint; when the program stops there, the line is tinted and you can step with F10, F11 and Shift+F11.\n\nPython, Node and C# are set up to be offered; other languages can come from plugins.',
        target: 'editor.status',
      },
      {
        title: 'The Run and Debug panel',
        text: 'Ctrl+Shift+D opens the panel: variables, watch expressions, the call stack and your breakpoints. Hold the pointer over a name in the code to see its value. The Debug console below lets you type expressions while the program is stopped.',
        target: 'chat.composer',
        action: { label: 'Ask Claude how it works', run: () => useChat().insertDraft('How do I run and debug a file in Tinkr, and how can a plugin add a debugger?') },
      },
    ],
  }
}

function tour353(): RunningTour {
  return {
    steps: [
      {
        title: 'Chats can message their helpers',
        text: 'When a chat starts helper chats, it can now send them new instructions with message_chat, even while they are working. You are asked first, and the helper is told the message came from its parent, not from you. Its next reply comes back to the sender.',
        target: 'chat',
      },
      {
        title: 'Point a chat at another chat',
        text: 'Open the ··· menu of a past chat (or right-click it) and choose Reference…. A chip for that chat appears in the message box, and the agent reads that chat before it answers.',
        target: { part: 'panel', panel: 'chats' },
        before: () => useLayout().show('chats'),
      },
      {
        title: 'Smaller things',
        text: "Claude's screenshot tool no longer shows a hidden panel to photograph it: it draws the panel off screen, so nothing flashes and your layout stays put.\n\nPlugins can now open files with api.files.open, and choose the folder an open or save dialog starts in.",
      },
    ],
  }
}

function tour356(): RunningTour {
  return {
    steps: [
      {
        title: 'Every chat has its own browser',
        text: 'The Browser panel now shows the page of the chat you are in, and each chat keeps a page of its own. Switch chats and the page switches with you.\n\nA chat working in the background opens and uses its own page unseen, so it no longer has to wait for you or covers what you are doing.',
        target: 'chat',
      },
      {
        title: 'Background pages keep running',
        text: 'The page of a chat is not slowed down when you are not looking at it: a canvas, a timer or a sound keeps going, so Claude can take a picture of it or record it, with sound, from the background.',
        target: 'chat',
      },
    ],
  }
}

function tour355(): RunningTour {
  return {
    steps: [
      {
        title: 'A chat arranges only itself',
        text: 'When Claude or another agent opens, moves or closes panels, it now does so in the chat that asked, not in whichever chat you happen to be looking at. A chat working in the background gets a layout of its own, and your view stays where it was.\n\nThe answer it gets says which chat it changed.',
        target: 'chat',
      },
      {
        title: 'Panels open in the chat that asked',
        text: 'When an agent opens a panel, it comes up as a small window in that chat only, and nowhere else. Opening it for every chat is a separate question, asked each time.',
        target: 'chat',
      },
      {
        title: 'Recordings keep running, and have sound',
        text: 'Claude can record a panel that is in the background without showing it, and the Browser panel from its own page, so a layout change during the clip does not get into it. mp4 and webm recordings carry the sound Tinkr plays, the Browser page included, and a page that waits for a click can be clicked first. Nothing from other programs is recorded.',
        target: 'chat',
      },
      {
        title: 'The Browser stays with the chat on screen',
        text: 'There is one Browser panel, and it belongs to the chat you are looking at. A chat in the background can no longer open it or use it: it is told so before you are asked, and nothing is shown over what you are doing.\n\nOpen that chat, and ask again.',
        target: 'chat',
      },
    ],
  }
}

function tour354(): RunningTour {
  const openList = () => document.querySelector<HTMLButtonElement>('[data-testid="all-panels"]')?.click()
  return {
    steps: [
      {
        title: 'Open a panel as many times as you like',
        text: 'Panels from plugins, such as Pixel Studio, can now be opened more than once by default. Each copy stands alone in its own card, with its own content, and is remembered with your layout.\n\nPress a panel that is already open in "All panels" and you get another copy.',
        target: 'rail',
        action: { label: 'Open "All panels"', run: openList },
      },
      {
        title: 'Search and right-click "All panels"',
        text: 'The list shows each panel once (not every copy), is a little shorter, and scrolls. Start typing to search it; Enter opens the first match.\n\nRight-click a panel for Open, Open another, Hide, Close and Pin.',
        target: 'rail',
        action: { label: 'Open "All panels"', run: openList },
      },
    ],
  }
}

export const RELEASES: Release[] = [
  {
    version: '3.7.4',
    headline: 'Lighter on long chats, and roomier reply cards',
    features: [],
    enhancements: [
      'Reply cards take far more: a next card offers as many choices as there are, and forms, calculators, dashboards, boards and comparisons have room for more',
    ],
    fixes: ['Tinkr uses much less processor in a long chat while plugins draw over the window'],
  },
  {
    version: '3.7.3',
    headline: 'Plugins can see exactly what is in a chat\'s context',
    features: [],
    enhancements: ['With your permission, a plugin can show a chat\'s exact context tokens as Claude works, and the same breakdown as /context'],
    fixes: ['The context ring now updates for models whose name carries a date, such as Haiku'],
  },
  {
    version: '3.7.2',
    headline: 'Long chats hand off even while sub-agents run',
    features: [],
    enhancements: [],
    fixes: [
      'A long chat now hands off by itself while sub-agents are running: they are asked to save and stop, and the new session starts them again',
      'A message you send while a chat is handing off stays on screen',
    ],
  },
  {
    version: '3.7.1',
    headline: 'Plugins for one chat, and a hand off that stays in one chat',
    features: ['Turn a plugin on or off for one folder, chat project or chat: set "Use for" at the top of the Plugins panel'],
    enhancements: ['A handed-off chat stays one chat: one entry in the list, a divider where the new session began, and no instructions or briefs on screen'],
    fixes: [],
  },
  {
    version: '3.7.0',
    headline: 'Hand off long chats, and more for plugins',
    features: [
      'Hand off: /handoff carries a long chat on in a new, short one, sub-agents\' work and all, to save tokens',
      'Long chats hand off by themselves at 300k tokens; change the size or turn it off in Settings',
      'With your permission, a plugin can show what each sub-agent is doing and saying as it happens, send one a message, or stop it',
      'A plugin can draw a reply in its own panel, with cards you can answer there',
      'A plugin\'s tool can be always allowed, so sub-agents use it without asking each time',
    ],
    enhancements: ['A plugin\'s tool is told which sub-agent called it', 'A plugin can send a message to a chat that isn\'t on screen, and hears when its own data changes'],
    fixes: [],
  },
  {
    version: '3.6.2',
    headline: 'No more freezing when many files are deleted',
    features: [],
    enhancements: ['A reply card can show a picture from outside the open folder once you press it, or for the whole chat', 'Dependency, cache and build folders such as node_modules and target are no longer watched for changes, so big projects cost less to keep open'],
    fixes: ['On Linux, the window no longer freezes when many files are deleted in a big project'],
  },
  {
    version: '3.6.1',
    headline: 'Sub-agents read like a chat, and Esc is safer',
    features: ['Open a sub-agent in the Tasks panel to follow it as a chat: what it was asked, what it says, and each thing it does, with edits shown as changes and the screenshots it looks at'],
    enhancements: ['Stopping a reply now takes two presses of Esc, with a warning after the first'],
    fixes: ['Stopping a reply no longer stops the sub-agents and commands running in the background'],
  },
  {
    version: '3.6.0',
    headline: 'A clearer Tasks panel, and themes with styles',
    features: [
      'A theme can have styles: several looks under one card in Appearance, picked with the circles below it',
      'A task that is waiting for you can be answered from the Tasks panel',
      'The Tasks panel can be filtered to what needs you, what is running or what failed, and each chat\'s tasks can be folded away',
    ],
    enhancements: [
      'The Tasks panel is easier to read, and a task\'s page leads with what it is doing and its result',
      'The task list in the chat takes less room, and "+N more" opens it up',
      'Tabs that don\'t fit shrink to icons',
      'All panels lists the open ones first, with a pin button on each',
    ],
    fixes: [],
  },
  {
    version: '3.5.10',
    headline: 'No more flickering under the message box',
    features: [],
    enhancements: [],
    fixes: [
      'At some narrow widths, the controls under the message box flickered quickly between showing and folding into the "…" button. The context ring is now shown beside that button too, so folding no longer changes how much room there is',
    ],
  },
  {
    version: '3.5.9',
    headline: 'Game panels can hold the mouse',
    features: [],
    enhancements: [],
    fixes: [
      'A panel can now lock the mouse pointer (pointer lock). Tinkr refused the request, so game panels such as Voxel Valley could not hold the mouse and fell back to looking around by moving it over the view. Only Tinkr’s own page is given this; every other page is still refused',
    ],
  },
  {
    version: '3.5.8',
    headline: 'Agents dock panels; "All panels" is shorter',
    features: [],
    enhancements: [
      'A chat that is not on screen can now change the layout every chat shares, or float a panel over every chat, when you ask it to (scope "window"). You are asked each time, with the "Only in this chat" box ticked to begin with; untick it to let the change reach every chat. Before, only the chat on screen could, so a chat working in the background could not clean up a panel left in the shared layout',
    ],
    fixes: [
      'A message you send while Claude is working is no longer left without a visible answer. When it needed some thought, Claude often wrote its answer inside a thinking block and went straight on to the next tool call, so the answer only flashed by as the thinking line. Now, if Claude has written no reply text by its next tool call, that thinking is shown as the reply, right after your message',
      'When an agent opens a panel it is docked, not floated. It is docked in that chat’s own layout (given to the chat first if it had none), so your other chats still keep theirs. It floats only when asked to. Before, a panel opened as a floating window, and docking it afterwards put it in the layout every chat shares',
      'The "All panels" list is no longer as tall as the window: it stops at about 340 pixels (or 60% of the window, if that is less) and scrolls, with its title and search kept in view. Rows no longer show through above the title while scrolling',
    ],
  },
  {
    version: '3.5.7',
    headline: 'Panels stay in their chat; Plugins panel fixed',
    features: [
      'A docked panel’s ⋯ menu has "Only in this chat" and "In every chat" (the one in use has a ✓). "Only in this chat" gives the chat a layout of its own, as a copy of what you see, and takes the panel out of the shared layout, so other chats do not have it; "In every chat" puts it back in the shared layout. No need to save a whole layout for one panel',
    ],
    enhancements: [
      'When an agent moves, resizes, hides or closes docked panels, or switches the layout, the chat it is in gets a layout of its own first, so your other chats keep theirs. The answer to the agent says so',
      'An agent that wants a change for every chat (scope "window", on any op, not only show) is asked each time, on a card with an "Only in this chat" box that is ticked to begin with: leave it ticked and the change stays in this chat, untick it to let it reach every chat. A chat that is not on screen can never change the shared layout',
      'An agent can see and fix another chat’s panels: list_panels names the other chats that keep a layout of their own or panels floating in them, and chat_id on list_panels and change_layout reads or changes that chat’s panels. Changing another chat is asked about each time, with the chat’s title on the card, and only touches that chat’s own view. So when one chat leaves a mess, another can clean it up',
      'What agents are told about panels says plainly that their changes stay in their own chat',
    ],
    fixes: [
      'A chat whose reply is done but whose background work keeps its turn open now shows as Finished (and you are told, when it is not on screen) instead of Running… until the background work ends. It went back to Running… if the agent starts working again',
      'The Browser page no longer draws over the full-screen viewer (a picture, an HTML artifact or a plugin’s view): the layer holding the pages now sits inside the window’s main area, above the docked panels and below floating panels, the viewer and menus',
      'The Plugins panel (and any plugin using the tk-group box) is drawn in its place again: the list floated over the header, and the rows did not respond. The frame drawn round grouped panels shared that class name; it is now tk-panel-group, and the part name "group" is unchanged',
    ],
  },
  {
    version: '3.5.6',
    headline: 'One browser per chat',
    features: [
      'Every chat has its own browser page. The Browser panel shows the page of the chat on screen; browser_open, browser_read, browser_click and the other browser tools, and record of the Browser panel, work from a chat in the background on its own page, without showing or changing anything you are looking at',
    ],
    enhancements: [
      'The page of a chat is not throttled while it is out of sight, so a canvas, timers and sound keep running there',
      'Closing the Browser panel, moving it or switching chats no longer reloads the page: it stays with its chat until Tinkr closes',
      'record takes a region (a part of the panel or window, in CSS pixels), and its answer says the frame rate reached and how long a frame and the file took',
      'Pictures of a page are taken from the page itself, which also works while Tinkr is covered by another window',
    ],
    fixes: [
      'Recording the Browser page is smooth: the page pushes its own frames instead of being photographed once per frame (it came out at 13 to 24 frames a second when 30 were asked for; a test page now records at the full 30, with sound)',
      'The browser tools no longer refuse a chat that is not on screen',
    ],
    tour: tour356,
  },
  {
    version: '3.5.5',
    headline: 'A chat arranges only its own panels',
    features: [
      'list_panels and change_layout act on the chat that calls them. A chat that is not on screen arranges its own view only, on a layout of its own (given to it first if it had none), so it can no longer open, move or close panels in the chat you are looking at; the answer says which chat it changed',
    ],
    enhancements: [
      'When an agent opens a panel, it opens as a small window in that chat only; opening it for every chat (scope window) is asked about each time, and only the chat on screen may ask',
      'A chat in the background cannot float a panel over every chat, or change one that is, since that would cover the chat you are using',
      'The browser tools say, before you are asked, that a chat which is not on screen cannot use the one Browser panel',
    ],
    fixes: [
      'Recording a panel that is closed, hidden or in the background now works: it is drawn off screen and keeps running, instead of failing because it was not on screen',
      'Recording the Browser panel films the page itself, so a layout change during the clip no longer puts other cards into it; a panel on screen is cut out at its place in each frame and may be resized meanwhile',
      'Recordings in mp4 or webm now carry the sound Tinkr plays (a game, a sound in a reply, the Browser page), and the answer says whether any was heard. Only Tinkr is recorded, never other programs. A page that only plays after a click can be clicked or marked as used with the click and activate options',
      'A background chat that opened the Browser or Pixel Studio panels, or turned its own layout on, moved the panels of the chat on screen instead of its own',
    ],
    tour: tour355,
  },
  {
    version: '3.5.4',
    headline: 'Panels open as many times as you want',
    features: [
      'Panels from plugins (Pixel Studio and others) can be opened more than once by default; a plugin can opt out with multiple: false. Each copy has its own card and content',
      '"All panels" lists each panel once, with a search box that starts as you type, and a right-click menu per panel (Open, Open another, Hide, Close, Pin)',
    ],
    enhancements: ['"All panels" is a little shorter and scrolls with its title and search kept in view; pressing an open panel there opens another copy of it, when it allows that'],
    fixes: [],
    tour: tour354,
  },
  {
    version: '3.5.3',
    headline: 'Chats talk to each other, and a plugin can pick where dialogs open',
    features: [
      'A chat can send a message to a chat it started (message_chat), whether that chat is idle or still working: a working chat gets it in its running turn, and the reply comes back to the sender. You are asked first, and the receiving chat is told the message is from the other chat, not from you',
      "Reference… in a past chat's menu (the ··· button or a right click in Chats) puts that chat in your message box, and the agent reads it before answering",
      'A plugin can ask for a file to open with api.files.open, and both open and save dialogs can start in a folder the plugin chooses, such as its own saved folder',
    ],
    enhancements: [
      'A message from a parent chat shows in the chat that receives it as a fold named "Message from the chat …", like a helper\'s reply',
      "Claude's screenshot tool photographs a closed, hidden or background panel off screen, so nothing flashes and your layout never moves",
    ],
    fixes: [],
    tour: tour353,
  },
  {
    version: '3.5.2',
    headline: 'Open files stay open',
    features: [],
    enhancements: ['Tinkr reopens your editor tabs after a restart'],
    fixes: [
      'Switching to a chat in another folder no longer closes your editor tabs or asks to discard unsaved edits',
      'Switching away from a chat with its own layout no longer hides an editor that has files open',
    ],
  },
  {
    version: '3.5.1',
    headline: 'Windows snaps to screen edges again',
    features: [],
    enhancements: [
      'A new chat gets its short name during the first reply, not only after it; a name made from your first message skips openers like "Okay so" and ends on a whole word',
      'On Windows, seeing the desktop through Tinkr is now always blurred (Windows 11 22H2 or later). Clear see-through is gone there, and themes that asked for it get blur',
    ],
    fixes: ['On Windows, dragging the window to a screen edge or corner now snaps it, like other windows'],
  },
  {
    version: '3.5.0',
    headline: 'Run and debug files in the editor',
    features: [
      'Run the open file (Ctrl+F5) or debug it (F5) with breakpoints, conditional breakpoints, stepping, variables, watch, call stack, and a Debug console',
      'A Run and Debug panel (Ctrl+Shift+D) and a redesigned editor status strip with run and debug buttons',
      'Hover over a name while stopped to see its value; the line where the program stopped, and any error, is tinted',
      'Plugins can add debuggers and react to debugging (api.debug, permission "debug"), draw their own breakpoint markers, and add hover values',
    ],
    enhancements: [
      'Fold arrows in the editor are drawn as centered chevrons, and the status strip switches line up with their labels',
    ],
    fixes: [],
    tour: tour350,
  },
  {
    version: '3.4.0',
    headline: 'The editor understands your code, panels can be grouped, and you can dictate',
    features: [
      'Language servers for JavaScript, TypeScript, HTML, CSS and JSON ship with Tinkr: suggestions that know the language, hover text, go to definition (F12 or Ctrl/Cmd and click), Format document, and error and warning underlines',
      'Semantic colors: names are colored by what they are, so browser and Node globals like document and console now stand out, as do classes and functions',
      'Vue files are understood too (script and template), Rename (F2), Find references (Shift+F12) and parameter hints work across files, and opening a C#, Python, Rust or Go file offers to install that language\'s server (only when you press Install)',
      'Settings > Editor lists the running language servers with a Restart button; "Use the project\'s own TypeScript" in the Command palette is opt-in because it runs the project\'s code',
      'The editor is open to plugins and themes: a plugin can draw on the text (rainbow indents, marks around letters, its own elements between characters), name folded blocks, replace text across lines or draw blocks between lines, add its own suggestions while typing (such as CSS class names inside class="..."), and add searches to the command palette (a decorator that is too slow is switched off instead of freezing the editor); a theme can set the editor font and ligatures, and Settings > Editor has Font and Ligatures too',
      'Plugins can add language servers for other languages (api.editor.registerLanguageServer), and programs that plugins start can now be written to while they run (api.programs.spawn with stdin and bytes)',
      'Dictation: press the microphone button in the message box (or Ctrl/Cmd+Shift+M) and speak. Words appear as you talk, faded until they settle; you can pause, select and delete earlier text, type, and keep talking, and nothing is sent until you press Enter. The speech model (about 130 MB) downloads once and runs on this computer, so your voice is never sent anywhere',
      'Group panels: cards in a group move, size and hide as one under a name, with a title strip to drag. "Group with…" in a card\'s menu, or hold Alt while dropping a tab on the side of another card',
      'Plugins can group panels (api.layout.group, ungroup and groupOf, and `group` in a layout\'s JSON), and Claude can with change_layout',
    ],
    enhancements: [
      'The status bar shows which server is working on the file, and whether it is starting, restarting or stopped; a server that keeps crashing is given up on after three tries in a minute, and its messages are in the Console panel',
      'document, window, console and other well-known globals are colored as constants in JavaScript and TypeScript even before a server has started, or in a file outside any project',
      'Settings > Chat has "Dictation model" (Moonshine base is more accurate, tiny is smaller and faster) and "Longest dictated phrase"',
      'A panel you open later never opens inside a group, only beside it; one you closed from a group goes back into it',
      'Settings, Appearance, Groups: a compact style that draws a group as just a thin border, so the panels inside keep the most room',
      'Showing any panel of a hidden group brings the whole group back, and a group left with one card stops being a group',
    ],
    fixes: [],
    tour: tour340,
  },
  {
    version: '3.3.1',
    headline: 'The Browser panel stays visible under notifications, and Claude can picture any panel',
    features: [
      'The screenshot tool can take a picture of a panel that is closed, hidden or a background tab: Tinkr shows it for the picture and puts the layout back as it was',
    ],
    enhancements: [
      "The Browser panel's page is now a webview drawn inside the panel instead of a separate window layer above all of Tinkr, so notifications, menus, dialogs and drags draw over it like anything else, and Tinkr no longer has to hide the whole page to make room for them",
      "The page's address, history, console capture and the agents' browser tools work as before, and it is still limited to its own cookie store, web addresses only, no permissions and no downloads",
      'Moving the Browser panel, or closing and opening it again, reloads the page: its address comes back, but not the scroll position or back history',
    ],
    fixes: [
      'A notification from another chat (a finished reply, say) hid the whole Browser page until it went away',
    ],
    tour: tour331,
  },
  {
    version: '3.3.0',
    headline: 'A better editor, reply layouts, and tidier flow charts',
    features: [
      'The editor has several cursors, folding, bracket colors, suggestions, a minimap, Go to line, find and replace, split sides, file icons on tabs, more languages, and a side-by-side view for reviewing Claude\'s changes',
      'Replies can be laid out in ":::beside", ":::columns" and ":::row" containers, and plugins can add layouts with api.chat.registerLayout',
      'Settings, Chat, "Reply style": Compact, Balanced or Visual tells agents how much structure to use',
      'Codex, Gemini, Grok and OpenCode accept pictures and files, and take a message sent while they work',
      'A "/" command can be typed anywhere in the message',
    ],
    enhancements: [
      'Flow charts: slanted lines with breaks or hops where they cross (Settings, Chat, "Flow chart crossings"), tall flows wrap into columns (more often than before, and wider when expanded), a flow set to run left to right is cut into rows when it is too long for the card, retry loops and side entries are drawn cleanly',
      'Settings, Chat has "Load pictures automatically" for web pictures in replies',
      'A CRLF file opened and saved in the editor stays CRLF',
    ],
    fixes: [
      "The expanded view of a page Claude shows ran none of the page's scripts when they declared names such as set or z",
    ],
  },
  {
    version: '3.2.1',
    headline: 'Panel tabs can be clicked again, and terminals stay open when you change folder',
    features: [],
    enhancements: [
      'Terminals now stay open when you open or close a folder, each keeping the folder it was started in, and you are only asked about unsaved editor changes (before, they were closed after a warning, which looked like the other chats stopping)',
    ],
    fixes: [
      'Clicking a panel tab (the chat, Tasks and the others sharing a card) did nothing since 3.1.0, and tabs could not be dragged',
      'The box for a new project in the Chats list now has the cursor in it, so clicking away closes it instead of leaving it open until you press Escape',
    ],
  },
  {
    version: '3.2.0',
    headline: 'A shorter project list, and agents that can see which chats and notes belong where',
    features: [
      'A project in the Chats list shows its first 5 chats, with a "Show more…" button for the rest. The open chat and any chat waiting for you always stay in view. Settings, Panels, Chats, "Chats shown per project" changes the number (0 shows them all)',
      "Agents can tell which chats are in a project: chats_search takes a project and shows each result's project, and list_projects names every chat in each project, so they can be renamed, nested or moved",
      'change_project can rename a project file, and list_projects keeps the files it lists in line with the folder (a file renamed outside Tinkr no longer shows under its old name)',
      'Memory notes can be paged (memory_search offset), listed a whole scope at a time (brief), moved to another scope, merged into one, and linked with [[title or id]]; a note can now hold 20,000 characters, up from 4,000',
      `A plugin that lists "memory:project:<id>" in its permissions can search that one chat project's notes with api.memory.search`,
    ],
    enhancements: [
      'Removed: api.chat.registerSkin, which 3.1.0 deprecated. Use api.skins.register({ target: "card:*", name, colors }) for the same colour-only card skin',
      "Tinkr's page now asks the main process for things through one typed list of commands instead of a Tauri compatibility layer, and the five @tauri-apps packages are gone. Nothing changes on screen; it makes the app simpler and its commands checked",
      "The folder pickers open where they should (for a chat's folder and a project's folder), and the database connection picker offers its SQLite filter",
    ],
    fixes: [
      "Desktop notifications never appeared since 3.0.0, because the notification library Tinkr used belongs to Tauri. They now use the system's",
      "Saving a file that must not overwrite an existing one (a project folder's new file) overwrote it",
    ],
    tour: tour320,
  },
  {
    version: '3.1.2',
    headline: "Opening a project's PDF and Office files works again",
    features: [],
    enhancements: ['Installers are now one per system: the .exe for Windows, the .AppImage for Linux and the .dmg for macOS (the .msi, .deb and .rpm are no longer built)'],
    fixes: [
      "Opening a PDF or Office file (Word, Excel, PowerPoint, OpenDocument, RTF) from a project's files did nothing since 3.0.0",
      "The Console no longer starts with \"component tk-segmented isn't available\": Tinkr's own controls asked for a component before it was registered, and it filled in a moment later",
      "Installing 3.x over a 2.x (Tauri) Tinkr left two copies side by side: the Windows installer now offers to remove the old one first",
    ],
  },
  {
    version: '3.1.1',
    headline: 'Plugins load again on Windows, and the "All panels" button works',
    features: [],
    enhancements: ['Settings > Console has a dev mode: with it on, errors thrown by Tinkr itself show in the Console under "tinkr"'],
    fixes: [
      'On Windows no plugin loaded (the Appearance and panel pickers stayed empty): Tinkr asked for plugin files at an address only the old Tauri build answered',
      'The "All panels" button in the side bar did nothing since 3.1.0',
    ],
  },
  {
    version: '3.1.0',
    headline: 'Skins, and a side bar you can rearrange by dragging',
    features: [
      'Themes and plugins can redraw controls (buttons, tabs, switches, chips, sections), the title bar, the side bar, the message box\'s toolbar, the chat, the Stop button and the permission and question cards, while Tinkr keeps what each one does',
      'Skins can be written as templates with CSS, as colours only, or in code',
      'Appearance > Skins picks a look for each part, with previews, and a theme can bring its own',
      'Skins can have display names',
      'Drag the side bar\'s icons to reorder them, or out into the dock to open that panel where you drop it',
      'Drag projects to reorder them, and reorder the chats inside a project',
    ],
    enhancements: [
      'Plugins can list what can be skinned and check a skin before using it, and tinkr-views.md in the plugins folder describes every part for Claude',
      'The command "Appearance: use Tinkr\'s look" puts every part back to Tinkr\'s own',
      'The Stop button and the cards where Claude asks for permission are checked where they are drawn: a skin that hides or covers them falls back to Tinkr\'s plain look',
    ],
    fixes: [],
    tour: tour310,
  },
  {
    version: '3.0.0',
    headline: 'Pictures beside the words, shared plugin parts, and a new engine',
    features: [
      'Tinkr now runs on Electron, which bundles Chromium, so it looks and behaves the same on Windows, macOS and Linux',
      'On Linux the window follows your monitor\'s refresh rate instead of stopping at 60 frames a second',
      'Claude can put a chart, stats, steps or a small picture beside the text it explains',
      'A setting for how wide the chat is, for large panels',
      'Plugins can mark up words in replies, scoped to one project',
      'Plugins can offer completions in the message box and links in the terminal',
      'Plugins can keep a table of rows in their settings',
      'A Components panel with 27 ready-made parts for plugins (switches, tabs, tables, charts and more), which Claude can look up when it writes a plugin',
      'Plugins can run a program, follow its output as it runs, and cancel everything it started',
    ],
    enhancements: [
      'The Browser panel, terminals, programs, map tiles and pictures of the window were rebuilt for the new engine with the same checks and limits',
      'Claude can read this list with tinkr_help (topic: releases), to say what changed in a version',
      'Claude can draw small pictures (SVG) in a reply; scripts and links in them are removed',
      'On a narrow chat, a picture beside the text drops between paragraphs',
      'Plugins can read your memory notes and project files, if you allow it',
      'Plugins hear which lines of a file Claude changed',
      'Plugins can time parts of themselves, save settings in batches, and offer Claude long jobs with start, status and cancel',
      'Claude can take a picture of just one area of the window, not only a whole panel',
    ],
    fixes: [],
    tour: tour300,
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
