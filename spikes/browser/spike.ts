// Drives browser.rs directly in the second dev copy (CDP port 9333), before any UI exists.
// Usage: bun spikes/browser/spike.ts <expression run in Tinkr's page>
import { connect } from '../../e2e/cdp'

const cdp = await connect(9333)
// `invoke` and `events` for the expression to use; events are collected once per page load.
await cdp.evaluate(`(async () => {
  window.invoke = (cmd, args) => window.__TAURI_INTERNALS__.invoke(cmd, args)
  if (!window.__spikeEvents) {
    window.__spikeEvents = []
    const { listen } = await import('/node_modules/.vite/deps/@tauri-apps_api_event.js')
    await listen('browser://event', (e) => window.__spikeEvents.push(e.payload))
  }
})()`)
const result = await cdp.evaluate(`(async () => { ${process.argv[2]} })()`)
console.log(typeof result === 'string' ? result : JSON.stringify(result, null, 1))
cdp.close()
process.exit(0)
