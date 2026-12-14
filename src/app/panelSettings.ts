// The settings of each panel, as the "Panels" part of Settings draws them. One row here is
// enough: the same list gives Claude's list_settings and change_setting their entries.

import { useChat } from '../stores/chat'
import { NEW_SCHEDULE_MODES, SCHEDULE_DAYS, prefs, type NumberPreference, type Option, type Preference } from './preferences'

export type PanelRow = { label: string; tip?: string } & (
  | { type: 'flag'; pref: Preference<boolean>; set?: (value: boolean) => void }
  | { type: 'number'; pref: NumberPreference }
  | { type: 'choice'; pref: Preference<string>; options: Option<string>[] }
  | { type: 'text'; pref: Preference<string> }
)

const flag = (pref: Preference<boolean>, label: string, tip?: string): PanelRow => ({ type: 'flag', pref, label, tip })
const num = (pref: NumberPreference, label: string, tip?: string): PanelRow => ({ type: 'number', pref, label, tip })
const text = (pref: Preference<string>, label: string, tip?: string): PanelRow => ({ type: 'text', pref, label, tip })
const choice = <T extends string>(pref: Preference<T>, label: string, options: Option<T>[], tip?: string): PanelRow =>
  ({ type: 'choice', pref: pref as unknown as Preference<string>, label, options, tip })

/** The panels with a page, in the order listed. `id` is the panel's. */
export const PANEL_PAGES = [
  { id: 'chat', name: 'Chat' },
  { id: 'chats', name: 'Chats' },
  { id: 'files', name: 'File tree' },
  { id: 'git', name: 'Changes' },
  { id: 'search', name: 'Search' },
  { id: 'editor', name: 'Editor' },
  { id: 'terminal', name: 'Terminal' },
  { id: 'browser', name: 'Browser' },
  { id: 'capture', name: 'Window view' },
  { id: 'console', name: 'Console' },
  { id: 'tasks', name: 'Tasks' },
  { id: 'scheduled', name: 'Scheduled' },
] as const

export const pageOfPanel = (id: string): string | undefined => PANEL_PAGES.find((p) => p.id === id)?.name

/** Pages made from rows alone, or with rows added to the ones written out in SettingsPanel.vue. */
export const PANEL_ROWS: Record<string, PanelRow[]> = {
  Chats: [
    { type: 'flag', pref: prefs.chatsAllFolders, label: 'List chats from all folders', set: (v) => useChat().setAllFolders(v) },
    flag(prefs.chatsGroupByDay, 'Group by day'),
    flag(prefs.chatsTwoLineTitles, 'Two-line titles when narrow'),
    flag(prefs.chatsShowAgent, 'Show the agent on rows'),
    flag(prefs.chatsShowTime, 'Show the time on rows'),
  ],
  'File tree': [
    flag(prefs.filesShowHidden, 'Show hidden and build folders'),
    text(prefs.filesHidden, 'Hidden names', 'Files and folders left out of the tree, separated by commas.'),
    num(prefs.filesIndent, 'Indent width', 'In pixels.'),
  ],
  Changes: [
    num(prefs.gitHistoryLimit, 'History commits shown'),
    flag(prefs.gitHistoryOpen, 'Open History and Stashes by default'),
    flag(prefs.gitCommitAll, 'Commit everything when nothing is staged'),
    flag(prefs.gitPullRequest, 'Show pull request status', 'Off also stops asking GitHub about it.'),
    flag(prefs.gitPrune, 'Prune deleted branches on fetch'),
  ],
  Search: [
    flag(prefs.searchMatchCase, 'Match case by default'),
    flag(prefs.searchWholeWord, 'Match whole words by default'),
    flag(prefs.searchRegex, 'Use regular expressions by default'),
    flag(prefs.searchIgnored, 'Include ignored files by default'),
    flag(prefs.searchPreserveCase, 'Preserve case when replacing'),
    text(prefs.searchInclude, 'Files to include', 'For example src, *.ts'),
    text(prefs.searchExclude, 'Files to exclude', 'For example *.test.ts'),
    flag(prefs.searchAsYouType, 'Search as you type', 'Off searches when you press Enter.'),
    num(prefs.searchLimit, 'Result limit'),
  ],
  'Window view': [flag(prefs.captureEnlarge, 'Enlarge small windows to fill the panel')],
  Console: [
    num(prefs.consoleLines, 'Lines kept'),
    flag(prefs.consoleErrorsOnly, 'Start showing errors only'),
    flag(prefs.consoleTimestamps, 'Show timestamps'),
    flag(prefs.consoleErrorDot, 'Dot on the side bar after an error'),
    flag(prefs.devMode, "Dev mode: show Tinkr's own errors", 'Also writes errors thrown by Tinkr itself (a button that fails, a panel that breaks, a promise nobody handled) to the Console, under "tinkr". Off by default: they are only for finding bugs.'),
  ],
  Tasks: [
    flag(prefs.tasksDot, 'Dot on the side bar while tasks run'),
    num(prefs.tasksHistory, 'Plugin runs kept'),
    num(prefs.tasksWidePercent, 'Widened width', 'As a percentage of the window.'),
  ],
  Scheduled: [
    num(prefs.scheduledMaxRunning, 'Chats that can run at once'),
    text(prefs.scheduledTime, 'Time for a new one', '24-hour, for example 8:00 or 17:30.'),
    choice(prefs.scheduledDays, 'Days for a new one', SCHEDULE_DAYS),
    choice(prefs.scheduledMode, 'Mode for a new one', NEW_SCHEDULE_MODES, 'Bypass is never offered.'),
  ],
}
