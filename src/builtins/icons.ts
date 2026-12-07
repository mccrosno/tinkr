// SVG path data (24x24, drawn as lines) for Tinkr's own panels and window buttons.
// Plugins write their icons the same way (see `icon` in src/plugins/api.ts).

export const PANEL_ICONS = {
  chat: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  chats: 'M21 12a8 8 0 0 1-11.5 7.2L4 20.5l1.4-4.8A8 8 0 1 1 21 12z',
  git: 'M7 8v8M7 8a2 2 0 1 0 0-4a2 2 0 1 0 0 4zM7 20a2 2 0 1 0 0-4a2 2 0 1 0 0 4zM17 8a2 2 0 1 0 0-4a2 2 0 1 0 0 4zM17 8c0 5-10 3-10 8',
  files: 'M3 6.5A1.5 1.5 0 0 1 4.5 5H9l2 2.5h8.5A1.5 1.5 0 0 1 21 9v9a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z',
  search: 'M10.5 4a6.5 6.5 0 1 0 0 13a6.5 6.5 0 1 0 0-13zM15.3 15.3L20 20',
  editor: 'M8 7l-5 5 5 5M16 7l5 5-5 5',
  terminal: 'M4 5h16v14H4zM7 9l3 3-3 3M12 15h5',
  console: 'M12 4l9 16H3zM12 10v4M12 17v.01',
  browser: 'M12 3a9 9 0 1 0 0 18a9 9 0 1 0 0-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  plugins: 'M9 3v5M15 3v5M6 8h12v3a6 6 0 0 1-12 0zM12 17v4',
  appearance: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 1 0 0-17zM12 3.5v17',
  capture: 'M4 5h16v11H4zM9 20h6M12 16v4M10 8l5 2.500-5 2.500z',
  tasks: 'M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01',
  settings: 'M4 7h9M17 7h3M4 17h3M11 17h9M15 4.5v5M9 14.5v5',
} as const

export const UI_ICONS = {
  volumeHigh: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4zM15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10',
  volumeLow: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4zM15.5 9.5a3.5 3.5 0 0 1 0 5',
  volumeOff: 'M4 9.5h3.5L12 6v12l-4.5-3.5H4zM16 9.5l5 5M21 9.5l-5 5',
  plus: 'M12 5v14M5 12h14',
  chevronDown: 'M6 9l6 6 6-6',
  back: 'M15 6l-6 6 6 6',
  collapseLeft: 'M13 6l-6 6 6 6M19 6l-6 6 6 6',
  rail: 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2zM9 4v16',
  layout: 'M3 3h8v18H3zM14 3h7v8h-7zM14 14h7v7h-7z',
  attach: 'M20 11.5l-8 8a5 5 0 0 1-7-7l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8',
  send: 'M12 19V5M6 11l6-6 6 6',
  stop: 'M8 8h8v8H8z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  copy: 'M10 9h9a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-9a1 1 0 0 1 1-1zM5 15a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1',
  check: 'M5 12.5l4.5 4.5L19 7.5',
  fork: 'M7 8v8M7 8a2 2 0 1 0 0-4a2 2 0 1 0 0 4zM7 20a2 2 0 1 0 0-4a2 2 0 1 0 0 4zM17 8a2 2 0 1 0 0-4a2 2 0 1 0 0 4zM17 8c0 5-10 3-10 8',
  rewind: 'M9 5L4 10l5 5M4 10h10a6 6 0 0 1 0 12h-2',
  close: 'M6 6l12 12M18 6L6 18',
  rename: 'M4 20h4L19 9l-4-4L4 16zM13 7l4 4',
  trash: 'M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5',
  pin: 'M9 4h6l-1 6 3 3H7l3-3zM12 13v7',
} as const
