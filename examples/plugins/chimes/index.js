// An example Tinkr plugin: its own sound for each thing worth hearing. Copy this folder
// to ~/.config/tinkr/plugins/chimes and Tinkr will ask whether to turn it on.
//
// 'done', 'error' and 'attention' are built into Tinkr. Your own would be
// { notes: [{ frequency: 523, duration: 150 }] } or { file: 'ding.wav' } (a file here).

/** @param {import('../../../src/plugins/api').TinkrApi} api */
export function activate(api) {
  const chime = (sound, onScreen) => {
    if (api.settings.get('onlyAway') && onScreen && document.hasFocus()) return
    api.sounds.play(sound)
  }

  api.app.onDidFinishTurn(({ outcome, onScreen }) => {
    if (outcome === 'success') chime('done', onScreen)
    if (outcome === 'error') chime('error', onScreen)
  })
  api.app.onDidNeedAttention(({ onScreen }) => chime('attention', onScreen))

  api.commands.register({
    id: 'test',
    title: 'Chimes: play each sound',
    async run() {
      for (const sound of ['done', 'error', 'attention']) {
        api.notifications.info(`This is “${sound}”.`, { duration: 2000 })
        await api.sounds.play(sound).done
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    },
  })
}
