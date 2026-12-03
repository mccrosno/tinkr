// An example Tinkr plugin: its own sounds for Tinkr's three sound events. Copy this
// folder to ~/.config/tinkr/plugins/chimes and Tinkr will ask whether to turn it on.
//
// Tinkr plays the sounds; this only says what they are. Which events are on, and which
// sound each plays, stays the user's choice in Settings > Sound. A file in this folder
// works too: { file: 'ding.wav' }.

const note = (frequency, at, duration) => ({ frequency, at, duration, wave: 'triangle' })

const SOUNDS = [
  { id: 'rise', title: 'Rise', event: 'done', notes: [note(523, 0, 140), note(659, 120, 140), note(784, 240, 300)] },
  { id: 'buzz', title: 'Buzz', event: 'error', notes: [note(220, 0, 180), note(175, 200, 360)] },
  { id: 'ping', title: 'Ping', event: 'attention', notes: [note(988, 0, 110), note(1319, 150, 260)] },
]

/** @param {import('../../../src/plugins/api').TinkrApi} api */
export function activate(api) {
  for (const { id, title, event, notes } of SOUNDS) {
    api.sounds.register({ id, title, source: { notes } })
    api.sounds.setEventSound(event, id)
  }

  api.commands.register({
    id: 'test',
    title: 'Chimes: play each sound',
    async run() {
      for (const { title, notes } of SOUNDS) {
        api.notifications.info(`This is “${title}”.`, { duration: 2000 })
        await api.sounds.play({ notes }).done
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    },
  })
}
