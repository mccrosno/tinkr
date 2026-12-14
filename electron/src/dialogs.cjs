// What `plugin:dialog|message` asks for (the dialog plugin's `ask`, `confirm` and `message` all go through it). Plain functions
// (test/dialogs.test.ts); main.cjs shows the box. The page compares the answer with the label it asked for, so the answer is a label.

/** The buttons to show, and which ones Escape and Enter stand for, from the plugin's `buttons` argument. */
function messageButtons(buttons) {
  if (buttons && typeof buttons === 'object') {
    if (Array.isArray(buttons.OkCancelCustom)) return { labels: [...buttons.OkCancelCustom], cancel: 1 }
    if (Array.isArray(buttons.YesNoCancelCustom)) return { labels: [...buttons.YesNoCancelCustom], cancel: 2 }
    if (typeof buttons.OkCustom === 'string') return { labels: [buttons.OkCustom], cancel: 0 }
  }
  switch (buttons) {
    case 'OkCancel': return { labels: ['Ok', 'Cancel'], cancel: 1 }
    case 'YesNo': return { labels: ['Yes', 'No'], cancel: 1 }
    case 'YesNoCancel': return { labels: ['Yes', 'No', 'Cancel'], cancel: 2 }
    default: return { labels: ['Ok'], cancel: 0 }
  }
}

const TYPES = { info: 'info', warning: 'warning', error: 'error' }

/**
 * `dialog.message`: shows the box (`show` is Electron's `dialog.showMessageBox` with the window filled in) and answers with the label that was pressed.
 * @param {(options: import('electron').MessageBoxOptions) => Promise<{ response: number }>} show
 * @param {{ message: string, title?: string, kind?: import('../../shared/host').DialogKind, buttons?: import('../../shared/host').DialogButtons }} request
 * @returns {Promise<string>}
 */
async function message(show, { message: text, title, kind, buttons }) {
  const { labels, cancel } = messageButtons(buttons)
  const r = await show({ message: String(text ?? ''), title, type: TYPES[kind] ?? 'none', buttons: labels, defaultId: 0, cancelId: cancel })
  return labels[r.response] ?? labels[cancel]
}

module.exports = { messageButtons, message }
